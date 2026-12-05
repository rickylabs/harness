/**
 * `harness.config.json`: the one repository file Harness and Cockpit read (harness#846, Amendment 2,
 * rule 9). Strict JSON at the repository root, schema `schemas/harness.config.v1.json`.
 *
 * The whole-file validator applies rule 8 to every fixed-shape object and adds rules 9-13. The
 * `routing` section is checked by the model-routing validator. Pure: no I/O.
 */
import { Checker, NotPlain, deepFreeze, duplicateKeyPath, isObject, joinPath, plainClone, type ConfigProblem } from "../checker.js";
import { ROUTING_KEYS, ROUTING_PHASES, checkRouting, type RoutingPolicy } from "../model-routing/policy.js";

export const HARNESS_CONFIG_FILE = "harness.config.json";
export const HARNESS_CONFIG_VERSION = 1 as const;
export const HARNESS_CONFIG_SCHEMA_URL = "https://raw.githubusercontent.com/rickylabs/harness/main/schemas/harness.config.v1.json";
export const CONFIG_KEYS = ["$schema", "version", "project", "commands", "gates", "routing", "extensions"] as const;
/** Files from the earlier draft standard. Never read; `validate` warns when they exist. */
export const LEGACY_CONFIG_FILES = [".harness/harness.toml", ".harness/routing.json"] as const;

export interface HarnessConfig {
  readonly $schema?: string;
  readonly version: typeof HARNESS_CONFIG_VERSION;
  readonly project?: { readonly name?: string; readonly description?: string };
  readonly commands?: Readonly<Record<string, string>>;
  readonly gates?: Readonly<Record<string, readonly string[]>>;
  readonly routing: RoutingPolicy;
  readonly extensions?: Readonly<Record<string, { readonly version: number } & Readonly<Record<string, unknown>>>>;
}

export type ConfigRefusal =
  | { readonly kind: "malformed"; readonly code: "not-json" | "root-not-object" }
  | { readonly kind: "invalid"; readonly problems: readonly ConfigProblem[] };
export type ConfigOutcome =
  | { readonly ok: true; readonly config: HarnessConfig }
  | { readonly ok: false; readonly refusal: ConfigRefusal };

/** Rule 12: a value that names this machine rather than the repository. */
export function isMachineLocal(value: string): boolean {
  return value.startsWith("/") || value.startsWith("~") || /^[A-Za-z]:[\\/]/.test(value) || value.includes("://");
}

/**
 * Names the schema owns. A key that is one of them prints by name in a rule 12 path; any other key
 * (a repository's own model, role, task, command, gate or tool name) prints as its index.
 */
const SCHEMA_NAMES = new Set<string>([
  ...CONFIG_KEYS, ...ROUTING_KEYS, ...ROUTING_PHASES, "default", "labels", "name", "description", "family", "id", "latest",
  "model", "when", "firstReview", "iterativeRole", "maxIterativeRounds", "escalateAtRounds", "neverBlockSolelyOn",
  "lastResort", "allowHeavyPriced", "scopes", "autoApprove", "evidence", "locked",
]);

/** Rule 12 over every string value of the file except the top-level `$schema`. */
function checkMachineLocal(c: Checker, value: unknown, path: string): void {
  if (typeof value === "string") { if (isMachineLocal(value)) c.add("machine-local", path); return; }
  if (Array.isArray(value)) { value.forEach((item, index) => checkMachineLocal(c, item, `${path}[${index}]`)); return; }
  if (!isObject(value)) return;
  Object.entries(value).forEach(([key, child], index) => {
    if (path === "$" && key === "$schema") return;
    checkMachineLocal(c, child, SCHEMA_NAMES.has(key) ? joinPath(path, key) : `${path}[${index}]`);
  });
}

/** Validate an in-memory value as a whole `harness.config.json`. */
export function validateHarnessConfig(value: unknown): ConfigOutcome {
  const cloned = plainClone(value, "$");
  if (cloned instanceof NotPlain) return { ok: false, refusal: { kind: "invalid", problems: [{ code: "not-plain-data", path: cloned.path }] } };
  if (!isObject(cloned)) return { ok: false, refusal: { kind: "malformed", code: "root-not-object" } };
  const c = new Checker();
  const root = c.shape(cloned, "$", ["version", "routing"], ["$schema", "project", "commands", "gates", "extensions"])!;

  if ("$schema" in root) c.string(root.$schema, "$schema");
  // Rule 9: `version` must be 1.
  if ("version" in root) {
    if (!Number.isSafeInteger(root.version)) c.add("wrong-type", "version");
    else if (root.version !== HARNESS_CONFIG_VERSION) c.add("unsupported-version", "version");
  }
  if ("project" in root) {
    const project = c.shape(root.project, "project", [], ["name", "description"]);
    if (project) {
      if ("name" in project) c.string(project.name, "project.name");
      if ("description" in project) c.string(project.description, "project.description");
    }
  }
  const commands = new Set<string>();
  if ("commands" in root) {
    for (const [name, command, path] of c.map(root.commands, "commands")) {
      commands.add(name);
      c.string(command, path);
    }
  }
  // Rule 11: every name in `gates.*` exists in `commands`.
  if ("gates" in root) {
    for (const [, names, path] of c.map(root.gates, "gates")) {
      for (const [name, namePath] of c.strings(names, path, true)) if (!commands.has(name)) c.add("unknown-command", namePath);
    }
  }
  if ("routing" in root) checkRouting(c, root.routing, "routing");
  // Rule 13: `extensions.<tool>` is an object with its own `version`; its contents are the tool's.
  if ("extensions" in root) {
    for (const [, extension, path] of c.map(root.extensions, "extensions", false)) {
      if (!isObject(extension)) { c.add("wrong-type", path); continue; }
      if (!("version" in extension)) c.add("missing-key", `${path}.version`);
      else c.positiveInteger(extension.version, `${path}.version`);
    }
  }
  checkMachineLocal(c, root, "$");

  if (c.problems.length) return { ok: false, refusal: { kind: "invalid", problems: c.problems } };
  return { ok: true, config: deepFreeze(cloned as unknown as HarnessConfig) };
}

/** Parse captured UTF-8 JSON text (strict JSON, no comments) and validate it. */
export function parseHarnessConfig(text: string): ConfigOutcome {
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { return { ok: false, refusal: { kind: "malformed", code: "not-json" } }; }
  const duplicate = duplicateKeyPath(text, new Set(CONFIG_KEYS));
  if (duplicate !== null) return { ok: false, refusal: { kind: "invalid", problems: [{ code: "duplicate", path: duplicate }] } };
  return validateHarnessConfig(value);
}

/** Render a refusal as codes and paths, never values. */
export function describeConfigRefusal(refusal: ConfigRefusal): string {
  if (refusal.kind === "malformed") return `malformed: ${refusal.code}`;
  return `invalid: ${refusal.problems.map(p => `${p.code} at ${p.path}`).join("; ")}`;
}

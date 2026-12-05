/**
 * `harness config init` and `harness config validate` as use cases (harness#846 deliverable 4,
 * re-scoped by Amendment 2). They read and write through the `RepositoryFiles` port only.
 *
 * `init` is a plan first: it reports one action for `harness.config.json` — create, update, keep
 * or preserve — and writes only when applied. It never rewrites an edited `routing` without
 * `force`, and when it adds `routing` to an existing file it inserts that key and leaves the rest of
 * the text byte-for-byte as it was. It refuses to write a file that would not validate.
 */
import { LEGACY_CONFIG_FILES, HARNESS_CONFIG_FILE, HARNESS_CONFIG_SCHEMA_URL, HARNESS_CONFIG_VERSION, parseHarnessConfig, type ConfigOutcome, type ConfigRefusal, type HarnessConfig } from "../domain/harness-config/config.js";
import type { RepositoryFiles } from "../ports/repository-files.js";

export type InitAction = "create" | "update" | "keep" | "preserve";
export type InitReason = "absent" | "routing-added" | "routing-replaced" | "routing-matches-default" | "routing-edited";
export interface InitPlan {
  readonly file: typeof HARNESS_CONFIG_FILE;
  readonly action: InitAction;
  readonly reason: InitReason;
  /** The text `apply` writes; present for create and update only. */
  readonly text?: string;
  /** Legacy draft files that exist. They are never read. */
  readonly legacy: readonly string[];
}
export type InitOutcome =
  | { readonly ok: true; readonly plan: InitPlan }
  | { readonly ok: false; readonly refusal: ConfigRefusal | { readonly kind: "existing-not-object" } | { readonly kind: "insert-unverified" } };

export type ValidateOutcome =
  | { readonly ok: true; readonly config: HarnessConfig; readonly legacy: readonly string[] }
  | { readonly ok: false; readonly refusal: ConfigRefusal | { readonly kind: "absent" }; readonly legacy: readonly string[] };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const indent = (text: string) => text.trimEnd().split("\n").map((line, i) => (i === 0 ? line : `  ${line}`)).join("\n");

async function legacyPresent(files: RepositoryFiles): Promise<string[]> {
  const present: (string | null)[] = await Promise.all(LEGACY_CONFIG_FILES.map(async (path: string) => ((await files.exists(path)) ? path : null)));
  return present.filter((path): path is string => path !== null);
}

/** A whole new file around the default routing text, kept in its own layout. */
export function newConfigText(defaultRoutingText: string): string {
  return `{\n  "$schema": ${JSON.stringify(HARNESS_CONFIG_SCHEMA_URL)},\n  "version": ${HARNESS_CONFIG_VERSION},\n  "routing": ${indent(defaultRoutingText)}\n}\n`;
}

/** Insert `"routing"` as the last member of an existing nonempty object, touching nothing else. */
function insertRouting(text: string, defaultRoutingText: string): string {
  const close = text.lastIndexOf("}");
  const head = text.slice(0, close).trimEnd();
  return `${head},\n  "routing": ${indent(defaultRoutingText)}\n}${text.slice(close + 1)}`;
}

export async function planConfigInit(files: RepositoryFiles, defaultRoutingText: string, options: { readonly force?: boolean } = {}): Promise<InitOutcome> {
  const legacy = await legacyPresent(files);
  const defaultRouting: unknown = JSON.parse(defaultRoutingText);
  const existing = await files.read(HARNESS_CONFIG_FILE);
  let action: InitAction, reason: InitReason, text: string | undefined;

  if (existing === null) {
    [action, reason, text] = ["create", "absent", newConfigText(defaultRoutingText)];
  } else {
    let parsed: unknown;
    try { parsed = JSON.parse(existing); }
    catch { return { ok: false, refusal: { kind: "malformed", code: "not-json" } }; }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { ok: false, refusal: { kind: "existing-not-object" } };
    const current = parsed as Record<string, unknown>;
    if (!Object.hasOwn(current, "routing")) {
      action = "update"; reason = "routing-added";
      text = Object.keys(current).length === 0 ? newConfigText(defaultRoutingText) : insertRouting(existing, defaultRoutingText);
      if (Object.keys(current).length !== 0 && !same(JSON.parse(text), { ...current, routing: defaultRouting })) {
        return { ok: false, refusal: { kind: "insert-unverified" } };
      }
    } else if (same(current.routing, defaultRouting)) {
      [action, reason] = ["keep", "routing-matches-default"];
    } else if (options.force === true) {
      [action, reason, text] = ["update", "routing-replaced", `${JSON.stringify({ ...current, routing: defaultRouting }, null, 2)}\n`];
    } else {
      [action, reason] = ["preserve", "routing-edited"];
    }
  }
  if (text !== undefined) {
    const checked: ConfigOutcome = parseHarnessConfig(text);
    if (!checked.ok) return { ok: false, refusal: checked.refusal };
  }
  return { ok: true, plan: { file: HARNESS_CONFIG_FILE, action, reason, ...(text === undefined ? {} : { text }), legacy } };
}

export async function applyConfigInit(files: RepositoryFiles, plan: InitPlan): Promise<void> {
  if (plan.text !== undefined) await files.write(plan.file, plan.text);
}

export async function validateConfig(files: RepositoryFiles): Promise<ValidateOutcome> {
  const legacy = await legacyPresent(files);
  const text = await files.read(HARNESS_CONFIG_FILE);
  if (text === null) return { ok: false, refusal: { kind: "absent" }, legacy };
  const outcome = parseHarnessConfig(text);
  return outcome.ok ? { ok: true, config: outcome.config, legacy } : { ok: false, refusal: outcome.refusal, legacy };
}

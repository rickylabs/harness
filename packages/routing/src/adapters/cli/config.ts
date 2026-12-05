#!/usr/bin/env node
/**
 * `harness-config`: the composition root for `harness config init` and `harness config validate`.
 * It parses argv with `node:util` parseArgs, wires the filesystem adapter into the use cases, and
 * maps their verdicts to the three gate states (0 pass, 1 refused, 2 no verdict). Output names
 * codes and repository-relative paths only.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { applyConfigInit, planConfigInit, validateConfig, type InitOutcome, type ValidateOutcome } from "../../application/harness-config.js";
import { describeConfigRefusal, HARNESS_CONFIG_FILE } from "../../domain/harness-config/config.js";
import { readDefaultRoutingText } from "../default-routing.js";
import { nodeRepositoryFiles } from "../node-repository-files.js";

export const EXIT = { ok: 0, failed: 1, unproven: 2 } as const;
export const EXIT_MEANINGS: Record<keyof typeof EXIT, string> = {
  ok: "init planned or wrote the file; validate found a valid harness.config.json",
  failed: "the file is absent, unreadable, not valid JSON or refused by the validator; nothing was written",
  unproven: "no verdict: a usage error",
};
const EXIT_BLOCK = Object.entries(EXIT)
  .map(([name, code]) => `  ${code}  ${EXIT_MEANINGS[name as keyof typeof EXIT]}`)
  .join("\n");

const INIT_USAGE = "usage: harness-config init [--root <dir>] [--apply] [--force] [--json]";
const VALIDATE_USAGE = "usage: harness-config validate [--root <dir>] [--json]";

export const USAGE = `harness-config — create and check the repository's harness.config.json

usage:
  harness-config init [--root <dir>] [--apply] [--force] [--json]
      plan ${HARNESS_CONFIG_FILE} from the Harness default routing; a dry run unless --apply.
      Reports one action: create, update (adds routing to an existing file, nothing else changes),
      keep (routing already equals the default) or preserve (routing was edited; --force replaces it)
  harness-config validate [--root <dir>] [--json]
      validate ${HARNESS_CONFIG_FILE} strictly; warns when the legacy .harness/harness.toml or
      .harness/routing.json exist, which are never read

options:
  --root <dir>   the repository root (default: the current directory)
  --json         print the result as JSON
  -h, --help     this text; after a subcommand, that subcommand's usage

exit codes:
${EXIT_BLOCK}
`;

type Write = (text: string) => void;
interface Io { readonly out: Write; readonly err: Write }
const HELP = { help: { type: "boolean", short: "h" }, root: { type: "string" }, json: { type: "boolean" } } as const;

function warnLegacy(io: Io, legacy: readonly string[]): void {
  for (const path of legacy) io.err(`warning: ${path} is from the earlier draft and is not read; ${HARNESS_CONFIG_FILE} is the only config file\n`);
}
function refusalText(refusal: Exclude<InitOutcome, { ok: true }>["refusal"] | Exclude<ValidateOutcome, { ok: true }>["refusal"]): string {
  if (refusal.kind === "absent") return `${HARNESS_CONFIG_FILE} is absent; run harness-config init`;
  if (refusal.kind === "existing-not-object") return `${HARNESS_CONFIG_FILE} is not a JSON object`;
  if (refusal.kind === "insert-unverified") return `adding routing to ${HARNESS_CONFIG_FILE} could not be verified; nothing was written`;
  return describeConfigRefusal(refusal);
}

async function init(args: readonly string[], io: Io): Promise<number> {
  const { values, positionals } = parseArgs({ args: [...args], options: { ...HELP, apply: { type: "boolean" }, force: { type: "boolean" } }, allowPositionals: true, strict: true });
  if (values.help) { io.out(`${INIT_USAGE}\n`); return EXIT.ok; }
  if (positionals.length) return usage(io, "init takes no positional arguments", INIT_USAGE);
  const files = nodeRepositoryFiles(values.root ?? process.cwd());
  const outcome = await planConfigInit(files, await readDefaultRoutingText(), { force: values.force === true });
  if (!outcome.ok) {
    io.err(`error: ${refusalText(outcome.refusal)}\n`);
    if (values.json) io.out(`${JSON.stringify({ ok: false, refusal: outcome.refusal })}\n`);
    return EXIT.failed;
  }
  const { plan } = outcome;
  const apply = values.apply === true;
  if (apply) await applyConfigInit(files, plan);
  warnLegacy(io, plan.legacy);
  if (values.json) {
    io.out(`${JSON.stringify({ ok: true, applied: apply, file: plan.file, action: plan.action, reason: plan.reason, legacy: plan.legacy })}\n`);
  } else {
    const writes = plan.action === "create" || plan.action === "update";
    io.out(`${apply || !writes ? plan.action : `would ${plan.action}`}: ${plan.file} (${plan.reason})\n`);
    if (!apply && writes) io.out("dry run — nothing was written; pass --apply to write\n");
  }
  return EXIT.ok;
}

async function validate(args: readonly string[], io: Io): Promise<number> {
  const { values, positionals } = parseArgs({ args: [...args], options: HELP, allowPositionals: true, strict: true });
  if (values.help) { io.out(`${VALIDATE_USAGE}\n`); return EXIT.ok; }
  if (positionals.length) return usage(io, "validate takes no positional arguments", VALIDATE_USAGE);
  const outcome = await validateConfig(nodeRepositoryFiles(values.root ?? process.cwd()));
  warnLegacy(io, outcome.legacy);
  if (values.json) io.out(`${JSON.stringify(outcome.ok ? { ok: true, legacy: outcome.legacy } : { ok: false, refusal: outcome.refusal, legacy: outcome.legacy })}\n`);
  if (!outcome.ok) { io.err(`error: ${refusalText(outcome.refusal)}\n`); return EXIT.failed; }
  if (!values.json) io.out(`valid: ${HARNESS_CONFIG_FILE}\n`);
  return EXIT.ok;
}

function usage(io: Io, problem: string, text = USAGE): number {
  io.err(`error: ${problem}\n${text}\n`);
  return EXIT.unproven;
}

export async function main(argv: readonly string[], io: Io = {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
}): Promise<number> {
  const [command] = argv;
  try {
    if (command === undefined) return usage(io, "missing command");
    if (command === "-h" || command === "--help") { io.out(USAGE); return EXIT.ok; }
    if (command === "init") return await init(argv.slice(1), io);
    if (command === "validate") return await validate(argv.slice(1), io);
    return usage(io, "unknown command");
  } catch (error) {
    // Only the fixed parser code is reported: the parser's message quotes the argument.
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code === "string" && /^ERR_PARSE_ARGS_[A-Z_]+$/.test(code)) return usage(io, `invalid arguments (${code})`);
    throw error;
  }
}

/** Resolve entry-point symlinks: a launcher alias must run the CLI, never silently exit zero. */
function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try { return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
}

if (invokedDirectly()) {
  main(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((error: unknown) => {
      process.stderr.write(`harness-config failed: ${error instanceof Error ? error.name : "error"}\n`);
      process.exitCode = EXIT.failed;
    });
}

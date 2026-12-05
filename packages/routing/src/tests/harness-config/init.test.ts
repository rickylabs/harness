/** `harness config init` / `validate` over an in-memory repository, plus the CLI's exit codes. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { RepositoryFiles } from "../../ports/repository-files.js";
import { applyConfigInit, planConfigInit, validateConfig } from "../../application/harness-config.js";
import { ROUTING_KEYS } from "../../domain/model-routing/policy.js";

const defaultText = readFileSync(new URL("../../../defaults/routing.json", import.meta.url), "utf8");
const defaults = JSON.parse(defaultText);

function memory(initial: Record<string, string> = {}): RepositoryFiles & { files: Map<string, string>; writes: string[] } {
  const files = new Map(Object.entries(initial));
  const writes: string[] = [];
  return {
    files, writes,
    async read(path) { return files.get(path) ?? null; },
    async exists(path) { return files.has(path); },
    async write(path, text) { writes.push(path); files.set(path, text); },
  };
}
async function plan(repo: RepositoryFiles, force = false) {
  const outcome = await planConfigInit(repo, defaultText, { force });
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.refusal));
  return outcome.plan;
}

test("new repository: init plans create, and the dry run writes nothing", async () => {
  const repo = memory();
  const planned = await plan(repo);
  assert.equal(planned.action, "create");
  assert.equal(planned.reason, "absent");
  assert.deepEqual(repo.writes, [], "planning wrote a file");
  await applyConfigInit(repo, planned);
  assert.deepEqual(repo.writes, ["harness.config.json"]);
  const written = JSON.parse(repo.files.get("harness.config.json")!);
  assert.equal(written.version, 1);
  assert.deepEqual(written.routing, defaults);
  assert.deepEqual(Object.keys(written.routing).sort(), [...ROUTING_KEYS].sort(), "init writes every required routing section");
  assert.equal((await validateConfig(repo)).ok, true);
});

test("existing file with other content: init adds only routing and leaves the rest byte-for-byte", async () => {
  const original = '{\n  "version": 1,\n  "project": { "name": "kept" },\n  "commands": {"check":   "pnpm run check"}\n}\n';
  const repo = memory({ "harness.config.json": original });
  const planned = await plan(repo);
  assert.equal(planned.action, "update");
  assert.equal(planned.reason, "routing-added");
  await applyConfigInit(repo, planned);
  const text = repo.files.get("harness.config.json")!;
  const head = original.slice(0, original.lastIndexOf("}")).trimEnd();
  assert.ok(text.startsWith(head), "the existing text before the new key changed");
  const written = JSON.parse(text);
  assert.deepEqual(written.project, { name: "kept" });
  assert.deepEqual(written.commands, { check: "pnpm run check" });
  assert.deepEqual(written.routing, defaults);
});

test("edited routing is preserved without --force and replaced with it", async () => {
  const edited = { version: 1, project: { name: "kept" }, routing: { ...defaults, subscriptions: ["codex"] } };
  const repo = memory({ "harness.config.json": JSON.stringify(edited) });
  const kept = await plan(repo);
  assert.deepEqual([kept.action, kept.reason, kept.text], ["preserve", "routing-edited", undefined]);
  await applyConfigInit(repo, kept);
  assert.deepEqual(repo.writes, []);
  const forced = await plan(repo, true);
  assert.deepEqual([forced.action, forced.reason], ["update", "routing-replaced"]);
  await applyConfigInit(repo, forced);
  const written = JSON.parse(repo.files.get("harness.config.json")!);
  assert.deepEqual(written.routing, defaults);
  assert.deepEqual(written.project, { name: "kept" });
});

test("routing that already equals the default is kept", async () => {
  const repo = memory({ "harness.config.json": JSON.stringify({ version: 1, routing: defaults }) });
  const planned = await plan(repo);
  assert.deepEqual([planned.action, planned.reason, planned.text], ["keep", "routing-matches-default", undefined]);
});

test("init refuses an existing file it cannot read as a JSON object, and one it would make invalid", async () => {
  assert.deepEqual(await planConfigInit(memory({ "harness.config.json": "{ nope" }), defaultText), { ok: false, refusal: { kind: "malformed", code: "not-json" } });
  assert.deepEqual(await planConfigInit(memory({ "harness.config.json": "[]" }), defaultText), { ok: false, refusal: { kind: "existing-not-object" } });
  const machineLocal = memory({ "harness.config.json": JSON.stringify({ version: 1, commands: { check: "/opt/check" } }) });
  const outcome = await planConfigInit(machineLocal, defaultText);
  assert.equal(outcome.ok, false);
  assert.deepEqual(machineLocal.writes, []);
});

test("validate: absent is refused; legacy draft files are reported and never read", async () => {
  const absent = await validateConfig(memory());
  assert.deepEqual(absent, { ok: false, refusal: { kind: "absent" }, legacy: [] });
  const repo = memory({ ".harness/harness.toml": "not toml at all [", ".harness/routing.json": "{", "harness.config.json": JSON.stringify({ version: 1, routing: defaults }) });
  const outcome = await validateConfig(repo);
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.legacy, [".harness/harness.toml", ".harness/routing.json"]);
});

const cli = fileURLToPath(new URL("../../adapters/cli/config.js", import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", timeout: 15_000 });

test("CLI: init is a dry run unless --apply; validate exits 0 valid, 1 refused, 2 on usage", () => {
  const root = mkdtempSync(join(tmpdir(), "harness-config-cli-"));
  try {
    assert.equal(run("--help").status, 0);
    assert.equal(run("init", "--root", root).status, 0);
    assert.equal(run("validate", "--root", root).status, 1, "a dry run must not have written the file");
    assert.equal(run("init", "--root", root, "--apply").status, 0);
    assert.equal(run("validate", "--root", root).status, 0);
    const json = JSON.parse(run("init", "--root", root, "--json").stdout);
    assert.deepEqual([json.action, json.reason, json.applied], ["keep", "routing-matches-default", false]);
    writeFileSync(join(root, "harness.config.json"), JSON.stringify({ version: 2, routing: defaults }));
    assert.equal(run("validate", "--root", root).status, 1);
    assert.equal(run("frobnicate").status, 2);
    assert.equal(run("init", "--bogus").status, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

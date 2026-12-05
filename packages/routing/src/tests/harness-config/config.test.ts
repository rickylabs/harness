/**
 * The whole-file validator: one negative test per rule 8 refusal and per rule 9-13 refusal, each
 * against the shipped default with a single defect planted. Each one fails when its guard is removed.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HARNESS_CONFIG_SCHEMA_URL, parseHarnessConfig, validateHarnessConfig, type ConfigOutcome } from "../../domain/harness-config/config.js";

const defaults = (): Record<string, any> => JSON.parse(readFileSync(new URL("../../../defaults/routing.json", import.meta.url), "utf8"));
const config = (): Record<string, any> => ({ $schema: HARNESS_CONFIG_SCHEMA_URL, version: 1, routing: defaults() });
const keyIndex = (object: object, key: string) => Object.keys(object).indexOf(key);

function refused(outcome: ConfigOutcome, code: string, path: string): void {
  assert.equal(outcome.ok, false, `expected ${code} at ${path}, but the file was accepted`);
  if (outcome.ok || outcome.refusal.kind !== "invalid") throw new Error(`expected an invalid refusal, got ${JSON.stringify(outcome)}`);
  assert.ok(outcome.refusal.problems.some(p => p.code === code && p.path === path),
    `expected ${code} at ${path}; got ${JSON.stringify(outcome.refusal.problems)}`);
}

test("the default routing in a minimal file is valid and frozen", () => {
  const outcome = validateHarnessConfig(config());
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  if (outcome.ok) assert.ok(Object.isFrozen(outcome.config.routing.models));
});

test("a full file with project, commands, gates, labels and extensions is valid", () => {
  const file = config();
  file.project = { name: "example", description: "One line" };
  file.commands = { check: "pnpm run check", test: "pnpm test" };
  file.gates = { beforeReview: ["check"], beforeReady: ["check", "test"] };
  file.routing.tasks.standard.labels = ["type:chore", "type:docs"];
  file.extensions = { cockpit: { version: 1, anything: { nested: true } } };
  assert.equal(validateHarnessConfig(file).ok, true, JSON.stringify(validateHarnessConfig(file)));
});

// Rule 8.
test("rule 8: an unknown top-level key is refused", () => {
  const file = { ...config(), surprise: true };
  refused(validateHarnessConfig(file), "unknown-key", `$[${keyIndex(file, "surprise")}]`);
});
test("rule 8: an unknown key inside routing is refused", () => {
  const file = config();
  file.routing.extra = 1;
  refused(validateHarnessConfig(file), "unknown-key", `routing[${keyIndex(file.routing, "extra")}]`);
});
test("rule 8: an unknown role reference is refused", () => {
  const file = config();
  file.routing.tasks.default.build = "no_such_role";
  refused(validateHarnessConfig(file), "unknown-role", "routing.tasks.default.build");
});
test("rule 8: an unknown model reference is refused", () => {
  const file = config();
  file.routing.roles.builder = ["no_such_model"];
  refused(validateHarnessConfig(file), "unknown-model", `routing.roles[${keyIndex(file.routing.roles, "builder")}][0]`);
});
test("rule 8: a model with both id and latest is refused", () => {
  const file = config();
  file.routing.models.opus.id = "exact-id";
  refused(validateHarnessConfig(file), "id-latest-exclusive", `routing.models[${keyIndex(file.routing.models, "opus")}]`);
});
test("rule 8: a model with neither id nor latest is refused", () => {
  const file = config();
  delete file.routing.models.opus.latest;
  refused(validateHarnessConfig(file), "id-latest-exclusive", `routing.models[${keyIndex(file.routing.models, "opus")}]`);
});
test("rule 8: a missing tasks.default is refused", () => {
  const file = config();
  delete file.routing.tasks.default;
  refused(validateHarnessConfig(file), "missing-default-task", "routing.tasks.default");
});
test("rule 8: an iterate step pointing at a role other than review.iterativeRole is refused", () => {
  const file = config();
  file.routing.tasks.default.iterate = "complex_reviewer";
  refused(validateHarnessConfig(file), "iterate-role-mismatch", "routing.tasks.default.iterate");
});
test("rule 8: an unknown override scope is refused", () => {
  const file = config();
  file.routing.override.scopes = ["project", "global"];
  refused(validateHarnessConfig(file), "unknown-override-scope", "routing.override.scopes[1]");
});
test("rule 8: a latest glob without exactly one * is refused", () => {
  const file = config();
  file.routing.models.opus.latest = "vendor-*-x-*";
  refused(validateHarnessConfig(file), "unsupported-value", `routing.models[${keyIndex(file.routing.models, "opus")}].latest`);
});
test("rule 8: a duplicate key in the text is refused before JSON.parse can drop it", () => {
  const text = JSON.stringify(config()).replace('"version":1', '"version":1,"version":1');
  refused(parseHarnessConfig(text), "duplicate", "version");
});
test("strict JSON: comments are refused", () => {
  const outcome = parseHarnessConfig(`// note\n${JSON.stringify(config())}`);
  assert.deepEqual(outcome, { ok: false, refusal: { kind: "malformed", code: "not-json" } });
});

// Rules 9-13 (Amendment 2).
test("rule 9: a version other than 1 is refused", () => {
  refused(validateHarnessConfig({ ...config(), version: 2 }), "unsupported-version", "version");
});
test("rule 9: routing is required", () => {
  const { routing: _routing, ...file } = config();
  refused(validateHarnessConfig(file), "missing-key", "routing");
});
test("rule 10: a label that selects two task types is refused", () => {
  const file = config();
  file.routing.tasks.standard.labels = ["type:chore"];
  file.routing.tasks.design.labels = ["ui", "type:chore"];
  refused(validateHarnessConfig(file), "overlapping-label", `routing.tasks[${keyIndex(file.routing.tasks, "design")}].labels[1]`);
});
test("rule 11: a gate naming an unknown command is refused", () => {
  const file = { ...config(), commands: { check: "pnpm run check" }, gates: { beforeReady: ["check", "deploy"] } };
  refused(validateHarnessConfig(file), "unknown-command", "gates[0][1]");
});
for (const [label, value] of [["an absolute path", "/opt/tool check"], ["a home path", "~/bin/check"], ["a drive letter", "C:\\tools\\check"], ["a URL", "curl https://example.invalid"]]) {
  test(`rule 12: ${label} is refused`, () => {
    refused(validateHarnessConfig({ ...config(), commands: { check: value } }), "machine-local", "commands[0]");
  });
}
test("rule 12: machine-local strings are refused inside routing and extensions too, never in $schema", () => {
  const file = config();
  file.routing.subscriptions = ["codex", "https://relay.invalid"];
  file.extensions = { cockpit: { version: 1, endpoint: "/run/tool.sock" } };
  refused(validateHarnessConfig(file), "machine-local", "routing.subscriptions[1]");
  refused(validateHarnessConfig(file), "machine-local", "extensions[0][1]");
  assert.equal(validateHarnessConfig(config()).ok, true, "the $schema URL must stay allowed");
});
test("rule 13: an extension without a version is refused", () => {
  refused(validateHarnessConfig({ ...config(), extensions: { cockpit: { mode: "x" } } }), "missing-key", "extensions[0].version");
});
test("rule 13: an extension that is not an object is refused", () => {
  refused(validateHarnessConfig({ ...config(), extensions: { cockpit: 1 } }), "wrong-type", "extensions[0]");
});

test("rule 13: keys inside an extension belong to the tool, at any depth; only version is required", () => {
  const file = config();
  file.extensions = { cockpit: { version: 2, mode: "strict", lanes: { fast: { order: [1, { note: "tool-owned" }] } } } };
  assert.equal(validateHarnessConfig(file).ok, true, JSON.stringify(validateHarnessConfig(file)));
});

test("rule 8 stops at extensions: an unknown key deep in a harness-owned section is still refused", () => {
  const file = config();
  file.extensions = { cockpit: { version: 1, free: { form: true } } };
  file.routing.review.surprise = true;
  refused(validateHarnessConfig(file), "unknown-key", `routing.review[${keyIndex(file.routing.review, "surprise")}]`);
});

test("refusals name codes and structural paths, never document values", () => {
  const file = config();
  file.routing.models["secret-looking-name"] = { family: "x", id: "a", latest: "b-*" };
  const outcome = validateHarnessConfig(file);
  assert.equal(outcome.ok, false);
  assert.doesNotMatch(JSON.stringify(outcome), /secret-looking-name/);
});

/** The resolver against the shipped default routing and a synthetic live catalogue. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validateRoutingPolicy, type RoutingPolicy } from "../../domain/model-routing/policy.js";
import { resolveDispatch, type CatalogueEntry, type ModelDispatchRequest } from "../../domain/model-routing/resolve.js";
import { selectDispatchTask, selectTask, type DispatchTaskRequest } from "../../domain/model-routing/select-task.js";
import { catalogue as syntheticCatalogue, catalogueIds, servedId } from "../support/catalogue.js";

const raw = (): Record<string, any> => JSON.parse(readFileSync(new URL("../../../defaults/routing.json", import.meta.url), "utf8"));
function policyOf(value: unknown): RoutingPolicy {
  const outcome = validateRoutingPolicy(value);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.problems));
  return outcome.policy;
}
const policy = policyOf(raw());

/** The default models as a synthetic live catalogue; `down` names logical models listed but unavailable. */
const catalogue = (down: readonly string[] = []): CatalogueEntry[] => syntheticCatalogue(policy, down);
const id = (name: string) => servedId(policy, name);
const request = (over: Partial<ModelDispatchRequest>): ModelDispatchRequest => ({ task: "default", phase: "build", catalogue: catalogue(), ...over });

for (const [label, pace] of [
  ["not-ahead", { antigravity: "not-ahead" }],
  ["unknown", { antigravity: "unknown" }],
  ["missing from the pace reading", { anthropic: "ahead" }],
  ["absent (no pace at all)", undefined],
] as const) {
  test(`on-pace step runs when its subscription's pace is ${label}`, () => {
    const result = resolveDispatch(policy, request(pace === undefined ? {} : { pace }));
    assert.ok(result.ok);
    assert.equal(result.model, "neon");
    assert.equal(result.modelId, id("neon"));
    assert.equal(result.subscription, "antigravity");
    assert.deepEqual(result.skipped, []);
  });
}

test("on-pace skip: an on-pace step is skipped while its subscription is ahead of pace", () => {
  const result = resolveDispatch(policy, request({ pace: { antigravity: "ahead" } }));
  assert.ok(result.ok);
  assert.equal(result.model, "opus");
  assert.equal(result.modelId, id("opus"), "latest resolves to the newest matching catalogue id");
  assert.deepEqual(result.skipped, [{ index: 0, model: "neon", reason: "ahead-of-pace" }]);
});

test("fallback past an unavailable model, and past one the catalogue does not list", () => {
  const result = resolveDispatch(policy, request({ catalogue: catalogue(["neon"]).filter(row => !catalogueIds(policy, "opus").includes(row.id)) }));
  assert.ok(result.ok);
  assert.equal(result.model, "sol");
  assert.deepEqual(result.skipped.map(s => [s.model, s.reason]), [["neon", "unavailable"], ["opus", "not-in-catalogue"]]);
});

test("clarification 7: an unavailable newest latest match moves to the next chain step, never to an older id", () => {
  // Neon is down; opus's newest catalogue id is down while an older id that also matches is up.
  const [older, newest] = catalogueIds(policy, "opus");
  const rows = catalogue(["neon"]).map(row => row.id === newest ? { ...row, available: false } : row);
  assert.ok(rows.some(row => row.id === older && row.available), "the older match is available");
  const result = resolveDispatch(policy, request({ catalogue: rows }));
  assert.ok(result.ok);
  assert.equal(result.model, "sol");
  assert.notEqual(result.modelId, older);
  assert.deepEqual(result.skipped.map(s => [s.model, s.reason]), [["neon", "unavailable"], ["opus", "unavailable"]]);
});

test("different-family first review after builder fallback: the actual builder's family decides", () => {
  // The builder fell back to sol (openai). The review chain is neon, opus, sol; neon is down.
  const build = resolveDispatch(policy, request({ catalogue: catalogue(["neon", "opus"]) }));
  assert.ok(build.ok);
  assert.equal(build.family, "openai");
  const review = resolveDispatch(policy, request({ phase: "review", builderFamily: build.family, catalogue: catalogue(["neon"]) }));
  assert.ok(review.ok);
  assert.equal(review.model, "opus");
  assert.equal(review.family, "anthropic");
  // And an anthropic builder skips opus for the first review.
  const afterOpus = resolveDispatch(policy, request({ phase: "review", builderFamily: "anthropic", catalogue: catalogue(["neon"]) }));
  assert.ok(afterOpus.ok);
  assert.equal(afterOpus.model, "sol");
  assert.deepEqual(afterOpus.skipped.map(s => s.reason), ["unavailable", "same-family"]);
});

test("no different family available: the first review is refused, never downgraded", () => {
  const result = resolveDispatch(policy, request({ phase: "review", builderFamily: "google", catalogue: catalogue(["opus", "sol"]) }));
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.code === "no-different-family-available");
  assert.deepEqual(result.skipped.map(s => [s.model, s.reason]), [["neon", "same-family"], ["opus", "unavailable"], ["sol", "unavailable"]]);
});

test("every review round, not only the first, steps past a same-family entry to the next one", () => {
  // The review chain is neon, opus, sol. A google builder: neon is same-family and available.
  const second = resolveDispatch(policy, request({ phase: "review", builderFamily: "google", rounds: { reviews: 1, iterations: 1 } }));
  assert.ok(second.ok);
  assert.equal(second.model, "opus");
  assert.deepEqual(second.skipped, [{ index: 0, model: "neon", reason: "same-family" }]);
  assert.equal(second.rounds?.round, 3);
});

test("a review needs the builder's family", () => {
  const result = resolveDispatch(policy, request({ phase: "review" }));
  assert.ok(!result.ok && result.code === "builder-family-required");
});

test("iterate cap: iterate follows a review and stops at maxIterativeRounds", () => {
  const before = resolveDispatch(policy, request({ phase: "iterate", rounds: { reviews: 0, iterations: 0 } }));
  assert.ok(!before.ok && before.code === "iterate-before-review");
  const third = resolveDispatch(policy, request({ phase: "iterate", rounds: { reviews: 1, iterations: 2 } }));
  assert.ok(third.ok);
  assert.equal(third.model, "hydrogen");
  assert.equal(third.rounds?.iterateCap, 3);
  assert.equal(third.rounds?.iterationsLeft, 1);
  const capped = resolveDispatch(policy, request({ phase: "iterate", rounds: { reviews: 1, iterations: 3 } }));
  assert.ok(!capped.ok && capped.code === "iterate-cap-reached");
  assert.equal(capped.rounds?.iterationsLeft, 0);
});

test("escalation signal: the round that reaches escalateAtRounds notifies the owner", () => {
  const fourth = resolveDispatch(policy, request({ phase: "review", builderFamily: "openai", rounds: { reviews: 1, iterations: 2 } }));
  assert.ok(fourth.ok);
  assert.equal(fourth.rounds?.round, 4);
  assert.equal(fourth.rounds?.escalate, false);
  const fifth = resolveDispatch(policy, request({ phase: "review", builderFamily: "openai", rounds: { reviews: 1, iterations: 3 } }));
  assert.ok(fifth.ok);
  assert.equal(fifth.rounds?.round, 5);
  assert.equal(fifth.rounds?.escalateAtRounds, 5);
  assert.equal(fifth.rounds?.escalate, true);
});

test("a model in neverBlockSolelyOn may not block alone", () => {
  const result = resolveDispatch(policy, request({ phase: "iterate", rounds: { reviews: 1, iterations: 0 } }));
  assert.ok(result.ok);
  assert.equal(result.model, "hydrogen");
  assert.equal(result.mayBlockAlone, false);
});

test("subscription order picks the serving subscription; OpenRouter is the last resort and heavy-priced is refused", () => {
  const relay = { id: id("neon"), subscription: "openrouter", available: true };
  const first = resolveDispatch(policy, request({ catalogue: [relay, ...catalogue()] }));
  assert.ok(first.ok && first.subscription === "antigravity");
  const onlyRelay = resolveDispatch(policy, request({ catalogue: [relay, ...catalogue(["neon"])] }));
  assert.ok(onlyRelay.ok && onlyRelay.subscription === "openrouter");
  const heavy = resolveDispatch(policy, request({ catalogue: [{ ...relay, heavyPriced: true }, ...catalogue(["neon"])] }));
  assert.ok(heavy.ok && heavy.model === "opus");
  assert.equal(heavy.skipped[0]?.reason, "unavailable");
  const unlisted = resolveDispatch(policy, request({ catalogue: [{ id: id("neon"), subscription: "elsewhere", available: true }] }));
  assert.equal(unlisted.ok, false);
  assert.equal(unlisted.skipped[0]?.reason, "not-subscribed");
});

test("unknown tasks and unrouted phases are refused, never guessed", () => {
  assert.ok(!resolveDispatch(policy, request({ task: "nope" })).ok);
  const rfc = resolveDispatch(policy, request({ task: "rfc", phase: "build" }));
  assert.ok(!rfc.ok && rfc.code === "phase-not-routed");
  const final = resolveDispatch(policy, request({ task: "complex", phase: "finalReview" }));
  assert.ok(final.ok && final.role === "architecture_reviewer" && final.model === "carbon");
});

test("task selection: explicit, then labels, then default", () => {
  const labelled = raw();
  labelled.tasks.standard.labels = ["type:chore", "type:docs"];
  labelled.tasks.design.labels = ["ui"];
  const p = policyOf(labelled);
  assert.deepEqual(selectTask(p, { explicit: "complex", labels: ["ui"] }), { ok: true, task: "complex", source: "explicit" });
  assert.deepEqual(selectTask(p, { explicit: "unknown" }), { ok: false, code: "unknown-task" });
  assert.deepEqual(selectTask(p, { labels: ["bug", "type:docs"] }), { ok: true, task: "standard", source: "labels", label: "type:docs" });
  assert.deepEqual(selectTask(p, { labels: ["bug"] }), { ok: true, task: "default", source: "default" });
  assert.deepEqual(selectTask(p), { ok: true, task: "default", source: "default" });
});

test("dispatch task: missing selects by labels then default; known is explicit; unknown is refused", () => {
  const labelled = raw();
  labelled.tasks.design.labels = ["ui"];
  const p = policyOf(labelled);
  assert.deepEqual(selectDispatchTask(p, {}), { ok: true, task: "default", source: "default" });
  assert.deepEqual(selectDispatchTask(p, {}, ["ui"]), { ok: true, task: "design", source: "labels", label: "ui" });
  assert.deepEqual(selectDispatchTask(p, { task: "complex" }, ["ui"]), { ok: true, task: "complex", source: "explicit" });
  assert.deepEqual(selectDispatchTask(p, { task: "not-a-task" }), { ok: false, code: "unknown-task" });
  assert.deepEqual(selectDispatchTask(p, { task: "" }), { ok: false, code: "unknown-task" }, "an empty name is not absent");
});

test("dispatch task: a legacy tier/role-only dispatch carries no task and still selects one", () => {
  const legacy: DispatchTaskRequest & Record<string, string> = { harness: "codex", tier: "feature", role: "implementation", prompt: "Build it." };
  assert.deepEqual(selectDispatchTask(policy, legacy), { ok: true, task: "default", source: "default" });
});

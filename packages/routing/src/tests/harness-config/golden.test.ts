/**
 * Golden: NetScript's root `harness.config.json`, the first adopter and reference instance
 * (harness#846 deliverable 3), byte-for-byte at its merge commit. `test-fixtures/README.md` records
 * the repository, commit and blob. The shipped default `routing` must equal its `routing`, and the
 * resolver must walk the chains rickylabs/netscript#2801 §1 ratified for every task it declares.
 *
 * The live catalogue here is built from the fixture's own models, so no model id is written in code.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHarnessConfig, type HarnessConfig } from "../../domain/harness-config/config.js";
import type { RoutingPhase, RoutingPolicy } from "../../domain/model-routing/policy.js";
import { resolveDispatch, type CatalogueEntry, type ModelDispatchRequest } from "../../domain/model-routing/resolve.js";

const text = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

function golden(): HarnessConfig {
  const outcome = parseHarnessConfig(text("test-fixtures/netscript-golden.json"));
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.config;
}

/** #2801 §1, by logical model name: each role's chain in order. */
const SECTION_1: Readonly<Record<string, readonly string[]>> = {
  builder: ["neon", "opus", "sol"],
  complex_builder: ["opus", "neon", "sol"],
  design: ["opus", "astra"],
  standard_builder: ["sol"],
  complex_reviewer: ["neon", "opus", "sol"],
  iterative_reviewer: ["hydrogen", "sonnet"],
  architecture_reviewer: ["carbon", "fable", "astra"],
};
/** #2801 §1's subscription load-balancing order, OpenRouter strictly last. */
const SECTION_1_SUBSCRIPTIONS = ["antigravity", "codex", "anthropic", "opencode-go", "github-copilot", "ollama", "openrouter"];
/** Which subscription serves each family in this synthetic catalogue. */
const SERVED_BY: Readonly<Record<string, string>> = { google: "antigravity", openai: "codex", anthropic: "anthropic" };

/** One available row per model: its exact id, or a synthetic id its `latest` glob matches. */
function catalogue(policy: RoutingPolicy, down: readonly string[] = []): CatalogueEntry[] {
  return Object.values(policy.models).map(model => {
    const id = model.id ?? model.latest!.replace("*", "9");
    return { id, subscription: SERVED_BY[model.family]!, available: !down.includes(id) };
  });
}

/** Resolve, take the served model down, resolve again: the order the resolver walks the chain. */
function walk(policy: RoutingPolicy, task: string, phase: RoutingPhase): string[] {
  const down: string[] = [];
  const served: string[] = [];
  const base: Omit<ModelDispatchRequest, "catalogue"> = {
    task, phase,
    ...(phase === "review" ? { builderFamily: "no-such-family" } : {}),
    ...(phase === "iterate" ? { rounds: { reviews: 1, iterations: 0 } } : {}),
  };
  for (;;) {
    const result = resolveDispatch(policy, { ...base, catalogue: catalogue(policy, down) });
    if (!result.ok) {
      assert.equal(result.code, phase === "review" ? "no-different-family-available" : "no-available-model");
      return served;
    }
    served.push(result.model);
    down.push(result.modelId);
  }
}

test("the merged NetScript harness.config.json passes the strict validator", () => {
  const config = golden();
  assert.equal(config.version, 1);
  assert.ok(config.gates && config.commands, "the reference instance exercises commands and gates");
});

test("the shipped default routing equals the golden routing", () => {
  assert.deepEqual(JSON.parse(text("defaults/routing.json")), golden().routing);
});

test("the resolver walks the #2801 §1 chain for every task and phase the golden file routes", () => {
  const { routing } = golden();
  assert.deepEqual(Object.keys(routing.roles).sort(), Object.keys(SECTION_1).sort());
  let walked = 0;
  for (const [task, route] of Object.entries(routing.tasks)) {
    for (const phase of ["build", "review", "iterate", "finalReview"] as const) {
      const role = route[phase];
      if (role === undefined) continue;
      assert.deepEqual(walk(routing, task, phase), SECTION_1[role], `${task}.${phase} → ${role}`);
      walked++;
    }
  }
  assert.ok(walked >= 15, "every declared task and phase was walked");
});

test("#2801 §1 invariants hold in the golden routing", () => {
  const { routing } = golden();
  const all = catalogue(routing);
  // Neon builds only while its subscription is not ahead of pace; unknown counts as not ahead.
  const ahead = resolveDispatch(routing, { task: "default", phase: "build", catalogue: all, pace: { antigravity: "ahead" } });
  assert.ok(ahead.ok && ahead.model === "opus");
  const unknown = resolveDispatch(routing, { task: "default", phase: "build", catalogue: all, pace: { antigravity: "unknown" } });
  assert.ok(unknown.ok && unknown.model === "neon");
  // Opposite-family review: a google builder's review steps past neon to opus.
  const review = resolveDispatch(routing, { task: "default", phase: "review", builderFamily: "google", catalogue: all });
  assert.ok(review.ok && review.model === "opus" && review.family === "anthropic");
  // Only Hydrogen and Sonnet iterate, at most 3 rounds; 5 rounds escalate; Hydrogen never blocks alone.
  assert.equal(routing.review.iterativeRole, "iterative_reviewer");
  assert.ok(Object.values(routing.tasks).every(route => route.iterate === undefined || route.iterate === "iterative_reviewer"));
  assert.equal(routing.review.maxIterativeRounds, 3);
  assert.equal(routing.review.escalateAtRounds, 5);
  const iterate = resolveDispatch(routing, { task: "default", phase: "iterate", rounds: { reviews: 1, iterations: 0 }, catalogue: all });
  assert.ok(iterate.ok && iterate.model === "hydrogen" && iterate.mayBlockAlone === false);
  // RFCs are first-pass reviewed by the architecture reviewers only.
  assert.equal(routing.tasks.rfc!.review, "architecture_reviewer");
  assert.equal(routing.review.firstReview, "opposite-family");
  assert.deepEqual(routing.override.locked, ["review.firstReview"]);
  // Opus, Sonnet, Fable and Sol resolve to the latest; nothing pins their version.
  for (const name of ["opus", "sonnet", "fable", "sol"]) assert.ok(routing.models[name]!.latest && !routing.models[name]!.id, name);
  assert.deepEqual(routing.subscriptions, SECTION_1_SUBSCRIPTIONS);
  assert.deepEqual(routing.openrouter, { lastResort: true, allowHeavyPriced: false });
});

/** The Cockpit override overlay: scopes, autoApprove, approval, locked paths and evidence. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyOverride, type RoutingOverride } from "../../domain/model-routing/override.js";
import { validateRoutingPolicy, type RoutingPolicy } from "../../domain/model-routing/policy.js";

const raw = (): Record<string, any> => JSON.parse(readFileSync(new URL("../../../defaults/routing.json", import.meta.url), "utf8"));
function policyOf(edit: (value: Record<string, any>) => void = () => {}): RoutingPolicy {
  const value = raw();
  edit(value);
  const outcome = validateRoutingPolicy(value);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.problems));
  return outcome.policy;
}
const evidence = { kind: "worklog", ref: "worklog entry 1" };
const swapBuilder = (scope: string, extra: Partial<RoutingOverride> = {}): RoutingOverride =>
  ({ scope, patch: { roles: { builder: ["sol", "opus"] } }, evidence, ...extra });

for (const scope of ["project", "run"]) {
  test(`scope ${scope}: applied at once when autoApprove is true`, () => {
    const result = applyOverride(policyOf(p => { p.override.autoApprove = true; }), swapBuilder(scope));
    assert.equal(result.status, "applied");
    if (result.status !== "applied") return;
    assert.deepEqual(result.policy.roles.builder, ["sol", "opus"]);
    assert.deepEqual(result.changed, ["roles.builder"]);
    assert.ok(Object.isFrozen(result.policy.roles));
  });
}

test("autoApprove false: the override waits for owner approval and the policy is unchanged", () => {
  const policy = policyOf();
  const result = applyOverride(policy, swapBuilder("project"));
  assert.equal(result.status, "pending-approval");
  if (result.status !== "pending-approval") return;
  assert.equal(result.policy, policy);
  assert.deepEqual(result.proposed.roles.builder, ["sol", "opus"]);
});

test("autoApprove false: an owner-approved override applies", () => {
  const result = applyOverride(policyOf(), swapBuilder("run", { approved: true }));
  assert.equal(result.status, "applied");
});

test("a locked path is refused", () => {
  const policy = policyOf(p => { p.override.autoApprove = true; p.override.locked = ["review.firstReview", "tasks.default.review"]; });
  const result = applyOverride(policy, { scope: "project", patch: { tasks: { default: { ...policy.tasks.default, review: "architecture_reviewer" } } }, evidence });
  assert.deepEqual(result, { status: "refused", code: "locked-path", paths: ["tasks.default.review"] });
  // A whole-section lock covers every path under it.
  const subscriptions = policyOf(p => { p.override.locked = ["subscriptions"]; });
  assert.equal(applyOverride(subscriptions, { scope: "run", patch: { subscriptions: ["codex"] }, evidence }).status, "refused");
});

test("review.firstReview cannot be reached: review is not an overridable section", () => {
  const result = applyOverride(policyOf(), { scope: "project", patch: { review: { firstReview: "any" } } as never, evidence });
  assert.deepEqual(result, { status: "refused", code: "path-not-overridable", paths: ["review"] });
});

test("a scope the repository does not accept is refused", () => {
  const projectOnly = policyOf(p => { p.override.scopes = ["project"]; });
  assert.deepEqual(applyOverride(projectOnly, swapBuilder("run")), { status: "refused", code: "scope-not-accepted" });
  const none = policyOf(p => { p.override.scopes = []; });
  assert.deepEqual(applyOverride(none, swapBuilder("project")), { status: "refused", code: "scope-not-accepted" });
  assert.deepEqual(applyOverride(policyOf(), swapBuilder("global")), { status: "refused", code: "scope-not-accepted" });
});

test("an override without worklog evidence is refused", () => {
  const { evidence: _evidence, ...bare } = swapBuilder("project");
  assert.deepEqual(applyOverride(policyOf(), bare), { status: "refused", code: "evidence-missing" });
  assert.deepEqual(applyOverride(policyOf(), swapBuilder("project", { evidence: { kind: "chat", ref: "x" } })), { status: "refused", code: "evidence-missing" });
});

test("an override whose result would not validate is refused", () => {
  const result = applyOverride(policyOf(), { scope: "project", patch: { roles: { builder: ["no_such_model"] } }, evidence });
  assert.equal(result.status, "refused");
  assert.ok(result.status === "refused" && result.code === "invalid-result" && result.problems?.[0]?.code === "unknown-model");
});

test("an override that changes nothing is refused", () => {
  const policy = policyOf();
  assert.deepEqual(applyOverride(policy, { scope: "project", patch: { subscriptions: [...policy.subscriptions] }, evidence }), { status: "refused", code: "empty-patch" });
});

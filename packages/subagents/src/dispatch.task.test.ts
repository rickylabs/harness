/**
 * The optional `task` field (harness#846): additive, shape-checked here, resolved against the
 * repository's `routing.tasks` by `@rickylabs/routing`'s `selectDispatchTask` (tested there).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseSwarm, renderSwarm, toDispatchRequest, validateDispatch } from "./dispatch.js";
import type { DispatchRequest } from "./dispatch.js";
import ownerChoice from "../config/owner-launch-choice.json" with { type: "json" };

const base: DispatchRequest = { ...ownerChoice, effort: "high", harness: "codex" };

describe("the task type", () => {
  it("is optional: a dispatch without it validates as before", () => {
    assert.deepEqual(validateDispatch(base), []);
  });

  it("accepts a task name and leaves the /swarm block byte-identical", () => {
    const tasked: DispatchRequest = { ...base, task: "complex" };
    assert.deepEqual(validateDispatch(tasked), []);
    assert.equal(renderSwarm(tasked), renderSwarm(base), "divybot binds no task key; it is not written");
  });

  it("refuses a value that cannot be a task name", () => {
    for (const task of ["", " ", " complex", "complex ", "two words", "a\nb"]) {
      assert.ok(
        validateDispatch({ ...base, task }).some((problem) => problem.startsWith("task ")),
        `expected ${JSON.stringify(task)} to be refused`,
      );
    }
  });

  it("keeps a legacy tier/role-only dispatch accepted and round-tripping exactly as before", () => {
    const legacy: DispatchRequest = { ...base, tier: "feature", role: "implementation" };
    assert.deepEqual(validateDispatch(legacy), []);
    const read = parseSwarm(renderSwarm(legacy));
    assert.ok(read);
    assert.deepEqual(read.warnings, []);
    assert.deepEqual(toDispatchRequest(read), legacy);
    assert.equal(toDispatchRequest(read).task, undefined);
  });
});

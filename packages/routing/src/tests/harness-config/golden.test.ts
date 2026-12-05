/**
 * Golden: the Harness default `routing` equals NetScript's, the first adopter and reference
 * instance (harness#846 deliverable 3). The pin lives in one file,
 * `test-fixtures/netscript-golden.json`: pinning to NetScript's merge commit edits that file only.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validateHarnessConfig } from "../../domain/harness-config/config.js";

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"));

test("the default routing equals the golden NetScript harness.config.json routing", () => {
  const golden = read("test-fixtures/netscript-golden.json");
  assert.equal(golden.source.repository, "rickylabs/netscript");
  assert.equal(golden.source.path, "harness.config.json");
  assert.ok(golden.source.commit === null || /^[0-9a-f]{40}$/.test(golden.source.commit), "commit is a full SHA, or null while interim");
  assert.equal(golden.source.commit === null, typeof golden.source.interim === "string", "an interim fixture says so; a pinned one does not");
  const outcome = validateHarnessConfig(golden.config);
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.deepEqual(read("defaults/routing.json"), golden.config.routing);
});

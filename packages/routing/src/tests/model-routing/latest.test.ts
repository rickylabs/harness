/** Rule 1, with the date-suffix rule shared with NetScript's reader (rickylabs/netscript#2836). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isLatestGlob, newestMatch, versionOf } from "../../domain/model-routing/latest.js";

test("a trailing YYYYMMDD date is not read as a minor version: 4-6 beats 4-20250514", () => {
  assert.equal(newestMatch("claude-opus-*", ["claude-opus-4-20250514", "claude-opus-4-6"]), "claude-opus-4-6");
  assert.equal(newestMatch("claude-opus-*", ["claude-opus-4-6", "claude-opus-4-20250514"]), "claude-opus-4-6");
});
test("on equal versions an undated alias beats a dated snapshot", () => {
  assert.equal(newestMatch("claude-opus-*", ["claude-opus-4-6-20260101", "claude-opus-4-6"]), "claude-opus-4-6");
  assert.equal(newestMatch("claude-opus-*", ["claude-opus-4-6", "claude-opus-4-6-20260101"]), "claude-opus-4-6");
});
test("between two snapshots of the same version the newer date wins", () => {
  assert.equal(newestMatch("claude-opus-*", ["claude-opus-4-6-20260301", "claude-opus-4-6-20260101"]), "claude-opus-4-6-20260301");
  assert.equal(newestMatch("claude-opus-*", ["claude-opus-4-20250514", "claude-opus-4-20250101"]), "claude-opus-4-20250514");
});
test("a gpt-*-sol pair compares numerically: 6.2 beats 6.1, and 6.10 beats 6.9", () => {
  assert.equal(newestMatch("gpt-*-sol", ["gpt-6.1-sol", "gpt-6.2-sol"]), "gpt-6.2-sol");
  assert.equal(newestMatch("gpt-*-sol", ["gpt-6.10-sol", "gpt-6.9-sol"]), "gpt-6.10-sol");
});
test("a longer version that extends an equal one is newer: 5-5 beats 5", () => {
  assert.equal(newestMatch("claude-opus-*", ["claude-opus-5-5", "claude-opus-5"]), "claude-opus-5-5");
});
test("the glob is anchored and its capture must be a version", () => {
  assert.equal(newestMatch("claude-opus-*", ["vendor/claude-opus-9", "claude-opus-latest", "claude-sonnet-9"]), null);
  assert.equal(newestMatch("gpt-*-sol", ["gpt-6.1-sol-mini"]), null);
  assert.equal(versionOf("beta"), null);
  assert.deepEqual(versionOf("4-20250514"), { version: [4], date: 20250514 });
  assert.deepEqual(versionOf("6.2"), { version: [6, 2], date: null });
});
test("a glob needs exactly one *", () => {
  assert.equal(isLatestGlob("claude-opus-*"), true);
  assert.equal(isLatestGlob("claude-opus"), false);
  assert.equal(isLatestGlob("*-*"), false);
  assert.equal(newestMatch("a-*-*", ["a-1-2"]), null);
});

/**
 * Rule 1, with the date-suffix rule shared with NetScript's reader (rickylabs/netscript#2836).
 * The cases that name model ids live in `test-fixtures/latest-cases.json`, so no id is written here.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isLatestGlob, newestMatch, versionOf } from "../../domain/model-routing/latest.js";

interface NewestCase { readonly name: string; readonly glob: string; readonly ids: readonly string[]; readonly expected: string | null }
interface GlobCase { readonly glob: string; readonly expected: boolean }
const cases: { readonly newestMatch: readonly NewestCase[]; readonly isLatestGlob: readonly GlobCase[] } =
  JSON.parse(readFileSync(new URL("../../../test-fixtures/latest-cases.json", import.meta.url), "utf8"));

assert.ok(cases.newestMatch.length >= 9 && cases.isLatestGlob.length >= 3, "the fixture holds the cases");

for (const { name, glob, ids, expected } of cases.newestMatch) {
  test(name, () => {
    assert.equal(newestMatch(glob, ids), expected);
    assert.equal(newestMatch(glob, [...ids].reverse()), expected, "the catalogue order does not decide");
  });
}

test("a glob needs exactly one *", () => {
  for (const { glob, expected } of cases.isLatestGlob) assert.equal(isLatestGlob(glob), expected, glob);
  assert.equal(newestMatch("a-*-*", ["a-1-2"]), null);
});

test("a capture reads as a version with an optional trailing snapshot date", () => {
  assert.equal(versionOf("beta"), null);
  assert.deepEqual(versionOf("4-20250514"), { version: [4], date: 20250514 });
  assert.deepEqual(versionOf("6.2"), { version: [6, 2], date: null });
});

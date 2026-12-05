import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_ROUTING, GOLDEN_FIXTURE, configuredIdentities, modelIdentities, scan } from './check-compiled-policy.mjs';
const ids = new Set(['vendor/native-engine-v9', 'engine_v9']);
test('model identities cannot hide in aliases, arrays, computed keys or defaults', () => {
  for (const source of [
    'export const REVIEWER = "vendor/native-engine-v9";',
    'export const seats = ["engine_v9"];',
    'export const REVIEWER = `vendor/native-engine-v9${suffix}`;',
    'export const REVIEWER = `${prefix}vendor/native-engine-v9${suffix}`;',
    'export const REVIEWER = `${prefix}vendor/native-engine-v9`;',
    'export const REVIEWER = `${provider}/engine_v9`;',
    'export const lookups = { ["vendor/native-engine-v9"]: true };',
    'export function pick(model = "vendor/native-engine-v9") { return model; }',
    'export const newSeat = "vendor/future-engine-v99";',
    'export const route = { model: "never-seen-here" };',
    'export function pick(modelId = "brand-new-seat") { return modelId; }',
    'export class Client { model = "brand-new-seat"; }',
  ]) assert.ok(scan('packages/routing/src/new.ts', source, [], ids).length > 0, source);
});
test('configuration, fixtures, comments and observed identities stay data', () => {
  for (const file of ['packages/routing/config/settings.ts', 'packages/routing/src/fixtures/data.ts', 'packages/routing/src/discovery.test.ts']) {
    assert.deepEqual(scan(file, 'export const seat = "vendor/native-engine-v9";', [], ids), []);
  }
  assert.deepEqual(scan('packages/routing/src/new.ts', '// "vendor/native-engine-v9"\nexport const route = { model: observed.id };', [], ids), []);
  for (const source of [
    'export const method = "model/list";',
    'export const method = `${prefix}model/list`;',
    'export const file = `${directory}/engine_v9.ts`;',
    'export const route = `${observed.provider}/${observed.id}`;',
  ]) assert.deepEqual(scan('packages/routing/src/new.ts', source, [], ids), []);
});

test('OpenCode route metadata vocabulary cannot become a compiled routing default', () => {
  const file = 'packages/contracts/src/route.ts';
  assert.deepEqual(scan(file, 'const source = { model: "opencode.message.providerID+modelID", effort: "opencode.message.variant" };', undefined, ids), []);
  for (const source of [
    'const route = { model: "vendor/native-engine-v9" };',
    'const route = { model: "unknown-provider/future-model" };',
    'const route = { effort: "high" };',
    'const source = { model: "opencode.message.futureField" };',
  ]) assert.ok(scan(file, source, undefined, ids).length > 0, source);
});

// harness#846 deliverable 8: a `latest` glob in the default routing refuses every literal it would resolve to.
test('a latest glob refuses any literal it would resolve to, including the glob itself', () => {
  const globs = new Set(['vendor-engine-*', 'brand-*-pro']);
  for (const source of [
    'export const PICK = "vendor-engine-next";',
    'export const PICK = "vendor-engine-*";',
    'export const PICK = "brand-7.1-pro";',
    'export const PICK = `${provider}/vendor-engine-next`;',
  ]) assert.ok(scan('packages/routing/src/new.ts', source, [], globs).length > 0, source);
  for (const source of ['export const PICK = "vendor-enginex";', 'export const PICK = "brand-pro";']) {
    assert.deepEqual(scan('packages/routing/src/new.ts', source, [], globs), [], source);
  }
});
test('every model in the default routing document is a guarded identity', () => {
  const ids = modelIdentities();
  const models = Object.values(JSON.parse(readFileSync(DEFAULT_ROUTING, 'utf8')).models);
  assert.ok(models.length > 0, 'the default routing document declares no models');
  for (const model of models) assert.ok(ids.has(model.id ?? model.latest), `${model.id ?? model.latest} is not guarded`);
});

// harness#846 review: test TypeScript is no longer exempt for the identities the repository configures.
test('test TypeScript may not name a configured identity; synthetic strings and the listed baseline stay data', () => {
  const configured = new Set(['vendor-exact-v9', 'brand-*-pro']);
  for (const file of [
    'packages/routing/src/tests/new.test.ts', 'packages/routing/src/new_test.ts',
    // Compiled test files under a fixture or config path are not exempt (review round 2).
    'packages/routing/src/fixtures/new.test.ts', 'packages/routing/test-fixtures/new.test.ts', 'packages/routing/config/new.test.ts',
    // Nor is compiled non-test TypeScript under those paths.
    'packages/routing/src/fixtures/support.ts', 'packages/routing/config/settings.ts',
  ]) {
    for (const source of [
      'const row = { id: "vendor-exact-v9" };',
      'const pick = "brand-7.1-pro";',
      'const glob = "brand-*-pro";',
      'const id = `${provider}/vendor-exact-v9`;',
    ]) assert.equal(scan(file, source, [], ids, configured, []).length, 1, `${file}: ${source}`);
    for (const source of [
      'const synthetic = "a-1-2";',
      'const route = { model: "never-seen-here", effort: "high" };',
      'const id = model.latest.replace("*", "9");',
      'const near = "brand-pro";',
    ]) assert.deepEqual(scan(file, source, [], ids, configured, []), [], `${file}: ${source}`);
  }
  const listed = 'packages/routing/src/legacy.test.ts';
  const baseline = [{ file: listed, values: ['brand-6-pro'], reason: 'test' }];
  assert.deepEqual(scan(listed, 'const old = "brand-6-pro";', [], ids, configured, baseline), []);
  assert.equal(scan(listed, 'const fresh = "brand-7-pro";', [], ids, configured, baseline).length, 1, 'a new value in a listed file');
  assert.equal(scan('packages/routing/src/other.test.ts', 'const old = "brand-6-pro";', [], ids, configured, baseline).length, 1, 'a listed value in another file');
});
test('the configured identities are every id and latest glob in the default routing and the golden fixture', () => {
  const configured = configuredIdentities();
  const models = [
    ...Object.values(JSON.parse(readFileSync(DEFAULT_ROUTING, 'utf8')).models),
    ...Object.values(JSON.parse(readFileSync(GOLDEN_FIXTURE, 'utf8')).routing.models),
  ];
  assert.ok(models.length > 0);
  for (const model of models) assert.ok(configured.has(model.id ?? model.latest), `${model.id ?? model.latest} is not configured`);
});

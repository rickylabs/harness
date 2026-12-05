/** #271/#270: model and route choices live in data, including the pinned matrix adapter. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';

const identifiers = new Set(['model', 'effort', 'tier', 'lane', 'family', 'profile', 'preset', 'harness']);
// Exact files and identifiers, with ownership. These are mechanism vocabularies or test support,
// never a compatibility route accessor. Unlisted new assignments fail, regardless of spelling.
const allow = [
  { file: 'packages/contracts/src/client.ts', identifiers: ['harness', 'model'], values: ['an unnamed harness', 'an unnamed model'], reason: 'Presentation of missing identity; E8 (#38). No contract change.' },
  { file: 'packages/coordinator/src/render.ts', identifiers: ['effort'], values: [''], reason: 'Empty display suffix; E6 (#36).' },
  { file: 'packages/forge/src/swarm/teardown-render.ts', identifiers: ['harness'], values: [''], reason: 'Empty display suffix; E7 (#37).' },
  { file: 'packages/telemetry/src/cli.ts', identifiers: ['model'], values: ['model unrecorded'], reason: 'Missing-observation display; E9 (#39).' },
  { file: 'packages/telemetry/src/diagnostics.ts', identifiers: ['model'], values: [''], reason: 'Absent observation for diagnostic classification; E9 (#39).' },
  { file: 'packages/forge/src/labels/taxonomy.ts', identifiers: ['lane'], reason: 'Label palette color, not a routing lane assignment; E7 (#37).' },
  { file: 'packages/forge/src/swarm/teardown.ts', identifiers: ['harness'], values: [''], reason: 'Empty missing-harness sentinel in orphan evidence; E7 (#37).' },
  { file: 'packages/contracts/src/route.ts', identifiers: ['model', 'effort'], values: ['request.model', 'request.effort', 'thread/start.result.model', 'thread/start.result.reasoningEffort', 'opencode.message.providerID+modelID', 'opencode.message.variant'], reason: 'Canonical structural route provenance paths moved to the published contract; no routing values.' },
  { file: 'packages/routing/src/schema.ts', identifiers: ['harness'], reason: 'Structural schema vocabulary (#271).' },
  { file: 'packages/subagents/src/dispatch.ts', identifiers: ['harness'], reason: 'Executor harness vocabulary/default; E3 (#33), outside E11 step 1.' },
  { file: 'packages/subagents/src/uhp-mock.ts', identifiers: ['model', 'effort'], reason: 'Test-only UHP wire fixtures for spike S10 (#288); mock server, not exported from index.ts and not imported by any production entry point; E3 (#33).' },
  { file: 'packages/telemetry/src/cli-test-support.ts', identifiers: ['model', 'effort'], reason: 'Test-only CLI fixture support split out of cli.test.ts under the line cap (#654); imported only by *.test.ts, not exported from index.ts.' },
  { file: 'packages/telemetry/src/backfill/claude.ts', identifiers: ['harness'], reason: 'Observed provider inference, owned by E9 (#39), not routing policy.' },
];
/**
 * Model identities are configuration data, including compatibility aliases; comments are never parsed
 * as literals. The default `routing` section (harness#846) contributes its exact ids and its `latest`
 * globs: a glob stays in the set as written, and any literal it would resolve to is refused (rule 7).
 */
export const DEFAULT_ROUTING = 'packages/routing/defaults/routing.json';
export function modelIdentities() {
  const ids = new Set();
  for (const name of readdirSync('packages/routing/config').filter(name => name.endsWith('.json'))) {
    const value = JSON.parse(readFileSync(join('packages/routing/config', name), 'utf8'));
    for (const [key, model] of Object.entries(value.models ?? {})) {
      ids.add(key);
      for (const launch of model.launches ?? []) if (typeof launch.id === 'string') ids.add(launch.id);
    }
    for (const alias of Object.values(value.aliases ?? {})) if (typeof alias === 'string') ids.add(alias);
  }
  for (const model of Object.values(JSON.parse(readFileSync(DEFAULT_ROUTING, 'utf8')).models)) {
    for (const id of [model.id, model.latest]) if (typeof id === 'string') ids.add(id);
  }
  return ids;
}
/**
 * The identities the repository configures today (harness#846): every exact `id` and every `latest`
 * glob in the shipped default routing and in the golden NetScript fixture. Test TypeScript may not
 * name one of them, or any id a glob would resolve to; such cases live in JSON under
 * `test-fixtures/`, or are built from the routing document at run time.
 */
export const GOLDEN_FIXTURE = 'packages/routing/test-fixtures/netscript-golden.json';
export function configuredIdentities() {
  const ids = new Set();
  const models = [JSON.parse(readFileSync(DEFAULT_ROUTING, 'utf8')).models, JSON.parse(readFileSync(GOLDEN_FIXTURE, 'utf8')).routing.models];
  for (const model of models.flatMap(Object.values)) for (const id of [model.id, model.latest]) if (typeof id === 'string') ids.add(id);
  return ids;
}
/**
 * Test, fixture and test-support files that named a configured identity before harness#846 made
 * them subject to this check. Only the listed values are tolerated, and only in the listed file: a new test file, or
 * a new configured identity in one of these, fails. Each entry leaves with the code it tests.
 */
const LEGACY_LOADER = 'Legacy v1/v2 routing-document loader tests (#271, #272); their documents are packages/routing/config/*.json. Leaves with that loader.';
const SWARM_WIRE = '/swarm wire and UHP round-trip strings for a consumer surface (#423, #601, #288); the value is opaque to the code under test.';
const OBSERVED = 'Observed identities in recorded provider output, transcripts and read models (E9 #39, #659); data under test, not a route choice.';
const RUN_RECORD = 'Run-record fixtures (E6 #36); the value is opaque to the code under test.';
export const TEST_BASELINE = [
  ...['independence', 'record', 'render', 'replay', 'roster'].map(name => ({ file: `packages/coordinator/src/${name}.test.ts`, values: ['gpt-5.6-sol'], reason: RUN_RECORD })),
  ...['application/provider-verbs', 'application/run', 'domain/sdk-messages'].map(name => ({ file: `packages/providers/claude/tests/${name}.test.ts`, values: ['claude-opus-4-1'], reason: OBSERVED })),
  ...['admit', 'family', 'resolve', 'schema'].map(name => ({ file: `packages/routing/src/${name}.test.ts`, values: ['gpt-5.6-sol'], reason: LEGACY_LOADER })),
  { file: 'packages/routing/src/catalog-policy.test.ts', values: ['claude-opus-5-5', 'gpt-6-sol', 'gpt-6.1-sol'], reason: LEGACY_LOADER },
  ...['dispatch.conformance', 'dispatch'].map(name => ({ file: `packages/subagents/src/${name}.test.ts`, values: ['gpt-5.6-sol', 'gpt-6-sol'], reason: SWARM_WIRE })),
  ...['route.uhp', 'uhp-harnesses', 'uhp-redact'].map(name => ({ file: `packages/subagents/src/${name}.test.ts`, values: ['claude-opus-5', 'claude-sonnet-5'], reason: SWARM_WIRE })),
  { file: 'packages/subagents/src/uhp-gate.test.ts', values: ['claude-sonnet-5'], reason: SWARM_WIRE },
  ...['fixtures/uhp-provider', 'uhp-mock'].map(name => ({ file: `packages/subagents/src/${name}.ts`, values: ['claude-opus-5', 'claude-sonnet-5'], reason: SWARM_WIRE })),
  { file: 'packages/telemetry/src/cli-test-support.ts', values: ['claude-opus-5'], reason: OBSERVED },
  ...['backfill/claude', 'backfill/index', 'diagnostics', 'public'].map(name => ({ file: `packages/telemetry/src/${name}.test.ts`, values: ['claude-opus-5'], reason: OBSERVED })),
  ...['backfill/codex', 'live', 'render'].map(name => ({ file: `packages/telemetry/src/${name}.test.ts`, values: ['gpt-5.6-sol'], reason: OBSERVED })),
];
/** A `latest` glob as an anchored pattern: its one `*` stands for one or more characters. */
const globPattern = glob => new RegExp(`^${glob.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`);
function modelShaped(value, ids) {
  value = value.replace(/^\/+/, ''); // Template tails can begin with the dynamic provider's slash.
  if (ids.has(value)) return true;
  const globs = [...ids].filter(id => id.includes('*'));
  if (globs.some(glob => globPattern(glob).test(value.split('/').at(-1)))) return true;
  if (!/^[a-zA-Z][a-zA-Z0-9._/-]{0,255}$/.test(value) || /\.(?:ts|js|mjs|json|md)$/.test(value)) return false;
  const leaf = value.split('/').at(-1);
  const stem = leaf.split(/[-_]/)[0];
  const stems = new Set([...ids].map(id => id.split('/').at(-1).split(/[-_]/)[0]));
  return /[-_]v?\d/.test(leaf) && (stems.has(stem) || value.includes('/'));
}
function fixture(file) {
  return /(?:^|\/)(?:test-fixtures|fixtures)\//.test(file) || allow.some(a => a.file === file && /fixture|mock/.test(a.reason));
}
const isTest = file => file.endsWith('.test.ts') || file.endsWith('_test.ts');
/** A configured identity, exactly or as an id one of its globs would resolve to. Nothing heuristic. */
function configured(value, ids) {
  const leaf = value.replace(/^\/+/, '').split('/').at(-1);
  if (ids.has(value) || ids.has(leaf)) return true;
  return [...ids].filter(id => id.includes('*')).some(glob => globPattern(glob).test(leaf));
}
const literalNode = node => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node);
/** Test TypeScript: only configured identities are refused; vocabulary assignments stay test data. */
function scanTest(file, parsed, ids, baseline) {
  const tolerated = new Set(baseline.filter(entry => entry.file === file).flatMap(entry => entry.values));
  const problems = [];
  (function visit(node) {
    if (literalNode(node) && configured(node.text, ids) && !tolerated.has(node.text)) {
      const { line } = parsed.getLineAndCharacterOfPosition(node.getStart(parsed));
      problems.push(`${file}:${line + 1}: configured model identity in test TypeScript; build it from the routing document or move the case to JSON under test-fixtures/`);
    }
    ts.forEachChild(node, visit);
  })(parsed);
  return problems;
}
function strings(node) {
  if (!node) return [];
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isConditionalExpression(node)) return [...strings(node.whenTrue), ...strings(node.whenFalse)];
  if (ts.isBinaryExpression(node)) return [...strings(node.left), ...strings(node.right)];
  return (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) ? strings(node.expression) : [];
}
function literal(node) {
  if (!node) return false;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return true;
  if (ts.isConditionalExpression(node)) return literal(node.whenTrue) || literal(node.whenFalse);
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) return literal(node.left) || literal(node.right);
  return (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) && literal(node.expression);
}
export function scan(file, source, exceptions = allow, identities = modelIdentities(), configuredIds = configuredIdentities(), baseline = TEST_BASELINE) {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  // Compiled test, fixture and config TypeScript is exempt from the vocabulary checks below, never
  // from configured identities (harness#846). JSON under test-fixtures/ is not TypeScript and is not scanned.
  if (isTest(file) || fixture(file) || /(?:^|\/)config\//.test(file)) return scanTest(file, parsed, configuredIds, baseline);
  const problems = [];
  function visit(node) {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && modelShaped(node.text, identities)) {
      const { line } = parsed.getLineAndCharacterOfPosition(node.getStart(parsed));
      problems.push(`${file}:${line + 1}: compiled model-id literal; move it to replaceable configuration`);
    }
    if (ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isPropertyDeclaration(node)) {
      const name = node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : undefined;
      if ((identifiers.has(name) || /^(?:modelId|modelID|model_id)$/.test(name ?? '')) && literal(node.initializer) && !exceptions.some(a => a.file === file && a.identifiers.includes(name) && (a.values === undefined || strings(node.initializer).every(value => a.values.includes(value))))) {
        const { line } = parsed.getLineAndCharacterOfPosition(node.getStart(parsed));
        problems.push(`${file}:${line + 1}: compiled ${name} assignment`);
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && literal(node.right)) {
      const name = ts.isPropertyAccessExpression(node.left) ? node.left.name.text : ts.isIdentifier(node.left) ? node.left.text : undefined;
      if (identifiers.has(name)) {
        const { line } = parsed.getLineAndCharacterOfPosition(node.getStart(parsed));
        problems.push(`${file}:${line + 1}: compiled ${name} assignment`);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  return problems;
}
function main() {
// Mutation test on actual temporary files, every invocation. No old-id grep can satisfy it.
const scratch = mkdtempSync(join(tmpdir(), 'compiled-policy-'));
try {
  const file = join(scratch, 'fresh.ts');
  writeFileSync(file, 'const route = { model: "never-seen", effort: "fresh-effort" }; const tier = input ?? "fresh-tier"; route.model = "late-model";');
  assert.equal(scan(file, readFileSync(file, 'utf8'), []).length, 4);
  const test = join(scratch, 'fresh.test.ts');
  writeFileSync(test, readFileSync(file, 'utf8')); assert.deepEqual(scan(test, readFileSync(test, 'utf8')), []);
  const configuredId = [...configuredIdentities()].find(id => !id.includes('*'));
  writeFileSync(test, `const row = { id: ${JSON.stringify(configuredId)} }; const synthetic = "a-1-2";`);
  assert.equal(scan(test, readFileSync(test, 'utf8')).length, 1);
  writeFileSync(file, '// const route = { model: "never-seen" };\nconst route = { model: configuration.model };');
  assert.deepEqual(scan(file, readFileSync(file, 'utf8')), []);
} finally { rmSync(scratch, { recursive: true, force: true }); }
const root = process.cwd();
const sources = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.ts'], { encoding: 'utf8' }).trim().split('\n').filter(file => file && !file.startsWith('.llm/runs/') && !file.startsWith('docs/'));
const problems = sources.flatMap(file => scan(relative(root, join(root, file)), readFileSync(file, 'utf8')));
// The baseline only shrinks: an entry whose value is gone from its file is stale and must be removed.
for (const { file, values } of TEST_BASELINE) {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { /* a deleted file is stale too */ }
  for (const value of values) if (!text.includes(value)) problems.push(`${file}: stale TEST_BASELINE entry; remove it`);
}
if (problems.length) { process.stderr.write(problems.join('\n') + '\n'); process.exitCode = 1; }
else process.stdout.write(`compiled routing policy: ${sources.length} sources checked; mutation self-test passed\n`);

}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

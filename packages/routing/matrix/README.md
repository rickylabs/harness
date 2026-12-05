# Pinned fleet matrix (deprecated)

**Retired by [harness#846](https://github.com/rickylabs/harness/issues/846).** Model routing is now
each repository's own [`harness.config.json`](../docs/model-routing.md) (`routing`
section), resolved by `resolveDispatch` in [`@rickylabs/routing`](../README.md). Nothing in Harness
reads this directory any more. What is left here is frozen, kept only because two other
repositories still read it, and is not edited: Cockpit rewrites `matrix.test.mjs` by text match and
parses `delegation-matrix.ts` with a TypeScript AST reader, so a change here breaks them.

| File | Kept for | Goes when |
| --- | --- | --- |
| `delegation-matrix.ts` | Orchid `cmd/divybot/matrix-bridge.ts` and `evaluator-preflight-bridge.ts` import it from a pinned checkout; Cockpit's pinned-matrix probes import it, and Cockpit's GitHub sync reads it from `main` | Cockpit reads `harness.config.json` (atelier-cockpit#1056) and Orchid's dispatcher accepts a repo-policy route |
| `routing-policy.ts` | Orchid `matrix-bridge.ts` (`resolveWorkloadRoute`, `resolveCoordinatorRoute`); Cockpit probes | as above |
| `contract.ts` | Orchid `matrix-bridge.ts` (`EFFORTS`, `PROVIDER_KINDS`) | Orchid cutover |
| `opencode-preflight.ts` | Orchid `evaluator-preflight-bridge.ts` (`preflightWorkloadRoute`) | Orchid cutover |
| `launchability.ts` | Orchid `evaluator-preflight-bridge.ts` (`RouteLaunchError`) | Orchid cutover |
| `cli/delegation-matrix-table.ts` | Orchid `matrix-bridge.ts` spawns it under Deno | Orchid cutover |
| `models.ts` (empty) | Orchid `cmd/divybot/matrix_config.go` requires the file to exist | Orchid drops that check |
| `versions.ts` | Orchid `matrix_config.go` requires the file; `routing-policy.ts` imports it | Orchid cutover |
| `configuration-contract.ts`, `cli-discovery.ts` | imported by the files above | with them |
| `matrix.test.mjs` | Cockpit's routing-proposal writer reads and rewrites it | Cockpit retargets proposals to `harness.config.json` |
| [`../config/routing.fleet.v2.json`](../config/routing.fleet.v2.json) | the data `delegation-matrix.ts` imports; `scripts/profile-frontmatter.mjs` checks profile routing rows against it for Orchid | with `delegation-matrix.ts` |

The 2026-10-08 owner routes (#661) are part of that frozen data and of
[`../test-fixtures/owner-routing.2026-10-08.mjs`](../test-fixtures/owner-routing.2026-10-08.mjs),
which `matrix.test.mjs` imports. They are not a Harness route authority any more.

Retired outright (no consumer): the `matrix-view.ts` human viewer and its NetScript replay fixture,
`openrouter-launcher-policy.ts`, `cli-preflight.ts`, and the `matrix-aliases.v1.json` alias table.
The consumer parity test, [`tests/parity/consumer-surfaces.test.mjs`](../../../tests/parity/consumer-surfaces.test.mjs),
asserts every file in the table above and the exports each consumer imports.

`deno run --no-config --no-lock matrix/cli/delegation-matrix-table.ts --json` from `packages/routing`
still emits the closed JSON table the Orchid bridge reads.

# ADR 0007: `dispatch.ts` stays over the line cap until Cockpit stops reading it by raw URL

**Status:** accepted · **Date:** 2026-12-05 · **Ratified by:** the coordinator of epic
[#845](https://github.com/rickylabs/harness/issues/845), on harness#846 · **Supersedes:** nothing; it
is a scoped exception to doctrine rule 4 · **Issue:** [#846](https://github.com/rickylabs/harness/issues/846)

---

## Decision

`packages/subagents/src/dispatch.ts` may stay over the 500-line cap (doctrine rule 4). It was 752
lines before harness#846, and #846 added the optional `task` field. A touch does not split it. Every
other part of rule 4 still applies to the file: a change keeps it as small as it can, and new tests
for it go in their own file (`dispatch.task.test.ts`) rather than growing `dispatch.test.ts`.

## Why

Splitting it means moving code into a second module that `dispatch.ts` imports. Two consumer facts
forbid that today:

- [`docs/STRUCTURE.md`](../STRUCTURE.md#consumer-surfaces) requires `route.ts` and `dispatch.ts` to stay
  self-contained, with no new imports. The consumer parity test pins `dispatch.ts` to importing
  exactly `./go-grammar.js`.
- Cockpit reads the module by raw URL, as one file. A new import would not resolve on that side, and
  every dispatch Cockpit renders would break.

## Exit

The exception ends when Cockpit stops reading `dispatch.ts` by raw URL and consumes a published or
pinned package instead ([atelier-cockpit#1056](https://github.com/rickylabs/atelier-cockpit/issues/1056)).
The first change to `dispatch.ts` after that splits it under the cap, drops the self-contained row
from `docs/STRUCTURE.md` and the import pin from the parity test, and marks this record superseded.

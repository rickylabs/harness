# Model routing v1: `harness.config.json`

Each repository owns its model routing. It is written in one strict-JSON file at the repository root,
`harness.config.json`, and nowhere else: not in Harness code, not in an Orchid matrix, not in a
Cockpit table. The standard is [harness#846](https://github.com/rickylabs/harness/issues/846) and its
Amendment 2; this page describes what `@rickylabs/routing` implements of it. Field names and meanings
are the issue's. Where this page and the issue disagree, the issue wins and this page is a bug.

The schema for editors and CI is [`schemas/harness.config.v1.json`](../../../schemas/harness.config.v1.json),
published at the URL a file names in `$schema`. The schema cannot express cross-references; the
validator checks those too.

## The file

| Key | Required | Holds |
| --- | --- | --- |
| `$schema` | no | the schema URL, for editor help. The only string allowed to be a URL |
| `version` | yes | `1`. The only version field in the file (rule 9) |
| `project` | no | `name`, `description` |
| `commands` | no | the repository's own verification commands, name → command string |
| `gates` | no | gate name → command names; every name must exist in `commands` (rule 11) |
| `routing` | yes | the routing policy below |
| `extensions` | no | one object per tool, owned by that tool; each must carry a `version` (rule 13) |

`routing` holds `models`, `roles`, `tasks`, `review`, `subscriptions`, `openrouter` and `override`.
A model names its `family` and exactly one of `id` (an exact wire id) or `latest` (a glob with exactly
one `*`). A role is an ordered chain of model names, where a step may be `{ "model", "when": "on-pace" }`.
A task maps the phases `build`, `review`, `iterate` and `finalReview` to roles, and may list `labels`.
Which subscription serves a model is never written here; it is discovered live (rule 2).

Every string except `$schema` is refused if it is machine-local: a leading `/`, `~` or drive letter, or
any `://` (rule 12). That includes `extensions`. Unknown keys are refused at every depth, and so are
duplicate keys, comments and trailing commas (rule 8). A refusal names a code and a structural path.
It never echoes a value: schema-owned names print by name, and every other key prints as its index.

## Task selection

`selectTask(policy, { explicit, labels })`, rule 10: an explicit task type, from Cockpit or the run,
wins and must be declared. Otherwise the first task, in document order, whose `labels` include one of
the issue's labels is chosen. Otherwise `default` is used. The validator refuses a label that two tasks
claim, so at most one task can match. Titles and bodies are never read.

A dispatch can name its task type in `@harness/dispatch`'s optional `task` field.
`selectDispatchTask(policy, request, labels)` is the dispatch-time check: an undeclared `task` is
refused as `unknown-task`, and a dispatch without one is selected by labels, then `default`. `tier` and
`role` are parsed exactly as before and play no part in this. `task` is not written to the `/swarm`
block, because divybot binds no such key.

## Resolving a dispatch

`resolveDispatch(policy, { task, phase, builderFamily?, rounds?, catalogue, pace? })` is pure. The live
catalogue (`{ id, subscription, available, heavyPriced? }` rows) and each subscription's pace arrive
as data.

- **Fallback (rule 3).** The role's chain is walked in order. A step is skipped when its model is not in
  the catalogue, not served by a listed subscription, or unavailable. Every skip is reported with its
  reason. Rows are tried in `subscriptions` order. With `openrouter.lastResort`, OpenRouter comes
  last, and its heavy-priced rows are refused unless `allowHeavyPriced` is set.
- **Pace.** A subscription's pace is `ahead`, `not-ahead` or `unknown`. A `when: "on-pace"` step is
  skipped only while its serving subscription is `ahead`. `unknown`, or a subscription with no reading,
  counts as not ahead, so a missing pace reading never silently removes a step.
- **Review family (rule 4).** A `review` dispatch needs the family of the builder that actually ran,
  after any fallback. Steps of that family are skipped. When no different family is available, the
  review is refused (`no-different-family-available`), never downgraded.
- **Rounds (rule 5).** An `iterate` round needs at least one completed review and stops at
  `review.maxIterativeRounds`. The result carries the round number, and `escalate` becomes true on the
  round that reaches `review.escalateAtRounds`. A model listed in `review.neverBlockSolelyOn` comes back
  with `mayBlockAlone: false`.

### `latest`

A `latest` glob resolves at dispatch time to the newest matching catalogue id. The rule is the same as
NetScript's reader of the same file, so both pick the same id:

1. The match is anchored, and the `*` capture must be a version: dot- or dash-separated integers.
2. A trailing 8-digit date (`-YYYYMMDD`) is stripped before the version is read, so `4-20250514` is
   version 4 with a snapshot date, not version 4.20250514. That makes `4-6` the newer one.
3. Versions compare numerically (`6.10` beats `6.9`). Only when versions are equal does an undated
   alias beat a dated snapshot, and between two snapshots the newer date wins.

The newest id is chosen before availability is checked. If it is unavailable, the chain moves on to
its next step rather than to an older id.

## Overrides

`applyOverride(policy, { scope, patch, evidence, approved? })` layers a Cockpit override on the
repository's routing for a whole `project` or a single `run` (rule 6). Only `roles`, `tasks` and
`subscriptions` can be patched. The result must still validate. A path listed in `override.locked`
(relative to `routing`, for example `review.firstReview`) is refused, and so is anything under it.
The override always carries the evidence kind the repository names (`worklog`). It applies at once
only when `override.autoApprove` is true or the owner approved it. Otherwise it comes back as
`pending-approval`, with the policy unchanged.

## `harness-config`

`harness-config init` writes the default routing (shipped as
[`defaults/routing.json`](../defaults/routing.json)) into `harness.config.json`. By default it is a dry
run that only says what it would do. `--apply` writes the file.

| The file | `init` |
| --- | --- |
| absent | creates it with `$schema`, `version` and the default `routing` |
| present, no `routing` | adds `routing` and leaves every existing byte before it untouched |
| `routing` equals the default | keeps it |
| `routing` was edited | preserves it; `--force` replaces it |

`harness-config validate` checks the file and exits 0 when it is valid, 1 when it is refused, and
2 on usage errors. Both commands report the legacy draft files `.harness/harness.toml` and
`.harness/routing.json` when present, and never read them. The flags and exit codes are on the
[generated reference page](../../../docs/reference/cli/harness-config.md).

## v1 clarifications

The answers to the questions raised while implementing v1, ratified on harness#846. They are part
of v1.

1. **`finalReview`** walks its role's chain in order, with no family constraint.
2. **Every `review` dispatch**, not only the first, needs a family different from the builder that
   actually ran. A same-family entry is skipped and the next entry is tried. The review is refused only
   when no entry of a different family remains.
3. **Rule 12 applies inside `extensions`.** A committed file never holds machine-local values.
4. **Unknown keys are refused at every depth of the harness-owned sections.** Inside
   `extensions.<tool>`, only `version` is required, and any other key belongs to the tool (rule 13).
5. **Every `routing` section is required**, and `labels`, when present, must be nonempty.
   `harness-config init` writes every required section.
6. **Pace is judged on the subscription that serves the step**, not on every subscription that lists
   the model.
7. **`latest` picks the newest matching id first.** If that id is unavailable, the chain moves to its
   next step, never to an older id.
8. **A subscription that is not listed in `subscriptions` is never used.**

## The golden fixture

[`test-fixtures/netscript-golden.json`](../test-fixtures/netscript-golden.json) is NetScript's root
`harness.config.json`, byte-for-byte, at the commit that merged it. The repository, commit and blob are
recorded in [`test-fixtures/README.md`](../test-fixtures/README.md). The golden test requires three
things: the strict validator accepts the file, the shipped default routing equals its `routing`, and
the resolver walks the chains rickylabs/netscript#2801 §1 ratified for every task and phase it routes.

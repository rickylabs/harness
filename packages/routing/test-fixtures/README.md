# Routing fixtures

`compatibility.json` is a fixed behavioral test document captured before PR #348 made lane identities and tier roles configurable. Model-specific expectations apply only to this fixture. It is test input, never runtime policy; do not synchronize it when editing the shipped config. Notes and unused data were removed. `owner-matrix.json` exercises arbitrary models, families, roles, purposes, routers and triggers.

`netscript-golden.json` is NetScript's root `harness.config.json`, copied byte-for-byte: repository
`rickylabs/netscript`, path `harness.config.json`, merge commit
`d776e5e2f1e8a58f248f7244ffd91c2af1e9dad5` (rickylabs/netscript#2836), blob
`00ba7b2f1babc1635961bf75b1cbe205905fc316`, 3172 bytes. `git hash-object` on the fixture must print
that blob. Never edit it by hand. To move the pin, replace the file with NetScript's file at the new
commit and update this paragraph. The golden test requires the shipped `defaults/routing.json` to
equal its `routing`.

`latest-cases.json` holds the rule 1 `latest` cases: glob, catalogue ids, expected newest. They live
in JSON because test TypeScript may not name a configured model identity; `check:compiled-policy`
refuses one there.

`matrix-table.0985265.json` and `matrix-catalog.0985265.json` were exported from a clean
NetScript checkout at the full `sourceRevision` recorded in each fixture. They pin every
workload/coordinator cell, ordered fallbacks, source catalog capability and transport priority.
The Harness matrix test compares the complete table exactly and retains every source catalog
capability while preferring the newer Harness native Sol/Luna IDs. CI reads these frozen
fixtures only; it does not import NetScript.

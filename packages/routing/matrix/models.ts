/**
 * @deprecated Retired by harness#846: models live only in `harness.config.json` (`routing.models`)
 * and in live discovery. This empty module remains because Orchid's divybot configuration check
 * (`cmd/divybot/matrix_config.go`) requires `packages/routing/matrix/models.ts` to exist in its
 * pinned Harness checkout. Nothing imports it. Remove it when Orchid drops that check.
 */
export {};

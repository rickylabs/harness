/**
 * A synthetic live catalogue built from a policy's own models, so no test writes a model id.
 *
 * An `id` model is served under its exact id. A `latest` model is served twice, at an older and a
 * newer synthetic version of its glob, so the newest-match rule is exercised every time. Each family
 * is served by one subscription.
 */
import type { RoutingPolicy } from "../../domain/model-routing/policy.js";
import type { CatalogueEntry } from "../../domain/model-routing/resolve.js";

/** The synthetic versions a `latest` glob's `*` is filled with, oldest first. */
export const SYNTHETIC_VERSIONS = ["8", "9"] as const;
/** Which subscription serves each family in the synthetic catalogue. */
export const SERVED_BY: Readonly<Record<string, string>> = { google: "antigravity", openai: "codex", anthropic: "anthropic" };

/** Every catalogue id a logical model is served under, oldest first. */
export function catalogueIds(policy: RoutingPolicy, name: string): string[] {
  const model = policy.models[name]!;
  return model.id !== undefined ? [model.id] : SYNTHETIC_VERSIONS.map(version => model.latest!.replace("*", version));
}

/** The id a logical model resolves to when every row is available: its exact id, or the newest. */
export function servedId(policy: RoutingPolicy, name: string): string {
  return catalogueIds(policy, name).at(-1)!;
}

/** One row per catalogue id; every row of a model named in `down` is listed but unavailable. */
export function catalogue(policy: RoutingPolicy, down: readonly string[] = []): CatalogueEntry[] {
  return Object.entries(policy.models).flatMap(([name, model]) =>
    catalogueIds(policy, name).map(id => ({ id, subscription: SERVED_BY[model.family]!, available: !down.includes(name) })));
}

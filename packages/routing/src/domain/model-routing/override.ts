/**
 * The Cockpit override overlay (harness#846 deliverable 6, rule 6).
 *
 * An override is layered on the repository's `routing` for a whole project or a single run. It may
 * change role chains, tasks or the subscription order, and nothing else. It applies at once only
 * when `override.autoApprove` is true or the owner has approved it; otherwise it waits. It always
 * carries the evidence kind the repository names, and it can never touch an `override.locked` path.
 * Locked paths are relative to `routing` (`review.firstReview`). Pure: no I/O.
 */
import type { ConfigProblem } from "../checker.js";
import { OVERRIDE_SCOPES, validateRoutingPolicy, type ChainStep, type RoutingPolicy, type TaskRoute } from "./policy.js";

export const OVERRIDABLE_KEYS = ["roles", "tasks", "subscriptions"] as const;

export interface RoutingOverridePatch {
  readonly roles?: Readonly<Record<string, readonly ChainStep[]>>;
  readonly tasks?: Readonly<Record<string, TaskRoute>>;
  readonly subscriptions?: readonly string[];
}
export interface RoutingOverride {
  readonly scope: string;
  readonly patch: RoutingOverridePatch;
  /** Where the override is recorded; `kind` must equal the policy's `override.evidence`. */
  readonly evidence?: { readonly kind: string; readonly ref: string };
  /** The owner approved this override. Only Cockpit's approval flow sets it. */
  readonly approved?: boolean;
}

export type OverrideRefusalCode =
  | "scope-not-accepted" | "evidence-missing" | "path-not-overridable" | "empty-patch" | "locked-path" | "invalid-result";
export type OverrideResult =
  | { readonly status: "applied"; readonly policy: RoutingPolicy; readonly changed: readonly string[] }
  | { readonly status: "pending-approval"; readonly policy: RoutingPolicy; readonly proposed: RoutingPolicy; readonly changed: readonly string[] }
  | { readonly status: "refused"; readonly code: OverrideRefusalCode; readonly paths?: readonly string[]; readonly problems?: readonly ConfigProblem[] };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The `routing`-relative paths the patch would change, at the granularity `locked` can name. */
function changedPaths(policy: RoutingPolicy, patch: RoutingOverridePatch): string[] {
  const paths: string[] = [];
  for (const [role, chain] of Object.entries(patch.roles ?? {})) {
    if (!same(policy.roles[role], chain)) paths.push(`roles.${role}`);
  }
  for (const [task, route] of Object.entries(patch.tasks ?? {})) {
    const before: Record<string, unknown> = Object.hasOwn(policy.tasks, task) ? { ...policy.tasks[task] } : {};
    const after: Record<string, unknown> = isRecord(route) ? { ...route } : {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (!same(before[key], after[key])) paths.push(`tasks.${task}.${key}`);
    }
  }
  if (patch.subscriptions !== undefined && !same(policy.subscriptions, patch.subscriptions)) paths.push("subscriptions");
  return paths;
}

/** Segment-wise: `review` locks `review.firstReview`, and `tasks.default.build` blocks a change to `tasks.default`. */
function overlaps(path: string, locked: string): boolean {
  const a = path.split("."), b = locked.split(".");
  return a.slice(0, b.length).join(".") === b.slice(0, a.length).join(".");
}

export function applyOverride(policy: RoutingPolicy, override: RoutingOverride): OverrideResult {
  const refuse = (code: OverrideRefusalCode, extra: { paths?: string[]; problems?: readonly ConfigProblem[] } = {}): OverrideResult => ({ status: "refused", code, ...extra });

  if (!(OVERRIDE_SCOPES as readonly string[]).includes(override.scope) || !(policy.override.scopes as readonly string[]).includes(override.scope)) {
    return refuse("scope-not-accepted");
  }
  if (!isRecord(override.patch)) return refuse("path-not-overridable", { paths: [] });
  const foreign = Object.keys(override.patch).filter(key => !(OVERRIDABLE_KEYS as readonly string[]).includes(key));
  if (foreign.length) return refuse("path-not-overridable", { paths: foreign });
  if (override.evidence?.kind !== policy.override.evidence || typeof override.evidence.ref !== "string" || override.evidence.ref.trim() === "") {
    return refuse("evidence-missing");
  }

  const changed = changedPaths(policy, override.patch);
  if (changed.length === 0) return refuse("empty-patch");
  const locked = changed.filter(path => policy.override.locked.some(lock => overlaps(path, lock)));
  if (locked.length) return refuse("locked-path", { paths: locked });

  const { roles, tasks, subscriptions } = override.patch;
  const effective = validateRoutingPolicy({
    ...policy,
    roles: { ...policy.roles, ...(roles ?? {}) },
    tasks: { ...policy.tasks, ...(tasks ?? {}) },
    subscriptions: subscriptions ?? policy.subscriptions,
  });
  if (!effective.ok) return refuse("invalid-result", { problems: effective.problems });

  if (policy.override.autoApprove || override.approved === true) return { status: "applied", policy: effective.policy, changed };
  return { status: "pending-approval", policy, proposed: effective.policy, changed };
}

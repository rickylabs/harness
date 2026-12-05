/**
 * The model-routing resolver (harness#846 deliverable 5, rules 1, 3, 4 and 5).
 *
 * Everything it needs arrives as data: the validated policy, the selected task type and phase, the
 * family of the builder that actually ran, the live model catalogue and the subscriptions' pace.
 * Which subscription serves a model is discovered live; the policy holds only the order (rule 2).
 * Pure: no I/O, and no model id is written here.
 */
import { newestMatch } from "./latest.js";
import { OPENROUTER_SUBSCRIPTION, stepModel, type RoutingPhase, type RoutingPolicy } from "./policy.js";

/** One live catalogue row: a wire id as one subscription serves it now. */
export interface CatalogueEntry {
  readonly id: string;
  readonly subscription: string;
  readonly available: boolean;
  /** OpenRouter's heavy-priced tier; refused unless `openrouter.allowHeavyPriced`. */
  readonly heavyPriced?: boolean;
}
/** One subscription's position against its pace, as Cockpit reports it. */
export type PaceStatus = "ahead" | "not-ahead" | "unknown";
/**
 * Each subscription's pace. Only `ahead` skips an `on-pace` step: `unknown`, and a subscription
 * with no entry, count as not ahead, so a missing pace reading never silently removes a step.
 */
export type PaceState = Readonly<Record<string, PaceStatus>>;
/** Review rounds already completed for this task: non-iterative reviews and iterative rounds. */
export interface RoundHistory { readonly reviews: number; readonly iterations: number }

export interface ModelDispatchRequest {
  readonly task: string;
  readonly phase: RoutingPhase;
  /** The family of the builder that actually ran, after any fallback. Required for `review`. */
  readonly builderFamily?: string;
  readonly rounds?: RoundHistory;
  readonly catalogue: readonly CatalogueEntry[];
  readonly pace?: PaceState;
}

export type SkipReason = "not-in-catalogue" | "not-subscribed" | "unavailable" | "ahead-of-pace" | "same-family";
export interface SkippedStep { readonly index: number; readonly model: string; readonly reason: SkipReason }

/** Rule 5's numbers for a review or iterate dispatch. */
export interface RoundPolicy {
  /** The ordinal of the round this dispatch starts, counting every review round. */
  readonly round: number;
  readonly iterateCap: number;
  readonly iterationsLeft: number;
  readonly escalateAtRounds: number;
  /** True when this round reaches `escalateAtRounds`: notify the owner with wrap-up options. */
  readonly escalate: boolean;
}

export type DispatchRefusalCode =
  | "unknown-task" | "phase-not-routed" | "builder-family-required" | "iterate-before-review"
  | "iterate-cap-reached" | "no-available-model" | "no-different-family-available";

export type DispatchResolution =
  | {
    readonly ok: true;
    readonly task: string;
    readonly phase: RoutingPhase;
    readonly role: string;
    readonly model: string;
    readonly modelId: string;
    readonly family: string;
    readonly subscription: string;
    readonly skipped: readonly SkippedStep[];
    /** False when the model is in `review.neverBlockSolelyOn`: its finding alone never blocks. */
    readonly mayBlockAlone: boolean;
    readonly rounds?: RoundPolicy;
  }
  | {
    readonly ok: false;
    readonly code: DispatchRefusalCode;
    readonly task: string;
    readonly phase: RoutingPhase;
    readonly role?: string;
    readonly skipped: readonly SkippedStep[];
    readonly rounds?: RoundPolicy;
  };

type Served = { readonly ok: true; readonly id: string; readonly subscription: string } | { readonly ok: false; readonly reason: SkipReason };

/** The wire id a logical model resolves to now, and the subscription that serves it. */
export function serveModel(policy: RoutingPolicy, model: string, catalogue: readonly CatalogueEntry[]): Served {
  const entry = policy.models[model]!;
  const id = entry.id ?? newestMatch(entry.latest!, new Set(catalogue.map(row => row.id)));
  const rows = catalogue.filter(row => row.id === id);
  if (id === null || rows.length === 0) return { ok: false, reason: "not-in-catalogue" };
  const rank = (subscription: string) => policy.openrouter.lastResort && subscription === OPENROUTER_SUBSCRIPTION
    ? Number.MAX_SAFE_INTEGER : policy.subscriptions.indexOf(subscription);
  const subscribed = rows
    .filter(row => policy.subscriptions.includes(row.subscription))
    .filter(row => !(row.subscription === OPENROUTER_SUBSCRIPTION && row.heavyPriced === true && !policy.openrouter.allowHeavyPriced))
    .sort((a, b) => rank(a.subscription) - rank(b.subscription));
  if (subscribed.length === 0) return { ok: false, reason: "not-subscribed" };
  const served = subscribed.find(row => row.available);
  return served ? { ok: true, id: served.id, subscription: served.subscription } : { ok: false, reason: "unavailable" };
}

export function resolveDispatch(policy: RoutingPolicy, request: ModelDispatchRequest): DispatchResolution {
  const { task, phase } = request;
  const refuse = (code: DispatchRefusalCode, extra: { role?: string; skipped?: SkippedStep[]; rounds?: RoundPolicy } = {}): DispatchResolution =>
    ({ ok: false, code, task, phase, skipped: extra.skipped ?? [], ...(extra.role === undefined ? {} : { role: extra.role }), ...(extra.rounds ? { rounds: extra.rounds } : {}) });

  if (!Object.hasOwn(policy.tasks, task)) return refuse("unknown-task");
  const role = policy.tasks[task]![phase];
  if (role === undefined) return refuse("phase-not-routed");

  // Rule 5: an iterate round follows a non-iterative review, and stops at the cap.
  let rounds: RoundPolicy | undefined;
  if (phase === "review" || phase === "iterate") {
    const history = request.rounds ?? { reviews: 0, iterations: 0 };
    const round = history.reviews + history.iterations + 1;
    const { maxIterativeRounds, escalateAtRounds } = policy.review;
    rounds = {
      round, iterateCap: maxIterativeRounds, iterationsLeft: Math.max(0, maxIterativeRounds - history.iterations),
      escalateAtRounds, escalate: round >= escalateAtRounds,
    };
    if (phase === "iterate" && history.reviews < 1) return refuse("iterate-before-review", { role, rounds });
    if (phase === "iterate" && history.iterations >= maxIterativeRounds) return refuse("iterate-cap-reached", { role, rounds });
  }
  // Rule 4: a review needs the family of the builder that actually ran.
  if (phase === "review" && (typeof request.builderFamily !== "string" || request.builderFamily === "")) {
    return refuse("builder-family-required", { role, ...(rounds ? { rounds } : {}) });
  }

  // Rule 3: walk the chain in order; skip what is unavailable or ahead of its pace.
  const skipped: SkippedStep[] = [];
  const chain = policy.roles[role]!;
  for (const [index, step] of chain.entries()) {
    const model = stepModel(step);
    const family = policy.models[model]!.family;
    if (phase === "review" && family === request.builderFamily) { skipped.push({ index, model, reason: "same-family" }); continue; }
    const served = serveModel(policy, model, request.catalogue);
    if (!served.ok) { skipped.push({ index, model, reason: served.reason }); continue; }
    if (typeof step !== "string" && step.when === "on-pace" && request.pace?.[served.subscription] === "ahead") {
      skipped.push({ index, model, reason: "ahead-of-pace" });
      continue;
    }
    return {
      ok: true, task, phase, role, model, modelId: served.id, family, subscription: served.subscription, skipped,
      mayBlockAlone: !policy.review.neverBlockSolelyOn.includes(model), ...(rounds ? { rounds } : {}),
    };
  }
  // Rule 4: never downgraded to a same-family review.
  return refuse(phase === "review" ? "no-different-family-available" : "no-available-model", { role, skipped, ...(rounds ? { rounds } : {}) });
}

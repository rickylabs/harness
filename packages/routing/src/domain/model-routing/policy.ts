/**
 * The `routing` section of `harness.config.json`: the model-routing v1 policy (harness#846 §2,
 * moved under `routing` by Amendment 2) and its strict validator (rules 8 and 10).
 *
 * Pure: imports only the shared checker. What it accepts is cloned and deep-frozen.
 */
import { Checker, NotPlain, deepFreeze, isObject, member, plainClone, type ConfigProblem } from "../checker.js";
import { isLatestGlob } from "./latest.js";

export const ROUTING_PHASES = ["build", "review", "iterate", "finalReview"] as const;
export const OVERRIDE_SCOPES = ["project", "run"] as const;
export const STEP_CONDITIONS = ["on-pace"] as const;
export const FIRST_REVIEW_RULES = ["opposite-family"] as const;
export const OVERRIDE_EVIDENCE_KINDS = ["worklog"] as const;
export const ROUTING_KEYS = ["models", "roles", "tasks", "review", "subscriptions", "openrouter", "override"] as const;
/** The subscription `openrouter` settings apply to. */
export const OPENROUTER_SUBSCRIPTION = "openrouter";

export type RoutingPhase = (typeof ROUTING_PHASES)[number];
export type OverrideScope = (typeof OVERRIDE_SCOPES)[number];
export type StepCondition = (typeof STEP_CONDITIONS)[number];

/** Exactly one of `id` (an exact catalogue id) or `latest` (a one-`*` glob resolved at dispatch). */
export type ModelEntry =
  | { readonly family: string; readonly id: string; readonly latest?: never }
  | { readonly family: string; readonly latest: string; readonly id?: never };
export type ChainStep = string | { readonly model: string; readonly when?: StepCondition };
export type TaskRoute = { readonly [P in RoutingPhase]?: string } & { readonly labels?: readonly string[] };

export interface RoutingPolicy {
  readonly models: Readonly<Record<string, ModelEntry>>;
  readonly roles: Readonly<Record<string, readonly ChainStep[]>>;
  readonly tasks: Readonly<Record<string, TaskRoute>>;
  readonly review: {
    readonly firstReview: (typeof FIRST_REVIEW_RULES)[number];
    readonly iterativeRole: string;
    readonly maxIterativeRounds: number;
    readonly escalateAtRounds: number;
    readonly neverBlockSolelyOn: readonly string[];
  };
  readonly subscriptions: readonly string[];
  readonly openrouter: { readonly lastResort: boolean; readonly allowHeavyPriced: boolean };
  readonly override: {
    readonly scopes: readonly OverrideScope[];
    readonly autoApprove: boolean;
    readonly evidence: (typeof OVERRIDE_EVIDENCE_KINDS)[number];
    readonly locked: readonly string[];
  };
}

export type RoutingOutcome =
  | { readonly ok: true; readonly policy: RoutingPolicy }
  | { readonly ok: false; readonly problems: readonly ConfigProblem[] };

/** Check a `routing` value into `c`, with every path under `base` (`routing` in the file). */
export function checkRouting(c: Checker, value: unknown, base = "routing"): void {
  const root = c.shape(value, base, ROUTING_KEYS);
  if (!root) return;
  const at = (key: string) => `${base}.${key}`;

  const models = new Set<string>();
  if ("models" in root) {
    for (const [name, entry, path] of c.map(root.models, at("models"))) {
      models.add(name);
      const model = c.shape(entry, path, ["family"], ["id", "latest"]);
      if (!model) continue;
      if ("family" in model) c.string(model.family, `${path}.family`);
      const hasId = "id" in model, hasLatest = "latest" in model;
      if (hasId === hasLatest) c.add("id-latest-exclusive", path);
      if (hasId) c.string(model.id, `${path}.id`);
      if (hasLatest && c.string(model.latest, `${path}.latest`) && !isLatestGlob(model.latest)) c.add("unsupported-value", `${path}.latest`);
    }
  }
  const modelRef = (ref: unknown, path: string) => { if (c.string(ref, path) && !models.has(ref)) c.add("unknown-model", path); };

  const roles = new Set<string>();
  if ("roles" in root) {
    for (const [name, chain, path] of c.map(root.roles, at("roles"))) {
      roles.add(name);
      if (!Array.isArray(chain)) { c.add("wrong-type", path); continue; }
      if (chain.length === 0) c.add("empty", path);
      chain.forEach((step, index) => {
        const stepPath = `${path}[${index}]`;
        if (typeof step === "string") return modelRef(step, stepPath);
        const object = c.shape(step, stepPath, ["model"], ["when"]);
        if (!object) return;
        if ("model" in object) modelRef(object.model, `${stepPath}.model`);
        if ("when" in object && !member(STEP_CONDITIONS, object.when)) c.add("unsupported-value", `${stepPath}.when`);
      });
    }
  }
  const roleRef = (ref: unknown, path: string) => { if (c.string(ref, path) && !roles.has(ref)) c.add("unknown-role", path); };

  let iterativeRole: unknown;
  if ("review" in root) {
    const path = at("review");
    const review = c.shape(root.review, path, ["firstReview", "iterativeRole", "maxIterativeRounds", "escalateAtRounds", "neverBlockSolelyOn"]);
    if (review) {
      if ("firstReview" in review && !member(FIRST_REVIEW_RULES, review.firstReview)) c.add("unsupported-value", `${path}.firstReview`);
      if ("iterativeRole" in review) { roleRef(review.iterativeRole, `${path}.iterativeRole`); iterativeRole = review.iterativeRole; }
      if ("maxIterativeRounds" in review) c.positiveInteger(review.maxIterativeRounds, `${path}.maxIterativeRounds`);
      if ("escalateAtRounds" in review) c.positiveInteger(review.escalateAtRounds, `${path}.escalateAtRounds`);
      if ("neverBlockSolelyOn" in review) {
        for (const [name, itemPath] of c.strings(review.neverBlockSolelyOn, `${path}.neverBlockSolelyOn`)) if (!models.has(name)) c.add("unknown-model", itemPath);
      }
    }
  }

  if ("tasks" in root) {
    const tasksPath = at("tasks");
    const tasks = c.map(root.tasks, tasksPath);
    if (isObject(root.tasks) && !Object.hasOwn(root.tasks, "default")) c.add("missing-default-task", `${tasksPath}.default`);
    const labelOwner = new Map<string, string>();
    for (const [name, task, path] of tasks) {
      const taskPath = name === "default" ? `${tasksPath}.default` : path;
      const phases = c.shape(task, taskPath, [], [...ROUTING_PHASES, "labels"]);
      if (!phases) continue;
      if (!ROUTING_PHASES.some(phase => phase in phases)) c.add("empty", taskPath);
      for (const phase of ROUTING_PHASES) {
        if (!(phase in phases)) continue;
        const phasePath = `${taskPath}.${phase}`;
        roleRef(phases[phase], phasePath);
        if (phase === "iterate" && typeof phases.iterate === "string" && roles.has(phases.iterate) &&
            typeof iterativeRole === "string" && phases.iterate !== iterativeRole) c.add("iterate-role-mismatch", phasePath);
      }
      // Rule 10: a label selects at most one task type.
      if ("labels" in phases) {
        for (const [label, labelPath] of c.strings(phases.labels, `${taskPath}.labels`, true)) {
          if (labelOwner.has(label) && labelOwner.get(label) !== name) c.add("overlapping-label", labelPath);
          else labelOwner.set(label, name);
        }
      }
    }
  }

  if ("subscriptions" in root) c.strings(root.subscriptions, at("subscriptions"), true);

  if ("openrouter" in root) {
    const path = at("openrouter");
    const openrouter = c.shape(root.openrouter, path, ["lastResort", "allowHeavyPriced"]);
    if (openrouter) {
      if ("lastResort" in openrouter) c.boolean(openrouter.lastResort, `${path}.lastResort`);
      if ("allowHeavyPriced" in openrouter) c.boolean(openrouter.allowHeavyPriced, `${path}.allowHeavyPriced`);
    }
  }

  if ("override" in root) {
    const path = at("override");
    const override = c.shape(root.override, path, ["scopes", "autoApprove", "evidence", "locked"]);
    if (override) {
      if ("scopes" in override) {
        if (!Array.isArray(override.scopes)) c.add("wrong-type", `${path}.scopes`);
        else {
          const seen = new Set<unknown>();
          override.scopes.forEach((scope: unknown, index: number) => {
            const scopePath = `${path}.scopes[${index}]`;
            if (!member(OVERRIDE_SCOPES, scope)) c.add("unknown-override-scope", scopePath);
            else if (seen.has(scope)) c.add("duplicate", scopePath);
            seen.add(scope);
          });
        }
      }
      if ("autoApprove" in override) c.boolean(override.autoApprove, `${path}.autoApprove`);
      if ("evidence" in override && !member(OVERRIDE_EVIDENCE_KINDS, override.evidence)) c.add("unsupported-value", `${path}.evidence`);
      if ("locked" in override) c.strings(override.locked, `${path}.locked`);
    }
  }
}

/**
 * Validate a `routing` value on its own (the override overlay revalidates its result this way).
 * Paths stay rooted at `routing`, as in the file.
 */
export function validateRoutingPolicy(value: unknown): RoutingOutcome {
  const cloned = plainClone(value, "routing");
  if (cloned instanceof NotPlain) return { ok: false, problems: [{ code: "not-plain-data", path: cloned.path }] };
  const c = new Checker();
  checkRouting(c, cloned);
  return c.problems.length ? { ok: false, problems: c.problems } : { ok: true, policy: deepFreeze(cloned as unknown as RoutingPolicy) };
}

/** The family a logical model is bound to, or null when the policy does not declare it. */
export function familyOfModel(policy: RoutingPolicy, model: string): string | null {
  return Object.hasOwn(policy.models, model) ? policy.models[model]!.family : null;
}
/** The logical model a chain step names. */
export const stepModel = (step: ChainStep): string => (typeof step === "string" ? step : step.model);

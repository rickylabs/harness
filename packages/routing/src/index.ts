/** Explicit document loading, immutable routing queries, admission and observation. */
export const PACKAGE_NAME = "@rickylabs/routing" as const;
export type PackageName = typeof PACKAGE_NAME;

export * from "./schema.js";
export * from "./document.js";
export * from "./fleet.js";
export * from "./fleet-evaluator.js";
export * from "./load.js";
export * from "./configuration.js";

export { SEAMS, checkEvaluator, familyOfRun } from "./family.js";
export type { AssignmentSide, EvaluatorAssignment, EvaluatorVerdict, RunIdentity, Seam } from "./family.js";

export {
  checkPolicy,
  laneChain,
  resolveEffort,
  resolveFallback,
  resolveRoute,
  resolveTierRole,
  selfCertifies,
  tierPlan,
  toDispatch,
  unreviewedSteps,
} from "./resolve.js";
export type {
  EffortResolution,
  FallbackOutcome,
  FallbackRefusal,
  FallbackRequest,
  PolicyProblem,
  RouteResolution,
  RoutedDispatch,
  TierPlan,
} from "./resolve.js";

export {
  ADMISSION_REFUSALS,
  admitDispatch,
  describeAdmission,
  laneModels,
  relayProfiles,
  routableModels,
  routedModels,
  transportsFor,
} from "./admit.js";
export type { Admission, AdmissionContext, AdmissionProblem, AdmissionRefusal } from "./admit.js";

export {
  AVAILABILITIES,
  DEFAULT_FRESHNESS,
  FALLBACK_METADATA_MARKER,
  PROBE_REFUSALS,
  SOURCES,
  availabilityOf,
  checkObservation,
  describeAvailability,
  describeProbeProblem,
  describeProbeRefusal,
  describeVerdict,
  fallbackMetadataModels,
  isFresh,
  mayDispatch,
  readsFallbackMetadata,
} from "./probe.js";
export type {
  Availability,
  AvailabilityRequest,
  Observation,
  ProbeProblem,
  ProbeRefusal,
  Source,
  Verdict,
} from "./probe.js";

export * from "./catalog.js";

export * from "./discovery.js";

// harness.config.json and the model-routing v1 `routing` section (harness#846, Amendment 2).
export {
  CONFIG_KEYS, HARNESS_CONFIG_FILE, HARNESS_CONFIG_SCHEMA_URL, HARNESS_CONFIG_VERSION, LEGACY_CONFIG_FILES,
  describeConfigRefusal, isMachineLocal, parseHarnessConfig, validateHarnessConfig,
} from "./domain/harness-config/config.js";
export type { ConfigOutcome, ConfigRefusal, HarnessConfig } from "./domain/harness-config/config.js";
export type { ConfigProblem, ConfigProblemCode } from "./domain/checker.js";
export {
  FIRST_REVIEW_RULES, OPENROUTER_SUBSCRIPTION, OVERRIDE_EVIDENCE_KINDS, OVERRIDE_SCOPES, ROUTING_KEYS, ROUTING_PHASES,
  STEP_CONDITIONS, familyOfModel, stepModel, validateRoutingPolicy,
} from "./domain/model-routing/policy.js";
export type {
  ChainStep, ModelEntry, OverrideScope, RoutingOutcome, RoutingPhase, RoutingPolicy, StepCondition, TaskRoute,
} from "./domain/model-routing/policy.js";
export { compareCatalogueVersions, globCapture, isLatestGlob, newestMatch, versionOf } from "./domain/model-routing/latest.js";
export type { CatalogueVersion } from "./domain/model-routing/latest.js";
export { selectDispatchTask, selectTask } from "./domain/model-routing/select-task.js";
export type { DispatchTaskRequest, TaskSelection, TaskSelectionRequest } from "./domain/model-routing/select-task.js";
export { resolveDispatch, serveModel } from "./domain/model-routing/resolve.js";
export type {
  CatalogueEntry, DispatchRefusalCode, DispatchResolution, ModelDispatchRequest, PaceState, PaceStatus, RoundHistory, RoundPolicy,
  SkipReason, SkippedStep,
} from "./domain/model-routing/resolve.js";
export { OVERRIDABLE_KEYS, applyOverride } from "./domain/model-routing/override.js";
export type { OverrideRefusalCode, OverrideResult, RoutingOverride, RoutingOverridePatch } from "./domain/model-routing/override.js";
export { applyConfigInit, newConfigText, planConfigInit, validateConfig } from "./application/harness-config.js";
export type { InitAction, InitOutcome, InitPlan, InitReason, ValidateOutcome } from "./application/harness-config.js";
export type { RepositoryFiles } from "./ports/repository-files.js";
export { nodeRepositoryFiles } from "./adapters/node-repository-files.js";
export { DEFAULT_ROUTING_URL, readDefaultRoutingText } from "./adapters/default-routing.js";

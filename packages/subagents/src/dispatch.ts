/**
 * `DispatchRequest` — the one dispatch payload, and its `/swarm` wire format.
 *
 * #36 is explicit that there must be exactly one of these: today it serialises to a `/swarm`
 * block that divybot executes, tomorrow the same struct goes straight to an E3 provider. No
 * second grammar. So this module owns the shape and both the reader and the writer of it.
 *
 * ## One grammar, and it is not ours
 *
 * The `/swarm` grammar is defined by whatever divybot's `parseOverrides` does — `cmd/divybot/
 * overrides.go` in `rickylabs/orchid`. A second, stricter reader here would not make dispatches
 * safer; it would only make this package *wrong about them*, because divybot is what actually
 * launches. So `parseSwarm` reimplements that function's algorithm exactly, quirk for quirk, and
 * reports what will execute rather than what a tidier grammar would have meant. Where the real
 * grammar does something surprising, this module raises a `SwarmWarning` instead of quietly
 * disagreeing. `dispatch.conformance.test.ts` pins each quirk to the Go line that causes it.
 *
 * The quirks that matter, all of them load-bearing:
 *
 * - **Blank lines do not end the key block.** They are skipped. A key-shaped line *after* prose
 *   separation is still consumed as a key, and a later key overwrites an earlier one. This is the
 *   injection: a prompt whose first line reads `model: something-else` silently replaces the model
 *   the coordinator selected. `renderSwarm` therefore never emits a prompt whose first line could
 *   be read as a key — see `PROMPT_GUARD`.
 * - **A code fence truncates everything.** Any line starting with ``` ends the scan, keys and
 *   prompt alike. A brief containing a fenced diff loses the diff and everything after it.
 * - **Unknown keys are consumed, not passed through.** A prose line like `note: check the parser`
 *   vanishes from the brief entirely.
 * - **An unknown harness launches Claude.** `buildAgentCmd` has a `default:` case. `harness: gemini`
 *   does not fail; it starts a Claude run wearing the wrong name.
 * - **An unparseable `timeout:` is discarded in silence,** leaving the run on the default deadline.
 * - **`max-tokens` is a string.** `500k` is legal and is interpolated verbatim into the goal.
 *
 * ## What this module deliberately does not do
 *
 * It does not choose models. The routing matrix is the single source of truth for which model and
 * effort a lane gets, and duplicating any part of it here would create a second answer to a
 * question that must only have one. This module validates that a choice *was made* and refuses a
 * request that leaves it implicit — see `validateDispatch`.
 *
 * ## The authorship rule is a security property
 *
 * A `/swarm` block is only honoured in an inbox issue body, or in a comment **by the bot login**
 * on an open target-repo issue. Comments by anyone else are ignored. `parseSwarm` cannot enforce
 * that — it never sees an author — so callers must check authorship themselves *before* parsing.
 * Parsing attacker-controlled text and acting on the result is the whole vulnerability.
 */

import {
  forbiddenCharactersIn,
  goIsFence,
  goKeyValue,
  goSplitLines,
  goTrimSpace,
} from "./go-grammar.js";

/**
 * The execution seams a run can be dispatched to.
 *
 * These are exactly the cases in divybot's `buildAgentCmd`. The `-run` variants are the
 * non-interactive forms, which are supervised by PR path and deadline only.
 */
export const HARNESSES = [
  "claude",
  "codex",
  "codex-run",
  "opencode",
  "opencode-run",
  "agy",
] as const;
export type Harness = (typeof HARNESSES)[number];

/**
 * What launches when the `harness:` key is absent or unrecognised.
 *
 * Not a convention we chose — it is `buildAgentCmd`'s `default:` branch. Anything this package
 * calls a default has to be the one the executor actually applies, or the record and the run
 * disagree and only the run is real.
 */
export const DEFAULT_HARNESS: Harness = "claude";

/** OpenCode provider prefixes, which select where an OpenCode run actually executes. */
export const ROUTERS = ["n5air", "n5air-rocm", "openai", "openrouter"] as const;
/** Provider IDs are configured/discovered by the caller, not enumerated by the wire protocol. */
export type Router = string;

/**
 * A dispatch, fully specified — what a coordinator *intends* to launch.
 *
 * `model` and `effort` are optional in the *type* because the wire format allows their absence
 * and a reader must be able to represent what it read. They are not optional in practice:
 * `validateDispatch` rejects a request that omits either.
 */
export interface DispatchRequest {
  /**
   * The source repository the agent works in, as `owner/name`.
   *
   * Without it the executor picks the work repository from the inbox issue's target label alone,
   * so a binding filed in one inbox for another repository's issue runs in the wrong clone.
   * Absent keeps that label-chosen target. See `isRepository`.
   */
  readonly repo?: string;
  readonly harness: Harness;
  /** Orchid matrix workload tier, when this request names a resolved workload route. */
  readonly tier?: string;
  /** Orchid matrix role, in its canonical underscore spelling. */
  readonly role?: string;
  /**
   * The task type this dispatch runs, by name from the repository's `routing.tasks` (harness#846,
   * `harness.config.json`). Optional and additive: absent means the task is selected by the issue's
   * labels, then `default`. Whether the name is declared is checked against the repository policy at
   * dispatch time by `@rickylabs/routing`'s `selectDispatchTask`; this module checks only its shape.
   *
   * It is not written to the `/swarm` block: divybot binds no `task` key, so it would be dropped
   * as an unknown key. The task decides the route Harness resolves into `model` and `effort`.
   */
  readonly task?: string;
  readonly model?: string;
  readonly effort?: string;
  /**
   * Token budget, as a string.
   *
   * A string rather than a number because the executor treats it as one: `max-tokens: 500k` is
   * interpolated verbatim into the agent's goal preamble. Parsing it to a number here would mean
   * either rejecting a legal budget or re-rendering it into something the operator did not write.
   */
  readonly maxTokens?: string;
  readonly profile?: string;
  /** Go duration string; also the teardown deadline that closes the inbox issue. */
  readonly timeout?: string;
  readonly router?: Router;
  /** Free-text operator prompt, everything after the key block. */
  readonly prompt: string;
}

/** Field order on the wire. Fixed, so that two equal requests serialise identically. */
const FIELD_ORDER = [
  ["harness", (r: DispatchRequest) => r.harness],
  ["tier", (r: DispatchRequest) => r.tier],
  ["role", (r: DispatchRequest) => r.role],
  ["model", (r: DispatchRequest) => r.model],
  ["effort", (r: DispatchRequest) => r.effort],
  ["max-tokens", (r: DispatchRequest) => r.maxTokens],
  ["profile", (r: DispatchRequest) => r.profile],
  ["timeout", (r: DispatchRequest) => r.timeout],
  ["router", (r: DispatchRequest) => r.router],
  // Last, so every block without a source repository renders byte-identical to before it existed.
  ["repo", (r: DispatchRequest) => r.repo],
] as const;

/**
 * The line that separates the key block from the prompt when the prompt would otherwise be read
 * as more keys.
 *
 * There is no invisible terminator available: in `parseOverrides` every line that is not a key is
 * appended to the prompt, and the only line that ends the scan entirely is a code fence. So the
 * separator has to be a visible line that cannot itself parse as a key — it must not start with a
 * lowercase letter, and must not start with a fence. The agent sees it at the top of its brief,
 * which is the correct trade: a slightly noisier brief beats a silently substituted model.
 */
export const PROMPT_GUARD = "--- prompt ---";

// The line grammar itself lives in `./go-grammar.js`. It used to live here as a JavaScript regex
// literal copied from Go and described as "deliberately identical to `swarmKV`" — which it was,
// character for character, and which is exactly why it behaved differently. Two engines, one
// pattern, three characters where `.` means different things. See that module.

/** Raised by `renderSwarm` for a request the wire format cannot carry without corrupting it. */
export class DispatchEncodingError extends Error {}

/**
 * Serialise a request to the `/swarm` block divybot accepts.
 *
 * Throws rather than emitting a block the executor would read differently from how it was meant.
 * Every such case is also reported by `validateDispatch`, so a caller can ask before committing;
 * the throw is the backstop for callers that do not.
 */
export function renderSwarm(request: DispatchRequest): string {
  const problems = encodingProblems(request);
  if (problems.length > 0) {
    throw new DispatchEncodingError(`cannot encode dispatch: ${problems.join("; ")}`);
  }

  const lines = ["/swarm"];
  for (const [key, read] of FIELD_ORDER) {
    const value = read(request);
    if (value !== undefined && value !== "") lines.push(`${key}: ${value}`);
  }

  const prompt = goTrimSpace(request.prompt);
  if (prompt === "") return `${lines.join("\n")}\n`;

  // A prompt whose first line parses as a key would be absorbed into the key block — silently
  // overriding a field, or silently disappearing if the key is one divybot ignores. Guard it.
  //
  // The predicate has to be Orchid's own, not a JavaScript approximation of it. `model: a\rpayload`
  // is a key line to Go and prose to a JavaScript regex, and that gap is precisely how a prompt got
  // past this guard and replaced the matrix-selected model at launch.
  const firstLine = goTrimSpace(goSplitLines(prompt)[0] ?? "");
  // An empty `repo:` heading is not a key to Orchid, but `parseSwarm` counts it as a repo
  // declaration, so it would clear the request's repo. Guard it like a key line.
  const keyShaped = goKeyValue(firstLine) !== null || EMPTY_REPO_LINE.test(firstLine); // guard:empty-repo-prompt
  const guarded = keyShaped ? `${PROMPT_GUARD}\n${prompt}` : prompt;

  return `${lines.join("\n")}\n\n${guarded}\n`;
}

const HARNESS_SET: ReadonlySet<string> = new Set(HARNESSES);

/** Keys that are spellings of another key. Both map to the same field in `Overrides`. */
const ALIASES: Readonly<Record<string, string>> = { agent: "harness", provider: "router" };

/** Keys divybot binds. Anything else is consumed and dropped. */
const KNOWN_KEYS: ReadonlySet<string> = new Set([
  "repo",
  "harness",
  "agent",
  "tier",
  "role",
  "model",
  "router",
  "provider",
  "effort",
  "max-tokens",
  "profile",
  "timeout",
]);

/** Something about a block that will not execute the way it reads. Never fatal, never silent. */
export interface SwarmWarning {
  readonly kind:
    | "unknown-harness"
    | "invalid-repo"
    | "unknown-router"
    | "duplicate-key"
    | "absorbed-prompt-line"
    | "unknown-key"
    | "discarded-timeout"
    | "truncated-by-fence"
    | "missing-harness";
  readonly detail: string;
}

/**
 * Exactly the fields divybot's `Overrides` struct will hold, as strings, after parsing.
 *
 * Empty string means absent, matching Go's zero value, because that is the distinction the
 * executor actually makes: `if o.Model != ""`. `timeoutNs` is `0` for both "not given" and
 * "given but unparseable", which is also what the executor sees — the warning is where the
 * difference is recorded.
 */
export interface SwarmOverrides {
  readonly repo: string;
  readonly harness: string;
  readonly tier: string;
  readonly role: string;
  readonly model: string;
  readonly router: string;
  readonly effort: string;
  readonly maxTokens: string;
  readonly profile: string;
  readonly prompt: string;
  readonly timeoutNs: number;
}

/** What a `/swarm` block will actually do, plus every way it will surprise the person who wrote it. */
export interface ParsedSwarm {
  /** The executor's own state after parsing. Verbatim, including values we would not have written. */
  readonly overrides: SwarmOverrides;
  /** The harness that will really launch. Unrecognised names launch `DEFAULT_HARNESS`. */
  readonly executes: Harness;
  /** Whether a code fence cut the block short. What survives above it is all the agent will see. */
  readonly truncated: boolean;
  readonly warnings: readonly SwarmWarning[];
}

/** Go's `time.ParseDuration`, in nanoseconds. `null` for anything Go would reject. */
export function parseGoDuration(text: string): number | null {
  const scales: Readonly<Record<string, number>> = {
    ns: 1,
    us: 1e3,
    "µs": 1e3, // micro sign
    "μs": 1e3, // greek small letter mu
    ms: 1e6,
    s: 1e9,
    m: 6e10,
    h: 3.6e12,
  };

  let rest = text;
  let sign = 1;
  if (rest.startsWith("-")) {
    sign = -1;
    rest = rest.slice(1);
  } else if (rest.startsWith("+")) {
    rest = rest.slice(1);
  }

  // Go accepts a bare "0" with no unit, and nothing else without one.
  if (rest === "0") return 0;
  if (rest === "") return null;

  let total = 0;
  while (rest !== "") {
    const digits = /^\d*(?:\.\d*)?/.exec(rest)?.[0] ?? "";
    if (digits === "" || digits === ".") return null;
    rest = rest.slice(digits.length);
    const unit = /^[^\d.]+/.exec(rest)?.[0];
    if (unit === undefined) return null;
    const scale = scales[unit];
    if (scale === undefined) return null;
    rest = rest.slice(unit.length);
    total += Number.parseFloat(digits) * scale;
  }
  return sign * total;
}

/**
 * The longest delay `setTimeout` actually honours.
 *
 * Past `2^31 - 1` milliseconds Node wraps the delay to `1` and fires on the next tick, which turns
 * "stop this run in a month" into "stop this run immediately". Clamping is the lesser wrong of the
 * two, and a provider that clamps should say so out loud on any request that hits it.
 */
export const TIMER_CEILING_MS = 2_147_483_647;

/**
 * A request's deadline, in milliseconds a provider can arm a timer with.
 *
 * `parseGoDuration` returns **nanoseconds** — it exists to reproduce Go's `time.ParseDuration` for
 * the executor's own `timeoutNs` field. Handing its result to `setTimeout` is a units bug that reads
 * as correct code and fails in the most expensive direction available: a `30m` deadline becomes
 * `1.8e12`, overflows the timer, fires on the next tick, and every bounded run is stopped the moment
 * it starts, while the dispatch reports `accepted`.
 *
 * It was written once, in `provider-claude`, with a comment saying the conversion lived in a named
 * function "so that the next caller has one to reach for instead of the raw parser". `#55` was the
 * next caller. A conversion every provider needs, next to the parser whose units cause the bug, is
 * the shape that keeps the second provider from reintroducing the first one's fix.
 *
 * `null` means the request names no honourable deadline — absent, unparseable, or non-positive.
 */
export function timeoutMs(request: DispatchRequest): number | null {
  const timeout = request.timeout;
  if (timeout === undefined || timeout === "") return null;
  const ns = parseGoDuration(timeout);
  if (ns === null || ns <= 0) return null;
  return Math.min(Math.ceil(ns / 1e6), TIMER_CEILING_MS);
}

/**
 * Parse a `/swarm` block out of an issue or comment body.
 *
 * Returns `null` when the text contains no `/swarm` line, which is the common case and is not an
 * error. Otherwise it always returns a result, because the executor always produces one: there is
 * no malformed `/swarm` block that divybot refuses, only blocks that launch something other than
 * what they appear to say. Refusing to parse here would describe a world that does not exist.
 * Every such divergence is a `SwarmWarning`.
 *
 * Callers must have verified authorship before calling. See the module comment.
 */
export function parseSwarm(body: string): ParsedSwarm | null {
  // No CRLF normalisation. Orchid splits on `\n` alone, so a `\r` stays inside the line it landed
  // in and reaches the value or the prompt; a reader that quietly strips it reports a run that is
  // not the one that will happen.
  const lines = goSplitLines(body);
  const start = lines.findIndex((line) => goTrimSpace(line) === "/swarm");
  if (start === -1) return null;

  const warnings: SwarmWarning[] = [];
  const bound = new Map<string, string>();
  const seen = new Set<string>();
  const promptLines: string[] = [];

  let inKeys = true;
  let sawBlank = false;
  let truncated = false;
  // Every `repo` declaration in key position, counted from the raw line. The shared grammar cuts a
  // value at `#` and does not match an empty value at all, so neither can be judged from `bound`.
  let repoDeclarations = 0;
  let repoDuplicateWarned = false;
  const repoProblems: string[] = [];

  for (let i = start + 1; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    const trimmed = goTrimSpace(raw);

    if (goIsFence(trimmed)) {
      // Everything from here on is dropped by the executor — keys, prompt, all of it. A fence with
      // nothing after it is the documented ```/swarm``` wrapper closing, and loses nothing.
      const dropped = lines.slice(i + 1).filter((line) => goTrimSpace(line) !== "").length;
      if (dropped > 0) {
        warnings.push({
          kind: "truncated-by-fence",
          detail:
            `a code fence on line ${i + 1} ends the block; ${dropped} further non-empty line(s) ` +
            "will not reach the agent",
        });
      }
      truncated = true;
      break;
    }

    if (inKeys) {
      if (trimmed === "") {
        // Blank lines are skipped, not terminators. This is what makes absorption possible.
        sawBlank = true;
        continue;
      }
      // `_` normalisation and the cut at the first `#` anywhere in the value both happen inside
      // `goKeyValue`, because they are steps of the same Go function and splitting them across two
      // modules is how the two halves drift apart.
      const pair = goKeyValue(trimmed);
      if (pair !== null) {
        const { key, value } = pair;

        if (sawBlank) {
          warnings.push({
            kind: "absorbed-prompt-line",
            detail:
              `line ${i + 1} (${JSON.stringify(trimmed)}) reads as prompt text but is consumed as ` +
              `the key ${JSON.stringify(key)}; blank lines do not end the key block`,
          });
        }
        const canonical = ALIASES[key] ?? key;
        if (key === "repo") {
          repoDeclarations += 1;
          if (trimmed.slice(trimmed.indexOf(":") + 1).includes("#")) {
            repoProblems.push(`line ${i + 1} contains "#", which would cut the value short`);
          }
        }
        if (!KNOWN_KEYS.has(key)) {
          warnings.push({
            kind: "unknown-key",
            detail: `key ${JSON.stringify(key)} on line ${i + 1} is ignored and dropped from the prompt`,
          });
        } else {
          if (seen.has(canonical)) {
            if (canonical === "repo") repoDuplicateWarned = true;
            warnings.push({
              kind: "duplicate-key",
              detail: canonical === "repo"
                ? `repo is set more than once (line ${i + 1}); the executor refuses the launch ` +
                  "(source-repo-invalid) rather than pick one"
                : `${canonical} is set more than once; line ${i + 1} wins (${JSON.stringify(value)})`,
            });
          }
          seen.add(canonical);
        }
        bind(bound, key, value, warnings, i + 1);
        continue;
      }
      if (EMPTY_REPO_LINE.test(trimmed)) {
        // Not a key to the executor (its value is empty), so it ends the key run like any prose. It
        // is still an explicit repo declaration, and an empty one is never "no repo".
        repoDeclarations += 1;
        repoProblems.push(`line ${i + 1} declares an empty repo`);
      }
      inKeys = false; // the first line that is not key-shaped ends the key run, permanently
    }

    promptLines.push(raw);
  }

  const get = (key: string): string => bound.get(key) ?? "";
  let repo = get("repo");
  const harness = get("harness");
  const router = get("router");

  // Anything other than exactly one well-formed `owner/name` warns and resolves to no repository,
  // never to a different valid one.
  if (repoDeclarations > 1 && !repoDuplicateWarned) {
    warnings.push({
      kind: "duplicate-key",
      detail:
        `repo is declared ${repoDeclarations} times; the executor refuses the launch ` +
        "(source-repo-invalid) rather than pick one",
    });
  }
  if (repoProblems.length === 0 && bound.has("repo") && !ORCHID_REPOSITORY.test(repo)) {
    repoProblems.push(`${JSON.stringify(repo)} is not owner/name`);
  }
  if (repoProblems.length > 0) {
    warnings.push({
      kind: "invalid-repo",
      detail:
        `repo: ${repoProblems.join("; ")}; the executor refuses the launch (source-repo-invalid) ` +
        "rather than choose a repository",
    });
  }
  if (repoDeclarations > 1 || repoProblems.length > 0) repo = ""; // guard:repo-exactly-one

  if (harness === "") {
    warnings.push({
      kind: "missing-harness",
      detail: `no harness key; the run launches ${DEFAULT_HARNESS}`,
    });
  } else if (!HARNESS_SET.has(harness)) {
    warnings.push({
      kind: "unknown-harness",
      detail:
        `harness ${JSON.stringify(harness)} is not a known seam; the executor falls through to ` +
        `${DEFAULT_HARNESS}, so the run will not be what the record says it is`,
    });
  }


  const overrides: SwarmOverrides = {
    repo,
    harness,
    tier: get("tier"),
    role: get("role"),
    model: get("model"),
    router,
    effort: get("effort"),
    maxTokens: get("max-tokens"),
    profile: get("profile"),
    prompt: goTrimSpace(promptLines.join("\n")),
    timeoutNs: Number(get("timeout-ns") || "0"),
  };

  return {
    overrides,
    executes: HARNESS_SET.has(harness) ? (harness as Harness) : DEFAULT_HARNESS,
    truncated,
    warnings,
  };
}

/** Apply one key, with the executor's own casing rules. `model` and `profile` keep their case. */
function bind(
  bound: Map<string, string>,
  key: string,
  value: string,
  warnings: SwarmWarning[],
  line: number,
): void {
  switch (key) {
    case "repo":
      bound.set("repo", value); // case kept: owner and name are case-insensitive on GitHub
      return;
    case "harness":
    case "agent":
      bound.set("harness", value.toLowerCase());
      return;
    case "tier":
      bound.set("tier", value);
      return;
    case "role":
      bound.set("role", value.replaceAll("-", "_"));
      return;
    case "model":
      bound.set("model", value);
      return;
    case "router":
    case "provider":
      bound.set("router", value.toLowerCase());
      return;
    case "effort":
      bound.set("effort", value);
      return;
    case "max-tokens":
      bound.set("max-tokens", value);
      return;
    case "profile":
      bound.set("profile", value);
      return;
    case "timeout": {
      const ns = parseGoDuration(value);
      if (ns === null || ns <= 0) {
        warnings.push({
          kind: "discarded-timeout",
          detail:
            `timeout ${JSON.stringify(value)} on line ${line} is not a positive Go duration and is ` +
            "discarded without complaint; the run keeps the default deadline",
        });
        return;
      }
      bound.set("timeout-ns", String(ns));
      return;
    }
    default:
      return; // unknown key: consumed, dropped. Already warned about by the caller.
  }
}

/**
 * The typed request a parsed block corresponds to — the executor's own view, re-typed.
 *
 * Uses `executes`, not the declared harness, because that is what will run. A caller wanting the
 * literal that was written reads `parsed.overrides.harness`.
 */
export function toDispatchRequest(parsed: ParsedSwarm): DispatchRequest {
  const o = parsed.overrides;
  const some = (value: string): string | undefined => (value === "" ? undefined : value);
  return {
    ...(some(o.repo) !== undefined ? { repo: o.repo } : {}),
    harness: parsed.executes,
    ...(some(o.tier) !== undefined ? { tier: o.tier } : {}),
    ...(some(o.role) !== undefined ? { role: o.role } : {}),
    ...(some(o.model) !== undefined ? { model: o.model } : {}),
    ...(some(o.effort) !== undefined ? { effort: o.effort } : {}),
    ...(some(o.maxTokens) !== undefined ? { maxTokens: o.maxTokens } : {}),
    ...(some(o.profile) !== undefined ? { profile: o.profile } : {}),
    ...(o.timeoutNs > 0 ? { timeout: formatGoDuration(o.timeoutNs) } : {}),
    ...(some(o.router) !== undefined ? { router: o.router } : {}),
    prompt: o.prompt,
  };
}

/** Render nanoseconds back to a Go duration string, for round-tripping a parsed timeout. */
function formatGoDuration(ns: number): string {
  if (ns % 3.6e12 === 0) return `${ns / 3.6e12}h`;
  if (ns % 6e10 === 0) return `${ns / 6e10}m`;
  if (ns % 1e9 === 0) return `${ns / 1e9}s`;
  if (ns % 1e6 === 0) return `${ns / 1e6}ms`;
  return `${ns}ns`;
}

const TOKEN_BUDGET = /^\d+(?:\.\d+)?[kKmM]?$/;

/**
 * A GitHub repository, `owner/name`, and nothing else.
 *
 * The owner is a GitHub login: letters, digits and single inner hyphens, at most 39. The name is
 * letters, digits, `.`, `_` and `-`, at most 100, and is never `.`, `..` or a `.git` path. Both
 * sides are a strict subset of Orchid's `repositoryName`, so a block this package writes is one the
 * executor accepts. No URL, no host, no branch and no path: the key names a repository, never a
 * place to fetch it from.
 */
const REPOSITORY = /^([A-Za-z0-9](?:-?[A-Za-z0-9])*)\/([A-Za-z0-9._-]{1,100})$/;

/**
 * Orchid's own `repositoryName`. A parsed `repo` value outside it is refused by the executor as
 * `source-repo-invalid`, which is what `parseSwarm` reports; the writer holds the stricter shape.
 */
const ORCHID_REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** A `repo:` line with nothing after the colon, on a line trimmed Go's way; `\s` is RE2's. */
const EMPTY_REPO_LINE = /^repo[\t\n\f\r ]*:$/;

/** Whether `value` is an `owner/name` this package will write as a `repo` key. */
export function isRepository(value: string): boolean {
  const match = REPOSITORY.exec(value);
  if (match === null) return false;
  const [, owner = "", name = ""] = match;
  return owner.length <= 39 && name !== "." && name !== ".." && !name.toLowerCase().endsWith(".git");
}

/** Problems that would make the emitted block mean something other than the request. */
function encodingProblems(request: DispatchRequest): readonly string[] {
  const problems: string[] = [];

  // The renderer omits empty values. A present but empty route would otherwise
  // silently become a partial or absent route on the issue divybot reads.
  if (request.tier !== undefined || request.role !== undefined) {
    if (request.tier === undefined || goTrimSpace(request.tier) === "") {
      problems.push("tier must be nonempty when a matrix route is supplied");
    }
    if (request.role === undefined || goTrimSpace(request.role) === "") {
      problems.push("role must be nonempty when a matrix route is supplied");
    }
  }

  for (const [key, read] of FIELD_ORDER) {
    const value = read(request);
    if (value === undefined || value === "") continue;
    if (value.includes("\n")) {
      problems.push(`${key} contains a newline, which would split it into another key`);
    }
    // Invisible characters in a field are refused outright, not merely parsed faithfully. A model
    // id carrying a CR renders identically to one without it, so the launch identity a human
    // approved in the issue body is not the one that runs — and every character in this class is
    // also a place where two line grammars have historically disagreed.
    const forbidden = forbiddenCharactersIn(value);
    if (forbidden.length > 0) {
      problems.push(
        `${key} contains ${forbidden.join(", ")}, which is invisible in a rendered issue body`,
      );
    }
    if (value.includes("#")) {
      problems.push(`${key} contains "#", and everything from it on would be stripped as a comment`);
    }
    if (goTrimSpace(value) !== value) {
      problems.push(`${key} has leading or trailing whitespace, which the executor strips`);
    }
  }

  if (request.repo !== undefined && !isRepository(request.repo)) {
    problems.push(`repo ${JSON.stringify(request.repo)} is not owner/name`);
  }

  // Routing keys are canonicalized; model and effort preserve the requested spelling.
  for (const key of ["harness", "tier", "role", "router"] as const) {
    const value = request[key];
    if (typeof value === "string" && value !== value.toLowerCase()) {
      problems.push(`${key} ${JSON.stringify(value)} will be lowercased by the executor`);
    }
  }
  if (request.role?.includes("-")) {
    problems.push("role must use the canonical underscore spelling Orchid stores");
  }

  for (const line of goSplitLines(request.prompt)) {
    if (goIsFence(goTrimSpace(line))) {
      problems.push(
        "prompt contains a code fence; the executor stops reading there, so the fence and " +
          "everything after it would never reach the agent",
      );
      break;
    }
  }

  return problems;
}

/**
 * Problems that should stop a dispatch from being sent.
 *
 * The important one is the missing model. A `/swarm` block with no `model:` does not fail — it
 * launches against whatever the provider's own config file happens to say, which means the run
 * that executes is not the run the matrix selected and nothing in the record shows the
 * substitution. Launch identity is data, not an inherited default, so an unspecified model is an
 * error here rather than a silent fallback.
 */
export function validateDispatch(request: DispatchRequest): readonly string[] {
  const problems: string[] = [...encodingProblems(request)];

  if ((request.tier === undefined) !== (request.role === undefined)) {
    problems.push("tier and role must be supplied together for a matrix route");
  }
  if (request.task !== undefined && (request.task === "" || goTrimSpace(request.task) !== request.task || /\s/.test(request.task))) {
    problems.push(`task ${JSON.stringify(request.task)} is not a task name from routing.tasks`);
  }

  if (request.model === undefined || goTrimSpace(request.model) === "") {
    problems.push(
      "no model specified — the run would inherit the provider config rather than the matrix selection",
    );
  }
  if (request.effort === undefined || goTrimSpace(request.effort) === "") {
    problems.push("no effort specified — effort is part of the lane pairing, not a provider default");
  }
  if (goTrimSpace(request.prompt) === "") {
    problems.push("empty prompt — nothing for the dispatched agent to act on");
  }
  if (request.maxTokens !== undefined && !TOKEN_BUDGET.test(request.maxTokens)) {
    problems.push(
      `max-tokens ${JSON.stringify(request.maxTokens)} is not a token budget (e.g. 64000 or 500k)`,
    );
  }
  // An unparseable timeout is not rejected by the executor, it is dropped by it — so a run that
  // was meant to be bounded quietly gets the default deadline instead. Catch it on this side.
  if (request.timeout !== undefined && request.timeout !== "") {
    const ns = parseGoDuration(request.timeout);
    if (ns === null || ns <= 0) {
      problems.push(
        `timeout ${JSON.stringify(request.timeout)} is not a positive Go duration; the executor ` +
          "would discard it silently and run to the default deadline",
      );
    }
  }

  return problems;
}

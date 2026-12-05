/**
 * Rule 10 (Amendment 2): the task type is chosen, never guessed. An explicit choice (Cockpit or the
 * run) wins; otherwise the first task, in document order, whose `labels` include one of the issue's
 * labels; otherwise `default`. The validator already refused overlapping labels, so at most one
 * task can match a given label. Nothing here reads titles or bodies.
 */
import type { RoutingPolicy } from "./policy.js";

export interface TaskSelectionRequest {
  /** A task type chosen by Cockpit or the run. Must be declared; it is never corrected. */
  readonly explicit?: string;
  /** The issue's labels, exactly as GitHub reports them. */
  readonly labels?: readonly string[];
}
export type TaskSelection =
  | { readonly ok: true; readonly task: string; readonly source: "explicit" | "labels" | "default"; readonly label?: string }
  | { readonly ok: false; readonly code: "unknown-task" };

export function selectTask(policy: RoutingPolicy, request: TaskSelectionRequest = {}): TaskSelection {
  if (request.explicit !== undefined) {
    return Object.hasOwn(policy.tasks, request.explicit)
      ? { ok: true, task: request.explicit, source: "explicit" }
      : { ok: false, code: "unknown-task" };
  }
  const labels = new Set(request.labels ?? []);
  for (const [task, route] of Object.entries(policy.tasks)) {
    const label = route.labels?.find(candidate => labels.has(candidate));
    if (label !== undefined) return { ok: true, task, source: "labels", label };
  }
  return { ok: true, task: "default", source: "default" };
}

/** The routing-relevant part of a dispatch: `@harness/dispatch`'s optional `task` field. */
export interface DispatchTaskRequest { readonly task?: string }

/**
 * Task selection at dispatch time. A dispatch that names `task` must name a declared task type;
 * an unknown name is refused (`unknown-task`), never corrected. A dispatch without one selects by
 * the issue's labels, then `default`. `tier` and `role` play no part here.
 */
export function selectDispatchTask(policy: RoutingPolicy, request: DispatchTaskRequest, labels: readonly string[] = []): TaskSelection {
  return selectTask(policy, { ...(request.task === undefined ? {} : { explicit: request.task }), labels });
}

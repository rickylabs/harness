/**
 * Shared strict-validation machinery for `harness.config.json` (harness#846, Amendment 2).
 *
 * Pure: no I/O, no imports. Problems carry a fixed code and a structural path, never a value. A
 * schema-owned name prints as the name; a repository-owned key (a model, role, task, command, gate
 * or tool name) prints as its index among its object's own keys, the convention of the rest of this
 * package, so a refusal never echoes document data.
 */

/** Every refusal code the whole-file validator can return. */
export type ConfigProblemCode =
  // rule 8, unchanged from the draft standard
  | "unknown-key" | "unknown-role" | "unknown-model" | "id-latest-exclusive" | "missing-default-task"
  | "iterate-role-mismatch" | "unknown-override-scope"
  // rules 9-13 (Amendment 2)
  | "unsupported-version" | "overlapping-label" | "unknown-command" | "machine-local"
  // structure every strict reader needs
  | "missing-key" | "wrong-type" | "empty" | "duplicate" | "unsupported-value" | "not-plain-data";
export interface ConfigProblem { readonly code: ConfigProblemCode; readonly path: string }

export type Obj = Record<string, unknown>;
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const MAX_DEPTH = 16;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);

export function isObject(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export const member = <T extends string>(list: readonly T[], value: unknown): value is T => list.includes(value as T);
export const joinPath = (parent: string, key: string): string => (parent === "$" ? key : `${parent}.${key}`);

/** A refusal raised while cloning. A class, so no document value can mimic it. */
export class NotPlain { constructor(readonly path: string) {} }

/** Plain JSON data only: no accessors, prototypes, cycles or reserved names. Returns a clone. */
export function plainClone(value: unknown, path = "$", depth = 0, active: Set<object> = new Set()): Json | NotPlain {
  const bad = new NotPlain(path);
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : bad;
  if (typeof value !== "object" || depth > MAX_DEPTH || active.has(value)) return bad;
  const array = Array.isArray(value);
  const proto = Object.getPrototypeOf(value);
  if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return bad;
  active.add(value);
  const out: Json[] | { [key: string]: Json } = array ? [] : {};
  let index = 0;
  for (const key of Reflect.ownKeys(value)) {
    if (array && key === "length") continue;
    if (typeof key !== "string" || RESERVED.has(key)) return bad;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) return bad;
    const child = plainClone(descriptor.value, `${path}[${index}]`, depth + 1, active);
    if (child instanceof NotPlain) return child;
    if (Array.isArray(out)) out.push(child); else out[key] = child;
    index++;
  }
  active.delete(value);
  return out;
}

export function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Collects problems in document order. A missing key is reported once and silences its children. */
export class Checker {
  readonly problems: ConfigProblem[] = [];
  add(code: ConfigProblemCode, path: string): void { this.problems.push({ code, path }); }
  /** A fixed-shape object: refuses unknown keys and reports each missing required key once. */
  shape(value: unknown, path: string, required: readonly string[], optional: readonly string[] = []): Obj | null {
    if (!isObject(value)) { this.add("wrong-type", path); return null; }
    const known = new Set([...required, ...optional]);
    Object.keys(value).forEach((key, index) => { if (!known.has(key)) this.add("unknown-key", `${path}[${index}]`); });
    for (const key of required) if (!(key in value)) this.add("missing-key", joinPath(path, key));
    return value;
  }
  /** A repository-owned map with open keys. Yields `[key, value, path]`. */
  map(value: unknown, path: string, nonempty = true): [string, unknown, string][] {
    if (!isObject(value)) { this.add("wrong-type", path); return []; }
    const entries = Object.entries(value);
    if (nonempty && entries.length === 0) this.add("empty", path);
    return entries.map(([key, child], index) => [key, child, `${path}[${index}]`]);
  }
  string(value: unknown, path: string): value is string {
    if (typeof value !== "string") { this.add("wrong-type", path); return false; }
    if (value.trim() === "") { this.add("empty", path); return false; }
    return true;
  }
  boolean(value: unknown, path: string): void { if (typeof value !== "boolean") this.add("wrong-type", path); }
  positiveInteger(value: unknown, path: string): void {
    if (!Number.isSafeInteger(value) || (value as number) < 1) this.add("wrong-type", path);
  }
  /** A list of unique nonblank strings, returned as `[value, path]` pairs. */
  strings(value: unknown, path: string, nonempty = false): [string, string][] {
    if (!Array.isArray(value)) { this.add("wrong-type", path); return []; }
    if (nonempty && value.length === 0) this.add("empty", path);
    const seen = new Set<string>();
    return value.flatMap((item, index): [string, string][] => {
      const at = `${path}[${index}]`;
      if (!this.string(item, at)) return [];
      if (seen.has(item)) { this.add("duplicate", at); return []; }
      seen.add(item);
      return [[item, at]];
    });
  }
}

/**
 * The first repeated key in any object of already syntax-checked JSON text, as a structural path,
 * or null. `JSON.parse` keeps the last duplicate silently; this refuses it instead.
 */
export function duplicateKeyPath(text: string, schemaKeys: ReadonlySet<string>): string | null {
  const tokens = text.match(/"(?:\\[\s\S]|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:]+/g) ?? [];
  let offset = 0;
  function visit(path: string): string | null {
    const token = tokens[offset++];
    if (token === "{") {
      const seen = new Set<string>();
      for (let index = 0; tokens[offset] !== "}"; index++) {
        const key = JSON.parse(tokens[offset++]!) as string;
        const at = path === "$" && schemaKeys.has(key) ? key : `${path}[${index}]`;
        if (seen.has(key)) return at;
        seen.add(key);
        offset++; // colon
        const inner = visit(at);
        if (inner !== null) return inner;
        if (tokens[offset] !== ",") break;
        offset++;
      }
      offset++;
    } else if (token === "[") {
      for (let index = 0; tokens[offset] !== "]"; index++) {
        const inner = visit(`${path}[${index}]`);
        if (inner !== null) return inner;
        if (tokens[offset] !== ",") break;
        offset++;
      }
      offset++;
    }
    return null;
  }
  return visit("$");
}

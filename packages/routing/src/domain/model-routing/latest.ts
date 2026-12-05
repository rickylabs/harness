/**
 * Rule 1: a `latest` glob resolves at dispatch time to the newest matching id in the live catalogue.
 *
 * Same semantics as NetScript's reader of the same file (rickylabs/netscript#2836), so both pick
 * the same id:
 *
 * - The glob holds exactly one `*`, standing for the version; every other character is literal and
 *   the match is anchored, so a provider-prefixed id never matches.
 * - A trailing 8-digit date (`-YYYYMMDD`) is stripped from the capture before the version is read,
 *   so a snapshot date is never mistaken for a minor version.
 * - The version is dot- or dash-separated integers. A capture that is not one is not a candidate.
 * - Versions compare numerically first. Only on equal versions: an undated alias beats a dated
 *   snapshot, and between two snapshots the newer date wins. A full tie keeps catalogue order.
 *
 * No id is ever written in code; ids come from the policy document and live discovery.
 */

export interface CatalogueVersion {
  readonly version: readonly number[];
  /** The stripped `YYYYMMDD` snapshot date as a number, or null for an undated alias. */
  readonly date: number | null;
}

/** True when a `latest` glob is well formed: exactly one `*`. */
export function isLatestGlob(glob: string): boolean {
  return glob.split("*").length === 2;
}

/** The capture of the glob's `*`, or null when the id does not match or the glob is malformed. */
export function globCapture(glob: string, id: string): string | null {
  const parts = glob.split("*");
  if (parts.length !== 2) return null;
  const escape = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escape(parts[0]!)}(.+)${escape(parts[1]!)}$`, "s").exec(id)?.[1] ?? null;
}

/** Read a capture as a version with an optional snapshot date, or null when it is not one. */
export function versionOf(capture: string): CatalogueVersion | null {
  const dated = /^(?:(.*)[.-])?(\d{8})$/.exec(capture);
  const head = dated ? dated[1] ?? "" : capture;
  const date = dated ? Number(dated[2]) : null;
  if (head === "") return dated ? { version: [], date } : null;
  if (!/^\d+(?:[.-]\d+)*$/.test(head)) return null;
  return { version: head.split(/[.-]/).map(Number), date };
}

/** Negative when `a` is older than `b`, positive when newer, zero on a full tie. */
export function compareCatalogueVersions(a: CatalogueVersion, b: CatalogueVersion): number {
  for (let i = 0; i < Math.max(a.version.length, b.version.length); i++) {
    const delta = (a.version[i] ?? 0) - (b.version[i] ?? 0);
    if (delta !== 0) return delta;
  }
  if (a.version.length !== b.version.length) return a.version.length - b.version.length;
  if (a.date === b.date) return 0;
  if (a.date === null) return 1;
  if (b.date === null) return -1;
  return a.date - b.date;
}

/** The newest id in `ids` that the glob matches, or null. A full tie keeps the earlier id. */
export function newestMatch(glob: string, ids: Iterable<string>): string | null {
  let best: { id: string; version: CatalogueVersion } | null = null;
  for (const id of ids) {
    const capture = globCapture(glob, id);
    const version = capture === null ? null : versionOf(capture);
    if (version && (best === null || compareCatalogueVersions(version, best.version) > 0)) best = { id, version };
  }
  return best?.id ?? null;
}

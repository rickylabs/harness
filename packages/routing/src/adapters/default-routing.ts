/** The Harness default `routing` section, `packages/routing/defaults/routing.json`, as shipped. */
import { readFile } from "node:fs/promises";

/** Same depth from `src/adapters/` and `dist/adapters/`, so both resolve to the package root. */
export const DEFAULT_ROUTING_URL = new URL("../../defaults/routing.json", import.meta.url);

export async function readDefaultRoutingText(): Promise<string> {
  return readFile(DEFAULT_ROUTING_URL, "utf8");
}

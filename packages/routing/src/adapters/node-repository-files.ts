/** `RepositoryFiles` over the local filesystem, confined to one repository root. */
import { constants } from "node:fs";
import { access, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { RepositoryFiles } from "../ports/repository-files.js";

export function nodeRepositoryFiles(root: string): RepositoryFiles {
  const base = resolve(root);
  const locate = (path: string) => {
    const target = resolve(base, path);
    const inside = relative(base, target);
    if (isAbsolute(path) || inside === "" || inside.startsWith("..") || isAbsolute(inside)) throw new RangeError("path escapes the repository root");
    return target;
  };
  return {
    async read(path) {
      try { return await readFile(locate(path), "utf8"); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async exists(path) {
      try { await access(locate(path), constants.F_OK); return true; }
      catch { return false; }
    },
    async write(path, text) { await writeFile(locate(path), text, "utf8"); },
  };
}

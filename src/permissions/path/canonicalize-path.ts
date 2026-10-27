/** Adapted from @gotgenes/pi-permission-system 41.0.0.
 * Copyright (c) 2026 MasuRii and Christopher D. Lasher.
 * MIT license: see src/permissions/LICENSE. */
import { lstatSync, readlinkSync, realpathSync } from "node:fs";

import type { PathFlavor } from "./path-flavor.ts";

/**
 * Resolve symlinks in an absolute path, best-effort.
 *
 * Splits the path into components and tries `realpathSync` from the full path
 * down to `/`, re-appending the non-existent tail to the first ancestor that
 * resolves. Returns the input unchanged when no ancestor resolves (unreachable
 * in practice since `/` always exists) or when a non-ENOENT/ENOTDIR error is
 * encountered (e.g. `EACCES`), so callers fall back to lexical containment.
 * Dangling links are followed to their intended target; symlink loops return no location.
 */
export function canonicalizePath(
  absolutePath: string,
  flavor: PathFlavor,
  seen = new Set<string>(),
): string {
  if (!absolutePath) return absolutePath;
  if (seen.has(absolutePath) || seen.size >= 40) return "";
  seen.add(absolutePath);

  const { impl } = flavor;
  const root = impl.parse(absolutePath).root;
  const rest = absolutePath.slice(root.length);
  const parts = rest.split(impl.sep).filter(Boolean);
  for (let i = parts.length; i >= 0; i--) {
    const candidate = root + parts.slice(0, i).join(impl.sep);
    try {
      const real = realpathSync(candidate);
      const tail = parts.slice(i);
      return tail.length === 0 ? real : impl.join(real, ...tail);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ELOOP") return "";
      if (code !== "ENOENT" && code !== "ENOTDIR") return absolutePath;
      try {
        if (lstatSync(candidate).isSymbolicLink()) {
          return canonicalizePath(impl.resolve(impl.dirname(candidate), readlinkSync(candidate), ...parts.slice(i)), flavor, seen);
        }
      } catch (linkError) {
        if (!["ENOENT", "ENOTDIR"].includes((linkError as NodeJS.ErrnoException).code ?? "")) return absolutePath;
      }
    }
  }
  return absolutePath;
}

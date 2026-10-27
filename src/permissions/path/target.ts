import { PathNormalizer } from "./path-normalizer.ts";
import { pathFlavorForPlatform } from "./path-flavor.ts";

/** Location only, never authorization: policy decides whether an external or Pair-owned file may be changed. */
export function landing(cwd: string, path: string): string | undefined {
	try { return new PathNormalizer(pathFlavorForPlatform(process.platform), cwd).forToolPath("write", path).boundaryValue() || undefined; }
	catch { return undefined; }
}

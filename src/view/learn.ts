/** Lessons get their real path, steps and checks in stage 4. No canned lesson data is shown as real. */
import { Sheet } from "./shared.ts";
import { placeList } from "./library.ts";
import type { Ctx, Nav } from "./state.ts";
export function learnPage(c: Ctx, nav: Nav): Sheet {
	const sheet = placeList(c, nav, "learn");
	sheet.add(["", ` ${c.p.fg("dim", "Lesson paths and graded checks arrive in stage 4. Explain is available in Options now.")}`]);
	return sheet;
}

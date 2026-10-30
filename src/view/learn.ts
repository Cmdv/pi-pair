/** Shared durable lesson conversation. Paths, creation and graded checks remain Stage 4. */
import { Sheet, chips } from "./shared.ts";
import { pane } from "./conversation.ts";
import { placeList } from "./library.ts";
import { showsItem, type Ctx, type Nav } from "./state.ts";
export function learnPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) {
		const sheet = placeList(c, nav, "learn");
		sheet.add(["", ` ${c.p.fg("dim", "Lesson paths and graded checks arrive in stage 4. Explain is available in Options now.")}`]);
		return sheet;
	}
	const sheet = pane(c, nav, "learn", c.w);
	sheet.fixed = new Sheet();
	chips(c, sheet.fixed, ["Back"], () => nav.back(), { plain: true, keys: { Back: c.ctx.isIdle() ? "esc" : "b" } });
	return sheet;
}

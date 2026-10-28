/** Chat shows Pi's whole active branch; other pages keep their words-only slice. */
import { spread } from "./paint.ts";
import { Sheet, back } from "./shared.ts";
import { conversation } from "./conversation.ts";
import type { Ctx, Nav } from "./state.ts";
export function talkPage(c: Ctx, nav: Nav): Sheet {
	const { p, w, s } = c, sheet = new Sheet();
	sheet.add([spread(` ${p.grad("Chat", "text", "accent")}`, p.fg("muted", "this Pi session"), w),
		` ${p.fg("dim", "Words, tool calls, thinking and what Pair sent. Click a row or Tab to expand.")}`, ""]);
	const body = conversation(c, nav, undefined, w); sheet.add(body.lines); sheet.take(body, 0, 3, w); sheet.bottom = true;
	if (s.came) { sheet.add([""]); back(c, sheet, nav, [], () => {}); }
	return sheet;
}

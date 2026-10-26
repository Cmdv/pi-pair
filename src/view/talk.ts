/** Talk is Pi's whole active branch, in Pair's style. The other pages use the same renderer for their words-only slice. */
import { spread } from "./paint.ts";
import { Sheet, back } from "./shared.ts";
import { conversation } from "./conversation.ts";
import type { Ctx, Nav } from "./state.ts";
export function talkPage(c: Ctx, nav: Nav): Sheet {
	const { p, w, s } = c, sheet = new Sheet();
	sheet.add([spread(` ${p.grad("Talk", "text", "accent")}`, p.fg("muted", "this session, as Pair shows it"), w),
		` ${p.fg("dim", "Words, tool calls, thinking and what Pair sent. Tab unfolds the details.")}`, ""]);
	const body = conversation(c, nav, undefined, w); sheet.add(body.lines); sheet.take(body, 0, 3, w); sheet.bottom = true;
	if (s.came) { sheet.add([""]); back(c, sheet, nav, [], () => {}); }
	return sheet;
}

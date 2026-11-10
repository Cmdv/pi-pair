/** Native Chat is mounted by pi-layout; this is only the unsupported-layout explanation. */
import { Sheet } from "../../components/sheet.ts";
import type { Ctx } from "../../shell/state.ts";
export function talkPage(c: Ctx): Sheet {
	const sheet = new Sheet();
	if (!c.s.nativeChat) sheet.add(["", " Native Chat needs Pi's fullscreen layout.", " Switch to ordinary Pi chat with Ctrl+Alt+/."]);
	return sheet;
}

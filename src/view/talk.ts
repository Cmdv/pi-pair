/** Native Chat is mounted by pi-layout; this is only the unsupported-layout explanation. */
import { Sheet } from "./shared.ts";
import type { Ctx } from "./state.ts";
export function talkPage(c: Ctx): Sheet {
	const sheet = new Sheet();
	if (!c.s.nativeChat) sheet.add(["", " Native Chat needs Pi's fullscreen layout.", " Switch to ordinary Pi chat with Ctrl+Alt+/."]);
	return sheet;
}

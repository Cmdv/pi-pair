/** Live view/session access for page controllers. Getters must survive state replacement after awaits. */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Shell } from "../../app/session.ts";
import type { Home, Place } from "../../app/requests/routing.ts";
import type { Ctx, Modal, State } from "./state.ts";

export type PageActionHost = {
	readonly ctx: ExtensionContext;
	readonly state: State;
	readonly shell: Shell;
	c(): Ctx;
	home(): Home;
	dispatch(text: string, target?: Home, purpose?: Parameters<Shell["dispatch"]>[3], scope?: Parameters<Shell["dispatch"]>[4], label?: string): void;
	askModal(modal: Modal): void;
	close(restore?: boolean): void;
	go(place: Place, resume?: boolean, preserveScroll?: boolean): void;
	toPrompt(on: boolean): void;
	redraw(): void;
	failed(error: unknown): void;
};

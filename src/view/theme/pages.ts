/** Map navigation to a visual identity without changing interaction or status colours. */
import type { Place } from "../../app/requests/routing.ts";
import type { Modal } from "../shell/state.ts";
import type { PageColour } from "./palette.ts";

const pages: Record<Place, PageColour> = {
	home: "home", plan: "plans", task: "plans", work: "work", learn: "learning", tasks: "work", talk: "pi", options: "options",
};

/** Most dialogs belong to their page; setup and Options have their own identity. */
export function pageColour(place: Place, modal?: Modal): PageColour {
	if (modal?.kind === "options" || modal?.returnOptions) return "options";
	if (modal?.kind === "form") return "plans";
	if (modal?.kind === "work-setup") return "work";
	return pages[place];
}

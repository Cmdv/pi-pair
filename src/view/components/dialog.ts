/** Shared policy for Pair choice dialogs. Option callbacks always stay attached to their labels. */
import type { Ctx, Modal } from "../shell/state.ts";
import { busyMessage } from "../../core/messages.ts";
import { chipRow } from "./chip.ts";
import { Sheet } from "./sheet.ts";

type Choice = Extract<Modal, { kind: "choice" }>;
export type Action = Choice["options"][number];
const noop = () => {};
export const dialogHint = (c: Ctx, action: "back" | "cancels" = "cancels") => ` ${c.p.fg("dim", `esc ${action}`)} `;
export function dialogOptions(options: Action[]): Action[] {
	const cancel = options.find(([label]) => label === "Cancel" || label === "Back");
	const main = options.filter((option) => option !== cancel);
	if (main.length === 1 && main[0][0] === "Close" && !cancel) return main;
	return [...main, [main.length ? "Cancel" : "Close", cancel?.[1] ?? noop]];
}
export function dialogRow(c: Pick<Ctx, "p">, items: (string | { verbatim: string })[], selected: number, width: number, disabled: readonly string[] = [], offset = 0, ready?: string) {
	const sheet = new Sheet(), labels = items.map(item => typeof item === "string" ? item : item.verbatim);
	const row = chipRow(c.p, labels.map((label, i) => ({ label, verbatim: typeof items[i] !== "string", focused: selected === offset + i, disabled: disabled.includes(label), ready: label === ready, danger: /^(Delete|Forget|Remove)(?:$|…| )/.test(label) })), width);
	sheet.add(row.lines);
	row.places.forEach((r, i) => { if (!disabled.includes(labels[i])) { sheet.place(`opt:${offset + i}`, r.y, r.x, r.w, r.h); sheet.rects.at(-1)!.row = "actions"; } });
	return sheet;
}
export function manageMenu(kind: "Plan" | "Work", title: string, owned: boolean, busy: boolean, finished: boolean, openTasks: boolean, act: (action: "Leave" | "Finish" | "Reopen" | "Delete") => unknown): Choice {
	const actions: Action[] = [...(owned ? [["Leave", () => act("Leave")] as Action] : []),
		finished ? ["Reopen", () => act("Reopen")] : [openTasks ? "Finish…" : "Finish", () => act("Finish")], ["Delete…", () => act("Delete")]];
	// Delete is a database operation and doesn't need to wait for the model.
	const disabledWhenBusy = busy ? actions.map(([label]) => label).filter((label) => label !== "Delete…") : [];
	return { kind: "choice", title: `Manage ${kind}`, text: busy ? busyMessage() : kind === "Work" && owned ? `${title}\nLeave Work takes you Home. This Work stays saved and ${finished ? "finished" : "open"}.${finished ? "" : " Home will show it as Paused."}` : title,
		disabled: disabledWhenBusy, options: [...actions, ["Cancel", noop]] };
}

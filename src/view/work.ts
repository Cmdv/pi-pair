/** Work and its Notes page. Notes stay in Pair; the editor follows only the selected card's highlight. Threads arrive in stage 3. */
import type { Note } from "../core/notes.ts";
import { approved } from "../core/plan.ts";
import { WORK_TASK } from "../core/store.ts";
import { fitTo, spread, wrap, safeText } from "./paint.ts";
import { Sheet, back, chips, lefts, minibox, widths } from "./shared.ts";
import { isOn, showsItem, subjectOf, type Ctx, type Nav } from "./state.ts";
import { pane } from "./conversation.ts";
import { placeList } from "./library.ts";

export const noteAt = (note: Note) => `${safeText(note.path)}:${note.start_line}${note.end_line === note.start_line ? "" : `–${note.end_line}`}`;
export const notesOf = (c: Ctx) => c.shell.subject ? Object.values(c.shell.work(c.ctx.cwd).notes).filter((note) => !c.shell.selection || !subjectOf(c)?.onPlan || note.task === c.shell.selection) : [];
export function noteBody(c: Ctx, note: Note, width: number): string[] {
	return [c.p.fg("muted", `${note.kind} · ${noteAt(note)}`), "", ...wrap(c.p.fg("text", safeText(note.text)), width)];
}
function noteCard(c: Ctx, note: Note, width: number, id: string) {
	const on = isOn(c, id), body = noteBody(c, note, width - 4);
	return c.p.box(body.map((line) => ` ${line}`), width, body.length + 2, { tone: on ? "accent" : "borderMuted" });
}
export function workActions(c: Ctx): string[] {
	const { shell, ctx } = c, entry = subjectOf(c), task = shell.selectedTask(ctx.cwd);
	const changes = shell.ledger.has(shell.taskKey(task?.id));
	if (!entry?.open) return [...(changes ? ["Review changes"] : ["Check progress"]), entry?.onPlan ? task?.done ? "Reopen task" : "Reopen plan" : "Reopen work"];
	if (task?.done) return [changes ? "Review changes" : "Check progress", "Reopen task"];
	if (task && !approved(task)) return ["Edit task plan", "Check progress"];
	const progress = shell.work(ctx.cwd).progress[task?.id ?? WORK_TASK];
	const first = changes ? progress?.outcome === "ready" ? "Review changes" : "View changes" : progress?.outcome === "ready" ? "Check progress" : progress?.started ? "Continue" : "Start";
	return [first,
		...(notesOf(c).some((note) => note.kind === "guidance" && !note.done) ? ["Check my changes"] : []),
		...(progress?.started && first !== "Check progress" ? ["Check progress"] : []), ...(task ? ["Mark task complete"] : ["Close work"])];
}
export function workPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) return placeList(c, nav, "work");
	const { p, w, shell, ctx, s } = c, entry = subjectOf(c)!, task = shell.selectedTask(ctx.cwd), sheet = new Sheet();
	const rw = Math.min(30, Math.max(18, Math.floor(w * 0.3)), w - 18), lw = w - rw - 2, notes = notesOf(c), open = notes.filter((note) => !note.done);
	sheet.add([spread(` ${p.fg("muted", `${safeText(entry.title)} ›`)} ${p.grad(task ? `${task.id}  ${task.name}` : "Work", "text", "accent")}`, p.fg("warning", shell.label(ctx.cwd) ?? "not started"), lw), ""]);
	const body = pane(c, nav, "work", lw);
	sheet.add(body.lines); sheet.take(body, 0, 2, lw);
	for (const note of notes.filter((note) => note.done)) sheet.add([` ${p.fg("borderMuted", "│")} ${p.fg("success", "✓")} ${p.fg("muted", `Note · ${noteAt(note)}`)} ${p.fg("dim", "⏎ opens")}`], `done:${note.id}`, () => nav.note("Open", note.id), () => nav.note("Open", note.id));
	sheet.add([""]);
	chips({ ...c, w: lw }, sheet, workActions(c), (label) => nav.work(label), { reserved: ["n"] });
	if (entry.onPlan) { sheet.add([""]); chips({ ...c, w: lw }, sheet, ["Choose task", "Edit plan"], (label) => label === "Edit plan" ? nav.go("plan") : nav.work(label)); }
	const side = new Sheet();
	minibox(c, side, "notes", "Notes", "n", [p.fg("text", `${open.length} open`), ...open.slice(0, 5).map((note) => p.fg("muted", fitTo(safeText(note.text.split("\n")[0]), rw - 4))), p.fg("dim", "n opens them")], rw, () => nav.go("notes"));
	if (s.ask?.home.key === "work") side.add(["", ` ${p.fg("warning", `${s.ask.questions.length} question${s.ask.questions.length === 1 ? "" : "s"} · ? opens`)}`]);
	sheet.side = side; sheet.split = lw; sheet.bottom = true;
	return sheet;
}
export function notesPage(c: Ctx, nav: Nav): Sheet {
	const { p, w, s } = c, sheet = new Sheet(), notes = notesOf(c).filter((note) => !note.done), shown = notes.find((note) => s.sel.notes === `open:${note.id}`) ?? notes[0];
	sheet.add([` ${p.fg("muted", "Work ›")} ${p.grad("Notes", "text", "accent")}  ${p.fg("muted", `${notes.length} open · done notes are in Work`)}`,
		` ${p.bg("customMessageBg", p.fg("accent", " Editor "))} ${p.fg("text", shown ? noteAt(shown) : "nothing")} ${p.fg("dim", "· follows the note under the cursor")}`, ""]);
	const cols = w >= 100 ? 2 : 1, ws = widths(w - 1, cols), xs = lefts(ws);
	for (let i = 0; i < notes.length; i += cols) {
		const row = notes.slice(i, i + cols), y = sheet.lines.length, boxes = row.map((note, j) => noteCard(c, note, ws[j], `open:${note.id}`)), tall = Math.max(...boxes.map((box) => box.length));
		row.forEach((note, j) => sheet.place(`open:${note.id}`, y, xs[j], ws[j], boxes[j].length, () => nav.note("Show in editor", note.id), () => nav.note("Code", note.id)));
		sheet.add(Array.from({ length: tall }, (_, r) => ` ${boxes.map((box, j) => fitTo(box[r] ?? "", ws[j])).join(" ")}`)); sheet.add([""]);
	}
	back(c, sheet, nav, shown ? ["Reply", "Check my changes", "Done", "Dismiss"] : [], (label) => nav.note(label, shown?.id));
	return sheet;
}

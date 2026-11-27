/** The same lesson reader serves goal Steps and task Steps. Its two card collections never overlap. */
import { Sheet, chips } from "../../components/sheet.ts";
import { numberedReader } from "../../components/card-reader.ts";
import { workspaceList, type ListRow } from "../../components/workspace-layout.ts";
import type { Content } from "../../components/task-layout.ts";
import { fitTo, safeText } from "../../theme/paint.ts";
import { paletteFor } from "../../theme/palette.ts";
import type { Ctx, Nav } from "../../shell/state.ts";
import { cardBody, lessonOf, markdown } from "./cards.ts";
import { savedCode } from "../work/cards.ts";

type Reading = ReturnType<typeof lessonOf>;
export function stepsRail(c: Ctx, nav: Nav, open: Reading, folded: boolean) {
	const rows: ListRow[] = (open.journey?.steps ?? []).map((step, i) => {
		const past = i < open.journey!.position, now = i === open.journey!.position;
		return { id: `rail-step:${step.id}`, name: `${i + 1} ${step.title}`, status: past ? "Done" : now ? "Current" : "Later", glyph: past ? "✓" : now ? "◆" : "○", tone: now ? "pageAccent" : "dim", current: step.id === open.step?.id,
			act() { if (past || now) nav.lesson(step.id, undefined, { subject: "step" }); } };
	});
	return workspaceList(c, nav, rows, folded, "Steps");
}
export const threadTitle = (open: Reading) => open.card ? `${open.collection === "references" ? "Reference" : "Card"} ${open.card.n} chat` : open.thread.lesson ? "Lesson chat" : open.thread.stepId ? "Step chat" : open.task ? "Task chat" : "Goal chat";
export function readerContent(c: Ctx, nav: Nav, open: Reading, note: string): Content {
	const { work, step: part, passage, passages, members, refs, cards, card, thread, collection } = open, step = part!;
	const arrived = new Set(passage?.arrived), read = c.shell.readCards(c.ctx.cwd), fresh = (id: string) => arrived.has(id) && !read.has(id);
	const chat = threadTitle(open), pick = (id: string) => nav.lesson(step.id, id, { lesson: passage?.id, collection });
	if (collection && card) {
		const at = cards.indexOf(card);
		return { title: collection === "references" ? "References" : "Cards", card: card.id, learningThread: thread,
			reader: { at, total: cards.length, pick: (index) => { if (cards[index]) pick(cards[index].id); }, chat: { title: chat, card: card.id, label: card.title } },
			body(left, sheet) { numberedReader(left, sheet, cards, card, { prefix: "card", pick: (item) => pick(item.id), fresh: (item) => collection === "lesson" && fresh(item.id),
				enter() { if (card.at) void c.shell.editAt(card.at).catch(nav.error); else if (card.kind === "question") nav.lessonChoice?.(); },
				detail(inner, body) {
					if (card.reference) body.add([...markdown(card.reference.text, inner.w), "", ...savedCode(inner, card.reference.code, inner.w)]);
					else cardBody(inner, body, card, cards, step, work, work.settings.driver === "model", nav);
					if (!body.rects.length) body.rects.push({ id: "detail:body", x: 0, y: 0, w: inner.w, h: Math.max(1, body.lines.length), reading: true, focusGutter: true, region: "page" });
				} }); },
		};
	}
	return { title: step.title, chat, learningThread: thread, list: (into, folded) => stepsRail(into, nav, open, folded),
		body(left, sheet) {
			const { p, w } = left, at = passage ? passages.indexOf(passage) : -1;
			const focus = () => nav.lesson(step.id, undefined, { lesson: passage?.id, subject: "lesson" });
			if (passage) {
				const arrows = passages.length > 1, room = w - (arrows ? 6 : 0), y = sheet.sticky.length - 1;
				const band = fitTo(` ${p.bold(safeText(`Lesson ${at + 1}/${passages.length} · ${passage.title}`))}`, room) + (arrows ? `${p.fg(at ? "key" : "dim", " < ")}${p.fg(at + 1 < passages.length ? "key" : "dim", " > ")}` : "");
				sheet.sticky[y] = p.surface(band, w, paletteFor(left.t).card);
				sheet.stickyRects.push({ id: "lesson:heading", x: 0, y, w: room, h: 1, region: "page", mouseOnly: true, act: focus });
				if (arrows) for (const dir of [-1, 1]) sheet.stickyRects.push({ id: `lesson:pager:${dir}`, x: room + (dir < 0 ? 0 : 3), y, w: 3, h: 1, region: "page", mouseOnly: true, key: dir < 0 ? "<" : ">", label: dir < 0 ? "Previous lesson" : "Next lesson", act: () => { if (passages[at + dir]) nav.lesson(step.id, undefined, { lesson: passages[at + dir].id }); } });
			}
			// A legacy lesson has no prose: do not invent a passage or preview its members here.
			const lines = passage?.body ? markdown(passage.body, w - 2).map((line) => ` ${line}`) : [];
			if (note) lines.push(...(lines.length ? [""] : []), p.fg("muted", ` ${note}`));
			sheet.add(lines.length ? lines : [""], "lesson:prose", focus);
			Object.assign(sheet.rects.at(-1)!, { reading: true, focusGutter: true });
			if (members.length) {
				const n = members.filter((item) => fresh(item.id)).length, label = `Cards (${members.length})${n ? ` · ${n} new` : ""}`;
				sheet.aboveFooter = new Sheet(); chips(left, sheet.aboveFooter, [label], () => nav.lesson(step.id, undefined, { lesson: passage!.id, collection: "lesson" }), { keys: { [label]: "c" }, id: "lesson-cards", plain: true });
			}
		} };
}

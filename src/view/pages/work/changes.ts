/** Build's Interval panel: one interval's changed files, then the Work cards that interval made. Both lists always come from the
 * same chosen interval; the latest shows first and < > page through older ones. */
import { fitTo, safeText, W, wrap, type Tone } from "../../theme/paint.ts";
import { paletteFor } from "../../theme/palette.ts";
import { bar, chips, hot, Sheet } from "../../components/sheet.ts";
import { clock, EARLIER, intervalPages, selectedPage } from "./cards.ts";
import { diffCounts } from "../../components/review/text.ts";
import { talkToggle } from "../../components/task-layout.ts";
import { isOn, type Ctx, type Nav } from "../../shell/state.ts";

/** A band heading inside a panel: its title on a full-width fill. */
export function subhead(c: Pick<Ctx, "p" | "t">, title: string, width: number): string {
	const text = fitTo(` ${c.p.bold(title)}`, width);
	return c.p.active ? c.p.surface(text, width, paletteFor(c.t).card) : text;
}
export function intervalPanel(c: Ctx, nav: Nav, width: number): Sheet {
	const { p, s } = c, sheet = new Sheet(), toggle = talkToggle(c, nav, width, false, "Interval"), palette = paletteFor(c.t);
	sheet.sticky = [toggle.line]; sheet.stickyRects = [toggle.rect]; sheet.area = "changes";
	const pages = intervalPages(c), page = selectedPage(c, pages), at = page ? pages.indexOf(page) : -1;
	const open = page && s.changes?.group === page.id ? s.changes : undefined, m = open?.model;
	const focused = !!s.inPanel && !s.modal && !s.listFocus && !s.chatFocus;
	const filled = (text: string, focus: boolean) => focus && p.active ? p.surface(fitTo(text, width), width, palette.focus) : fitTo(text, width);
	const note = (text: string, tone: Tone = "dim") => sheet.add(wrap(p.fg(tone, safeText(text)), Math.max(1, width - 1)).map((line) => fitTo(` ${line}`, width)));
	// The position and its pager share one row: 2/3  <  >
	if (!page) sheet.sticky.push(fitTo(` ${p.fg("muted", "No intervals yet")}`, width));
	else {
		const count = ` ${at + 1}/${pages.length}`, older = at > 0, newer = at < pages.length - 1, x = W(count) + 2;
		const arrow = (ok: boolean, text: string) => p.fg(ok ? focused ? "key" : "muted" : "dim", ok && focused ? p.bold(text) : text);
		sheet.sticky.push(fitTo(`${p.fg("muted", count)}${pages.length > 1 ? `  ${arrow(older, "<")}  ${arrow(newer, ">")}` : ""}`, width));
		if (older) sheet.stickyRects.push({ id: "change:older", x, y: 1, w: 1, h: 1, region: "page", mouseOnly: true, act: () => nav.changes(pages[at - 1].id) });
		if (newer) sheet.stickyRects.push({ id: "change:newer", x: x + 3, y: 1, w: 1, h: 1, region: "page", mouseOnly: true, act: () => nav.changes(pages[at + 1].id) });
		// While the running request is still adding to this interval, say so.
		const run = c.shell.runs?.serving, batch = page.group?.batch;
		if (run?.open && batch && !page.group?.report && (batch.slices.some(({ slice }) => slice === run.slice) || batch.request === run.id)) sheet.sticky.push(fitTo(` ${p.fg("dim", "Changes in progress.")}`, width));
	}
	if (m?.files.length) {
		const controls = new Sheet();
		chips({ ...c, w: width }, controls, ["Note reviewed", "View here"], (label) => {
			if (!m.showing && s.sel.work?.startsWith("change:file:")) m.select(Number(s.sel.work.slice(12)));
			if (label === "Note reviewed") m.mark(); else { m.local(); delete s.scroll["work:changes"]; }
		}, { keys: { "Note reviewed": "n", "View here": "v" }, disabled: (m.active ?? m.file())?.unavailable ? ["View here"] : [], plain: true });
		sheet.stickyRects.push(...controls.rects.map((rect) => ({ ...rect, y: rect.y + sheet.sticky.length })));
		sheet.sticky.push(...controls.lines);
	}
	sheet.sticky.push("");
	if (m?.reader) {
		sheet.add([fitTo(` ${safeText(m.active?.path ?? "")}`, width)]);
		const body = m.lines(c, width);
		sheet.place("change:reader", sheet.lines.length, 0, width, body.length); sheet.lines = sheet.lines.concat(body);
		sheet.rects.at(-1)!.reading = true;
		return sheet;
	}
	const detail = (text: string, tone: Tone = "muted", maxRows = Infinity) => {
		const lines = wrap(safeText(text), Math.max(1, width - 4));
		return lines.slice(0, maxRows).map((line, i) => fitTo(`    ${p.fg(tone, i === maxRows - 1 && lines.length > maxRows ? `${fitTo(line, width - 5).trimEnd()}…` : line)}`, width));
	};
	let rows = 0;
	if (page?.id === EARLIER) note("Cards made before intervals recorded their cards.");
	else {
		sheet.add([subhead(c, "Changed files", width)]);
		if (m) {
			if (m.typing || m.query) sheet.add([fitTo(` / ${safeText(m.query)}${m.typing ? "▏" : ""}`, width)]);
			if (m.notice && m.files.length) sheet.add(detail(m.notice));
			if (m.unreviewed) sheet.add([p.fg("muted", " Unmarked only")]);
			const indices = m.visible();
			for (const index of indices) {
				const item = m.files[index], marked = item.records.filter((file) => m.reviewed.has(file)).length;
				const done = marked === item.records.length, missing = item.records.every((file) => !!file.unavailable);
				const fileId = `change:file:${index}`, focus = isOn(c, fileId), select = () => {
					s.sel.work = fileId;
					m.select(index);
					if (open) open.passive = false;
				};
				const file = index === m.selected ? m.file()! : item.records.at(-1)!, added = item.records[0]?.before === null;
				const lead = `${bar(c, fileId)}${p.bold(p.fg(missing ? "warning" : added ? "success" : "warning", missing ? "!" : added ? "A" : "M"))} `;
				const count = diffCounts(file), mark = done ? ` ${p.fg("success", "✓")}` : marked ? ` ${p.fg("muted", "◐")}` : "";
				const suffix = missing ? p.fg("warning", " Unavailable") : m.missing.has(item.path) ? p.fg("warning", " Missing")
					: ` ${p.fg("success", `+${count.added}`)} ${p.fg("error", `−${count.removed}`)}`;
				const room = Math.max(1, width - W(lead) - W(suffix) - W(mark));
				// Enter or a click opens the diff recorded for this interval; moving the cursor only selects.
				sheet.add([filled(`${lead}${fitTo(p.fg("text", safeText(item.path)), room)}${suffix}${mark}`, focus)], fileId, () => { select(); m.open(); });
				rows++;
				if (index !== m.selected) continue;
				const records = item.records, at = records.indexOf(file);
				// Quiet file rows by default; full paths, provenance and warnings remain reachable.
				sheet.add([
					...(W(safeText(item.path)) > room ? detail(file.path, "accent") : []),
					...(records.length > 1 ? detail(`Diff ${at + 1} of ${records.length}`, "dim") : []),
					...(file.why && isOn(c, fileId) ? detail(file.why, "muted", 2) : []),
					...(file.unavailable ? detail(file.unavailable, "warning") : m.missing.has(file.path) ? detail("Current file missing. The recorded diff is still available.", "warning") : file.changedSince ? detail("Source changed since this snapshot.", "warning") : []),
					...(m.showing && m.active === file && m.mode === "loading" ? detail("Opening diff…", "dim") : []),
				]);
			}
			if (!indices.length && m.files.length) sheet.add(detail("No matching files."));
			// An empty interval says so; an old handback without snapshots says why its files cannot be shown.
			if (!m.files.length) note(m.notice || "No changed files.");
			const total = m.files.reduce((n, file) => n + file.records.length, 0);
			if (total > m.files.length) sheet.add(detail(`${m.reviewed.size}/${total} diffs marked`, "dim"));
		} else if (!page) note("No changed files.");
		sheet.add([""]);
	}
	const cards = page?.cards;
	sheet.add([subhead(c, `${hot(c, "Work cards", 5)}${p.bold(p.fg("text", cards ? ` (${cards.length})` : ""))}`, width)]);
	if (page && cards?.length) { sheet.place("cards:open", sheet.lines.length - 1, 0, width, 1, () => nav.cards(page.id)); sheet.rects.at(-1)!.mouseOnly = true; }
	if (page && !cards) note("This interval was saved before intervals listed their cards.");
	else if (!cards?.length) note("No cards here.");
	for (const card of cards ?? []) {
		const id = `cgroup:${page!.id}:${card.id}`, focus = isOn(c, id), time = card.time === undefined ? "" : ` ${p.fg("dim", clock(card.time))}`;
		sheet.add([filled(`${bar(c, id)}${fitTo(p.fg(card.done ? "muted" : "text", card.title), Math.max(1, width - 1 - W(time)))}${time}`, focus)], id, () => nav.cards(page!.id, card.id));
		rows++;
	}
	// An interval with nothing to list still takes the keys, on its first band, so < > can page from it.
	if (page && !rows && pages.length > 1) sheet.place("change:pager", 0, 0, width, 1);
	return sheet;
}

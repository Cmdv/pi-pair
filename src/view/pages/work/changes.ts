/** Build's Interval panel: independently scrollable files and cards from the same chosen interval. */
import { fitTo, safeText, W, wrap, type Tone } from "../../theme/paint.ts";
import { paletteFor } from "../../theme/palette.ts";
import { bar, Sheet, subhead } from "../../components/sheet.ts";
import { clock, EARLIER, intervalPages, selectedPage } from "./cards.ts";
import { diffCounts } from "../../components/review/text.ts";
import { talkToggle } from "../../components/task-layout.ts";
import { isOn, type Ctx, type Nav } from "../../shell/state.ts";

export function intervalPanel(c: Ctx, nav: Nav, width: number): Sheet {
	const { p, s } = c, sheet = new Sheet(), toggle = talkToggle(c, nav, width, false, "Interval"), palette = paletteFor(c.t);
	sheet.sticky = [toggle.line]; sheet.stickyRects = [toggle.rect]; sheet.area = "changes";
	const pages = intervalPages(c), page = selectedPage(c, pages), at = page ? pages.indexOf(page) : -1;
	const open = page && s.changes?.group === page.id ? s.changes : undefined, m = open?.model;
	const focused = !!s.inPanel && !s.modal && !s.listFocus && !s.chatFocus;
	const filled = (text: string, focus: boolean) => focus && p.active ? p.surface(fitTo(text, width), width, palette.focus) : fitTo(text, width);
	const note = (target: Sheet, text: string) => target.add(wrap(p.fg("dim", safeText(text)), Math.max(1, width - 1)).map((line) => fitTo(` ${line}`, width)));
	// The position and its pager share one row: 2/3  <  >
	if (!page) sheet.sticky.push(fitTo(` ${p.fg("muted", "No intervals yet")}`, width));
	else {
		const count = ` ${at + 1}/${pages.length}`, older = at > 0, newer = at < pages.length - 1, x = W(count) + 2;
		const arrow = (ok: boolean, text: string) => p.fg(ok ? focused ? "key" : "muted" : "dim", ok && focused ? p.bold(text) : text);
		sheet.sticky.push(fitTo(`${p.fg("muted", count)}  ${arrow(older, "<")}  ${arrow(newer, ">")}`, width));
		if (older) sheet.stickyRects.push({ id: "change:older", x, y: 1, w: 1, h: 1, region: "page", mouseOnly: true, act: () => nav.changes(pages[at - 1].id) });
		if (newer) sheet.stickyRects.push({ id: "change:newer", x: x + 3, y: 1, w: 1, h: 1, region: "page", mouseOnly: true, act: () => nav.changes(pages[at + 1].id) });
		// While the running request is still adding to this interval, say so.
		const run = c.shell.runs?.serving, batch = page.group?.batch;
		if (run?.open && batch && !page.group?.report && (batch.slices.some(({ slice }) => slice === run.slice) || batch.request === run.id)) sheet.sticky.push(fitTo(` ${p.fg("dim", "Changes in progress.")}`, width));
	}
	sheet.sticky.push("");
	if (m?.reader) {
		sheet.add([fitTo(` ${safeText(m.active?.path ?? "")}`, width)]);
		if (m.mode === "local") note(sheet, m.status);
		const body = m.lines(c, width);
		sheet.place("change:reader", sheet.lines.length, 0, width, body.length); sheet.lines = sheet.lines.concat(body);
		sheet.rects.at(-1)!.reading = true;
		return sheet;
	}
	const detail = (text: string, tone: Tone = "muted", maxRows = Infinity) => {
		const lines = wrap(safeText(text), Math.max(1, width - 4));
		return lines.slice(0, maxRows).map((line, i) => fitTo(`    ${p.fg(tone, i === maxRows - 1 && lines.length > maxRows ? `${fitTo(line, width - 5).trimEnd()}…` : line)}`, width));
	};
	const cardList = sheet.fixed = new Sheet(), headerRows = sheet.sticky.length;
	cardList.area = "interval-cards";
	// Split the space below the pager, even when one list is empty. On short screens leave a row for each list's content.
	sheet.fixedRows = (available) => Math.min(Math.floor(available / 2), Math.max(2, Math.floor((available - headerRows) / 2)));
	sheet.sticky.push(fitTo(` ${p.fg("dim", "Model · this interval")}`, width));
	sheet.sticky.push(subhead(c, "Changed files", width));
	let rows = 0;
	if (page?.id === EARLIER) note(sheet, "Cards made before intervals recorded their cards.");
	else {
		if (m) {
			if (m.typing || m.query) sheet.add([fitTo(` / ${safeText(m.query)}${m.typing ? "▏" : ""}`, width)]);
			if (m.notice && m.files.length) sheet.add(detail(m.notice));
			if (m.unreviewed) sheet.add([p.fg("muted", " Not viewed yet")]);
			const indices = m.visible();
			for (const index of indices) {
				const item = m.files[index], file = item.records[m.comparisons.get(index) ?? 0];
				const fileId = `change:file:${index}`, focus = isOn(c, fileId), select = () => {
					s.sel.work = fileId;
					m.select(index);
					if (open) open.passive = false;
				};
				const deleted = !!file.unavailable && m.missing.has(item.path);
				const status = deleted ? "Deleted" : file.unavailable ? "Unavailable" : file.before === null ? "+" : "~";
				const lead = `${bar(c, fileId)}${p.bold(p.fg("warning", status))} `;
				const count = diffCounts(file), mark = m.reviewed.has(file) ? ` ${p.fg("taskGreen", "✓")}` : "";
				const suffix = file.unavailable ? "" : m.missing.has(item.path) ? p.fg("warning", " Missing")
					: count ? ` ${p.fg("success", `+${count.added}`)} ${p.fg("error", `−${count.removed}`)}` : p.fg("dim", " Counts unknown");
				const room = Math.max(1, width - W(lead) - W(suffix) - W(mark));
				// Enter or a click opens the diff recorded for this interval; moving the cursor only selects.
				sheet.add([filled(`${lead}${fitTo(p.fg("text", safeText(item.path)), room)}${suffix}${mark}`, focus)], fileId, () => { select(); m.open(); });
				rows++;
				if (index !== m.selected) continue;
				// Quiet file rows by default; full paths, provenance and warnings remain reachable.
				sheet.add([
					...(W(safeText(item.path)) > room ? detail(file.path, "accent") : []),
					...(file.why && isOn(c, fileId) ? detail(file.why, "muted", 2) : []),
					...(!file.unavailable && !count ? detail("Line counts unavailable: bounded diff budget exceeded.", "warning") : []),
					...(item.records.length > 1 ? detail(`${item.records.length} recorded comparisons; [ / ] selects a version.`) : []),
					...(file.unavailable ? detail(`${deleted ? "File no longer exists on disk. " : ""}${file.unavailable}`, "warning") : m.missing.has(file.path) ? detail("Current file missing. The recorded diff is still available.", "warning") : file.changedSince ? detail("Source changed since this snapshot.", "warning") : []),
					...(m.showing && m.active === file && m.mode === "loading" ? detail("Opening diff…", "dim") : []),
				]);
			}
			// Keep a keyboard stop when the last result disappears, so the filter can be cleared here.
			if (!indices.length && m.files.length) { sheet.add(detail("No matching files."), "change:empty"); rows++; }
			// An empty interval says so; an old handback without snapshots says why its files cannot be shown.
			if (!m.files.length) note(sheet, m.notice || "No model file changes recorded.");
		} else if (!page) note(sheet, "No model file changes recorded.");
	}
	const cards = page?.cards;
	cardList.sticky = [subhead(c, `Cards${p.bold(p.fg("text", cards ? ` (${cards.length})` : page ? "" : " (0)"))}`, width)];
	if (page && !cards) note(cardList, "This interval was saved before intervals listed their cards.");
	else if (!cards?.length) note(cardList, "No cards here.");
	for (const card of cards ?? []) {
		const id = `cgroup:${page!.id}:${card.id}`, focus = isOn(c, id), time = card.time === undefined ? "" : ` ${p.fg("dim", clock(card.time))}`;
		cardList.add([filled(`${bar(c, id)}${fitTo(p.fg(card.done ? "muted" : "text", card.title), Math.max(1, width - 1 - W(time)))}${time}`, focus)], id, () => nav.cards(page!.id, card.id));
		rows++;
	}
	// An interval with nothing to list still takes the keys, on its first band, so < > can page from it.
	if (page && !rows && pages.length > 1) sheet.place("change:pager", 0, 0, width, 1);
	return sheet;
}

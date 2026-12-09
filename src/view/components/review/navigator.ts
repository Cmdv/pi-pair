/** A bounded file navigator over frozen model snapshots. Session review marks are not acceptance. */
import { randomUUID } from "node:crypto";
import { Key, matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import type { DiffFile } from "../../../../protocol/diff.ts";
import { closeDiff, diff as showDiff } from "../../../integrations/editor/adapter.ts";
import type { Connected } from "../../../integrations/editor/connection.ts";
import { editorName, editorProblem } from "../../../integrations/editor/messages.ts";
import { comparisonKey } from "../../../app/reviews.ts";
import { fitTo, safeText, spread, wrap } from "../../theme/paint.ts";
import { contentViewport, modalBox } from "../modal-frame.ts";
import { Sheet, hot } from "../sheet.ts";
import { dialogHint, dialogRow } from "../dialog.ts";
import { countLabel, reviewText } from "./text.ts";
import type { Ctx } from "../../shell/state.ts";

type FileRow = { path: string; records: DiffFile[] };
type Options = {
	files: DiffFile[]; request: number; task: string | null; partial: boolean;
	title?: string; compactTitle?: string; comparison?: string; editorExpected?: boolean;
	/** In Interval, the tick means this exact overview was displayed, not that its edits were approved. */
	viewed?: Set<string>; marks?: Set<string>; approved?: Set<string>; missing?: ReadonlySet<string>; scope?: string; notice?: string; handbacks?(): void;
	/** Sidebar diffs are explicitly shown, never opened just by selecting a file. */ manual?: boolean;
	handback?: { index: number; total: number; older?(): void; newer?(): void };
	connection: Promise<Connected | undefined>; current(): boolean; redraw(): void; warn(message: string): void;
};
// Reopening review must wait for the previous navigator's in-flight preview to retire.
const previewQueues = new WeakMap<Options["connection"], Promise<void>>();
export type Review = ReturnType<typeof reviewNavigator>;
function fileRows(records: DiffFile[]): FileRow[] {
	const grouped = new Map<string, FileRow>();
	for (const record of records) {
		if (!grouped.has(record.path)) grouped.set(record.path, { path: record.path, records: [] });
		grouped.get(record.path)!.records.push(record);
	}
	return [...grouped.values()];
}
export function reviewNavigator(options: Options) {
	const warn = (message: string) => { try { options.warn(message); } catch { /* Retired UI; cleanup must still finish. */ } };
	const files = fileRows(options.files), marks = options.viewed ?? options.marks;
	const reviewed = new Set(options.files.filter((file) => !file.unavailable && (marks?.has(comparisonKey(file)) || options.approved?.has(comparisonKey(file))))), comparisons = new Map<number, number>();
	function displayed(file: DiffFile) {
		if (!options.viewed || file.unavailable) return;
		const key = comparisonKey(file); options.viewed.add(key);
		// A live refresh may have replaced the row while the editor was opening the older snapshot.
		const current = files.find((row) => row.path === file.path)?.records.find((record) => comparisonKey(record) === key);
		if (current) reviewed.add(current);
	}
	const notice = () => options.notice ?? (files.length ? "" : "No recorded file changes.");
	let closed = false, running = false, revision = 0, pending: { revision: number; focus: boolean; file?: DiffFile; hide?: boolean } | undefined;
	let shown: { connection: Connected; id: string } | undefined;
	const text = reviewText();
	const live = () => !closed && options.current();
	async function release() {
		const previous = shown;
		if (!previous) return;
		if (!previous.connection.signal.aborted) await closeDiff(previous.connection.send, previous.id, previous.connection.signal);
		if (shown === previous) shown = undefined;
	}
	async function pump() {
		if (running) return;
		running = true;
		const previous = previewQueues.get(options.connection);
		let unlock!: () => void;
		const finished = new Promise<void>((resolve) => { unlock = resolve; });
		previewQueues.set(options.connection, finished);
		try {
			await previous;
			while (pending && live()) {
				const next = pending; pending = undefined;
				let editor = shown?.connection.editor;
				try {
					await release();
					if (!live() || next.revision !== revision || next.hide) continue;
					const connection = await options.connection; editor = connection?.editor;
					if (!live() || next.revision !== revision) continue;
					const file = next.file;
					if (!file || file.unavailable || file.before === file.after || options.missing?.has(file.path) || !connection || connection.signal.aborted || !connection.capabilities.has("diff") || !connection.capabilities.has("diff_close")) {
						model.mode = "local"; model.status = file?.unavailable ?? (file && file.before === file.after ? "Recorded before/after text is identical." : file && options.missing?.has(file.path) ? "Current file missing · viewing the recorded diff in Pair." : !connection && !options.editorExpected ? "Review inline in Pair · PgUp/PgDn scroll the diff." : `${editorProblem(editor, "The diff preview is unavailable.")} Review inline in Pair · PgUp/PgDn scroll the diff.`);
						if ((next.focus || options.manual) && file && !file.unavailable) { model.reader = true; displayed(file); }
						continue;
					}
					const id = randomUUID(); shown = { connection, id };
					await showDiff(connection.send, { phase: "review", id, request: options.request, task: options.task,
						partial: options.partial, files: [file], ...(next.focus ? { focus: true } : {}) }, connection.signal);
					if (!live() || next.revision !== revision) { await release(); continue; }
					model.mode = "editor"; model.status = `Preview is open in ${editorName(editor)}.`; displayed(file);
				} catch (error) {
					// Even a failed acknowledgement can have opened a tab. Retire only our id.
					try { await release(); } catch { /* Retain the id: retry on close; never open another over it. */ }
					if (live() && next.revision === revision) {
						model.mode = "local"; model.status = `${safeText(editorProblem(editor, (error as Error).message))} Enter views this diff in Pair.`;
						if ((next.focus || options.manual) && next.file && !next.file.unavailable) { model.reader = true; displayed(next.file); }
					}
				}
			}
		} finally {
			running = false;
			try {
				if (!live()) { try { await release(); } catch (error) { warn(`The review preview could not close. Close it in ${editorName(shown?.connection.editor)}, then try again.`); } }
				else options.redraw();
			} finally {
				if (previewQueues.get(options.connection) === finished) previewQueues.delete(options.connection);
				unlock();
			}
		}
	}
	const model = {
		kind: "review" as const, overview: !!options.viewed, title: options.title ?? (options.scope ? `Review changes · ${options.scope}` : "Review changes"), files, reviewed, comparisons,
		comparison: options.comparison ?? "Recorded before → model result · this interval", compactTitle: options.compactTitle,
		scope: options.comparison ?? `${options.scope ?? "Current conversation"} / ${options.task ?? "this Work"}${options.partial ? " · partial request" : ""}`, valid: options.current,
		notice: notice(), missing: options.missing ?? new Set<string>(), handbacks: options.handbacks, handback: options.handback,
		selected: files.length ? 0 : -1, top: 0, rows: 1, detailTop: 0, detailEnd: 0, detailRows: 1,
		query: "", typing: false, unreviewed: false, pane: "files" as "files" | "details",
		reader: false, showing: false, active: undefined as DiffFile | undefined, readerTop: 0, readerEnd: 0, readerRows: 1,
		mode: "loading" as "loading" | "editor" | "local", status: options.viewed ? "Enter to view the recorded diff." : "Loading preview…",
		/** Refresh the inventory, not the open comparison, preview queue or reader position. */
		update(next: Pick<Options, "files" | "approved" | "missing" | "request" | "partial" | "scope" | "notice">) {
			const selectedPath = files[model.selected]?.path;
			const chosen = new Map(files.map((row, index) => [row.path, { key: comparisonKey(row.records[comparisons.get(index) ?? 0]), index: comparisons.get(index) ?? 0 }]));
			const previous = new Map(files.flatMap((row) => row.records.map((file) => [comparisonKey(file), file] as const)));
			const previousMarks = new Set([...reviewed].map(comparisonKey));
			const records = next.files.map((file) => {
				const old = previous.get(comparisonKey(file));
				return old && old.unavailable === file.unavailable && old.why === file.why && old.changedSince === file.changedSince ? old : file;
			});
			Object.assign(options, next);
			files.splice(0, files.length, ...fileRows(records)); comparisons.clear(); reviewed.clear();
			files.forEach((row, index) => {
				const was = chosen.get(row.path), same = row.records.findIndex((file) => comparisonKey(file) === was?.key);
				comparisons.set(index, same >= 0 ? same : Math.min(was?.index ?? 0, row.records.length - 1));
				for (const file of row.records) if (!file.unavailable && (previousMarks.has(comparisonKey(file)) || marks?.has(comparisonKey(file)) || options.approved?.has(comparisonKey(file)))) reviewed.add(file);
			});
			model.selected = files.findIndex((row) => row.path === selectedPath);
			const visible = model.visible();
			if (!visible.includes(model.selected)) model.selected = visible[0] ?? -1;
			model.title = options.title ?? (options.scope ? `Review changes · ${options.scope}` : "Review changes");
			model.scope = options.comparison ?? `${options.scope ?? "Current conversation"} / ${options.task ?? "this Work"}${options.partial ? " · partial request" : ""}`;
			model.notice = notice(); model.missing = options.missing ?? new Set<string>();
		},
		visible() {
			const query = model.query.toLowerCase();
			return files.flatMap((row, index) => (!query || `${row.path} ${row.records.map((file) => file.why ?? "").join(" ")}`.toLowerCase().includes(query))
				&& (!model.unreviewed || row.records.some((file) => !reviewed.has(file) || options.viewed && model.showing && model.active === file)) ? [index] : []);
		},
		file(): DiffFile | undefined { return files[model.selected]?.records[comparisons.get(model.selected) ?? 0]; },
		preview(focus = false) {
			if (closed) return;
			const file = model.file(); if (options.manual && (!file || file.unavailable)) return;
			pending = { revision: ++revision, focus, file }; model.active = file; model.showing = !!file && !file.unavailable; model.readerTop = 0; model.mode = "loading"; model.status = "Loading preview…";
			// A burst of keys, including keys while an acknowledgement is pending, keeps only the latest selection.
			queueMicrotask(() => { void pump().catch((error) => warn(`Could not update the review preview: ${String(error)}`)); }); options.redraw();
		},
		hide() {
			if (closed || !model.showing && !model.reader) return;
			model.showing = false; model.reader = false; model.active = undefined;
			if (options.viewed && model.unreviewed) model.filter();
			pending = { revision: ++revision, focus: false, hide: true };
			queueMicrotask(() => { void pump().catch((error) => warn(`Could not update the review preview: ${String(error)}`)); }); options.redraw();
		},
		select(index: number, comparison = comparisons.get(index) ?? 0) {
			if (index === model.selected && comparison === (comparisons.get(index) ?? 0)) return;
			model.selected = index; comparisons.set(index, comparison); model.detailTop = 0;
			if (!options.manual) { model.readerTop = 0; model.preview(); }
		},
		filter() { const visible = model.visible(); if (!visible.includes(model.selected)) model.select(visible[0] ?? -1); model.top = 0; },
		move(by: number) {
			const visible = model.visible(), at = visible.indexOf(model.selected);
			if (visible.length) model.select(visible[Math.max(0, Math.min(visible.length - 1, at + by))]);
		},
		next() {
			const choices = model.visible().flatMap((index) => files[index].records.map((file, comparison) => ({ index, comparison, file })));
			const at = choices.findIndex(({ file }) => file === model.file());
			for (let i = 1; i <= choices.length; i++) {
				const next = choices[(at + i) % choices.length];
				if (!next.file.unavailable && !reviewed.has(next.file)) { model.select(next.index, next.comparison); return; }
			}
		},
		mark() {
			if (options.viewed) return;
			// An open comparison owns m; with no preview, review the selected snapshot directly.
			const file = options.manual && model.showing ? model.active : model.file();
			if (!live() || !file || file.unavailable) return;
			if (options.manual) {
				const key = comparisonKey(file);
				if (!options.approved?.has(key)) options.marks?.add(key);
				// The reader may still show an older snapshot of a file that changed again.
				for (const row of files) for (const record of row.records) if (!record.unavailable && comparisonKey(record) === key) reviewed.add(record);
				model.hide();
			} else if (!options.approved?.has(comparisonKey(file))) {
				if (reviewed.delete(file)) options.marks?.delete(comparisonKey(file));
				else { reviewed.add(file); options.marks?.add(comparisonKey(file)); }
			}
			model.filter();
		},
		open() {
			const file = model.file(); if (!file || file.unavailable) return;
			if (options.manual) {
				if (model.showing && model.active === file) return;
				model.reader = false; model.preview(false);
			} else if (model.mode === "local") { model.reader = true; options.redraw(); }
			else model.preview(true);
		},
		local() {
			const file = !options.viewed && model.showing ? model.active : model.file(); if (!live() || !file || file.unavailable) return;
			model.hide(); model.active = file; model.showing = true; model.reader = true; model.readerTop = 0; displayed(file); options.redraw();
		},
		text() { return text.text(options.manual ? model.active : model.file()); },
		lines(c: Ctx, width: number) {
			const file = options.manual ? model.active : model.file();
			const count = model.files[model.selected]?.records.length ?? 0;
			return [...wrap(c.p.fg("dim", `${model.comparison} · ${file ? countLabel(file) : ""}${count > 1 ? ` · comparison ${(model.comparisons.get(model.selected) ?? 0) + 1}/${count}` : ""} · PgUp/PgDn scroll`), width),
				...(options.comparison && file?.why ? wrap(c.p.fg("muted", safeText(file.why)), width) : []),
				...(file && model.missing.has(file.path) ? wrap(c.p.fg("warning", "Current file missing. This is the recorded diff, not a reconstructed file."), width) : []), ...text.lines(file, c, width)];
		},
		close() { if (closed) return; closed = true; pending = undefined; if (!running) void release().catch((error) => warn(`Could not close the review preview: ${String(error)}`)); },
	};
	return model;
}

/** All review navigation is local; Escape never accepts a report or starts a model request. */
export function reviewKey(m: Review, data: string, close: () => void) {
	const up = matchesKey(data, Key.up), down = matchesKey(data, Key.down), pgUp = matchesKey(data, Key.pageUp), pgDown = matchesKey(data, Key.pageDown);
	if (m.typing) {
		if (matchesKey(data, Key.escape)) { m.query = ""; m.typing = false; }
		else if (matchesKey(data, Key.enter)) m.typing = false;
		else if (matchesKey(data, Key.backspace)) m.query = [...m.query].slice(0, -1).join("");
		else if (!/[\x00-\x1f\x7f]/.test(data)) m.query += data;
		m.filter(); return;
	}
	if (data === "e") { m.handbacks?.(); return; }
	if (matchesKey(data, Key.left) || matchesKey(data, Key.right)) {
		(matchesKey(data, Key.left) ? m.handback?.older : m.handback?.newer)?.(); return;
	}
	if ((data === "[" || data === "]") && (m.files[m.selected]?.records.length ?? 0) > 1) {
		const count = m.files[m.selected].records.length, reading = m.reader;
		m.select(m.selected, ((m.comparisons.get(m.selected) ?? 0) + (data === "[" ? count - 1 : 1)) % count);
		if (reading && m.overview) m.open();
		return;
	}
	if (m.reader) {
		if (matchesKey(data, Key.escape)) { if (m.overview) m.hide(); else m.reader = false; return; }
		if (up || down || pgUp || pgDown) m.readerTop = Math.max(0, Math.min(m.readerEnd, m.readerTop + (up || pgUp ? -1 : 1) * (pgUp || pgDown ? m.readerRows : 1)));
		else if (matchesKey(data, Key.home)) m.readerTop = 0;
		else if (matchesKey(data, Key.end)) m.readerTop = m.readerEnd;
		else if (data === "m") m.mark();
		return;
	}
	if (matchesKey(data, Key.escape)) { if (m.overview && m.showing) m.hide(); else if (m.query) { m.query = ""; m.filter(); } else close(); }
	else if (data === "/" || data === "f") m.typing = true;
	else if (data === "u") { m.unreviewed = !m.unreviewed; m.filter(); }
	else if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) m.pane = m.pane === "files" ? "details" : "files";
	else if (up || down || pgUp || pgDown) {
		const by = (up || pgUp ? -1 : 1) * (pgUp || pgDown ? m.pane === "files" ? m.rows : m.detailRows : 1);
		if (m.pane === "files") m.move(by); else m.detailTop = Math.max(0, Math.min(m.detailEnd, m.detailTop + by));
	} else if (matchesKey(data, Key.home) || matchesKey(data, Key.end)) {
		if (m.pane === "files") m.move(matchesKey(data, Key.home) ? -Infinity : Infinity);
		else m.detailTop = matchesKey(data, Key.home) ? 0 : m.detailEnd;
	} else if (data === "[" || data === "]") {
		const count = m.files[m.selected]?.records.length ?? 0;
		if (count) m.select(m.selected, ((m.comparisons.get(m.selected) ?? 0) + (data === "[" ? count - 1 : 1)) % count);
	} else if (data === "m") m.mark();
	else if (data === "n") m.next();
	else if (data === "v" && m.file() && !m.file()!.unavailable) { if (m.overview) m.local(); else m.reader = true; }
	else if (matchesKey(data, Key.enter)) m.open();
}

export function reviewCard(c: Ctx, m: Review, width: number, maxH: number, close: () => void): Sheet {
	const { p } = c, sheet = new Sheet(), w = Math.max(1, width - 4);
	const line = (text: string) => ` ${fitTo(text, w)}`;
	const file = m.file(), selected = m.files[m.selected], visible = m.visible();
	// Leave room for headings/details, but do not stretch a two-file review into a screen of blank rows.
	const h = Math.max(1, Math.min(maxH, m.reader ? maxH : Math.max(4, visible.length) + 14));
	// If optional header rows cannot fit, keep an explicit local baseline in the frame itself.
	const heading = h < 9 ? m.compactTitle ?? m.title : m.title;
	const title = `${width < 60 ? heading.replace("Review changes · ", "") : heading}${m.handback ? ` · ${m.handback.index + 1}/${m.handback.total}` : ""}`;
	const frame = () => modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("pageHeading", truncateToWidth(title, width - 6)))} `, right: dialogHint(c) });
	const back = m.reader || m.overview && m.showing;
	sheet.fixed = dialogRow(c, [back ? "Back" : "Close"], -1, width - 2);
	sheet.fixed.rects[0].act = () => { if (!back) close(); else if (m.overview) m.hide(); else m.reader = false; };
	const filterLabel = m.unreviewed ? m.overview ? "Not viewed yet" : "Unreviewed" : "All files";
	const header = [line(p.fg("dim", m.query || m.typing ? `Filter: ${safeText(m.query)}${m.typing ? "█" : ""} · ${filterLabel}`
			: `${safeText(m.scope)} · ${filterLabel}`)),
		line(p.fg("muted", m.overview ? `${m.files.length} files · ${m.reviewed.size} viewed` : `${m.files.length} files · ${m.files.reduce((n, row) => n + row.records.length, 0)} diffs · ${m.reviewed.size} reviewed`)),
		...(m.files.length && m.notice ? wrap(p.fg("muted", safeText(m.notice)), w).map(line) : [])];
	// Borders and actions stay pinned; shrink optional chrome before content.
	const toolbar = new Sheet();
	if (m.handbacks && h >= 6) {
		let x = 1, text = "";
		for (const [id, label, act] of [["older", "← Older", m.handback?.older], ["handbacks", "Earlier handbacks", m.handbacks], ["newer", "Newer →", m.handback?.newer]] as const) {
			text += (id === "handbacks" ? hot(c, label, 0) : p.fg(act ? "accent" : "dim", label)) + " ";
			if (act) toolbar.place(`review:${id}`, 0, x, label.length, 1, act);
			x += label.length + 1;
		}
		toolbar.lines = [line(text)];
	}
	const innerH = h - 4 - toolbar.lines.length; // two borders, divider, Close/Back
	const head = header.slice(0, Math.max(0, innerH - 3)), room = Math.max(1, innerH - head.length);
	sheet.sticky = [...toolbar.lines, ...head]; sheet.stickyRects = toolbar.rects;
	if (m.reader) {
		const body = m.lines(c, w);
		const view = { top: m.readerTop, rows: m.readerRows, end: m.readerEnd };
		sheet.lines = contentViewport(p, body, w, room, view).map(line);
		m.readerTop = view.top; m.readerRows = view.rows; m.readerEnd = view.end;
		return frame();
	}
	const detailH = room >= 7 ? Math.min(8, Math.floor(room / 2)) : room >= 3 ? 1 : 0;
	m.rows = Math.max(1, room - detailH - (detailH ? 1 : 0));
	const view = { top: m.top, rows: m.rows, end: 0 };
	const files = visible.map((index) => {
		const item = m.files[index], on = index === m.selected, marked = item.records.filter((record) => m.reviewed.has(record)).length;
		const status = item.records.some((record) => record.unavailable) ? m.missing.has(item.path) ? "deleted" : "unavailable" : m.missing.has(item.path) ? "missing" : item.records.some((record) => record.changedSince) ? "changed since" : `${item.records.length} diff${item.records.length === 1 ? "" : "s"}`;
		const symbol = marked === item.records.length ? "✓" : marked ? "◐" : "○", tone = on ? "controlFocus" : "text";
		const label = `${on ? p.fg(m.pane === "files" ? "controlFocus" : "selection", "▌") : " "} ${p.fg(m.overview && marked ? "taskGreen" : tone, symbol)} ${p.fg(tone, safeText(item.path))}`;
		return spread(label, p.fg("dim", item.records[0].unavailable ? status : countLabel(item.records[m.comparisons.get(index) ?? 0])), w);
	});
	if (!files.length) files.push(...wrap(p.fg("dim", !m.files.length ? safeText(m.notice) : "No files match. Clear the filter or show all files."), w));
	sheet.lines = contentViewport(p, files, w, m.rows, view, { focus: { y: visible.indexOf(m.selected), h: 1 }, reveal: true }).map(line); m.top = view.top;
	visible.slice(m.top, m.top + m.rows).forEach((index, row) => sheet.place(`review:file:${index}`, row, 0, width - 2, 1, () => { m.pane = "files"; m.select(index); if (m.overview) m.open(); }));
	const detail = file && selected ? [
		p.fg("accent", safeText(selected.path)),
		p.fg("muted", safeText(file.why ?? "No explanation was recorded for this file.")),
		...(m.overview ? [] : [p.fg("text", `Diff ${(m.comparisons.get(m.selected) ?? 0) + 1} of ${selected.records.length} · requests ${file.requests?.join(", ") ?? "unknown"}${m.reviewed.has(file) ? " · reviewed" : ""}`)]),
		...(m.missing.has(file.path) ? [p.fg("warning", file.unavailable ? "File no longer exists on disk; no recorded diff is available." : "Current file missing; the recorded diff is still available.")] : file.changedSince ? [p.fg("warning", "Source changed since this snapshot; this is not the current file.")] : []),
		p.fg(file.unavailable ? "warning" : "dim", safeText(file.unavailable ?? m.status)),
		p.fg("dim", m.comparison),
	] : [p.fg("dim", !m.files.length ? safeText(m.notice) : "No comparison selected.")];
	const details = detail.flatMap((text) => wrap(text, w));
	const detailView = { top: m.detailTop, end: m.detailEnd, rows: m.detailRows };
	const detailLines = contentViewport(p, details, w, detailH, detailView).map(line);
	m.detailTop = detailView.top; m.detailEnd = detailView.end; m.detailRows = Math.max(1, detailView.rows);
	if (detailH) {
		const details = sheet.aboveFooter = new Sheet();
		details.add([line(spread(p.fg(m.pane === "details" ? "controlFocus" : "borderMuted", "╌ Details"), p.fg("dim", `${visible.length ? visible.indexOf(m.selected) + 1 : 0}/${visible.length} files`), w)), ...detailLines]);
		details.place("review:details", 0, 0, width - 2, detailH + 1, () => { m.pane = "details"; });
	}
	return frame();
}

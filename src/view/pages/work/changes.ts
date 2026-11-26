/** Model-driven Work's bounded Changes list, above independently scrolling Cards. */
import { historyFor } from "../../../core/work/history.ts";
import { reviewGroups } from "../../../app/reviews.ts";
import { fitTo, rule, safeText, W, wrap, type Tone } from "../../theme/paint.ts";
import { paletteFor } from "../../theme/palette.ts";
import { bar, chips, section, Sheet } from "../../components/sheet.ts";
import { groupsOf } from "./cards.ts";
import { diffCounts } from "../../components/review/text.ts";
import { talkToggle } from "../../components/task-layout.ts";
import { isOn, type Ctx, type Nav } from "../../shell/state.ts";

const firstLine = (text: string) => safeText(text).split("\n").find((line) => line.trim())?.replace(/^[#>*\s]+/, "").trim() ?? "";

export function changesPanel(c: Ctx, nav: Nav, width: number, stacked = false): Sheet {
	const { p, s, shell, ctx } = c, sheet = new Sheet(), toggle = talkToggle(c, nav, width, false, "Changes"), palette = paletteFor(c.t);
	sheet.sticky = [toggle.line];
	sheet.stickyRects = [toggle.rect]; sheet.area = "changes";
	const groups = reviewGroups(shell.reviewBatches(ctx.cwd), historyFor(shell.work(ctx.cwd), "work", shell.selectedTask(ctx.cwd)?.id));
	const open = s.changes, m = open?.model;
	if (m?.files.length) {
		const controls = new Sheet();
		chips({ ...c, w: width }, controls, ["Note reviewed", "View here"], (label) => {
			if (!m.showing && s.sel.work?.startsWith("change:file:")) m.select(Number(s.sel.work.slice(12)));
			if (label === "Note reviewed") m.mark(); else { m.local(); delete s.scroll["work:changes"]; }
		}, { keys: { "Note reviewed": "n", "View here": "v" }, disabled: (m.active ?? m.file())?.unavailable ? ["View here"] : [], plain: true });
		sheet.stickyRects.push(...controls.rects.map((rect) => ({ ...rect, y: rect.y + sheet.sticky.length })));
		sheet.sticky.push(...controls.lines, "");
	}
	const selected = groups.find((group) => group.id === s.changesSelected) ?? groups.at(-1);
	const at = selected ? groups.indexOf(selected) : -1;
	const tinted = (text: string, focus: boolean, heading = false) => p.active && (focus || heading)
		? p.surface(text, width, focus ? palette.review.focus : palette.review.heading) : fitTo(text, width);
	const detail = (text: string, tone: Tone = "muted", maxRows = Infinity) => {
		const lines = wrap(safeText(text), Math.max(1, width - 4));
		return lines.slice(0, maxRows).map((line, i) => fitTo(`    ${p.fg(tone, i === maxRows - 1 && lines.length > maxRows ? `${fitTo(line, width - 5).trimEnd()}…` : line)}`, width));
	};
	if (groups.length > 1) {
		const older = at > 0, newer = at < groups.length - 1, right = "Newer >", x = Math.max(10, width - right.length);
		sheet.add([`${p.fg(older ? "accent" : "dim", "< Older")}${fitTo(p.fg("muted", `  ${at + 1}/${groups.length}`), x - 7)}${p.fg(newer ? "accent" : "dim", right)}`]);
		if (older) { sheet.place("change:older", 0, 0, 7, 1, () => nav.changes(groups[at - 1].id)); sheet.rects.at(-1)!.mouseOnly = true; }
		if (newer) { sheet.place("change:newer", 0, x, right.length, 1, () => nav.changes(groups[at + 1].id)); sheet.rects.at(-1)!.mouseOnly = true; }
	}
	if (selected) {
		const id = `change:group:${selected.id}`, expanded = s.changesDescription === selected.id, focus = isOn(c, id);
		const run = shell.runs.serving, live = run?.open && selected.batch?.slices.some(({ slice }) => slice === run.slice);
		const summary = safeText(selected.report?.summary ?? (live ? "Changes in progress." : "Saved changes.")).trim();
		const lead = `${bar(c, id)} ${expanded ? "▾" : "▸"} `, room = Math.max(1, width - W(lead) - 1), lines = wrap(summary, room);
		const show = () => nav.changes(selected.id), tone = focus ? "controlFocus" : "text";
		const title = !expanded && lines.length > 1 ? `${fitTo(lines[0], room - 1).trimEnd()}…` : lines[0];
		sheet.add([tinted(`${lead}${p.bold(p.fg(tone, title))}`, focus, true)], id, show, show);
		if (expanded) sheet.add(lines.slice(1).map((line) => fitTo(`${" ".repeat(W(lead))}${p.fg("text", line)}`, width)));
	}
	if (m?.reader) {
		sheet.add([fitTo(` ${safeText(m.active?.path ?? "")}`, width)]);
		const body = m.lines(c, width);
		sheet.place("change:reader", sheet.lines.length, 0, width, body.length); sheet.lines = sheet.lines.concat(body);
		sheet.rects.at(-1)!.reading = true;
	} else {
		if (!groups.length) sheet.add(wrap(p.fg("muted", " No changes yet. Completed edits appear here as the model works."), width));
		for (const group of selected ? [selected] : []) {
			if (open?.group === group.id && m) {
				sheet.add([""]);
				if (m.typing || m.query) sheet.add([fitTo(` / ${safeText(m.query)}${m.typing ? "▏" : ""}`, width)]);
				if (m.notice) sheet.add(detail(m.notice));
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
					const tone = missing ? "warning" : done ? "success" : "muted";
					const lead = `${bar(c, fileId)} ${p.fg(tone, missing ? "!" : done ? "✓" : marked ? "◐" : "○")} `;
					const file = index === m.selected ? m.file()! : item.records.at(-1)!;
					const count = diffCounts(file), name = p.fg(focus ? "controlFocus" : "text", safeText(item.path));
					const suffix = missing ? p.fg("warning", " Unavailable") : m.missing.has(item.path) ? p.fg("warning", " Missing")
						: ` ${p.fg("success", `+${count.added}`)} ${p.fg("warning", `−${count.removed}`)}`;
					const room = Math.max(1, width - W(lead) - W(suffix));
					sheet.add([tinted(`${lead}${fitTo(name, room)}${suffix}`, focus)], fileId, () => { select(); m.open(); }, select);
					if (index !== m.selected) continue;
					const records = item.records, at = records.indexOf(file);
					// Quiet file rows by default; full paths, provenance and warnings remain reachable.
					sheet.add([
						...(W(safeText(item.path)) > room ? detail(file.path, "accent") : []),
						...(records.length > 1 ? detail(`Diff ${at + 1} of ${records.length}`, "dim") : []),
						...(s.changesDescription === group.id && file.why ? detail(file.why, "muted", 2) : []),
						...(file.unavailable ? detail(file.unavailable, "warning") : m.missing.has(file.path) ? detail("Current file missing. The recorded diff is still available.", "warning") : file.changedSince ? detail("Source changed since this snapshot.", "warning") : []),
						...(m.showing && m.active === file && m.mode === "loading" ? detail("Opening diff…", "dim") : []),
					]);
				}
				if (!indices.length && m.files.length) sheet.add(detail("No matching files."));
				const total = m.files.reduce((n, file) => n + file.records.length, 0);
				if (total > m.files.length) sheet.add(detail(`${m.reviewed.size}/${total} diffs marked`, "dim"));
			}
			sheet.add([""]);
		}
	}
	const cards = new Sheet(), cardGroups = groupsOf(c), count = cardGroups.reduce((n, group) => n + group.cards.length, 0);
	if (!count) return sheet;
	cards.sticky = [p.fg("pageBorder", rule(width)), section(c, "Cards", count ? `· ${count}` : "")];
	cards.add([fitTo(p.fg("muted", " Notes and guidance on your code."), width)]);
	for (const group of cardGroups) for (const card of group.cards) {
		const id = `cgroup:${group.id}:${card.id}`, focus = isOn(c, id), title = firstLine(card.pinned.text);
		cards.add([tinted(`${bar(c, id)} ${p.fg(card.done ? "success" : "muted", card.done ? "✓" : "○")} ${p.fg(focus ? "controlFocus" : "text", title)}`, focus)], id, () => nav.cards(group.id, card.id));
	}
	if (stacked) { sheet.add(cards.sticky); const y = sheet.lines.length; sheet.add(cards.lines); sheet.take(cards, 0, y, width); }
	else { sheet.fixed = cards; sheet.fixedRows = Math.max(3, Math.min(6, Math.floor((c.h ?? 30) / 4))); }
	return sheet;
}

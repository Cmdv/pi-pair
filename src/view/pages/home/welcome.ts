/** A borderless welcome, automatic for an empty project and optional from a populated library. */
import { compositeTuiLine, sliceByColumn, stripTerminalSequences } from "@earendil-works/pi-tui";
import { W, wrap } from "../../theme/paint.ts";
import { Sheet, chips, hot, NEW_WORK_KEY } from "../../components/sheet.ts";
import type { Ctx, Nav } from "../../shell/state.ts";
import { homeArt, homeRingRow } from "./animation.ts";
import { leaveWelcome, pullRows, PULL_START } from "./pull.ts";

export function welcomeHome(c: Ctx, nav: Nav, sheet: Sheet, count = 0): Sheet {
	const { p, s } = c, room = Math.max(1, c.viewportWidth ?? c.w);
	sheet.fullWidth = true;
	s.sel.home ??= "a:New plan";
	const center = (line: string) => " ".repeat(Math.max(0, Math.floor((room - W(line)) / 2))) + line;
	const question = wrap(p.bold(p.fg("text", "What would you like to work on?")), room);
	const tagline = wrap(p.fg("muted", "Plan to decide; Work to start."), room);
	const note = wrap(p.fg("dim", "Pi chat is separate. ") + hot(c, "i", 0, "dim") + p.fg("dim", " writes to Pi, not to a Plan."), room);
	const controls = new Sheet();
	const browse = `Browse plans & works (${count})`, keys = { "New plan": "P", "New work": NEW_WORK_KEY, [browse]: "*" };
	const act = (label: string) => label === browse ? leaveWelcome(s) : label === "New plan" ? nav.newPlan() : nav.startWork();
	chips({ ...c, w: room }, controls, count ? ["New plan", "New work", browse] : ["New plan", "New work"], act, { lead: "", keys });
	const below = question.length + tagline.length + controls.lines.length + note.length + 2;
	const rows = Math.min(32, (c.h ?? 24) - sheet.lines.length - below);
	const pull = s.homeWelcome?.pull;
	// A resize can move the target underneath the snapshot. Drop that snapshot instead of stretching it.
	if (pull && s.homeMotion && (pull.width !== room || pull.height !== c.h || rows < 3)) {
		s.homeWelcome!.pull = undefined; s.homeMotion.opening = Math.max(0, s.homeMotion.opening);
	} else if (pull && s.homeMotion) {
		const motion = s.homeMotion, elapsed = motion.opening - PULL_START;
		motion.visible = c.visibleFrame !== false;
		const lines = pullRows(pull, elapsed, Math.min(pull.rows.length - 1, homeRingRow(room, rows)));
		const painted = s.modal ? lines.map(line => p.fg("dim", stripTerminalSequences(line))) : lines.slice();
		// Paint the emerging ring over the last dots at its final size and position.
		if (motion.opening > 0) homeArt(c, room, rows).forEach((line, y) => {
			const text = stripTerminalSequences(line), x = text.search(/\S/), width = text.trimEnd().length - x;
			if (x >= 0 && y < painted.length) painted[y] = compositeTuiLine(painted[y], s.modal ? p.fg("dim", text.trim()) : sliceByColumn(line, x, width), x, width, room);
		});
		// Body and footer share one set of trajectories; only the shell's utility buttons stay live here.
		sheet.homePullFooter = painted.pop();
		sheet.add(painted);
		return sheet;
	}
	const art = homeArt(c, room, rows);
	// Dim the frozen frame, not the dialog or the cached full-colour artwork.
	sheet.add(s.modal ? art.map(line => c.t.fg("dim", stripTerminalSequences(line))) : art);
	const intro = sheet.lines.length;
	sheet.add([...question, ...tagline].map(center));
	sheet.add([""]);
	const left = Math.max(0, Math.floor((room - Math.max(...controls.lines.map(W))) / 2));
	sheet.take(controls, left, sheet.lines.length, room - left);
	sheet.add(controls.lines.map(line => " ".repeat(left) + line));
	for (const rect of sheet.rects.filter(rect => rect.id.startsWith("a:"))) rect.revealFrom = intro;
	sheet.add(["", ...note.map(center)]);
	return sheet;
}

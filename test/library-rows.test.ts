import assert from "node:assert/strict";
import { test } from "node:test";
import { basename } from "node:path";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { backgroundAnsi, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import type { Entry } from "../src/app/workspace/queries.ts";
import { homeLibrary, itemRow, lifecycleList } from "../src/view/components/library.ts";
import { modalCard } from "../src/view/components/modal.ts";
import { modalViewport, viewportState } from "../src/view/components/modal-frame.ts";
import { listRow } from "../src/view/components/sheet.ts";
import { painter } from "../src/view/theme/paint.ts";
import { paletteFor } from "../src/view/theme/palette.ts";
import type { Ctx, Nav } from "../src/view/shell/state.ts";
import { navigation, KEY } from "./fixtures/navigation.ts";

const item = (id: string, fields: Partial<Entry> = {}): Entry => ({ id, kind: "work", title: id, created: new Date().toISOString(), changed: new Date().toISOString(), open: true, note: "", onPlan: false, sessions: [], status: "open", ...fields });
function context(width = 130, appearance: "dark" | "light" = "dark") {
	initTheme(appearance);
	return { p: painter(theme, true), t: theme, w: width, ctx: { cwd: process.cwd() }, s: { place: "work", sel: {}, filters: {}, listing: { work: true }, modalSel: 0 }, shell: { subject: "current" } } as unknown as Ctx;
}
const bg = (c: Ctx) => { const palette = paletteFor(c.t); return { stripe: backgroundAnsi(palette.list.stripe, c.t.getColorMode()), focus: backgroundAnsi(palette.focus, c.t.getColorMode()) }; };
const column = (row: string, text: string) => { const plain = stripTerminalSequences(row); assert.ok(plain.includes(text), plain); return visibleWidth(plain.slice(0, plain.indexOf(text))); };

for (const appearance of ["dark", "light"] as const) test(`list rows alternate quietly, with a separate keyboard-focus fill (${appearance})`, () => {
	const c = context(100, appearance), colours = bg(c);
	const render = (alternate: boolean, focused = false) => listRow(c, 100, { title: "A row", alternate, focused });
	const base = render(false), stripe = render(true), focused = render(true, true);
	assert.doesNotMatch(base, /\x1b\[48;/, "the base row inherits the page instead of filling a group-sized block");
	assert.ok(stripe.includes(colours.stripe)); assert.ok(!stripe.includes(colours.focus));
	assert.ok(focused.includes(colours.focus)); assert.ok(!focused.includes(colours.stripe));
	assert.equal(stripTerminalSequences(base), stripTerminalSequences(stripe));
	assert.match(stripTerminalSequences(focused), /^▌ /);
	for (const row of [base, stripe, focused]) assert.equal(visibleWidth(row), 100);
	c.p = painter(c.t, false);
	assert.doesNotMatch(stripTerminalSequences(render(false, true)), /▌/);
	assert.ok(!render(false, true).includes(colours.focus), "inactive focus must not look selected");
});

test("Work metadata starts in fixed columns despite short, wide and truncated titles or an empty session badge", () => {
	const c = context(), rows = [
		item("current", { title: "Tiny", learning: true, planId: "plan", planTitle: "Shared plan" }),
		item("other", { title: "界界 a much longer title that must truncate predictably", status: "paused", hasPath: true, planId: "plan", planTitle: "Shared plan" }),
	].map((entry, index) => itemRow(c, entry, 130, 0, { index, showKind: false, showProject: false }));
	assert.equal(column(rows[0], "open"), column(rows[1], "Interrupted"));
	assert.equal(column(rows[0], "Learning"), column(rows[1], "Learning off"));
	assert.equal(column(rows[0], "Plan: Shared plan"), column(rows[1], "Plan: Shared plan"));
	assert.equal(column(rows[0], "today"), column(rows[1], "today"));
	assert.match(stripTerminalSequences(rows[0]), /This session/);
	for (const row of rows) { assert.equal(visibleWidth(row), 130); assert.doesNotMatch(stripTerminalSequences(row), /WORK|pi-pair/); }
});

test("responsive collection rows fit every width and retain identity badges before secondary columns", () => {
	const c = context(), current = item("current", { title: "My current Work 界", learning: true, planId: "p", planTitle: "A long Plan title" });
	const foreign = item("foreign", { title: "A saved Work 界", project: { id: "other", root: "/saved/alpha", kind: "directory", works: 1, plans: 0 } });
	for (let width = 1; width <= 180; width++) for (const entry of [current, foreign]) {
		const row = itemRow(c, entry, width, 0, { index: width % 2, showKind: false, showProject: entry === foreign });
		assert.equal(visibleWidth(row), width, `row overflow at ${width}`);
		if (entry === foreign) assert.doesNotMatch(stripTerminalSequences(row), /Read only/);
		else if (width >= 30) assert.match(stripTerminalSequences(row), /This session/);
		if (width >= 38 && entry === foreign) assert.match(stripTerminalSequences(row), /alpha/);
	}
});

test("grouped Home and lifecycle lists omit contextual labels, restart stripes per section, and keep row actions stable", () => {
	const c = context(), chosen: string[] = [], nav = { pick(entry: Entry) { chosen.push(entry.id); } } as unknown as Nav;
	const all = [item("Alpha"), item("Beta"), item("Gamma"), item("Delta", { open: false, status: "finished" }), item("Epsilon", { open: false, status: "finished" })];
	const before = structuredClone(all), sheet = lifecycleList(c, nav, all, 130, "work"), colours = bg(c);
	assert.match(stripTerminalSequences(sheet.lines.join("\n")), /Open 3[\s\S]*Finished 2/);
	for (const [id, striped] of [["Alpha", false], ["Beta", true], ["Gamma", false], ["Delta", false], ["Epsilon", true]] as const) {
		const rect = sheet.rects.find((rect) => rect.id === id)!;
		assert.equal(rect.h, 1); assert.equal(sheet.lines[rect.y].includes(colours.stripe), striped);
		rect.act?.();
	}
	assert.deepEqual(chosen, ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]); assert.deepEqual(all, before);
	assert.doesNotMatch(stripTerminalSequences(sheet.lines.join("\n")), /WORK|pi-pair/);
	c.s.place = "home";
	const home = homeLibrary(c, nav, [...all, item("A plan", { kind: "plan", note: "2 tasks" })], 130);
	assert.doesNotMatch(stripTerminalSequences(home.lines.join("\n")), /WORK|PLAN|pi-pair/);
	assert.equal(visibleWidth(home.lines.find((line) => stripTerminalSequences(line).includes("A plan"))!), 130);
});

test("all-project lists retain project names and separate same-title identities", () => {
	const c = context(), chosen: string[] = [], nav = { pick(entry: Entry) { chosen.push(`${entry.project!.id}:${entry.id}`); } } as unknown as Nav;
	c.s.projectScope = "all";
	const all = ["alpha", "beta"].map((project) => item("shared-id", { title: "Same title", project: { id: project, root: `/saved/${project}`, kind: "directory", works: 1, plans: 0 } }));
	for (const width of [38, 80, 130]) {
		const sheet = lifecycleList(c, nav, all, width, "work");
		for (const entry of all) {
			const rect = sheet.rects.find((rect) => rect.id === `${entry.project!.id}:${entry.id}`)!;
			assert.ok(rect); assert.equal(visibleWidth(sheet.lines[rect.y]), width);
			assert.match(stripTerminalSequences(sheet.lines[rect.y]), new RegExp(entry.project!.id));
			assert.doesNotMatch(stripTerminalSequences(sheet.lines[rect.y]), /Read only/);
			if (width === 130) rect.act?.();
		}
	}
	assert.deepEqual(chosen, ["alpha:shared-id", "beta:shared-id"]);
});

test("finished-item dialogs retain project context and alternating backgrounds through their modal surface", () => {
	const c = context(), nav = {} as Nav;
	c.s.modal = { kind: "list", title: "Finished work", items: [item("First"), item("Second"), item("Third")], filter: { query: "", typing: false }, top: 0, rows: 10 };
	const card = modalCard(c, 100, 20, nav), rendered = modalViewport(c.p, card, 100, 20, viewportState()), colours = bg(c);
	const row = (name: string) => rendered.lines.find((line) => stripTerminalSequences(line).includes(name))!;
	assert.ok(row("First").includes(colours.focus)); assert.ok(row("Second").includes(colours.stripe)); assert.ok(!row("Third").includes(colours.stripe));
	assert.ok(stripTerminalSequences(row("Third")).includes(basename(c.ctx.cwd))); assert.doesNotMatch(stripTerminalSequences(row("Third")), /WORK/);
	for (const line of rendered.lines) assert.equal(visibleWidth(line), 100);
});

test("striped collection navigation preserves passive browsing, the native session, drafts and request targets", async (t) => {
	const e = await navigation(t), { h } = e, before = h.snapshot(), session = h.session, overlay = h.pair;
	h.state.editorText = "Keep this unsent draft"; e.list("work");
	for (const width of [38, 80, 130]) for (const line of h.draw(width)) assert.ok(visibleWidth(line) <= width);
	e.search("Sketch beta"); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /Sketch beta/); assert.doesNotMatch(h.text(), /Browsing only|Read only|Open work/);
	assert.equal(h.session, session); assert.equal(h.pair, overlay); assert.equal(h.state.editorText, "Keep this unsent draft");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.errors, []);
});

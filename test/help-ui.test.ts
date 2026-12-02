/** Contextual help is a reader, not another route or an actionable dialog. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { globalWorkspaceLocation } from "../src/core/storage/global/location.ts";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { foregroundAnsi, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { paletteFor } from "../src/view/theme/palette.ts";
import { helpContext, helpSections, type HelpContext, type HelpSection } from "../src/view/help/content.ts";
import { helpEntry, helpFrame, helpKey, helpMouse, openHelp } from "../src/view/help/reader.ts";
import type { Ctx, Modal, State } from "../src/view/shell/state.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import * as workspace from "../src/app/workspace.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const HELP = "+", F1 = "\x1bOP", PGDN = "\x1b[6~", PGUP = "\x1b[5~";
type Harness = Awaited<ReturnType<typeof harness>>;
const owner = (h: Harness) => h.session.sessionManager.getBranch().findLast(entry => entry.type === "custom" && entry.customType === "pi-pair");
function clickHelp(h: Harness, width = 130) {
	const lines = h.draw(width).map(stripTerminalSequences), y = lines.findIndex(line => line.includes("+ Help"));
	assert.ok(y >= 0, lines.join("\n"));
	h.mouse({ type: "click", button: "left", x: lines[y].indexOf("Help"), y });
}
const plain = (lines: string[]) => lines.map(stripTerminalSequences).join("\n");

test("Help occupies the right footer without replacing page actions, including native chat and dialogs", async t => {
	const h = await harness(t);
	for (const page of ["h", "p", "w", "π"]) {
		h.key(page);
		for (const width of [38, 42, 64, 80, 130]) {
			const lines = h.draw(width).map(stripTerminalSequences), entries = lines.filter(line => line.includes("+ Help"));
			assert.equal(entries.length, 1, `${page} ${width}:\n${lines.join("\n")}`);
			assert.ok(entries[0].endsWith("+ Help "), "right-aligned utility control");
			assert.ok(h.draw(width).every(line => visibleWidth(line) <= width));
		}
		if (page === "π") {
			// A real layout dispatch uses footer-local y=0, not the screen's footer row.
			const footer = h.screen.getMountedRoots()[0].entries[0].component.entries.at(-1).component;
			assert.match(plain(footer.render(130)), /\+ Help/);
			footer.handleMouse({ type: "click", button: "left", x: 126, y: 0, screenX: 126, screenY: 47, width: 130, height: 1 });
		} else clickHelp(h);
		assert.match(h.text(), /Help ·/); h.key(KEY.esc);
	}
	h.key("h");
	for (const key of [HELP, "\x1b[43u", "\x1b[43;2u", "\x1b[61;2u"]) {
		h.key(key); assert.match(h.text(), /Help · Home/); h.key(HELP); assert.doesNotMatch(h.text(), /Help · Home/);
	}
	for (const rows of [18, 24, 48]) {
		h.resize(rows);
		for (const width of [38, 42, 64, 80, 130]) {
			const text = h.text(width); assert.match(text, /New plan/); assert.match(text, /New work/); assert.match(text, /\+ Help/);
		}
	}
	h.key("s"); const settings = h.text(); clickHelp(h); assert.match(h.text(), /Help · Settings/); h.key(F1);
	assert.equal(h.text(), settings, "Close returns to the existing Settings reader");
	assert.deepEqual(h.errors, []);
});

test("Help returns to a form's exact draft, caret, focus and scroll without dispatching keys or actions", async t => {
	const h = await harness(t, { seed: false }); h.state.editorText = "native draft";
	h.click("New plan"); h.key("Untouched title"); h.key(HELP);
	assert.match(h.text(), /Untouched title\+/); assert.doesNotMatch(h.text(), /Help ·/); h.key("\x7f"); h.key(KEY.tab);
	h.key("Goal line one"); h.key("\x1b[13;2u"); h.key("Goal line two"); h.key(KEY.left);
	const before = h.text(), saved = h.snapshot(), requestOwner = owner(h), messages = h.session.messages.length;
	clickHelp(h); assert.match(h.text(), /Help · New plan/);
	for (const key of [KEY.enter, "?", "s", "p", "w", "b", "i", "\x03", "\x1f", KEY.toggle, KEY.focus, "\x1b[200~not a form edit\x1b[201~"]) assert.equal(h.key(key), true);
	h.key(PGDN); h.key(PGUP); h.mouse({ type: "wheel", x: 70, y: 15, wheelDelta: 4 });
	h.key(KEY.left); h.key(KEY.down); h.key(KEY.enter);
	assert.equal(h.text(), before); assert.equal(h.state.editorText, "native draft");
	assert.deepEqual(h.snapshot(), saved); assert.deepEqual(owner(h), requestOwner); assert.equal(h.session.messages.length, messages);
	// The same caret still belongs to the same field.
	h.key("!"); assert.match(h.text(), /Goal line tw!o/); assert.doesNotMatch(h.text(), /not a form edit/);
	assert.deepEqual(h.errors, []);
});

test("nested Settings choices keep their unsaved selection and parent scroll after Help", async t => {
	const h = await harness(t); h.key("s"); h.click("Model drives"); h.key(KEY.up);
	const dropdown = h.text(), saved = h.snapshot();
	clickHelp(h); assert.match(h.text(), /Help · Settings/); h.key(KEY.esc);
	assert.equal(h.text(), dropdown); assert.deepEqual(h.snapshot(), saved);
	h.key(KEY.esc); const parent = h.text();
	h.mouse({ type: "wheel", x: 70, y: 15, wheelDelta: 5 }); const scrolled = h.text();
	h.key(F1); h.key(KEY.tab); h.key(KEY.tab); h.key(KEY.enter);
	assert.equal(h.text(), scrolled); assert.deepEqual(h.snapshot(), saved);
	assert.match(parent, /Settings/); assert.deepEqual(h.errors, []);
});

test("+ stays text in the prompt; Help preserves native draft, focus and scroll", async t => {
	const h = await harness(t, { seed: false });
	await h.say("Long native reply", [{ type: "text", text: Array.from({ length: 65 }, (_, i) => `Native row ${i}`).join("\n\n") }]);
	h.key("i"); h.state.editorText = "unsent Pi draft";
	h.screen.getPrimaryScrollView().scrollBy(-9); const before = h.text(), top = h.screen.getPrimaryScrollView().scrollTop;
	assert.equal(h.key(KEY.tab), false); assert.equal(h.key("?"), false);
	for (const key of [HELP, "\x1b[43u", "\x1b[43;2u", "\x1b[61;2u"]) assert.equal(h.key(key), false, "+ is left to the native input");
	h.key("\x1bh"); assert.match(h.text(), /Help · Pi chat/);
	for (const key of ["?", KEY.enter, "\x03", "\x1f", "\x1b[200~paste\x1b[201~"]) assert.equal(h.key(key), true);
	h.mouse({ type: "click", button: "left", x: 10, y: 55 });
	h.key(HELP); assert.equal(h.state.editorText, "unsent Pi draft"); assert.equal(h.text(), before);
	assert.equal(h.screen.getPrimaryScrollView().scrollTop, top); assert.equal(h.key(KEY.tab), false);
	assert.match(h.nativeDock(), /Esc Back/); assert.deepEqual(h.errors, []);
});

test("Help never cancels a running Pi request, and native capturing UI still has priority", async t => {
	const h = await harness(t, { seed: false }), block = h.block("release"); h.state.script = [block.step];
	const running = h.session.prompt("Keep running");
	try {
		await block.entered; h.text();
		h.state.nativeOverlay = true; assert.equal(h.key(HELP), false); h.state.nativeOverlay = false;
		h.key(F1); assert.match(h.text(), /Help ·/); h.key("\x03"); h.key(KEY.esc);
		assert.equal(h.session.isIdle, false);
	} finally { block.release(); await running; await h.turn(); }
	assert.deepEqual(h.errors, []);
});

test("an unanswered question stays unchanged while Help is read", async t => {
	const h = await harness(t);
	h.state.script = [[call("help-question", "pair_ask", { questions: [{ label: "Choice", question: "Keep this unanswered?", options: ["Keep", "Change"] }] })]];
	const running = h.session.prompt("Ask a question");
	try {
		await until(() => h.text().includes("Keep this unanswered?"));
		const before = h.text(), saved = h.snapshot(), requestOwner = owner(h);
		h.key(F1); assert.match(h.text(), /Help · Questions/); h.key(KEY.enter); h.key("?"); h.key("1");
		h.key(KEY.esc); assert.equal(h.text(), before); assert.deepEqual(h.snapshot(), saved); assert.deepEqual(owner(h), requestOwner);
		assert.equal(h.session.isIdle, false); assert.equal(h.result("help-question"), undefined);
	} finally { await h.session.abort(); await running; await h.turn(); }
	assert.deepEqual(h.errors, []);
});

test("stable topics and provider data describe the viewed Work, not the request owner", async t => {
	const h = await harness(t), profile = { ...defaultProfile(), driver: "user" as const, learning: { enabled: true, approach: "checked" as const } };
	const viewed = (await h.edit(storage => storage.createWork({ title: "Viewed Work", profile }))).value;
	const s = { place: "work", routes: { work: { kind: "work", workId: viewed.id } } } as State;
	const c = { s, ctx: { cwd: h.cwd } as Ctx["ctx"], shell: { entry: () => workspace.entryOf(h.cwd, h.workId) } as unknown as Ctx["shell"] };
	const before = h.snapshot(), requestOwner = owner(h), context = helpContext(c);
	assert.equal(context.topic, "page:work"); assert.equal(context.item?.id, viewed.id); assert.deepEqual(context.profile, profile); assert.equal(context.preview, true);
	assert.ok(context.project.id); assert.equal(context.project.root, realpathSync(h.cwd));
	// Providers get a detached profile and reading text, never any navigation/action callbacks.
	context.profile!.learning.enabled = false; assert.equal(workspace.entryOf(h.cwd, viewed.id)!.profile!.learning.enabled, true);
	const articles = helpSections(context, [ctx => [{ id: "work", topic: "page:work", title: ctx.item!.title, paragraphs: [ctx.profile!.driver] }]]);
	assert.equal(openHelp(context, [], articles).sections[openHelp(context, [], articles).section].id, "work");
	const dialog: Modal = { kind: "choice", title: "Settings", text: "", options: [] };
	s.modal = dialog; assert.equal(helpContext(c).topic, "general", "arbitrary titles never become context keys");
	dialog.helpTopic = "dialog:session-choice"; assert.equal(helpContext(c).topic, "dialog:session-choice");
	const foreign = join(h.cwd, "foreign"); mkdirSync(join(foreign, ".git"), { recursive: true });
	const location = globalWorkspaceLocation(foreign, realpathSync(h.agentDir)), storage = new WorkspaceStore(foreign, { global: location });
	storage.acquire();
	let foreignId: string;
	try { foreignId = (await storage.createWork({ title: "Foreign Work", profile })).value.id; } finally { await storage.release(); }
	s.modal = undefined; s.previewProject = { projectId: location.projectId, entryId: foreignId, kind: "work" };
	const foreignContext = helpContext(c);
	assert.equal(foreignContext.project.id, location.projectId); assert.equal(foreignContext.project.root, realpathSync(foreign));
	assert.equal(foreignContext.item?.id, foreignId); assert.deepEqual(foreignContext.profile, profile); assert.equal(foreignContext.preview, true);
	assert.deepEqual(owner(h), requestOwner); assert.deepEqual(h.snapshot(), before);
	assert.deepEqual(h.errors, []);
});

test("the reader scrolls and resizes independently, with a pinned Close and section rail", async t => {
	const h = await harness(t, { seed: false }), context: HelpContext = { topic: "page:work", page: "work", label: "Work", project: { root: h.cwd }, preview: false };
	const sections = helpSections(context, [() => [
		{ id: "long", topic: "page:work", title: "Long article", paragraphs: Array.from({ length: 70 }, (_, i) => `**Article paragraph ${i}.**\n\n- Read this text without changing your work.\n- Use \`Close\` to return.`) },
		{ id: "short", topic: "general", title: "Short article", paragraphs: ["A short article."] },
	]]);
	const reader = openHelp(context, h.draw(), sections), s = { help: reader } as State;
	for (const width of [130, 80, 64, 42, 38, 30]) for (const rows of [48, 16, 12, 8]) {
		reader.viewport.top = 0;
		const lines = helpFrame({ s, t: h.theme, w: width }, rows);
		assert.equal(lines.length, rows); assert.ok(lines.every(line => visibleWidth(line) <= width), `${width}×${rows}`);
		assert.match(plain(lines), /Close/); assert.ok(reader.rects.some(r => r.id === "help:close"));
		assert.ok(reader.rects.some(r => r.id === "help:section:0"));
		helpKey(reader, PGDN); helpFrame({ s, t: h.theme, w: width }, rows); assert.ok(reader.viewport.top > 0);
	}
	reader.viewport.top = 0; helpFrame({ s, t: h.theme, w: 130 }, 30); const before = reader.viewport.top;
	helpMouse(reader, { type: "wheel", wheelDelta: 2 } as Parameters<typeof helpMouse>[1]); assert.ok(reader.viewport.top > before);
	const short = reader.rects.find(r => r.id === "help:section:1")!;
	helpMouse(reader, { type: "click", button: "left", x: short.x, y: short.y } as Parameters<typeof helpMouse>[1]);
	assert.equal(reader.section, 1); assert.equal(reader.viewport.top, 0);
	assert.match(plain(helpFrame({ s, t: h.theme, w: 130 }, 30)), /A short article/);
	const fallback = openHelp({ ...context, topic: "dialog:unknown" }, []);
	assert.deepEqual(fallback.sections.map(section => section.id), ["general"]);
	assert.equal(fallback.sections[fallback.section].id, "general");
	assert.match(fallback.sections[fallback.section].paragraphs.join(" "), /Choose Close to return/);
});

test("Help reader focus highlights only Read and quiets section labels without a reading cursor bar", () => {
	const context: HelpContext = { topic: "page:home", page: "home", label: "Focus fixture", project: { root: process.cwd() }, preview: false };
	const sections: HelpSection[] = [
		{ id: "first", topic: "page:home", title: "First section", paragraphs: Array.from({ length: 40 }, (_, i) => `Guidance paragraph ${i}.`) },
		{ id: "second", topic: "general", title: "Other section", paragraphs: ["Other guidance."] },
	];
	const colourAt = (line: string, text: string, last = false) => {
		const at = last ? line.lastIndexOf(text) : line.indexOf(text); assert.ok(at >= 0);
		let colour: string | undefined;
		for (const [code, params] of line.slice(0, at).matchAll(/\x1b\[([0-9;]*)m/g)) {
			if (params.startsWith("38;")) colour = code;
			else if (params === "39" || params === "0" || params === "") colour = undefined;
		}
		return colour;
	};
	try {
		for (const appearance of ["dark", "light"]) {
			initTheme(appearance);
			for (const width of [130, 9]) {
				const footer = helpEntry({ t: theme, w: width }, 0).text;
				assert.equal(colourAt(footer, "+"), foregroundAnsi(paletteFor(theme).key, theme.getColorMode()), "the + shortcut is red");
				assert.equal(colourAt(footer, "Help"), theme.getFgAnsi("accent"), "Help remains blue, including in the narrow footer");
				assert.doesNotMatch(footer, /\x1b\[4m/, "H is no longer a shortcut");
				assert.equal(helpEntry({ t: theme, w: width }, 0).rect.key, "+");
			}
			const blue = foregroundAnsi(paletteFor(theme).control.selection, theme.getColorMode());
			for (const width of [130, 80, 64, 30]) for (const rows of [48, 16, 8]) {
				const reader = openHelp(context, [], sections), s = { help: reader } as State;
				const draw = () => helpFrame({ s, t: theme, w: width }, rows);
				const railRow = (lines: string[], n = 0) => lines[reader.rects.find(r => r.id === `help:section:${n}`)!.y];
				const titleRow = (lines: string[]) => lines.findLast(line => stripTerminalSequences(line).includes("First section"))!;
				const initial = draw(), rects = structuredClone(reader.rects), titleColour = colourAt(titleRow(initial), "First section", true);
				assert.equal(colourAt(railRow(initial), "First section"), theme.getFgAnsi("text"));
				assert.notEqual(titleColour, blue);
				if (width >= 80) assert.equal(colourAt(initial.find(line => stripTerminalSequences(line).includes("Sections"))!, "Read"), theme.getFgAnsi("muted"));
				helpKey(reader, KEY.right); const reading = draw();
				assert.equal(colourAt(titleRow(reading), "First section", true), titleColour, `${appearance} ${width}×${rows}: the article title stays neutral`);
				assert.equal(colourAt(railRow(reading), "First section"), theme.getFgAnsi("muted"));
				if (reader.rects.some(r => r.id === "help:section:1")) assert.equal(colourAt(railRow(reading, 1), "Other section"), theme.getFgAnsi("muted"));
				assert.doesNotMatch(plain(reading), /▌/); assert.deepEqual(reader.rects, rects);
				assert.equal(reading.length, rows); assert.ok(reading.every(line => visibleWidth(line) <= width));
				if (width >= 80) {
					const heading = () => draw().find(line => stripTerminalSequences(line).includes("Sections"))!;
					assert.equal(colourAt(heading(), "Read"), blue, "only Read turns blue when the text has focus");
					helpKey(reader, PGDN); assert.ok(reader.viewport.top > 0);
					assert.equal(colourAt(heading(), "Read"), blue, "the Read focus cue stays pinned while scrolling");
					helpKey(reader, "\x1b[H"); draw();
				}
				helpKey(reader, KEY.tab); const closing = draw();
				assert.equal(reader.focus, "close"); assert.equal(colourAt(titleRow(closing), "First section", true), titleColour);
				if (width >= 80) assert.equal(colourAt(closing.find(line => stripTerminalSequences(line).includes("Sections"))!, "Read"), theme.getFgAnsi("muted"));
				helpKey(reader, KEY.left); const back = draw();
				assert.equal(colourAt(railRow(back), "First section"), theme.getFgAnsi("text")); assert.match(plain(back), /▌▸ First section/);
				const y = back.findLastIndex(line => stripTerminalSequences(line).includes("First section")), x = stripTerminalSequences(back[y]).lastIndexOf("First section");
				helpMouse(reader, { type: "click", button: "left", x, y } as Parameters<typeof helpMouse>[1]);
				assert.equal(reader.focus, "reader"); const clicked = draw();
				assert.equal(colourAt(titleRow(clicked), "First section", true), titleColour);
				if (width >= 80) assert.equal(colourAt(clicked.find(line => stripTerminalSequences(line).includes("Sections"))!, "Read"), blue);
				assert.equal(reader.section, 0); assert.deepEqual(reader.context, context);
			}
		}
	} finally { initTheme("dark"); }
});

test("Help Close is inset by one cell, with matching mouse bounds and a pinned position", async t => {
	const h = await harness(t, { seed: false }), context: HelpContext = { topic: "page:home", page: "home", label: "Close fixture", project: { root: h.cwd }, preview: false };
	const sections: HelpSection[] = [{ id: "long", topic: "page:home", title: "Long article", paragraphs: Array.from({ length: 40 }, (_, i) => `Paragraph ${i}.`) }];
	for (const width of [130, 80, 64, 30]) for (const rows of [48, 16, 8]) for (const focus of ["sections", "reader", "close"] as const) {
		const reader = openHelp(context, [], sections), s = { help: reader } as State; reader.focus = focus;
		const draw = () => helpFrame({ s, t: h.theme, w: width }, rows), lines = draw().map(stripTerminalSequences);
		const close = reader.rects.find(r => r.id === "help:close")!, frameWidth = Math.min(110, width - (width >= 38 ? 6 : 0)), left = Math.floor((width - frameWidth) / 2);
		assert.equal(close.x, left + 2, `${width}×${rows}: border, one blank cell, then button`);
		assert.equal(lines[close.y][left], "│"); assert.equal(lines[close.y][left + 1], " ");
		assert.equal(lines[close.y].indexOf("Close"), close.x + 1); assert.equal(close.w, visibleWidth(" Close "));
		const click = (x: number) => helpMouse(reader, { type: "click", button: "left", x, y: close.y } as Parameters<typeof helpMouse>[1]);
		assert.equal(click(close.x - 1), false, "the inset is not part of the button");
		assert.equal(click(close.x), true); assert.equal(click(close.x + close.w - 1), true);
		assert.equal(click(close.x + close.w), false, "the hit target ends at the painted button");
		helpKey(reader, PGDN); draw(); assert.ok(reader.viewport.top > 0);
		assert.deepEqual(reader.rects.find(r => r.id === "help:close"), close, "scrolling keeps Close pinned");
	}
});

test("Down reaches Close after the last Help section, and Up returns to the rail without wrapping", async t => {
	const h = await harness(t, { seed: false }), context: HelpContext = { topic: "page:home", page: "home", label: "Home", project: { root: h.cwd }, preview: false };
	for (const count of [1, 7]) for (const width of [130, 64, 30]) for (const rows of [48, 16, 8]) {
		const sections: HelpSection[] = Array.from({ length: count }, (_, i) => ({ id: `section-${i}`, topic: "page:home", title: `Section ${i}`, paragraphs: ["Read this section."] }));
		const reader = openHelp(context, [], sections), s = { help: reader } as State;
		helpKey(reader, KEY.up); assert.equal(reader.section, 0); assert.equal(reader.focus, "sections");
		for (let i = 1; i < count; i++) { helpKey(reader, KEY.down); assert.equal(reader.section, i); }
		helpFrame({ s, t: h.theme, w: width }, rows);
		assert.ok(reader.rects.some(r => r.id === `help:section:${count - 1}`), "the final section stays visible");
		assert.equal(helpKey(reader, KEY.down), false); assert.equal(reader.focus, "close"); assert.equal(reader.section, count - 1);
		assert.match(plain(helpFrame({ s, t: h.theme, w: width }, rows)), /Close/);
		helpKey(reader, KEY.down); assert.equal(reader.focus, "close", "Close does not wrap to the first section");
		helpKey(reader, KEY.up); assert.equal(reader.focus, "sections"); assert.equal(reader.section, count - 1);
		helpKey(reader, KEY.right); helpKey(reader, KEY.down); assert.equal(reader.focus, "reader", "reader arrows still scroll the article");
		helpKey(reader, KEY.left); helpKey(reader, KEY.down); assert.equal(helpKey(reader, KEY.enter), true);
	}
});

test("Help keeps its frame and Close fixed across sections without adding blank scrolling", async t => {
	const h = await harness(t, { seed: false }), context: HelpContext = { topic: "page:home", page: "home", label: "Home", project: { root: h.cwd }, preview: false };
	for (const paragraphs of [6, 70]) {
		const sections: HelpSection[] = [
			{ id: "short", topic: "page:home", title: "Short", paragraphs: ["A short section."] },
			{ id: "medium", topic: "general", title: "Medium", paragraphs: ["Some guidance.", "Another paragraph.", "One more paragraph."] },
			{ id: "long", topic: "page:work", title: "Long", paragraphs: Array.from({ length: paragraphs }, (_, i) => `Guidance paragraph ${i}.`) },
		];
		for (const width of [130, 80, 64, 38, 30]) for (const rows of [48, 16, 8]) {
			const reader = openHelp(context, [], sections), s = { help: reader } as State;
			const geometry = () => {
				const lines = helpFrame({ s, t: h.theme, w: width }, rows).map(stripTerminalSequences);
				assert.ok(lines.every(line => visibleWidth(line) <= width));
				const close = reader.rects.find(r => r.id === "help:close")!;
				assert.ok(close, `${width}×${rows}`);
				return { top: lines.findIndex(line => line.trim()), bottom: lines.findLastIndex(line => line.trim()), close: { x: close.x, y: close.y, w: close.w, h: close.h }, bodyRows: reader.viewport.rows };
			};
			const initial = geometry();
			for (const section of [2, 0, 1, 0]) {
				const target = reader.rects.find(r => r.id === `help:section:${section}`);
				if (target) helpMouse(reader, { type: "click", button: "left", x: target.x, y: target.y } as Parameters<typeof helpMouse>[1]);
				else helpKey(reader, String(section + 1));
				assert.equal(reader.section, section);
				assert.deepEqual(geometry(), initial, `${paragraphs} paragraphs, ${width}×${rows}, section ${section}`);
				if (section === 0 && rows === 48) {
					assert.equal(reader.viewport.end, 0, "short articles must not scroll through reserved empty space");
					helpKey(reader, PGDN); assert.deepEqual(geometry(), initial); assert.equal(reader.viewport.top, 0);
				}
			}
		}
	}
});

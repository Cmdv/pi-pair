import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { backgroundAnsi, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import type { Said } from "../src/core/conversation.ts";
import { conversation, words } from "../src/view/conversation.ts";
import { LOGO, painter } from "../src/view/paint.ts";
import { Queue, TALK, type Home } from "../src/view/routing.ts";
import type { Ctx, Nav } from "../src/view/state.ts";

initTheme("dark");
const make = (id: string, who: Said["who"], home: Home, text: string): Said => ({ id, who, home, text, kind: "said", time: 0 });
function fixture() {
	const items: Said[] = [
		make("user", "You", TALK, "**User prompt**\n\nAnother paragraph"),
		make("plan", "Model", { key: "plan", label: "Plan · Release", place: "plan" }, "**Plan reply**"),
		{ ...make("work", "You", { key: "work", label: "Work · Fix", place: "work" }, "Work request"), kind: "request", detail: "Actual Pair instruction" },
		make("learn", "Model", { key: "learn", label: "Lesson · Types", place: "learn" }, "Lesson reply"),
		make("task", "Model", { key: "task:2", label: "Task 2 · Tests", place: "task" }, "Task reply"),
		{ ...make("ok", "Model", TALK, `read ${"long/path/".repeat(20)}`), kind: "tool", toolState: "success", detail: "INPUT\nOUTPUT secret" },
		{ ...make("error", "Model", TALK, "bash false"), kind: "tool", toolState: "error", detail: "Failure detail" },
		{ ...make("pending", "Model", TALK, "edit file.ts"), kind: "tool", detail: "Pending edit" },
	];
	const open = new Set<string>();
	const c = { p: painter(theme, true), t: theme, s: { frame: 0, place: "talk", open, sel: { talk: "talk:ok" } }, shell: {
		conversation: { all: () => items, words: (key: string) => items.filter((item) => item.home.key === key && words(item)) },
		runs: { pending: [] }, queue: new Queue(),
	} } as unknown as Ctx;
	const nav = { toggle(id: string) { if (open.has(id)) open.delete(id); else open.add(id); } } as Nav;
	return { c, nav, render: (width = 127, key?: string) => conversation(c, nav, key, width) };
}

test("Chat highlights prompts/replies and gives Pair context a labelled message header", () => {
	const { render } = fixture(), sheet = render();
	const text = sheet.lines.map(stripTerminalSequences);
	const user = sheet.lines[text.findIndex((line) => line.includes("User prompt"))];
	const model = sheet.lines[text.findIndex((line) => line.includes("Plan reply"))];
	assert.ok(user.includes(backgroundAnsi(theme.colors.userMessageBg, theme.getColorMode())));
	assert.ok(model.includes(backgroundAnsi(theme.colors.customMessageBg, theme.getColorMode())));
	assert.ok(text.some((line) => /Model.*Plan · Release/.test(line)));
	assert.ok(text.some((line) => /You.*Work · Fix.*Pair request/.test(line)));
	assert.ok(text.some((line) => /Model.*Learn · Types/.test(line)));
	assert.ok(text.some((line) => /Model.*Plan · Task 2 · Tests/.test(line)));
	assert.ok(text.some((line) => /You/.test(line)));
	assert.ok(!text.some((line) => line.includes("**Plan reply**")), "Markdown is rendered, not shown literally");
	for (const [heading, body, bg] of [[/You/, "User prompt", "userMessageBg"], [/Model.*Plan · Release/, "Plan reply", "customMessageBg"]] as const) {
		const head = text.findIndex((line) => heading.test(line)), content = text.findIndex((line) => line.includes(body));
		assert.equal(text[head - 2], "", "blank outside the top of each card");
		assert.equal(text[head - 1].trim(), "", "blank inside the top of each card");
		assert.ok(sheet.lines[head - 1].includes(backgroundAnsi(theme.colors[bg], theme.getColorMode())));
		assert.equal(text[head].search(/\S/), text[content].search(/\S/), "speaker and text share their left edge");
	}
});

test("tools use one clickable unboxed row without repeated expansion hints, even at narrow widths", () => {
	const { render, c } = fixture();
	for (const width of [35, 60, 127]) {
		let sheet = render(width);
		for (const id of ["ok", "error", "pending"]) {
			const rect = sheet.rects.find((rect) => rect.id === `talk:${id}`)!;
			assert.equal(rect.h, 1);
			const line = sheet.lines[rect.y];
			assert.doesNotMatch(stripTerminalSequences(line), /⇥ expand|⇥ collapse/);
			for (const bg of ["toolSuccessBg", "toolErrorBg", "toolPendingBg"] as const)
				assert.ok(!line.includes(backgroundAnsi(theme.colors[bg], theme.getColorMode())), "no tool background boxes");
		}
		assert.ok(sheet.lines.every((line) => !/[\t\r\n]/.test(line) && visibleWidth(line) <= width));
		assert.match(stripTerminalSequences(sheet.lines[sheet.rects.find((rect) => rect.id === "talk:error")!.y]), /✗ bash false/);
		sheet.rects.find((rect) => rect.id === "talk:ok")!.act!();
		sheet = render(width);
		assert.match(sheet.lines.map(stripTerminalSequences).join("\n"), /OUTPUT secret/);
		assert.doesNotMatch(sheet.lines.map(stripTerminalSequences).join("\n"), /⇥ expand|⇥ collapse/);
		sheet.rects.find((rect) => rect.id === "talk:ok")!.expand!();
		assert.ok(!render(width).lines.map(stripTerminalSequences).join("\n").includes("OUTPUT secret"));
	}
	const pane = render(60, "plan");
	assert.ok(pane.lines.map(stripTerminalSequences).join("\n").includes("Plan reply"));
	assert.equal(pane.rects.length, 0, "page panes remain words-only, not tool controls");
	assert.ok(pane.lines.every((line) => !line.includes(backgroundAnsi(theme.colors.customMessageBg, theme.getColorMode()))));
	assert.equal(c.s.open.size, 0);
});

test("collapsed tool paths are inert breadcrumbs; expanding restores their original path", () => {
	const { c, render } = fixture();
	const path = "/Users/cmdv/Code-Old/OSS/pi-pair/src/view/conversation.ts";
	c.shell.conversation.all().find((item) => item.id === "ok")!.text = `read ${path}`;
	let sheet = render();
	let rect = sheet.rects.find((rect) => rect.id === "talk:ok")!;
	assert.doesNotMatch(stripTerminalSequences(sheet.lines[rect.y]), /[\\/]/);
	assert.match(stripTerminalSequences(sheet.lines[rect.y]), /Users › cmdv/);
	rect.act!(); sheet = render(); rect = sheet.rects.find((rect) => rect.id === "talk:ok")!;
	assert.ok(stripTerminalSequences(sheet.lines[rect.y]).includes(path));
});

test("Chat replaces its duplicate working spinner with one blank row; page panes keep their status", () => {
	const { c, render } = fixture(), idleRows = render().lines.length;
	Object.assign(c.shell.runs, { serving: { open: true, home: { key: "plan", label: "Plan · Release", place: "plan" } } });
	const chat = render();
	assert.equal(chat.lines.length, idleRows + 1);
	assert.equal(chat.lines.at(-1), "");
	assert.doesNotMatch(chat.lines.map(stripTerminalSequences).join("\n"), /working/);
	assert.match(render(60, "plan").lines.map(stripTerminalSequences).join("\n"), /working/);
});

test("Pair's P uses Pi's shorter middle bar without changing logo width", () => {
	assert.equal(LOGO[0].slice(0, 3), "█▀█");
	assert.equal(LOGO[1].slice(0, 3), "█▀ ");
	assert.equal(visibleWidth(LOGO[0]), visibleWidth(LOGO[1]));
});

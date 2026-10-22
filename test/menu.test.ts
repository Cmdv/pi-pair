import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initTheme, type ExtensionAPI, type ExtensionCommandContext, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, KeybindingsManager, TUI_KEYBINDINGS, stripTerminalSequences, visibleWidth, type Component } from "@earendil-works/pi-tui";
import pair from "../src/index.ts";
import { contextRows, controlContext, menu, MenuPages, pageContext, type MenuResult, type MenuRow } from "../src/menu.ts";
import { askTabs } from "../src/ask.ts";
import { profileFrom, profileQuestions, STARTING } from "../src/settings.ts";
import { seedSpec } from "./fixtures/spec.ts";
import { loadSpec } from "../src/proposals.ts";

function tree(picks: (string | undefined)[]) {
	const seen: { title: string; rows: string[] }[] = [];
	let revision = 0;
	const before = revision;
	const live = () => revision === before;
	const ctx = { ui: {
		select: async (title: string, rows: string[]) => { seen.push({ title, rows }); assert.ok(picks.length, "unexpected menu"); return picks.shift(); },
		input: async () => undefined,
	} } as unknown as Pick<ExtensionContext, "ui">;
	let actions = 0;
	let next: (() => Promise<MenuResult>) | undefined;
	const leaf = () => menu(ctx, ["Pair", "Branch", "Leaf"], () => [
		{ label: `Mark ${actions}`, action: () => { actions++; } },
		{ label: "Show file", action: () => { actions++; return "stay"; } },
		{ label: "Input", action: async () => { await ctx.ui.input("Name"); if (live()) actions++; } },
		{ label: "───", action: () => { assert.fail("separator acted"); } },
		{ label: "Request", action: () => { next = leaf; return "done"; } },
	] satisfies MenuRow[], live);
	const branch = () => menu(ctx, ["Pair", "Branch"], () => [{ label: "Leaf", action: leaf }], live);
	const home = () => menu(ctx, ["Pair"], () => [{ label: "Branch", action: branch }], live);
	return { ctx, seen, live, home, leaf, actions: () => actions, invalidate: () => { revision++; }, settle: () => next?.() };
}

test("busy terminal controls use overlays instead of replacing model-owned selectors", async () => {
	const overlays: unknown[] = [];
	const ctx = { mode: "tui", isIdle: () => false, ui: {
		select: async () => assert.fail("The model-owned selector must stay intact"),
		input: async () => assert.fail("The model-owned input must stay intact"),
		custom: async (_factory: unknown, options: unknown) => { overlays.push(options); return undefined; },
	} } as unknown as ExtensionContext;
	const controls = controlContext(ctx);
	await controls.ui.select("Tasks", ["One", "Two"]);
	await controls.ui.input("Extra request");
	assert.deepEqual(overlays, [{ overlay: true }, { overlay: true }]);
	ctx.isIdle = () => true;
	assert.equal(controlContext(ctx), ctx);
});

test("breadcrumbs and Back follow a toy tree one level at a time; root has no Back", async () => {
	const h = tree(["Branch", "Leaf", "← Back", "← Back", undefined]);
	assert.equal(await h.home(), "closed");
	assert.deepEqual(h.seen.map(({ title }) => title), ["Pair", "Pair › Branch", "Pair › Branch › Leaf", "Pair › Branch", "Pair"]);
	for (const { title, rows } of h.seen) assert.equal(rows.at(-1) === "← Back", title !== "Pair");
});

test("undefined select (Esc) closes the entire tree, not just its leaf", async () => {
	const h = tree(["Branch", "Leaf", undefined]);
	assert.equal(await h.home(), "closed");
	assert.equal(h.seen.length, 3);
});

test("finished actions, stay, cancelled text input and separators re-show their originating menu", async () => {
	const h = tree(["Branch", "Leaf", "Mark 0", "Show file", "Input", "───", undefined]);
	assert.equal(await h.home(), "closed");
	assert.equal(h.actions(), 3);
	assert.deepEqual(h.seen.slice(2).map(({ title }) => title), Array(5).fill("Pair › Branch › Leaf"));
	assert.equal(h.seen.at(-1)!.rows[0], "Mark 3"); // Rows are rebuilt, not a stale snapshot.
});

test("only a model request leaves for the prompt; its saved return opens the origin after settlement", async () => {
	const h = tree(["Branch", "Leaf", "Request", undefined]);
	assert.equal(await h.home(), "done");
	assert.equal(h.seen.length, 3);
	assert.equal(await h.settle(), "closed");
	assert.equal(h.seen.at(-1)!.title, "Pair › Branch › Leaf");
});

test("a stale select cannot run an action or open another menu", async () => {
	for (const choice of ["Branch", "Mark 0", "← Back"]) {
		const h = tree([]);
		h.ctx.ui.select = async () => { h.invalidate(); return choice; };
		assert.equal(await (choice === "Branch" ? h.home() : h.leaf()), "closed");
		assert.equal(h.actions(), 0);
	}
	const h = tree([]);
	h.invalidate();
	assert.equal(await h.home(), "closed");
	assert.equal(h.seen.length, 0);
});

test("an action's awaited input and a settled return do nothing after the revision changes", async () => {
	const h = tree(["Branch", "Leaf", "Input"]);
	h.ctx.ui.input = async () => { h.invalidate(); return "late"; };
	assert.equal(await h.home(), "closed");
	assert.equal(h.actions(), 0);
	assert.equal(h.seen.length, 3);
	const request = tree(["Branch", "Leaf", "Request"]);
	assert.equal(await request.home(), "done");
	request.invalidate();
	assert.equal(await request.settle(), "closed");
	assert.equal(request.seen.length, 3);
});

test("an action can retire an empty menu without running again", async () => {
	const picks = ["Spec", "Delete"];
	const ctx = { ui: { select: async () => picks.shift() } } as unknown as Pick<ExtensionContext, "ui">;
	let removed = false;
	const child = () => menu(ctx, ["Pair", "Spec"], () => [{ label: "Delete", action: () => { removed = true; return "parent"; } }], () => true);
	assert.equal(await menu(ctx, ["Pair"], () => removed ? [] : [{ label: "Spec", action: child }], () => true), "closed");
	assert.equal(removed, true);
	assert.deepEqual(picks, []);
});

test("task details refresh after actions without changing the breadcrumb", async () => {
	const picks = ["Agree", undefined];
	const titles: string[] = [];
	const ctx = { ui: { select: async (title: string) => { titles.push(title); return picks.shift(); } } } as unknown as Pick<ExtensionContext, "ui">;
	let agreed = false;
	await menu(ctx, ["Pair", "Spec", "flow", "Task 1"], () => [{ label: "Agree", action: () => { agreed = true; } }],
		() => true, () => agreed ? "Agreed\nSummary" : "Written\nSummary");
	assert.deepEqual(titles, ["Pair › Spec › flow › Task 1\nWritten\nSummary", "Pair › Spec › flow › Task 1\nAgreed\nSummary"]);
});

const DOWN = "\x1b[B", ENTER = "\r", ESC = "\x1b";
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
async function shows(h: ReturnType<typeof terminal>, text: RegExp) {
	for (let i = 0; i < 20; i++) {
		await tick();
		if (text.test(h.screen())) return;
	}
	assert.match(h.screen(), text);
}

/** Model Pi's custom mount/restore contract, including the editor reset on non-overlay completion. */
function terminal() {
	initTheme("dark", false);
	const editor = { invalidate() {}, render: () => ["chat draft"] };
	let focus: Component & { focused?: boolean } = editor;
	const setFocus = (value: typeof focus) => {
		if ("focused" in focus) focus.focused = false;
		focus = value;
		if ("focused" in focus) focus.focused = true;
	};
	const mounts: boolean[] = [];
	const terminal = { rows: 24, columns: 80 };
	const ui = {
		custom: (factory: any, options: any) => new Promise((resolve, reject) => {
			let closed = false, component: Component & { dispose?(): void };
			const previous = focus;
			mounts.push(options?.overlay === true);
			const done = (value: unknown) => {
				if (closed) return;
				closed = true;
				setFocus(options?.overlay ? previous : editor);
				resolve(value);
				component?.dispose?.();
			};
			const theme = { fg: (_: string, text: string) => text, bg: (_: string, text: string) => `[${text}]`, bold: (text: string) => text };
			Promise.resolve(factory({ terminal, requestRender() {} }, theme, new KeybindingsManager(TUI_KEYBINDINGS), done))
				.then((value) => { component = value; if (!closed) setFocus(component); }, reject);
		}),
	};
	const ctx = { mode: "tui", isIdle: () => true, ui } as unknown as ExtensionContext;
	return { ctx, mounts, terminal, cursor: () => focus.render(terminal.columns).join("\n").includes(CURSOR_MARKER), key: (key: string) => focus.handleInput?.(key),
		lines: () => focus.render(terminal.columns).map(stripTerminalSequences),
		screen: () => focus.render(terminal.columns).map(stripTerminalSequences).join("\n") };
}

function framed(h: ReturnType<typeof terminal>) {
	const lines = h.lines();
	assert.equal(lines[0], "─".repeat(h.terminal.columns));
	assert.equal(lines.at(-1), lines[0]);
	assert.ok(lines.length <= h.terminal.rows - 5);
	assert.ok(lines.every((line) => visibleWidth(line) <= h.terminal.columns));
	assert.match(lines.join("\n"), /move[\s\S]*confirm[\s\S]*(cancel|close)/);
}

test("terminal framing survives long Unicode menus, scrolling, resizing and tiny screens", async () => {
	for (const crumbs of [["Pair"], ["Pair", "Spec", "long界é".repeat(10), "Task 11"]]) {
		const h = terminal();
		const rows = Array.from({ length: 50 }, (_, i) => ({ label: `${i + 1}. 界é task` }));
		const result = menu(h.ctx, crumbs, () => rows, () => true);
		await tick();
		framed(h);
		assert.match(h.screen(), /Home/);
		for (let i = 0; i < 30; i++) h.key(DOWN);
		for (const [columns, height] of [[40, 16], [80, 24]]) {
			h.terminal.columns = columns;
			h.terminal.rows = height;
			framed(h);
			assert.match(h.screen(), /→ 31\. 界é task/);
		}
		h.terminal.columns = 1;
		h.terminal.rows = 6;
		assert.deepEqual(h.lines(), ["─"]);
		h.key(ESC);
		assert.equal(await result, "closed");
	}
});

test("Options swaps one mounted page and Esc restores the same non-first selection", async () => {
	const h = terminal(), pages = new MenuPages();
	let picked: string | undefined;
	const home = menu(h.ctx, ["Pair"], () => ["Pair", "Specs", "Learn"].map((label) => ({ label,
		action: () => { picked = label; return "closed"; } })), () => true, undefined, undefined, pages);
	await tick();
	h.key(DOWN);
	h.key(DOWN);
	for (let i = 0; i < 3; i++) {
		const options = menu(h.ctx, ["Options"], () => [{ label: "Home" }], () => true, undefined, undefined, pages);
		await tick();
		framed(h);
		assert.match(h.screen(), /Options/);
		assert.doesNotMatch(h.screen(), /Learn|Specs/);
		assert.deepEqual(h.mounts, [false]);
		h.key(ESC);
		assert.equal(await options, "closed");
		assert.match(h.screen(), /→ Learn/);
	}
	h.key(ENTER);
	assert.equal(await home, "closed");
	assert.equal(picked, "Learn");
	assert.equal(h.screen(), "chat draft");
});

test("confirming an Options destination immediately retires its origin before another key", async () => {
	const h = terminal(), pages = new MenuPages();
	let actions = 0;
	const root = menu(h.ctx, ["Pair"], () => [{ label: "Old action", action: () => { actions++; return "closed"; } }],
		() => true, undefined, undefined, pages);
	await tick();
	const options = menu(h.ctx, ["Options"], () => [{ label: "Home", action: () => "closed" }],
		() => true, undefined, undefined, pages);
	await tick();
	h.key(ENTER);
	h.key(ENTER);
	assert.deepEqual(await Promise.all([root, options]), ["closed", "closed"]);
	assert.equal(actions, 0);
	assert.equal(h.screen(), "chat draft");
});

test("Back restores the parent selection and refreshed actions do not reset its cursor", async () => {
	const h = terminal();
	let count = 0;
	const child = () => menu(h.ctx, ["Pair", "Leaf"], () => [{ label: "Nothing" }], () => true);
	const parent = menu(h.ctx, ["Pair"], () => [{ label: "First" }, { label: "Leaf", action: child },
		{ label: `Mark ${count}`, action: () => { count++; } }], () => true);
	await tick();
	h.key(DOWN);
	h.key(ENTER);
	await tick();
	h.key("\x1b[D");
	await tick();
	assert.match(h.screen(), /→ Leaf/);
	h.key(DOWN);
	h.key(ENTER);
	await tick();
	assert.match(h.screen(), /→ Mark 1/);
	h.key(ESC);
	assert.equal(await parent, "closed");
});

test("stale or explicitly closed hosts resolve every page without dispatch or resurrection", async () => {
	for (const close of ["stale", "close", "start"] as const) {
		const h = terminal(), pages = new MenuPages();
		let live = true, actions = 0;
		const root = menu(h.ctx, ["Pair"], () => [{ label: "Act", action: () => { actions++; } }], () => live, undefined, undefined, pages);
		await tick();
		const options = menu(h.ctx, ["Options"], () => [{ label: "Act", action: () => { actions++; } }], () => live, undefined, undefined, pages);
		await tick();
		if (close === "stale") { live = false; h.key(ENTER); }
		else if (close === "start") pages.closeIdle();
		else pages.close();
		assert.deepEqual(await Promise.all([root, options]), ["closed", "closed"]);
		assert.equal(actions, 0);
		assert.equal(h.screen(), "chat draft");
		const fresh = menu(h.ctx, ["Pair"], () => [{ label: "Fresh" }], () => true, undefined, undefined, pages);
		await tick();
		assert.match(h.screen(), /Fresh/);
		pages.close();
		await fresh;
	}
});

test("busy Pair pages stay in one independent overlay through settlement and cancellation", async () => {
	const h = terminal(), pages = new MenuPages();
	h.ctx.isIdle = () => false;
	const root = menu(h.ctx, ["Pair", "Tasks"], () => [{ label: "Browse" }], () => true, undefined, undefined, pages);
	await tick();
	const options = menu(h.ctx, ["Options"], () => [{ label: "Home" }], () => true, undefined, undefined, pages);
	await tick();
	assert.deepEqual(h.mounts, [true]);
	pages.closeIdle();
	assert.match(h.screen(), /Options/);
	h.ctx.isIdle = () => true;
	h.key(ESC);
	await options;
	assert.match(h.screen(), /Browse/);
	pages.close();
	await root;
	assert.equal(h.screen(), "chat draft");
});

function backend(t: { after(fn: () => void): void }) {
	const cwd = mkdtempSync(join(tmpdir(), "pair-menu-ui-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const h = terminal();
	let command!: Parameters<ExtensionAPI["registerCommand"]>[1];
	const commands = new Map<string, Parameters<ExtensionAPI["registerCommand"]>[1]>();
	const handlers = new Map<string, any>();
	const entries: any[] = [], sent: string[] = [], messages: any[] = [];
	const widgets = new Map<string, any>(), statuses = new Map<string, string | undefined>();
	const registered = new Map<string, any>();
	let tools = ["read"];
	pair({ on: (event: string, handler: any) => handlers.set(event, handler), events: { on: () => () => {} },
		registerCommand: (name: string, value: any) => { commands.set(name, value); if (name === "pair") command = value; }, registerTool: (tool: any) => registered.set(tool.name, tool), registerMessageRenderer() {},
		getActiveTools: () => tools, setActiveTools: (value: string[]) => { tools = value; }, getAllTools: () => [],
		appendEntry: (customType: string, data: unknown) => entries.push({ type: "custom", customType, data }),
		sendMessage: (message: any) => messages.push(message), sendUserMessage: (text: string) => sent.push(text),
	} as unknown as ExtensionAPI);
	Object.assign(h.ctx, { cwd, hasUI: true, waitForIdle: async () => {}, abort() {},
		sessionManager: { getBranch: () => entries, getSessionId: () => "menus", getSessionFile: () => undefined } });
	Object.assign(h.ctx.ui, { setStatus: (key: string, text?: string) => statuses.set(key, text),
		setWidget: (key: string, value: unknown, opts: any) => { if (value) assert.equal(opts?.placement, "belowEditor"); widgets.set(key, value); },
		notify: (message: string, type: string) => { if (type === "error") assert.fail(message); } });
	const run = (args = "") => command.handler(args, h.ctx as ExtensionCommandContext);
	const panel = () => widgets.get("pi-pair")?.({}, { fg: (_: string, line: string) => line }).render(h.terminal.columns) ?? [];
	return { ...h, run, commands, handlers, sent, messages, statuses, panel, registered, entries, cwd };
}

test("backend Options routes replace Home/Tasks once, preserve selection on cancel, and clean up on Exit/session/start", async (t) => {
	const h = backend(t), { run, handlers, sent } = h;
	const home = run();
	await tick();
	h.key(DOWN);
	h.key("\x1b[111;7u"); // Ctrl+Alt+O, through the normal backend control route.
	await tick();
	assert.deepEqual(sent, ["/pair --control menu"]);
	{ // /pair:options opens the same Options menu directly and refuses arguments.
		const direct = h.commands.get("pair:options")!.handler("", h.ctx as ExtensionCommandContext);
		await tick();
		assert.match(h.screen(), /Options/);
		h.key(ESC); await direct;
		const warnings: string[] = [];
		const warned = { ...h.ctx, ui: { ...h.ctx.ui, notify: (message: string) => { warnings.push(message); } } };
		await h.commands.get("pair:options")!.handler("extra", warned as ExtensionCommandContext);
		assert.match(warnings[0], /takes no arguments/);
	}
	let options = run("--control menu");
	await tick();
	await run("--control menu");
	assert.deepEqual(h.mounts, [false]);
	assert.match(h.screen(), /Options/);
	assert.doesNotMatch(h.screen(), /Learn|Specs/);
	h.key(ESC);
	await options;
	assert.match(h.screen(), /→ Specs/);
	options = run("--control menu");
	await tick();
	h.key(ENTER); // Home replaces the origin, even when Options was opened by the direct route.
	await shows(h, /Home[\s\S]*→ Pair/);
	assert.deepEqual(h.mounts, [false, false]);
	h.key(ESC);
	await Promise.all([home, options]);
	const spec = run("Flow");
	await tick();
	options = run("--control menu");
	await tick();
	h.key(DOWN);
	h.key(ENTER); // Task list replaces the old spec page.
	await shows(h, /Home › Spec › flow/);
	assert.doesNotMatch(h.screen(), /Options/);
	h.key(ESC);
	await Promise.all([spec, options]);
	for (const event of ["session_tree", "agent_start", "exit", "session_shutdown"]) {
		const opened = run();
		await tick();
		const chooser = run("--control menu");
		await tick();
		if (event === "exit") await run("--control exit");
		else await handlers.get(event)({}, h.ctx);
		await Promise.all([opened, chooser]);
		assert.equal(h.screen(), "chat draft");
	}
});

function dialogFrame(h: ReturnType<typeof terminal>) {
	const lines = h.lines();
	assert.equal(lines[0], "─".repeat(h.terminal.columns));
	assert.equal(lines.at(-1), lines[0]);
	assert.ok(lines.length <= h.terminal.rows - 5);
	assert.ok(lines.every((line) => visibleWidth(line) <= h.terminal.columns));
}

test("compact context rows match Emacs information hierarchy, wrap safely and omit Options inside Options", () => {
	assert.deepEqual(contextRows("Pair", 80), ["Pair | Ctrl+Alt+O Options"]);
	const status = "Pairing: flow · Task: 11 (2 of 4) · Driver: user · Pause: after this request · Assistance: hints · Learning: on";
	assert.deepEqual(contextRows(status, 100), ["Learn · flow · Task 11 (2 of 4) · user drives | Ctrl+Alt+O Options"]);
	assert.deepEqual(contextRows("Spec: flow", 80, false), ["Specs · flow"]);
	const long = status.replace("flow", "界é".repeat(40)) + " · Ready for user review";
	for (const width of [100, 40, 20, 1]) {
		const lines = contextRows(long, width);
		assert.equal(lines.length, 2);
		assert.ok(lines.every((line) => visibleWidth(line) <= width));
		assert.equal(contextRows(long, width, false).length, 1);
	}
	assert.match(contextRows(long, 100)[0], /^User review · user drives · Task 11/);
	assert.deepEqual(contextRows(status + " · Changes awaiting review", 100), contextRows(status + " · Ready for user review", 100));
	assert.deepEqual(contextRows(status, 0), []);
});

test("owned Profile tabs preserve choices and focus across Options and narrow resizing", async () => {
	const h = terminal(), pages = new MenuPages();
	const questions = profileQuestions(STARTING);
	const profile = askTabs(h.ctx.ui, questions, undefined, "Pair › Profile", { ctx: h.ctx, pages, live: () => true });
	await tick();
	h.key("\x1b[C"); h.key("\x1b[C"); // Checkpoint
	h.key(DOWN); h.key(ENTER); // after_slice; advance to Submit
	h.key("\x1b[D");
	assert.match(h.screen(), /❯ 2\. After finishing the requested work/);
	const options = menu(h.ctx, ["Options"], () => [{ label: "Home" }], () => true, undefined, undefined, pages);
	await tick();
	assert.doesNotMatch(h.screen(), /Model pauses|When should/);
	h.key(ESC);
	await options;
	assert.match(h.screen(), /❯ 2\. After finishing the requested work/);
	h.terminal.columns = 40; h.terminal.rows = 16;
	dialogFrame(h);
	assert.match(h.screen(), /❯ 2\. After finishing the requested work/);
	h.key("\x1b[C"); // Submit
	h.key(ENTER);
	const chosen = profileFrom(STARTING, await profile)!;
	assert.equal(chosen.checkpoint, "after_slice");
	assert.deepEqual(chosen.testing, STARTING.testing); // Testing is not a tab of this dialog.
	assert.deepEqual(h.mounts, [false]);
	assert.equal(h.screen(), "chat draft");
});

test("a [ ] row ticks the same with Enter and Space, the cursor stays on it, and Save is a row", async () => {
	const h = terminal(), pages = new MenuPages();
	const ticks = [false, false];
	let saved = false;
	const row = (i: number, text: string) => ({ label: `${ticks[i] ? "[x]" : "[ ]"} ${text}`, action: () => { ticks[i] = !ticks[i]; return "stay" as const; } });
	const page = menu(h.ctx, ["Pair", "Testing style"], () => [row(0, "One"), row(1, "Two"), { label: "Save", save: true, action: () => { saved = true; return "closed" as const; } }],
		() => true, undefined, undefined, pages);
	await tick();
	h.key(DOWN); h.key(" "); // Space ticks the second row
	await tick();
	assert.deepEqual(ticks, [false, true]);
	assert.match(h.screen(), /→ \[x\] Two/); // The cursor stays on the row it ticked.
	h.key(ENTER); // Enter ticks it the same way
	await tick();
	assert.deepEqual(ticks, [false, false]);
	assert.match(h.screen(), /→ \[ \] Two/);
	h.key(DOWN); h.key(" "); // Space on a row that is not a [ ] row does nothing
	await tick();
	assert.equal(saved, false);
	h.key(ENTER);
	assert.equal(await page, "closed");
	assert.equal(saved, true);
});

test("frontends that tick a row answer with its label behind U+001E, and C-c C-c saves with U+0006", async () => {
	const ticks = [false, true];
	const row = (i: number, text: string) => ({ label: `${ticks[i] ? "[x]" : "[ ]"} ${text}`, action: () => { ticks[i] = !ticks[i]; return "stay" as const; } });
	let saved = false;
	const rows = (withSave: boolean) => () => [row(0, "One"), row(1, "Two"), ...(withSave ? [{ label: "Save", save: true, action: () => { saved = true; return "closed" as const; } }] : [])];
	const answers = ["\x1e[ ] One", "\x1e[x] Two", "\x06"];
	const seen: string[][] = [];
	const ui = { select: async (_title: string, options: string[]) => { seen.push(options); return answers.shift(); } };
	assert.equal(await menu({ ui } as any, ["Pair", "Testing style"], rows(true), () => true), "closed");
	assert.deepEqual(ticks, [true, false]);
	assert.equal(saved, true);
	assert.deepEqual(seen.map((options) => options.slice(0, 2)), [["[ ] One", "[x] Two"], ["[x] One", "[x] Two"], ["[x] One", "[ ] Two"]]);
	// Without a row that saves, U+0006 is ignored and the page stays open.
	const quiet = ["\x06", "\x1e[x] One", undefined];
	const again = { select: async () => quiet.shift() };
	assert.equal(await menu({ ui: again } as any, ["Pair", "Testing style"], rows(false), () => true), "closed");
	assert.deepEqual(ticks, [false, false]);
	assert.deepEqual(quiet, []);
});

test("owned questions and inputs retain unfinished text, cursor and IME focus through Options", async () => {
	for (const kind of ["question", "input"]) {
		const h = terminal(), pages = new MenuPages();
		let opened = 0;
		const openOptions = () => { opened++; };
		const pending = kind === "question"
			? askTabs(h.ctx.ui, [{ label: "Scope", question: "Which files?", options: ["One", "All"] }], undefined, "Pair › Spec › Scope",
				{ ctx: h.ctx, pages, live: () => true, openOptions })
			: pageContext(h.ctx, pages, () => true, openOptions).ui.input("Pair › Specific request", "Your request");
		await tick();
		if (kind === "question") { h.key(DOWN); h.key(DOWN); h.key(ENTER); }
		h.key("A"); h.key("B"); h.key("\x1b[D");
		assert.equal(h.cursor(), true);
		h.key("\x1b[111;7u");
		assert.equal(opened, 1);
		const options = menu(h.ctx, ["Options"], () => [{ label: "Home" }], () => true, undefined, undefined, pages);
		await tick();
		assert.equal(h.cursor(), false);
		h.key(ESC);
		await options;
		assert.equal(h.cursor(), true);
		h.terminal.columns = 40; h.terminal.rows = 16;
		dialogFrame(h);
		h.key("!"); h.key(ENTER);
		assert.deepEqual(await pending, kind === "question" ? [{ answer: "A!B", typed: true }] : "A!B");
		assert.equal(h.screen(), "chat draft");
	}
});

test("protected tool questions stay independent of busy owned input, abort and cleanup", async () => {
	const h = terminal(), pages = new MenuPages();
	h.ctx.isIdle = () => false;
	const question = askTabs(h.ctx.ui, [{ label: "Model", question: "A tool question", options: ["One", "All"] }]);
	await tick();
	h.key(DOWN); h.key(DOWN); h.key(ENTER); h.key("A"); h.key("B"); h.key("\x1b[D");
	const abort = new AbortController();
	const input = pageContext(h.ctx, pages, () => true, () => {}).ui.input("Pair › Make changes", "Your request", { signal: abort.signal });
	await tick();
	assert.deepEqual(h.mounts, [true, true]);
	h.key("not a model answer");
	abort.abort();
	assert.equal(await input, undefined);
	assert.match(h.screen(), /A tool question[\s\S]*User answer: AB/);
	assert.equal(h.cursor(), true);
	h.key("!"); h.key(ENTER);
	assert.deepEqual(await question, [{ answer: "A!B", typed: true }]);
	const already = new AbortController(); already.abort();
	assert.deepEqual(await askTabs(h.ctx.ui, profileQuestions(STARTING), already.signal, "Pair › Profile",
		{ ctx: h.ctx, pages, live: () => true }), Array(3).fill(null));
	assert.equal(h.screen(), "chat draft");
});

test("backend Profile returns to its menu; Options preserves answers; the strip stays separate from metrics", { timeout: 5000 }, async (t) => {
	const h = backend(t);
	const home = h.run();
	await tick();
	assert.deepEqual(h.panel(), ["Pair | Ctrl+Alt+O Options"]);
	assert.equal(h.statuses.get("pair"), undefined); // No duplicate Pair text in the native metrics footer.
	h.key(DOWN); // Keep Specs selected under Profile.
	const options = h.run("--control menu");
	await tick();
	assert.deepEqual(h.panel(), ["Pair"]);
	h.key(DOWN); h.key(ENTER);
	await shows(h, /Home › Profile/);
	h.key("\x1b[C"); h.key("\x1b[C"); h.key(DOWN); h.key(ENTER); // Changed checkpoint, unsaved.
	const interrupted = h.run("--control menu");
	await tick();
	h.key(DOWN); h.key(ENTER); // Profile while Profile is already open: no duplicate page.
	await interrupted;
	assert.match(h.screen(), /Check user answers/); // The unsaved choices are still on the open Profile page.
	h.key(ESC);
	await options;
	assert.match(h.screen(), /→ Specs/);
	assert.equal(h.messages.length, 0); // Cancel saved nothing.
	const profile = h.run("--control profile");
	await tick();
	h.key("\x1b[C"); h.key("\x1b[C");
	assert.match(h.screen(), /❯ 1\. After each small change \(current\)/);
	h.key("\x1b[D"); h.key("\x1b[D"); h.key("\x1b[D"); // Submit tab
	h.key(ENTER);
	await profile;
	assert.equal(h.messages.length, 0); // Submit updates the profile without a chat confirmation.
	assert.equal(h.entries.findLast((entry) => entry.customType === "pi-pair-trace" && entry.data.event === "profile")?.data.driver, "human");
	assert.match(h.screen(), /→ Specs/);
	h.key(ESC);
	await home;
	await h.run("--control exit");
	assert.deepEqual(h.panel(), []);
});

test("backend text cancellation returns to its menu, but Options Home abandons the old input flow", { timeout: 5000 }, async (t) => {
	const h = backend(t);
	const home = h.run();
	await tick();
	h.key(DOWN); h.key(ENTER); await tick(); // Specs
	h.key(ENTER); await tick(); // New spec
	assert.match(h.screen(), /Home › Spec › New spec/);
	dialogFrame(h);
	h.key("unfinished"); h.key(ESC);
	await shows(h, /→ New spec/);
	h.key(ENTER); await tick();
	h.key("not saved");
	const options = h.run("--control menu");
	await tick(); h.key(ENTER);
	await shows(h, /Home[\s\S]*→ Pair/);
	await home; // The abandoned input's originating menu cannot reopen.
	h.key(ESC);
	await options;
	assert.equal(h.screen(), "chat draft");
	assert.equal(h.messages.length, 0);
});

test("written spec questions use the owned frame and save only a submitted answer", { timeout: 5000 }, async (t) => {
	const h = backend(t);
	const created = h.run("Flow");
	await tick(); h.key(ESC); await created;
	const file = join(h.cwd, ".pi/pi-pair/specs/flow.md");
	seedSpec(file, "# Flow\n\n## Goal\nFixture scope.\n\n## 1: Scope\n### Task\nChoose scope.\n### Proposed solution\nAsk explicitly.\n### Questions\n- [ ] Q1: Which files?\n  - Options: One | All\n### Done when\nAn answer is recorded.\n");
	const opened = h.run("Flow");
	await tick(); h.key(ENTER); await tick(); h.key(ENTER); await tick();
	assert.match(h.screen(), /Home › Spec › flow › Task 1[\s\S]*Which files/);
	dialogFrame(h);
	assert.equal(h.mounts.at(-1), false);
	h.key(DOWN); h.key(DOWN); h.key(ENTER); h.key("src");
	const options = h.run("--control menu");
	await tick(); h.key(ESC); await options;
	assert.match(h.screen(), /User answer: src/);
	h.key(ENTER);
	await shows(h, /Scope · ready for review/);
	assert.deepEqual(h.sent, [], "saving an answer makes no model request");
	assert.equal(loadSpec(file).state.tasks[1], "finalised");
	h.key(ESC); await opened;
	assert.match(readFileSync(file, "utf8"), /- \[x\] Q1: Which files\?/);
	assert.match(readFileSync(file, "utf8"), /Answer: src/);
});

test("model Profile proposals remain independent from busy Options and keep their cancellation semantics", { timeout: 5000 }, async (t) => {
	const h = backend(t);
	const entry = h.run();
	await tick(); h.key(DOWN); h.key(DOWN); h.key(ENTER); await tick();
	h.key(DOWN); h.key(ENTER); await tick(); h.key("\x1b[D"); h.key(ENTER);
	await entry; // Learn, without a spec, with the current User profile.
	h.ctx.isIdle = () => false;
	const proposal = h.registered.get("pair_profile").execute("proposal", { driver: "model", reason: "Fixture proposal" }, undefined, undefined, h.ctx);
	await tick();
	assert.match(h.screen(), /The model proposes a change: Fixture proposal/);
	assert.equal(h.mounts.at(-1), true);
	const options = h.run("--control menu");
	await tick();
	assert.match(h.screen(), /Options/);
	h.key(ESC); await options;
	assert.match(h.screen(), /Fixture proposal/);
	h.key(ESC);
	assert.match((await proposal).content[0].text, /kept the profile: user drives/);
	assert.equal(h.screen(), "chat draft");
});

test("Exit, session changes and model start cancel unsaved owned Profile choices without a save", { timeout: 5000 }, async (t) => {
	for (const event of ["exit", "session_tree", "agent_start"]) {
		const h = backend(t);
		const home = h.run(); await tick();
		const profile = h.run("--control profile"); await tick();
		h.key(DOWN); h.key(ENTER); // Unsaved model-driving choice.
		if (event === "exit") await h.run("--control exit");
		else await h.handlers.get(event)({}, h.ctx);
		await Promise.all([home, profile]);
		assert.equal(h.screen(), "chat draft");
		assert.ok(h.messages.every((message) => !message.content.startsWith("Pair profile:")));
	}
});

test("browsing a replacement page does not discard an already queued explicit action", { timeout: 5000 }, async (t) => {
	const h = backend(t);
	let idle = true;
	h.ctx.isIdle = () => idle;
	const entry = h.run(); await tick();
	idle = false;
	h.key(DOWN); h.key(ENTER); await tick(); h.key(ENTER); await tick();
	h.key("Queued"); h.key(ENTER);
	await entry;
	assert.match(h.statuses.get("pair-pending")!, /Queued: New spec Queued/);
	const options = h.run("--control menu"); await tick(); h.key(ENTER);
	await shows(h, /Home[\s\S]*→ Pair/);
	idle = true;
	await h.handlers.get("agent_settled")({}, h.ctx);
	await shows(h, /Home › Spec › queued/);
	await options;
	h.key(ESC); await tick();
	assert.match(readFileSync(join(h.cwd, ".pi/pi-pair/specs/queued.md"), "utf8"), /# Queued/);
});

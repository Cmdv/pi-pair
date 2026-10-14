import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { controlContext, menu, type MenuResult, type MenuRow } from "../src/menu.ts";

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

test("undefined select (Esc or q) closes the entire tree, not just its leaf", async () => {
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

test("an action can retire its menu while a child Back only returns to its caller", async () => {
	const picks = ["Spec", "Delete", undefined];
	const titles: string[] = [];
	const ctx = { ui: { select: async (title: string) => { titles.push(title); return picks.shift(); } } } as unknown as Pick<ExtensionContext, "ui">;
	let removed = false;
	const child = () => menu(ctx, ["Pair", "Spec"], () => [{ label: "Delete", action: () => { removed = true; return "parent"; } }], () => true);
	assert.equal(await menu(ctx, ["Pair"], () => removed ? [] : [{ label: "Spec", action: child }], () => true), "closed");
	assert.deepEqual(titles, ["Pair", "Pair › Spec", "Pair"]);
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

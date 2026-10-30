/** Item actions use the real modal, index and Pi session lifecycle. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Shell } from "../src/shell.ts";
import * as store from "../src/core/store.ts";
import { emptyWork } from "../src/core/work.ts";
import { call, harness, KEY } from "./fixtures/shell.ts";

function item(cwd: string, kind: store.Kind, open: boolean, onPlan: boolean) {
	const title = `Remove ${kind}`;
	if (onPlan || kind === "work") {
		const entry = onPlan ? store.createPlan(cwd, title, "Saved goal") : store.createWork(cwd, title);
		return store.updateEntry(cwd, entry.id, { kind, open });
	}
	// Lessons have indexed storage but no creation UI yet.
	const now = new Date().toISOString(), index = store.readIndex(cwd);
	const entry: store.Entry = { id: `lesson:${randomUUID()}`, kind, title, onPlan: false, open, created: now, changed: now, note: "saved lesson", sessions: [] };
	mkdirSync(store.dirOf(cwd, entry.id), { recursive: true });
	writeFileSync(store.workFileOf(cwd, entry.id), JSON.stringify(emptyWork(index.settings)));
	writeFileSync(join(store.pairDir(cwd), "index.json"), JSON.stringify({ ...index, entries: [...index.entries, entry] }));
	return entry;
}

for (const [kind, onPlan] of [["plan", true], ["work", false], ["work", true], ["lesson", false], ["lesson", true]] as const) for (const open of [true, false]) {
	test(`delete ${open ? "an open" : "a closed"} ${kind} ${onPlan ? "on a plan" : "without a plan"} without changing the current subject`, async (t) => {
		const h = await harness(t);
		await h.say("Keep the current conversation");
		const target = item(h.cwd, kind, open, onPlan), file = h.session.sessionFile!, messages = [...h.session.messages];
		h.write("other-session.jsonl", "Another saved conversation\n"); store.addSession(h.cwd, target.id, join(h.cwd, "other-session.jsonl"));
		h.state.editorText = "unsent draft";
		h.key(KEY.focus); h.key("h");
		const choose = () => { if (!open) h.click(onPlan ? "Plans" : kind === "work" ? "Work without a plan" : "Lessons without a plan"); h.click(target.title); };
		choose(); assert.match(h.text(), new RegExp(`Delete ${kind}`));
		h.click(`Delete ${kind}`);
		assert.match(h.text().replace(/[│\s]+/g, " "), /Source files and Pi conversations are kept/);
		if (onPlan) assert.match(h.text().replace(/[│\s]+/g, " "), /plan and all attached work or learning data/);
		h.key(KEY.enter); // Cancel is selected, never the destructive action.
		assert.ok(store.entryOf(h.cwd, target.id)); assert.ok(existsSync(store.dirOf(h.cwd, target.id)));
		choose(); h.click(`Delete ${kind}`); h.key(KEY.esc);
		assert.ok(store.entryOf(h.cwd, target.id));
		choose(); h.click(`Delete ${kind}`); await h.pick(`Delete ${kind}`);
		assert.equal(store.entryOf(h.cwd, target.id), undefined);
		assert.equal(existsSync(store.dirOf(h.cwd, target.id)), false);
		assert.equal(h.session.sessionFile, file); assert.deepEqual(h.session.messages, messages);
		assert.ok(existsSync(file)); assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.state.editorText, "unsent draft");
		assert.equal(h.read("other-session.jsonl"), "Another saved conversation\n");
		assert.deepEqual(store.entries(h.cwd).map((entry) => entry.id), ["plan:flow"]);
		h.key("w"); assert.match(h.text(), /First/); assert.deepEqual(h.errors, []);
	});
}

for (const open of [true, false]) test(`delete the current ${open ? "open" : "closed"} item without deleting its Pi conversation`, async (t) => {
	const h = await harness(t);
	await h.say("Keep this conversation", [call("saved-note", "pair_note", { path: "a.txt", start_line: 1, note: "Saved note" })]);
	store.updateEntry(h.cwd, "plan:flow", { open });
	const file = h.session.sessionFile!, messages = [...h.session.messages]; h.state.editorText = "retained draft";
	h.key(KEY.focus); h.key("h"); if (!open) h.click("Plans"); h.click("Flow", true);
	assert.match(h.text(), /Open work/); h.click("Delete work"); await h.pick("Delete work");
	assert.deepEqual(store.entries(h.cwd), []); assert.equal(existsSync(store.dirOf(h.cwd, "plan:flow")), false);
	assert.match(h.text(), /Nothing open yet/); assert.equal(h.state.editorText, "retained draft");
	assert.equal(h.session.sessionFile, file); assert.deepEqual(h.session.messages, messages); assert.ok(existsSync(file));
	assert.equal(h.read("a.txt"), "before\n");
	const saved = h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair");
	assert.ok(saved?.type === "custom"); assert.equal((saved.data as { subject?: string }).subject, undefined);
	h.key("w"); h.key("p"); h.key("l"); assert.doesNotMatch(h.text(), /Pair error/);
	await h.runtime.switchSession(file); await h.command("/pair:start"); h.key(KEY.focus);
	assert.doesNotMatch(h.text(), /Pair error/); assert.ok(h.session.messages.some((message) => message.role === "user"));
	assert.deepEqual(h.errors, []);
});

for (const kind of ["plan", "work", "lesson"] as const) test(`an unlinked ${kind} still offers both Open and Delete in its modal`, async (t) => {
	const h = await harness(t, { seed: false }), target = item(h.cwd, kind, true, kind === "plan");
	h.click(target.title); assert.match(h.text(), new RegExp(`Open ${kind}`)); assert.match(h.text(), new RegExp(`Delete ${kind}`));
	await h.pick(`Open ${kind}`);
	assert.doesNotMatch(h.text(), /Pair error/); assert.ok(store.entryOf(h.cwd, target.id));
	const saved = h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair");
	assert.ok(saved?.type === "custom"); assert.equal((saved.data as { subject?: string }).subject, target.id);
	assert.deepEqual(h.errors, []);
});

test("deletion waits until the model has finished", async (t) => {
	const h = await harness(t), target = item(h.cwd, "work", true, false);
	const blocked = h.block("release"); h.state.script = [blocked.step];
	const running = h.session.prompt("An ongoing request");
	try {
		await blocked.entered;
		h.key(KEY.focus); h.key("h"); h.click(target.title); h.click("Delete work");
		assert.match(h.text(), /Finish or stop the model/);
		assert.ok(store.entryOf(h.cwd, target.id)); assert.ok(existsSync(store.dirOf(h.cwd, target.id)));
	} finally { blocked.release(); await running; await h.turn(); }
	h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

for (const retire of [false, true]) test(`late tracking cannot write to a deleted item${retire ? " after session invalidation" : ""}`, async (t) => {
	const h = await harness(t), shell = new Shell({} as ExtensionAPI), problems: unknown[] = [];
	shell.subject = "plan:flow"; shell.problem = (error) => { problems.push(error); };
	const run = shell.newRun(h.cwd, "Track saved work", { key: "work", label: "Work", place: "work" }, "work", { subject: shell.subject, task: "1" });
	shell.runs.serve(shell.runs.deliver({ id: run.id, text: run.text }));
	const ctx = { cwd: h.cwd, sessionManager: { getSessionFile: () => undefined } } as unknown as ExtensionContext;
	assert.ok(shell.settled(ctx, false)); // Metadata recording is still awaiting its promise callback.
	store.removeEntry(h.cwd, shell.subject); if (retire) shell.generation++;
	await new Promise<void>((resolve) => setImmediate(resolve));
	assert.equal(existsSync(store.dirOf(h.cwd, "plan:flow")), false); assert.deepEqual(problems, []);
});

test("the existing Plan Delete action uses the same safe confirmation", async (t) => {
	const h = await harness(t, { place: "plan" });
	h.click("Delete"); assert.match(h.text().replace(/[│\s]+/g, " "), /plan and all attached work or learning data/);
	h.key(KEY.enter); assert.ok(store.entryOf(h.cwd, "plan:flow"));
	h.click("Delete"); await h.pick("Delete plan");
	assert.equal(store.entryOf(h.cwd, "plan:flow"), undefined); assert.deepEqual(h.errors, []);
});

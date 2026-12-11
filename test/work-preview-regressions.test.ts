/** Saved Work browsing must not borrow execution ownership or hide saved review evidence. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { unlinkSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { Shell } from "../src/app/session.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { harness, KEY, call, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const owner = (h: Harness) => (h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as { data?: { subject?: string } } | undefined)?.data?.subject;

for (const existing of [false, true]) test(`a modal cannot turn an unowned Work prompt into Talk (${existing ? "another owner" : "no owner"})`, async (t) => {
	const h = await harness(t, { seed: existing });
	const work = (await h.edit((storage) => storage.createWork({ title: "Modal destination", intent: "Save this Work's replies" }))).value;
	await h.command(`/pair:start ${work.id}`); await h.command("/pair:settings"); assert.match(h.text(), /Settings · Modal destination/);
	await h.say("A prompt from the displayed Work", [{ type: "text", text: "MODAL_BOUND_REPLY" }]);
	assert.match(h.text(), /Which Pi session/);
	assert.equal(h.state.contracts.length, 0, "no ordinary Talk turn can escape the session gate");
	assert.equal(owner(h), existing ? h.workId : undefined); await h.pick("Keep current session");
	assert.equal(owner(h), work.id);
	assert.match(h.text(), /MODAL_BOUND_REPLY/);
	assert.ok(h.snapshot().works[work.id].history.some((entry) => entry.text === "MODAL_BOUND_REPLY"));
	assert.deepEqual(h.errors, []);
});

test("request admission rejects a Work destination without matching execution scope", async (t) => {
	const h = await harness(t), shell = new Shell({} as ExtensionAPI); t.after(() => shell.dispose());
	const home = { key: "work", place: "work" as const, label: "Work", subject: h.workId, contextId: h.record().selectedContextId };
	for (const scope of [{}, { subject: "another-work" }, { subject: h.workId, contextId: "another-context" }]) {
		await assert.rejects(shell.newRun(h.cwd, "Cannot become Talk", home, "work", scope), /This conversation is not bound/);
	}
	assert.deepEqual(shell.runs.pending, []); assert.equal(shell.runs.serving, undefined);
});

for (const existing of [false, true]) test(`an unowned Work's Changes reads its saved handbacks (${existing ? "another owner" : "no owner"})`, async (t) => {
	const h = await harness(t, { editor: true });
	for (let i = 1; i <= 2; i++) await h.say(`Save revision ${i}`, [
		call(`read-${i}`, "read", { path: "a.txt" }), call(`write-${i}`, "write", { path: "a.txt", content: `snapshot ${i}\n` }),
		call(`report-${i}`, "pair_report", { status: "implemented", summary: `Historical handback ${i}`, checks: "Fixture snapshot", commitMessage: `fix: snapshot ${i}`, changes: [{ path: "a.txt", why: `Revision ${i}` }] }),
	]);
	const saved = h.snapshot().reviews?.[h.workId]; assert.equal(saved?.length, 2);
	assert.ok(saved!.every((review) => review.files.some((file) => file.path === "a.txt" && file.before !== undefined && file.after !== undefined)));
	let expectedOwner: string | undefined;
	if (existing) {
		const other = (await h.edit((storage) => storage.createWork({ title: "Another session owner", profile: { ...defaultProfile(), driver: "user" } }))).value;
		expectedOwner = other.id; await h.command(`/pair:start --session ${JSON.stringify({ id: other.id })}`);
	} else await h.runtime.newSession();
	await h.command(`/pair:start ${h.workId}`); h.key(KEY.focus); await h.pick("1  First");
	const before = h.snapshot(), turns = h.state.contracts.length;
	assert.equal(owner(h), expectedOwner); assert.match(h.text(), /a.txt/);
	// The Interval's own < and > page its saved handbacks.
	const page = async (arrow: "<" | ">") => {
		const rows = h.draw().map(stripTerminalSequences), y = rows.findIndex((line) => /\d+\/\d+  <  >/.test(line)), side = rows[y].lastIndexOf("┆") + 1;
		h.mouse({ type: "click", button: "left", x: side + rows[y].slice(side).indexOf(`  ${arrow}`) + 2, y }); await h.turn();
	};
	await page("<"); assert.doesNotMatch(h.text(), /The owning Work no longer exists/);
	assert.match(h.text(), / 1\/2  <  >/); assert.match(h.text(), /Historical handback 1/); assert.match(h.text(), /a.txt/);
	await page(">"); assert.match(h.text(), / 2\/2  <  >/); assert.match(h.text(), /Historical handback 2/);
	h.state.bridgeGate = async (method, args) => { if (method === "diff" && args.phase === "review") throw new Error("Use the saved local reader"); };
	h.click("~ a.txt"); h.key(KEY.enter); await until(() => /1\s+│ - snapshot 1/.test(h.text()), "saved local comparison"); assert.match(h.text(), /1\s+│ - snapshot 1/); assert.match(h.text(), /1 │ \+ snapshot 2/);
	h.key(KEY.esc);
	assert.equal(owner(h), expectedOwner); assert.equal(h.state.contracts.length, turns);
	assert.deepEqual(h.snapshot(), before, "review browsing never mutates saved Work or snapshots");
	assert.deepEqual(h.errors, []);
});

test("a missing current file keeps its recorded comparison and never opens a fabricated editor file", async (t) => {
	const h = await harness(t, { editor: true });
	await h.say("Save the comparison", [call("read", "read", { path: "a.txt" }), call("write", "write", { path: "a.txt", content: "recorded result\n" }),
		call("report", "pair_report", { status: "implemented", summary: "Saved comparison", checks: "Fixture", commitMessage: "fix: preserve recorded diff", changes: [{ path: "a.txt", why: "Recorded edit" }] })]);
	const saved = structuredClone(h.snapshot().reviews![h.workId]), turns = h.state.contracts.length;
	unlinkSync(join(h.cwd, "a.txt"));
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	await h.changes(); h.click("~ a.txt"); assert.match(h.text(), /Current file missing/);
	const previews = h.state.views.filter(([method]) => method === "diff").length;
	h.key(KEY.enter); await h.turn(); assert.match(h.text(), /Current file missing/);
	assert.match(h.text(), /1\s+│ - before/); assert.match(h.text(), /1 │ \+ recorded result/);
	assert.equal(h.state.views.filter(([method]) => method === "diff").length, previews, "missing current files use the saved local reader");
	assert.deepEqual(h.snapshot().reviews![h.workId], saved); assert.equal(h.state.contracts.length, turns); assert.deepEqual(h.errors, []);
});

test("a reported file without a saved snapshot stays unavailable rather than being reconstructed from today's file", async (t) => {
	const h = await harness(t);
	await h.say("Report without a write", [call("unsaved-report", "pair_report", { status: "implemented", summary: "Older report", checks: "No checks recorded", commitMessage: "docs: report existing work", changes: [{ path: "a.txt", why: "No saved comparison" }] })]);
	h.write("a.txt", "TODAYS_FILE_MUST_NOT_BECOME_A_SNAPSHOT\n"); await h.changes();
	assert.match(h.text(), /No snapshot was saved|Unavailable/); assert.doesNotMatch(h.text(), /TODAYS_FILE_MUST_NOT_BECOME_A_SNAPSHOT/);
	const [file] = h.snapshot().reviews![h.workId][0].files;
	assert.match(file.unavailable!, /No snapshot was saved/); assert.equal(file.before, undefined); assert.equal(file.after, undefined); assert.deepEqual(h.errors, []);
});

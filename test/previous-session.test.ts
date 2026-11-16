/** A cold/unowned Pi session must hold input until an explicit session choice. */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { lastSession, planTalk } from "../src/app/workspace.ts";
import { harness, KEY, textOf, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const owner = (h: Harness) => (h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as { data?: { subject?: string } } | undefined)?.data?.subject;
const messages = (h: Harness, text: string) => h.session.messages.filter((message) => message.role === "user").filter((message) => textOf(message).trimEnd() === text);
const previousOption = async (h: Harness) => { await until(() => h.text().includes("Previous session last used:"), "previous session option"); };

for (const kind of ["work", "plan"] as const) test(`restart input stays gated and Previous resumes the last ${kind} session once`, async (t) => {
	const h = await harness(t, { place: kind }), id = kind === "work" ? h.workId : h.planId;
	await h.say("The original native conversation", [{ type: "text", text: "ORIGINAL_REPLY" }]);
	const original = h.session.sessionManager.getSessionId(), saved = lastSession(h.cwd, { kind, id });
	assert.equal(saved?.id, original); assert.equal(saved?.file, h.session.sessionManager.getSessionFile());
	await h.runtime.newSession(); const current = h.session.sessionManager.getSessionId();
	assert.notEqual(current, original); assert.equal(owner(h), undefined);
	await h.command(`/pair:start ${id}`); h.key(KEY.focus); h.key("o");
	const turns = h.state.contracts.length, before = h.snapshot();
	await h.say("Continue this saved item", [{ type: "text", text: "RESUMED_REPLY" }]);
	assert.match(h.text(), /Which Pi session/); await previousOption(h);
	assert.equal(h.state.contracts.length, turns); assert.equal(owner(h), undefined);
	assert.equal(h.session.sessionManager.getSessionId(), current); assert.deepEqual(h.snapshot(), before);
	await h.pick("Resume previous session");
	await until(() => h.state.contracts.length === turns + 1 && !h.session.isStreaming, "resumed request"); await h.turn();
	assert.equal(h.session.sessionManager.getSessionId(), original); assert.equal(owner(h), id);
	assert.equal(messages(h, "The original native conversation").length, 1);
	assert.equal(messages(h, "Continue this saved item").length, 1);
	assert.match(JSON.stringify(h.session.messages), /ORIGINAL_REPLY/);
	const history = kind === "work" ? h.snapshot().works[id].history : planTalk(h.cwd, id);
	assert.equal(history.filter((entry) => entry.text === "RESUMED_REPLY").length, 1);
	assert.equal(lastSession(h.cwd, { kind, id })?.id, original); assert.deepEqual(h.errors, []);
});

for (const choice of ["Keep current session", "Start new session"] as const) test(`a remembered session never overrides ${choice}`, async (t) => {
	const h = await harness(t);
	await h.say("Old Work conversation"); const original = h.session.sessionManager.getSessionId();
	await h.runtime.newSession(); await h.say("A different native conversation");
	const current = h.session.sessionManager.getSessionId();
	await h.command(`/pair:start ${h.workId}`); await h.say("Use my explicit choice"); await previousOption(h);
	await h.pick(choice); await until(() => messages(h, "Use my explicit choice").length === 1 && !h.session.isStreaming, "chosen session request");
	assert.equal(owner(h), h.workId); assert.notEqual(h.session.sessionManager.getSessionId(), original);
	assert.equal(h.session.sessionManager.getSessionId() === current, choice === "Keep current session");
	assert.equal(messages(h, "Old Work conversation").length, 0);
	assert.equal(lastSession(h.cwd, { kind: "work", id: h.workId })?.id, h.session.sessionManager.getSessionId());
	assert.deepEqual(h.errors, []);
});

test("a deleted previous session is unavailable without losing the held prompt", async (t) => {
	const h = await harness(t); await h.say("Persist this session");
	const saved = lastSession(h.cwd, { kind: "work", id: h.workId })!;
	await h.runtime.newSession(); rmSync(saved.file);
	await h.command(`/pair:start ${h.workId}`); await h.say("Keep this draft");
	await until(() => h.text().includes("No other resumable session"), "unavailable session notice");
	const turns = h.state.contracts.length;
	await h.pick("Resume previous session"); assert.match(h.text(), /Which Pi session/);
	assert.equal(h.state.contracts.length, turns); assert.equal(owner(h), undefined);
	await h.pick("Cancel"); assert.equal(h.state.editorText, "Keep this draft"); assert.deepEqual(h.errors, []);
});

test("a previous file changed after confirmation cannot be resumed or create a replacement", async (t) => {
	const h = await harness(t); await h.say("Persist the original");
	const saved = lastSession(h.cwd, { kind: "work", id: h.workId })!;
	await h.runtime.newSession(); const current = h.session.sessionManager.getSessionId();
	await h.command(`/pair:start ${h.workId}`); await h.say("Do not send to a changed session"); await previousOption(h);
	writeFileSync(saved.file, JSON.stringify({ type: "session", version: 3, id: "another-session", cwd: h.cwd }) + "\n");
	await h.pick("Resume previous session");
	assert.match(h.text(), /previous Pi session is no longer available/);
	assert.equal(owner(h), undefined); assert.equal(h.session.sessionManager.getSessionId(), current);
	assert.equal(h.state.editorText, "Do not send to a changed session"); assert.equal(h.state.contracts.length, 1);
	assert.deepEqual(h.errors, []);
});

test("a native resume cancellation restores the prompt and keeps the current session", async (t) => {
	const h = await harness(t, { extensions: [(pi) => { pi.on("session_before_switch", (event) => event.reason === "resume" ? { cancel: true } : undefined); }] });
	await h.say("Persist before cancellation"); await h.runtime.newSession(); const current = h.session;
	await h.command(`/pair:start ${h.workId}`); await h.say("My cancelled resume draft"); await previousOption(h);
	await h.pick("Resume previous session");
	await until(() => h.state.editorText === "My cancelled resume draft", "cancelled resume restoration");
	assert.equal(h.session, current); assert.equal(owner(h), undefined); assert.equal(h.state.contracts.length, 1);
	assert.equal(h.key("x"), false); assert.deepEqual(h.errors, []);
});

for (const kind of ["work", "plan"] as const) test(`pre-index ${kind} sessions are discovered read-only from native ownership`, async (t) => {
	const h = await harness(t, { place: kind }), id = kind === "work" ? h.workId : h.planId;
	await h.say("A pre-index native session"); const original = h.session.sessionManager.getSessionId();
	const db = new DatabaseSync(join(h.agentDir, "pi-pair", "workspace.sqlite"));
	try { db.prepare(`DELETE FROM ${kind}_sessions WHERE ${kind}_id = ?`).run(id); } finally { db.close(); }
	await h.runtime.newSession(); await h.command(`/pair:start ${id}`);
	await h.say("Resume this older Work"); await previousOption(h);
	assert.equal(lastSession(h.cwd, { kind, id }), undefined, "discovery does not write or adopt");
	await h.pick("Resume previous session"); await until(() => !h.session.isStreaming && messages(h, "Resume this older Work").length === 1, "legacy resume");
	assert.equal(h.session.sessionManager.getSessionId(), original); assert.equal(owner(h), id);
	assert.equal(lastSession(h.cwd, { kind, id })?.id, original); assert.deepEqual(h.errors, []);
});

test("a changed resume pointer at command admission restores the held prompt", async (t) => {
	const h = await harness(t); await h.say("Original session");
	const target = { kind: "work" as const, id: h.workId }, saved = lastSession(h.cwd, target)!;
	await h.runtime.newSession(); const current = h.session.sessionManager.getSessionId();
	await h.command(`/pair:start ${h.workId}`); await h.say("Preserve this raced draft"); await previousOption(h);
	await h.edit((storage) => storage.rememberSession(target, { ...saved, id: "a-newer-session" }));
	await h.pick("Resume previous session");
	assert.match(h.text(), /last used Pi session changed/); assert.equal(h.state.editorText, "Preserve this raced draft");
	assert.equal(h.session.sessionManager.getSessionId(), current); assert.equal(owner(h), undefined);
	assert.equal(h.state.contracts.length, 1); assert.deepEqual(h.errors, []);
});

test("Previous cannot follow a Work's newer selected task after confirmation", async (t) => {
	const h = await harness(t); await h.say("Original first task"); await h.runtime.newSession();
	const current = h.session.sessionManager.getSessionId();
	await h.command(`/pair:start ${h.workId}`); await h.say("Only the captured first task"); await previousOption(h);
	await h.edit((storage) => storage.selectTask({ workId: h.workId, revision: h.record().revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	await h.pick("Resume previous session");
	assert.match(h.text(), /selected task changed/); assert.equal(h.state.editorText, "Only the captured first task");
	assert.equal(h.session.sessionManager.getSessionId(), current); assert.equal(owner(h), undefined);
	assert.equal(h.state.contracts.length, 1); assert.deepEqual(h.errors, []);
});

test("Previous rebinds a reused native session to the chosen Work and replays images once", async (t) => {
	const h = await harness(t); await h.say("Original Work A"); const original = h.session.sessionManager.getSessionId();
	const other = (await h.edit((storage) => storage.createWork({ title: "Work B", intent: "B must remain untouched by the resume" }))).value;
	await h.command(`/pair:start ${other.id}`); await h.say("Use Work B in the same native session"); await h.pick("Keep current session");
	assert.equal(h.session.sessionManager.getSessionId(), original); assert.equal(owner(h), other.id);
	const before = h.snapshot().works[other.id]; await h.runtime.newSession();
	await h.command(`/pair:start ${h.workId}`);
	const image = { type: "image" as const, mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==" };
	await h.session.prompt("Resume A with its image", { images: [image] }); await h.turn(); await previousOption(h);
	await h.pick("Resume previous session"); await until(() => !h.session.isStreaming && messages(h, "Resume A with its image").length === 1, "image replay");
	const sent = messages(h, "Resume A with its image"); assert.equal(sent.length, 1);
	assert.ok(Array.isArray(sent[0].content) && sent[0].content.some((part) => part.type === "image" && part.data === image.data));
	assert.equal(h.session.sessionManager.getSessionId(), original); assert.equal(owner(h), h.workId);
	assert.deepEqual(h.snapshot().works[other.id], before); assert.deepEqual(h.errors, []);
});

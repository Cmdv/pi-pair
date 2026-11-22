/** Unread belongs to a visible conversation, not a generic Work tab. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { unreadKey, unreadPlace } from "../src/app/requests/routing.ts";
import { painter } from "../src/view/theme/paint.ts";
import { harness } from "./fixtures/shell.ts";
import { call, draft, KEY, learning, prepare, until } from "./fixtures/learning.ts";
import { acknowledgeReply, atQuestion, pendingDestination, replyHome } from "../src/view/shell/unread.ts";
import type { State } from "../src/view/shell/state.ts";

test("unread identities distinguish subjects, contexts and cards but not their display labels", () => {
	const home = { key: "work", subject: "A", contextId: "task-1", card: "card-1" };
	const keys = [home, { ...home, subject: "B" }, { ...home, contextId: "task-2" }, { ...home, card: "card-2" }, { ...home, card: undefined }].map(unreadKey);
	assert.equal(new Set(keys).size, keys.length);
	assert.equal(unreadPlace(new Set(keys), "work"), true);
	assert.equal(unreadPlace(new Set(keys), "plan"), false);
	assert.equal(unreadPlace(new Set([unreadKey({ ...home, key: "learn" })]), "work"), true, "Learning replies surface on their parent Work tab");
	assert.equal(unreadPlace(new Set([unreadKey({ key: "task:1", subject: "plan-A" })]), "plan"), true);

	// Typed homes already have IDs; action/queued homes may carry them only in the captured scope.
	for (const key of ["work", "learn", "route", "plan", "task:1"]) {
		const work = ["work", "learn", "route"].includes(key), scope = work ? { subject: "A", workId: "A", contextId: "task-1" } : { subject: "plan-A", planId: "plan-A" };
		const target = { key, place: (work ? "work" : "plan") as "work" | "plan", label: "Action" };
		assert.equal(unreadKey(replyHome({ home: target, scope })), unreadKey({ key, subject: scope.subject, contextId: scope.contextId }));
		if (key === "route") assert.ok(unreadPlace(new Set([unreadKey(replyHome({ home: target, scope }))]), "work"));
		assert.equal(unreadKey(replyHome({ home: { ...target, ...scope }, scope })), unreadKey(replyHome({ home: target, scope })), "typed and action requests use the same identity");
	}
	for (const field of ["card", "workCard"] as const) assert.equal(replyHome({ home: { key: "learn", place: "learn", label: "Card" }, scope: { subject: "A", contextId: "task-1", [field]: "card-1" } }).card, "card-1");
	assert.equal(unreadKey(replyHome({ home: { key: "talk", place: "talk", label: "Pi" }, scope: {} })), unreadKey({ key: "talk" }));

	const unread = new Set([...keys, unreadKey({ ...home, key: "learn" })]);
	acknowledgeReply(unread, { ...home, key: "learn", place: "learn", label: "Same visible thread" });
	assert.equal(unread.has(unreadKey(home)), false);
	assert.equal(unread.has(unreadKey({ ...home, key: "learn" })), false);
	assert.deepEqual([...unread], keys.slice(1), "shared channels acknowledge neither another Work, context nor card");
});

test("deleted destinations are no longer pending; a foreign preview cannot consume a local question", async (t) => {
	const h = await harness(t), snapshot = h.snapshot();
	const target = { subject: h.planId, place: "task" as const, key: "task:1", label: "First" };
	assert.equal(pendingDestination(snapshot, target), true);
	assert.equal(pendingDestination(snapshot, { ...target, key: "task:999" }), false);
	assert.equal(pendingDestination(snapshot, { ...target, subject: "deleted" }), false);
	const local = { place: "task" } as State;
	assert.equal(atQuestion(local, target, target), true);
	assert.equal(atQuestion({ ...local, previewProject: { projectId: "other", entryId: h.planId, kind: "plan" } }, target, target), false);
});

test("opening a different Work or an overview cannot consume the owner's unread reply", async (t) => {
	const h = await harness(t);
	const other = (await h.edit((storage) => storage.createWork({ title: "Unrelated destination", intent: "Read only" }))).value;
	const gate = h.block("release", [{ type: "text", text: "OWNER_UNREAD_REPLY" }]);
	h.state.script = [gate.step]; const running = h.session.prompt("Reply in the owning Work"); await gate.entered;
	h.key("h"); gate.release(); await running; await h.turn();
	const notice = (selected: boolean) => h.draw()[0].includes(painter(h.theme, true).notice(selected ? "[Work]" : " Work "));
	assert.ok(notice(false));
	await h.command(`/pair:start ${other.id}`);
	assert.doesNotMatch(h.text(), /OWNER_UNREAD_REPLY/); assert.ok(notice(true), "another Work must not acknowledge this reply");
	await h.command(`/pair:start ${h.workId}`);
	assert.ok(notice(true), "the task overview has not shown the conversation either");
	await h.pick("1  First"); assert.match(h.text(), /OWNER_UNREAD_REPLY/);
	assert.equal(notice(true), false, "showing the actual conversation acknowledges its reply");

	// Reads and a blank assistant turn are not a reply; a tool-only handback still is.
	for (const report of [false, true]) {
		const gate = h.block("release", [call(report ? "report" : "read", report ? "pair_report" : "read", report
			? { status: "implemented", summary: "Review-only handback", checks: "No source changed.", commitMessage: "chore: review context" }
			: { path: "a.txt" })]);
		h.state.script = [gate.step, [{ type: "text", text: " \n " }]];
		const running = h.session.prompt(report ? "Hand back this review without changing code" : "Read the saved file without a chat reply"); await gate.entered;
		h.key("h"); gate.release(); await running; await h.turn();
		assert.equal(h.result(report ? "report" : "read")?.isError, false);
		assert.equal(notice(false), report, report ? "a saved handback is a visible reply even without closing prose" : "tool-only output must not light the tab");
		await h.command(`/pair:start ${h.workId}`); await h.pick("1  First"); assert.equal(notice(true), false);
	}
	assert.deepEqual(h.errors, []);

	const p = await harness(t, { place: "plan", approved: [] });
	const planNotice = (selected: boolean) => p.draw()[0].includes(painter(p.theme, true).notice(selected ? "[Plans]" : " Plans "));
	const planGate = p.block("release", [{ type: "text", text: "PLAN_UNREAD_REPLY" }]); p.state.script = [planGate.step];
	const planning = p.session.prompt("Discuss the whole Plan"); await planGate.entered;
	p.key("h"); planGate.release(); await planning; await p.turn(); assert.ok(planNotice(false));
	p.key("p"); assert.match(p.text(), /PLAN_UNREAD_REPLY/); assert.equal(planNotice(true), false);

	// Ask dispatches an action home without IDs, unlike typed input. The reply must still be clearable.
	await p.pick("1  First"); const askGate = p.block("release", [{ type: "text", text: "PLAN_TASK_ACTION_REPLY" }]); p.state.script = [askGate.step];
	const taskReply = p.session.prompt("Explain this task"); await askGate.entered;
	p.click("Back"); p.key("h"); askGate.release(); await taskReply; await p.turn(); assert.ok(planNotice(false));
	p.key("p"); assert.ok(planNotice(true), "the Plan overview does not show this task's thread");
	await p.pick("1  First"); assert.match(p.text(), /PLAN_TASK_ACTION_REPLY/); assert.equal(planNotice(true), false);
	assert.deepEqual(p.errors, []);
});

test("a folded Learning conversation and another card leave its reply unread", async (t) => {
	const e = await learning(t); await prepare(e); e.go("Open step"); const h = e.h;
	const gate = h.block("release", [{ type: "text", text: "CARD_UNREAD_REPLY" }]);
	h.state.script = [gate.step]; const running = h.session.prompt("Explain this card"); await gate.entered;
	h.key("]"); assert.doesNotMatch(h.text(), /Conversation\s+\]/);
	gate.release(); await running; await h.turn();
	const notice = () => h.draw()[0].includes(painter(h.theme, true).notice("[Work]"));
	assert.doesNotMatch(h.text(), /CARD_UNREAD_REPLY/); assert.ok(notice(), "a folded conversation is not seen");
	h.key(">"); h.key("]");
	assert.doesNotMatch(h.text(), /CARD_UNREAD_REPLY/); assert.ok(notice(), "the other card's open conversation cannot clear this one");
	h.key("<"); assert.match(h.text(), /CARD_UNREAD_REPLY/); assert.equal(notice(), false);

	h.key(KEY.esc); const shared = h.block("release", [{ type: "text", text: "SHARED_LEARNING_REPLY" }]); h.state.script = [shared.step];
	const discussing = h.session.prompt("Discuss the whole path"); await shared.entered;
	h.key("h"); shared.release(); await discussing; await h.turn();
	await h.command(`/pair:start ${e.id}`); await h.pick("1  First");
	assert.match(h.text(), /SHARED_LEARNING_REPLY/); assert.equal(notice(), false, "Work has shown the same Learning conversation");

	// Reproduce thiserror: answer a question, then auto-teach using an ownerless action home and no chat prose.
	h.key("l"); e.answer();
	const teaching = h.block("release", [call("auto-teach", "pair_lesson", { action: "teach", cards: [{ title: "Repair", body: "Explain the next binding prediction." }] })]);
	h.state.script = [teaching.step, [call("auto-question", "pair_lesson", { action: "question", question: draft })]];
	h.click(e.step().check!.options.find((option) => option.id === e.step().check!.correct)!.text); await teaching.entered;
	h.key("h"); teaching.release(); await until(() => e.path()?.position === 1 && !!e.step().check && !h.session.isStreaming, "automatic teaching finishes"); await h.turn();
	assert.equal(h.result("auto-teach")?.isError, false); assert.equal(h.result("auto-question")?.isError, false);
	assert.equal(h.draw()[0].includes(painter(h.theme, true).notice(" Work ")), false, "saved cards and a question alone are not an unread chat reply");
	assert.deepEqual(h.errors, []);
});

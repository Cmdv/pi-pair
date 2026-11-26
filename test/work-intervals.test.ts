/** Build intervals: the files and new Work cards that belong to each handback, saved when made and read back from storage. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { restoreReviews, reviewGroups, reviewInventory } from "../src/app/reviews.ts";
import { scope } from "./workspace-fixtures.ts";
import { call, harness, KEY } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const said = (text: string) => ({ type: "text", text });
const report = (id: string, status: "implemented" | "blocked", summary: string) => call(id, "pair_report", status === "blocked"
	? { status, summary, checks: "Waiting for a decision" }
	: { status, summary, checks: "Fixture only", commitMessage: `feat: ${summary.toLowerCase()}`, changes: [{ path: "a.txt", why: summary }] });
const note = (id: string, text: string, kind = "explain") => [[call(`read-${id}`, "read", { path: "a.txt" })], [call(id, "pair_card", { path: "a.txt", start_line: 1, text, kind })]];
const cardOf = (h: Harness, id: string): string => h.result(id).details.card.id;

async function open(h: Harness, id: string, task?: string) {
	await h.command(`/pair:start --session ${JSON.stringify({ id })}`); h.key(KEY.focus); h.key("w");
	if (task) await h.pick(`${task}  First`);
}
/** The context the Work's latest request was made in. */
const contextOf = (h: Harness, workId: string) => h.snapshot().works[workId].history.findLast((entry) => entry.who === "You")!.contextId;
/** One goal's or task's intervals, as storage holds them and as a restart restores them for reading. */
function saved(h: Harness, workId: string, contextId: string) {
	const state = h.snapshot(), history = state.works[workId].history.filter((entry) => entry.contextId === contextId);
	const reviews = (state.reviews?.[workId] ?? []).filter((review) => review.contextId === contextId);
	const groups = reviewGroups(restoreReviews(structuredClone(reviews), history), history);
	return { reviews, groups, read: () => groups.map((group) => reviewInventory(h.cwd, group)) };
}

for (const kind of ["goal", "task"] as const) test(`a ${kind}'s Build intervals keep exactly their own files and new cards across a restart`, async (t) => {
	const h = await harness(t, kind === "goal" ? { seed: false } : {});
	let workId = h.workId;
	if (kind === "goal") { workId = (await h.edit((s) => s.createWork({ title: "Solo build" }))).value.id; await open(h, workId); }

	// An empty blocked handback closes an interval of its own.
	await h.say("Stop for a decision", [report("blocked", "blocked", "Need a decision")]);
	const contextId = contextOf(h, workId);
	let state = saved(h, workId, contextId);
	assert.equal(state.reviews.length, 1); const blocker = state.reviews[0];
	assert.ok(blocker.reportId); assert.deepEqual(blocker.files, []); assert.deepEqual(blocker.cards, []);

	// Chat alone opens nothing.
	await h.say("Only a question", [said("Only an answer.")]);
	assert.deepEqual(saved(h, workId, contextId).reviews, [blocker], "a chat-only request opens no interval");

	// A new card before any edit opens the next interval, saved at once and still open.
	await h.say("Explain the starting point", ...note("card-1", "Where the change starts."));
	const first = cardOf(h, "card-1");
	state = saved(h, workId, contextId);
	assert.equal(state.reviews.length, 2); const pending = state.reviews[1];
	assert.notEqual(pending.id, blocker.id); assert.deepEqual(pending.cards, [first]); assert.deepEqual(pending.files, []);
	assert.equal(pending.reportId, undefined, "cards alone leave their interval open");
	assert.equal(state.groups.at(-1)!.batch?.id, pending.id); assert.deepEqual(state.read().at(-1)!.cards, [first]);

	// A later request adds an edit and another card, then hands back: the same interval closes with both.
	await h.say("Make the change", [call("read-2", "read", { path: "a.txt" })], [call("write-2", "write", { path: "a.txt", content: "middle\n" })],
		[call("card-2", "pair_card", { path: "a.txt", start_line: 1, text: "The changed line.", kind: "change" })], [report("ready-2", "implemented", "Middle change")]);
	const second = cardOf(h, "card-2");

	// Another interval changes the same path. Revising the first card neither adds nor moves it.
	await h.say("Change it again", [call("read-3", "read", { path: "a.txt" })], [call("write-3", "write", { path: "a.txt", content: "third\n" })],
		[call("revise-1", "pair_card", { id: first, path: "a.txt", start_line: 1, text: "Where the change started, revised." })], [report("ready-3", "implemented", "Third change")]);
	assert.equal(h.result("revise-1").isError, false); assert.match(h.snapshot().works[workId].cards[first].text, /revised/);
	assert.deepEqual(h.errors, []);

	// Restart, then change and delete the working file: members and recorded bytes stay as they were saved.
	const { cwd, planId } = h; await h.close();
	const r = await harness(t, { reopen: { cwd, workId, ...(planId ? { planId } : {}) } });
	r.write("a.txt", "the user's later text\n");
	state = saved(r, workId, contextId);
	assert.equal(state.reviews.length, 3); assert.deepEqual(state.reviews.slice(0, 2).map((review) => review.id), [blocker.id, pending.id]);
	assert.deepEqual(state.reviews.map((review) => review.cards), [[], [first, second], []]);
	assert.ok(state.reviews.every((review) => review.reportId), "every interval was closed by its handback");
	const bytes = (files: { path: string; before?: string | null; after?: string }[]) => files.map(({ path, before, after }) => [path, before, after]);
	const expected = [[], [["a.txt", "before\n", "middle\n"]], [["a.txt", "middle\n", "third\n"]]];
	assert.deepEqual(state.reviews.map((review) => bytes(review.files)), expected);
	assert.deepEqual(state.groups.map((group) => group.batch?.id), state.reviews.map((review) => review.id));
	let read = state.read();
	assert.deepEqual(read.map((interval) => interval.cards), [[], [first, second], []]);
	assert.deepEqual(read.map((interval) => bytes(interval.files)), expected);
	assert.ok(read.slice(1).every((interval) => interval.files.every((file) => file.changedSince)));
	rmSync(join(cwd, "a.txt"));
	read = saved(r, workId, contextId).read();
	assert.deepEqual(read.map((interval) => bytes(interval.files)), expected, "deleting the working file leaves the recorded comparisons");
	assert.ok(read[1].missing.has("a.txt")); assert.deepEqual(read.map((interval) => interval.cards), [[], [first, second], []]);
	assert.equal(r.state.contracts.length, 0, "reading saved intervals sends nothing"); assert.deepEqual(r.errors, []);
});

test("two Works on the same Plan task keep their own intervals and cards", async (t) => {
	const h = await harness(t);
	const b = await h.edit(async (storage) => (await storage.createWork({ title: "Independent B", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value);
	await h.say("A_ONLY", ...note("card-a", "A's note"));
	const a = cardOf(h, "card-a"), aContext = contextOf(h, h.workId), aIntervals = structuredClone(saved(h, h.workId, aContext).reviews);
	assert.deepEqual(aIntervals.map((review) => [review.cards, review.reportId]), [[[a], undefined]]);
	await open(h, b.id, "1");
	await h.say("B_ONLY", ...note("card-b", "B's note"), [report("ready-b", "blocked", "B waits")]);
	const own = cardOf(h, "card-b"), bContext = contextOf(h, b.id), bIntervals = saved(h, b.id, bContext).reviews;
	assert.notEqual(bContext, aContext);
	assert.deepEqual(bIntervals.map((review) => review.cards), [[own]]); assert.ok(bIntervals[0].reportId, "B's blocker closes only B's interval");
	assert.deepEqual(saved(h, h.workId, aContext).reviews, aIntervals, "A's open interval is untouched by B's request");
	assert.deepEqual(h.snapshot().reviews?.[h.workId]?.flatMap((review) => review.cards ?? []), [a]);
	assert.equal(h.snapshot().works[b.id].cards[a], undefined); assert.equal(h.snapshot().works[h.workId].cards[own], undefined);
	assert.deepEqual(h.errors, []);
});

test("records saved before intervals listed their cards gain no guessed members; their cards stay with their task", async (t) => {
	const h = await harness(t), { cwd, planId, workId } = h, contextId = h.record().selectedContextId;
	await h.close();
	const r = await harness(t, { reopen: { cwd, planId, workId } });
	// An older handback saved no snapshot, and an older card has a request group but no interval.
	const older = { workId, contextId, id: randomUUID(), kind: "explain" as const, group: 1, prompt: "An older request", path: "a.txt", start_line: 1, end_line: 1,
		text: "Saved before intervals listed their cards.", code: { path: "a.txt", start_line: 1, end_line: 1, text: "before" } };
	await r.edit((storage) => storage.saveLocal(scope(storage, workId), { cards: [{ value: older, expected: null }], history: [{ workId, contextId, id: `${randomUUID()}:legacy:report`,
		time: 1, who: "Model", channel: "work", kind: "message", text: "Older handback", report: { status: "implemented", summary: "Older handback", changes: [{ path: "a.txt", why: "Older change" }] } }] }));
	let state = saved(r, workId, contextId);
	assert.deepEqual(state.reviews, []);
	const [legacy] = state.read();
	assert.equal(legacy.unavailable, true); assert.equal(legacy.cards, undefined, "no member is guessed for a report without a snapshot");
	assert.match(legacy.notice!, /No snapshots were saved/); assert.equal(legacy.files[0].unavailable?.startsWith("No snapshot was saved"), true);
	assert.equal(r.snapshot().works[workId].cards[older.id].contextId, contextId, "the older card stays with its task");

	// An interval opened before membership was recorded stays unknown rather than half-listed.
	const pending = { id: randomUUID(), contextId, request: 1, partial: true, files: [{ path: "a.txt", before: "before\n", after: "older edit\n", requests: [1] }], recorded: ["a.txt"] };
	await r.edit((storage) => storage.saveReview(workId, pending, null));
	await open(r, workId, "1");
	await r.say("A new note", ...note("card-n", "A new note."));
	const unlisted = cardOf(r, "card-n");
	assert.deepEqual(saved(r, workId, contextId).reviews, [pending]); assert.equal(r.snapshot().works[workId].cards[unlisted].contextId, contextId);

	// Its handback closes it as it was; the next new card opens an interval that lists it.
	await r.say("Hand back", [report("ready-n", "blocked", "Waiting")]);
	await r.say("Another note", ...note("card-m", "Another note."));
	const listed = cardOf(r, "card-m");
	state = saved(r, workId, contextId);
	assert.deepEqual(state.reviews.map((review) => [review.id === pending.id, review.cards, !!review.reportId]), [[true, undefined, true], [false, [listed], false]]);
	assert.deepEqual(state.reviews[0].files, pending.files);
	assert.deepEqual(state.read().map((interval) => interval.cards), [undefined, undefined, [listed]]);
	assert.deepEqual(r.errors, []);
});

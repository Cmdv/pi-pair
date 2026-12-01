/** Self-contained gallery records. Only the top-level IDs are stable, so re-running never resets a learner's example. */
import { createHash, randomUUID } from "node:crypto";
import { appendTasks, approveTask, newPlan, recordAnswers, type AddedTask, type Plan } from "../../../src/core/plans/plan.ts";
import { checkWorkspace, emptyWorkspace, type LocalContext, type PlanRecord, type WorkRecord } from "../../../src/core/storage/model.ts";
import { defaultProfile, type Profile } from "../../../src/core/work/profile.ts";
import { lesson, type LessonExample } from "./lessons.ts";
import { scene } from "./scene.ts";
import { gallerySources } from "./source.ts";

function galleryId(key: string) {
	const hash = createHash("sha256").update(`pi-pair/variation-gallery/v1/${key}`).digest("hex");
	return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
const trace: AddedTask = { name: "Trace cadence", text: "Distinguish the saved test cadence from the policy in effect while TDD is selected.", brief: "Start in src/core/work/profile.ts. Trace effectiveRun twice: first with create set to ‘tdd’, then to ‘with’. Verify the predictions against test/status.test.ts." };
const cover: AddedTask = { name: "Cadence test", text: "Cover the transition out of TDD without changing the saved run preference.", brief: "Start with the TDD case in test/status.test.ts. Hold run at handback and vary only create. Done when both the override and the return to the saved choice are asserted." };
const goal = "Explain why TDD runs tests after each change without overwriting the saved cadence.";
const draftTasks: AddedTask[] = [
	{ name: "Choose scope", text: "Decide which run preference to exercise first.", questions: [{ title: "Cadence", q: "Which saved choice should the test use?", options: ["Before handback", "Only when asked"] }] },
	{ name: "Save choice", text: "Record the expected cadence after TDD is deselected.", questions: [{ q: "What should happen to the saved preference?", options: ["Restore it", "Replace it"] }] },
	trace, cover,
];
export function buildGallery(root: string) {
	const pins = gallerySources(root), state = emptyWorkspace(), created = new Date().toISOString();
	function plan(key: string, title: string, drafts: AddedTask[], accepted: string[], stage?: (p: Plan) => Plan) {
		let p = newPlan(title, goal, created);
		if (drafts.length) p = appendTasks(p, drafts);
		if (stage) p = stage(p);
		for (const id of accepted) p = approveTask(p, id);
		const id = galleryId(key);
		const record: PlanRecord = { id, title: p.title, goal, created, revision: 1, tasks: p.tasks, nextTaskId: p.tasks.length + 1, closed: false, initialOutline: drafts.length ? "ready" : "drafting" };
		state.plans[id] = record; return record;
	}
	const buildPlan = plan("plan/build", "1 · Build", [cover], ["1"]);
	const learnPlan = plan("plan/learn", "2 · Learn and build", [trace, cover], ["1", "2"]);
	plan("plan/outline", "Draft outline", [], []);
	plan("plan/briefs", "Brief decisions", draftTasks, ["4"], p => recordAnswers(p, "2", { Q1: "Restore it" }));
	const closed = plan("plan/closed", "Finished Plan", [trace], ["1"]);
	function context(binding: LocalContext["binding"]): LocalContext { return { id: randomUUID(), binding, targets: [], participates: false, progress: "idle" }; }
	function work(key: string, title: string, profile: Profile, intent?: string, plan?: PlanRecord) {
		const id = galleryId(`work/${key}`), general = context({ kind: "work" });
		const w: WorkRecord = { id, revision: 1, authorityEpoch: 0, title: `${key} · ${title}`, created, status: "open", profile,
			...(intent ? { intent } : {}), ...(plan ? { planId: plan.id } : {}), selectedContextId: general.id, contexts: { [general.id]: general },
			history: [], cards: {}, evidence: {}, learningGoals: [], tracked: {}, sessionProvenance: [] };
		if (plan) plan.usedAt = created;
		state.works[id] = w; return w;
	}
	function taskContext(w: WorkRecord, taskId: string) {
		const c = context(w.planId ? { kind: "plan-task", planId: w.planId, taskId } : { kind: "work-task", taskId });
		w.contexts[c.id] = c; return c;
	}
	function build(w: WorkRecord, c: LocalContext, kind: "guide" | "acceptance" | "blocked" | "deliver") {
		const s = scene(w, c), reportId = randomUUID(), request = (state.reviews?.[w.id]?.length ?? 0) + 1;
		const acceptance = kind === "acceptance", blocked = kind === "blocked", delivered = kind === "deliver";
		const cards = [s.card("explain", acceptance ? pins.acceptance : pins.rule, acceptance ? "A matching approval hash is not enough: there must be no pending answer submissions." : "effectiveRun returns ‘each’ under TDD; it does not change settings.run.")];
		if (!blocked) cards.push(s.card(delivered ? "change" : "guidance", acceptance ? pins.acceptance : pins.test, delivered ? "Example change: the final assertion verifies the saved handback preference returns when TDD is deselected." : acceptance ? "Trace the pendingAnswers guard. Add a test that saving a new answer leaves the brief unaccepted until submission and a fresh acceptance." : "Hold run fixed; check both the TDD branch and the switch back to the saved cadence."));
		if (delivered || blocked) {
			const summary = blocked ? "Example blocker: the handback case is covered. Before adding another case, should the test cover ‘asked’ or ‘each’ next?" : "Example handback: switching out of TDD restores the saved handback cadence.";
			s.say({ id: `${reportId}:report`, channel: "work", who: "Model", kind: "message", text: summary, report: { status: blocked ? "blocked" : "implemented", summary,
				checks: "Illustrative handback, not a recorded test run.", changes: delivered ? [{ path: pins.test.at.path, why: "Cover deselecting TDD." }] : [] } });
		}
		s.save();
		if (blocked || delivered) c.progress = blocked ? "interrupted" : "handed-back";
		((state.reviews ??= {})[w.id] ??= []).push({ id: randomUUID(), contextId: c.id, request, partial: !delivered, ...(blocked || delivered ? { reportId } : {}), cards,
			recorded: delivered ? [pins.test.at.path] : [], files: delivered ? [{ path: pins.test.at.path, before: pins.beforeTest, after: pins.test.source, requests: [request] }] : [] });
	}
	function route(w: WorkRecord, hasTasks: boolean, draft = false) {
		const targets = w.profile.driver === "user" && w.profile.learning.approach === "checked" ? ["A regression assertion for the saved test cadence"] : [];
		const definitions = w.planId ? state.plans[w.planId].tasks : [trace, cover];
		const tasks = hasTasks ? definitions.map((d, i) => ({ taskId: String(i + 1), focus: i === 0 ? "learn" as const : "build" as const, targets: i === 0 ? targets : [], ...(!w.planId ? { name: d.name, text: d.text! } : {}) })) : [];
		w.route = { status: draft ? "draft" : "accepted", basis: "Trace the rule before testing its effect.", goals: [goal], targets: hasTasks ? [] : targets, tasks, ...(w.planId ? { planRevision: state.plans[w.planId].revision } : {}) };
		if (draft) return;
		w.learningGoals.push({ id: randomUUID(), origin: "explicit", status: "active", text: goal, evidenceIds: [] });
		if (!w.planId && tasks.length) w.outline = tasks.map(t => ({ id: t.taskId, name: t.name!, text: t.text! }));
		for (const t of tasks) { const c = taskContext(w, t.taskId); c.focus = t.focus; c.targets = t.targets; if (t.taskId === "1") w.selectedContextId = c.id; }
		if (!tasks.length) Object.assign(w.contexts[w.selectedContextId], { focus: "learn", targets });
	}
	const matrix: [string, Profile["driver"], LessonExample | "off"][] = [
		["1A", "user", "off"], ["1B", "model", "off"], ["2A", "user", "walk"], ["2B", "user", "write"], ["2C", "model", "read to end"], ["2D", "model", "predict"],
		["3A", "user", "off"], ["3B", "model", "off"], ["4A", "user", "walk"], ["4B", "user", "checked code"], ["4C", "model", "read to end"], ["4D", "model", "retry"],
	];
	for (const [i, [key, driver, example]] of matrix.entries()) {
		const linked = key[0] === "1" || key[0] === "2", enabled = example !== "off", walk = ["walk", "read to end"].includes(example);
		const p = linked ? enabled ? learnPlan : buildPlan : undefined;
		const profile: Profile = { driver, learning: { enabled, approach: !enabled || walk ? "explain" : "checked" }, help: (["hints", "examples", "solution"] as const)[i % 3],
			pauses: key.endsWith("B") || key.endsWith("D") ? "task" : "small", create: (["asked", "tdd", "with"] as const)[i % 3], run: (["handback", "handback", "each", "asked"] as const)[i % 4] };
		const w = work(key, `${driver === "user" ? "You" : "Model"} · ${enabled ? walk ? "Walkthrough" : "Practice" : "Learning off"}`, profile,
			key === "3A" ? "Trace the acceptance guard for a brief with a saved but unsubmitted answer." : enabled ? goal : cover.text, p);
		if (example === "off") {
			const c = p ? taskContext(w, "1") : w.contexts[w.selectedContextId]; w.selectedContextId = c.id;
			build(w, c, key === "3A" ? "acceptance" : driver === "model" ? "deliver" : "guide");
			if (key === "3B") build(w, c, "blocked");
		} else {
			route(w, linked || key === "4B");
			const s = scene(w, w.contexts[w.selectedContextId], p); lesson(s, pins, example); s.save();
			if (key === "2C") {
				w.completedTasks = ["1"]; const sibling = Object.values(w.contexts).find(c => c.focus === "build")!;
				build(w, sibling, "deliver");
			}
		}
	}
	work("5A", "No goal yet", defaultProfile());
	const learning: Profile = { ...defaultProfile(), learning: { enabled: true, approach: "explain" } };
	route(work("5B", "Review setup", learning, goal), true, true);
	const skipped = work("5C", "Skipped setup", learning, goal, closed); closed.closed = true;
	skipped.route = { status: "skipped", basis: "", goals: [], targets: [], tasks: [] };
	const archive = work("5D", "Finished · saved lessons", structuredClone(learning), goal);
	route(archive, false); const s = scene(archive, archive.contexts[archive.selectedContextId]); lesson(s, pins, "read to end"); s.save();
	archive.profile.learning.enabled = false; archive.status = "finished";
	const failed = work("5E", "Code check needs changes", { ...learning, driver: "user", learning: { enabled: true, approach: "checked" } }, goal);
	route(failed, false); const exercise = scene(failed, failed.contexts[failed.selectedContextId]); lesson(exercise, pins, "needs changes"); exercise.save();
	// Drop optional engine fields with undefined values just as a normal persisted delta would.
	return checkWorkspace(JSON.parse(JSON.stringify(state)));
}

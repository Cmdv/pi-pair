/** One-way import of the earlier state files: stages become derived approval hashes, profiles become settings. */
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { findTask, parsePlan } from "../tasks.ts";
import { briefHash, goalHash, type Plan } from "./plan.ts";
import { defaultSettings, type Settings } from "./settings.ts";

const stage = Type.Union([Type.Literal("draft"), Type.Literal("finalised"), Type.Literal("agreed"), Type.Literal("done")]);
const testing = Type.Object({
	tests: Type.Union([Type.Literal("asked"), Type.Literal("with"), Type.Literal("first")]),
	running: Type.Union([Type.Literal("never"), Type.Literal("handback"), Type.Literal("each")]),
});
const NAMED: Record<string, Static<typeof testing>> = {
	on_request: { tests: "asked", running: "never" },
	run_existing: { tests: "asked", running: "handback" },
	alongside: { tests: "with", running: "handback" },
	test_first: { tests: "first", running: "each" },
};
const profile = Type.Object({
	driver: Type.Union([Type.Literal("human"), Type.Literal("model")]),
	assistance: Type.Union([Type.Literal("hints"), Type.Literal("examples"), Type.Literal("solution")]),
	checkpoint: Type.Union([Type.Literal("each_step"), Type.Literal("after_slice")]),
	learning: Type.Optional(Type.Union([Type.Literal("off"), Type.Literal("on")])),
	testing: Type.Union([testing, ...Object.keys(NAMED).map((name) => Type.Literal(name))]),
});
const legacy = Type.Object({
	content: Type.String(),
	revision: Type.Integer({ minimum: 0 }),
	tasks: Type.Record(Type.String({ pattern: "^[0-9]+$" }), stage),
	orderChosen: Type.Boolean(), // Ignored: no whole-plan gates any more.
	specAgreed: Type.Boolean(),
	profile: Type.Optional(Type.Unknown()),
	created: Type.String(),
	done: Type.Optional(Type.Boolean()),
}, { additionalProperties: false });

/** Settings from an earlier profile, or undefined when it is missing or unreadable. */
export function settingsFromLegacy(value: unknown): Settings | undefined {
	if (!Value.Check(profile, value)) return undefined;
	const test = typeof value.testing === "string" ? NAMED[value.testing] : value.testing;
	return { ...defaultSettings(), driver: value.driver === "human" ? "user" : "model", learning: value.learning ?? "off", help: value.assistance,
		pauses: value.checkpoint === "each_step" ? "small" : "task", create: test.tests === "first" ? "tdd" : test.tests,
		run: test.running === "never" ? "asked" : test.running };
}

export function importLegacy(raw: unknown): { plan: Plan; settings?: Settings } {
	if (raw && typeof raw === "object" && !("content" in raw)) throw new Error("State predates the JSON-authoritative format (its Markdown file was the authority) and cannot be opened.");
	if (!Value.Check(legacy, raw)) {
		const [first] = Value.Errors(legacy, raw);
		throw new Error(`State ${first?.instancePath || "/"} ${first?.message ?? "is invalid"}.`);
	}
	const parsed = parsePlan(raw.content);
	const tasks: Plan["tasks"] = {};
	for (const [id, old] of Object.entries(raw.tasks)) {
		const task = findTask(parsed, id);
		if (!task) continue; // Records for tasks that are no longer in the content have nothing to approve.
		tasks[id] = {
			...(old === "agreed" || old === "done" ? { approved: { brief: briefHash(task), goal: goalHash(parsed) } } : {}),
			...(old === "done" ? { completed: true as const } : {}),
		};
	}
	return { plan: { version: 2, content: raw.content, revision: raw.revision, created: raw.created, ...(raw.done ? { archived: true as const } : {}), tasks },
		settings: settingsFromLegacy(raw.profile) };
}

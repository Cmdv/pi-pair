/** How the model and you pair, and how tests are handled. Stored with each plan or work; the index keeps the defaults for new ones. */
import { Type, type Static } from "typebox";

export const settingsSchema = Type.Object({
	driver: Type.Union([Type.Literal("user"), Type.Literal("model")]),
	/** Off · Explain (concepts beside the work) · Lesson · Deep. Lesson and Deep teach as Explain until lessons exist (stage 4). */
	learning: Type.Union([Type.Literal("off"), Type.Literal("explain"), Type.Literal("lesson"), Type.Literal("deep")]),
	help: Type.Union([Type.Literal("hints"), Type.Literal("examples"), Type.Literal("solution")]),
	pauses: Type.Union([Type.Literal("small"), Type.Literal("task")]), // After each small change / After finishing the task.
	create: Type.Union([Type.Literal("asked"), Type.Literal("with"), Type.Literal("tdd")]),
	run: Type.Union([Type.Literal("asked"), Type.Literal("handback"), Type.Literal("each")]),
}, { additionalProperties: false });
export type Settings = Static<typeof settingsSchema>;

export const defaultSettings = (): Settings => ({ driver: "model", learning: "off", help: "hints", pauses: "small", create: "asked", run: "handback" });

/** Before implementation (TDD) fixes running to after each change while selected; the saved choice returns when it is not. */
export const effectiveRun = (settings: Settings): Settings["run"] => settings.create === "tdd" ? "each" : settings.run;

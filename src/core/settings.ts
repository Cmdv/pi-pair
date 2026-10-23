/** The six collaboration/testing controls. Stored per plan (work store) or with the session when there is no plan. */
import { Type, type Static } from "typebox";

export const settingsSchema = Type.Object({
	driver: Type.Union([Type.Literal("user"), Type.Literal("model")]),
	learning: Type.Union([Type.Literal("off"), Type.Literal("on")]),
	help: Type.Union([Type.Literal("hints"), Type.Literal("examples"), Type.Literal("solution")]),
	pauses: Type.Union([Type.Literal("small"), Type.Literal("task")]), // After each small change / After finishing the task.
	create: Type.Union([Type.Literal("asked"), Type.Literal("with"), Type.Literal("tdd")]),
	run: Type.Union([Type.Literal("asked"), Type.Literal("handback"), Type.Literal("each")]),
}, { additionalProperties: false });
export type Settings = Static<typeof settingsSchema>;

// shortcut: Run tests defaults to "asked" (the design said "handback") because no model test runner exists; revisit when one does.
export const defaultSettings = (): Settings => ({ driver: "model", learning: "off", help: "hints", pauses: "small", create: "asked", run: "asked" });

/** Before implementation (TDD) fixes running to after each change while selected; the saved choice returns when it is not. */
export const effectiveRun = (settings: Settings): Settings["run"] => settings.create === "tdd" ? "each" : settings.run;

/** Controls to show: Help level only while the user writes, Model pauses only while the model writes. */
export const controlsFor = (settings: Settings): (keyof Settings)[] =>
	["driver", "learning", settings.driver === "user" ? "help" : "pauses", "create", "run"];

/** How the model and you pair, and how tests are handled. Stored with each plan or work; the index keeps the defaults for new ones. */
import { Type, type Static } from "typebox";

export const settingsSchema = Type.Object({
	driver: Type.Union([Type.Literal("user"), Type.Literal("model")]),
	/** Off · Explain (concepts beside the work) · Lesson · Deep. Lesson and Deep use saved journeys only while the user writes; Explain has no checks. */
	learning: Type.Union([Type.Literal("off"), Type.Literal("explain"), Type.Literal("lesson"), Type.Literal("deep")]),
	help: Type.Union([Type.Literal("hints"), Type.Literal("examples"), Type.Literal("solution")]),
	pauses: Type.Union([Type.Literal("small"), Type.Literal("task")]), // After each small change / After finishing the task.
	create: Type.Union([Type.Literal("asked"), Type.Literal("with"), Type.Literal("tdd")]),
	run: Type.Union([Type.Literal("asked"), Type.Literal("handback"), Type.Literal("each")]),
}, { additionalProperties: false });
export type Settings = Static<typeof settingsSchema>;

/** Interactive lesson discussion is opt-in and only available while you write. */
export const lessonDepth = (settings: Settings): "lesson" | "deep" | undefined => settings.driver === "user" && (settings.learning === "lesson" || settings.learning === "deep") ? settings.learning : undefined;

export const defaultSettings = (): Settings => ({ driver: "model", learning: "off", help: "hints", pauses: "small", create: "asked", run: "handback" });

/** Before implementation (TDD) fixes running to after each change while selected; the saved choice returns when it is not. */
export const effectiveRun = (settings: Pick<Settings, "create" | "run">): Settings["run"] => settings.create === "tdd" ? "each" : settings.run;

/** Fresh Work profile. Driver and optional learning are independent; hidden choices remain saved. */
export const profileSchema = Type.Object({
	driver: settingsSchema.properties.driver,
	learning: Type.Object({ enabled: Type.Boolean(), approach: Type.Union([Type.Literal("explain"), Type.Literal("checked")]) }, { additionalProperties: false }),
	help: settingsSchema.properties.help,
	pauses: settingsSchema.properties.pauses,
	create: settingsSchema.properties.create,
	run: settingsSchema.properties.run,
}, { additionalProperties: false });
export type Profile = Static<typeof profileSchema>;
export const defaultProfile = (): Profile => ({ driver: "model", learning: { enabled: false, approach: "explain" }, help: "hints", pauses: "small", create: "asked", run: "handback" });

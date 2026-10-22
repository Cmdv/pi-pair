/** The /pair command. These controls are text for now: stage 3 puts menus over the same actions. Each is local code; none asks the model to operate Pair. */
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { Value } from "typebox/value";
import { clear } from "./adapter.ts";
import { approveTask, completeTask, reopenTask, startable, type Plan } from "./core/plan.ts";
import { readPlan, writePlan } from "./core/plan-store.ts";
import { settingsSchema } from "./core/settings.ts";
import { reopened } from "./core/status.ts";
import type { Scope } from "./run.ts";
import type { Shell, View } from "./shell.ts";

export function registerCommand(pi: ExtensionAPI, shell: Shell, sync: (ctx: ExtensionCommandContext) => void) {
	/** Change the plan: the revision just read, the editor's unsaved files respected, one task touched. */
	async function change(ctx: ExtensionCommandContext, edit: (plan: Plan) => Plan) {
		await shell.requireSavedSpec();
		const file = shell.file(ctx.cwd), { plan } = readPlan(file);
		const saved = writePlan(file, edit(plan), plan.revision);
		if (saved.viewError) ctx.ui.notify(saved.viewError, "warning");
	}
	const needSpec = () => { if (!shell.spec) throw new Error("Open a spec first: /pair <name>."); return shell.spec; };
	const taskArg = (value: string) => {
		if (!/^\d+$/.test(value)) throw new Error("Give a task number.");
		return value;
	};
	const taskInHand = (ctx: ExtensionCommandContext) => {
		needSpec();
		const task = shell.selectedTask(ctx.cwd);
		if (!task) throw new Error("Select a task first: /pair --control select <number>.");
		return task;
	};

	const controls: Record<string, (rest: string, ctx: ExtensionCommandContext) => Promise<void> | void> = {
		/** shortcut: until stage 3's menus, the editors' menu key shows where Pair is and what can be done. */
		menu(_rest, ctx) {
			ctx.ui.notify(`${shell.status(ctx.cwd) ?? "Pair is off."}\nControls: /pair --control ${Object.keys(controls).join(" | ")}`, "info");
		},
		async exit(_rest, ctx) {
			shell.on = false;
			if (!ctx.isIdle()) { ctx.abort(); await ctx.waitForIdle(); }
			shell.runs.clear();
			shell.persist();
			sync(ctx);
			shell.show(ctx);
			ctx.ui.notify("Pair is off.", "info");
		},
		view(rest, ctx) {
			if (rest !== "planning" && rest !== "progress") throw new Error("Choose planning or progress.");
			if (rest === "planning") needSpec();
			shell.view = rest as View;
			shell.persist(); sync(ctx); shell.show(ctx);
		},
		select(rest, ctx) {
			needSpec();
			const id = taskArg(rest);
			if (!shell.load(ctx.cwd).view.tasks.some((task) => task.id === id)) throw new Error(`The plan has no task ${id}.`);
			shell.selection = id;
			shell.persist(); shell.show(ctx);
		},
		/** Start or continue work on the selected task (or, without a spec, on what the text asks). The view becomes Task progress. */
		start(rest, ctx) {
			if (shell.spec) {
				const task = taskInHand(ctx);
				if (!startable(task)) throw new Error(`Task ${task.id} cannot be started: ${task.completed ? "it is complete" : "its brief is not approved"}.`);
				shell.view = "progress";
				shell.persist(); sync(ctx);
				shell.dispatch(ctx, rest || `Work on task ${task.id}: ${task.name}.`);
			} else {
				if (!rest) throw new Error("Say what to work on: /pair --control start <request>.");
				shell.dispatch(ctx, rest);
			}
		},
		/** discuss <text> | prepare | order: a planning request. Prepare and order are compile-only. */
		plan(rest, ctx) {
			needSpec();
			const [step, ...words] = rest.split(/\s+/), text = words.join(" ");
			if (step !== "discuss" && step !== "prepare" && step !== "order") throw new Error("Choose discuss, prepare or order.");
			shell.view = "planning";
			shell.persist(); sync(ctx);
			const task = step === "order" ? undefined : step === "prepare" ? taskInHand(ctx) : shell.selectedTask(ctx.cwd);
			if (step === "discuss" && !text) throw new Error("Say what to discuss: /pair --control plan discuss <text>.");
			const scope: Scope = { spec: shell.spec, ...(task ? { task: task.id } : {}), plan: step };
			shell.dispatch(ctx, text || (step === "prepare" ? `Prepare the brief for task ${task!.id}: ${task!.name}.` : "Suggest the implementation order."), "plan", scope);
		},
		/** Inspect the selected task's current code against its brief. Starts nothing and decides nothing. */
		"check-progress"(_rest, ctx) {
			const task = taskInHand(ctx);
			shell.dispatch(ctx, `Check progress on task ${task.id}: ${task.name}.`, "progress", { spec: shell.spec, task: task.id });
		},
		/** Dismiss every note: in the editor, and from the spec's work file. */
		async clear(rest, ctx) {
			if (rest !== "all") throw new Error("Use: /pair --control clear all");
			const connected = await shell.editor.connection;
			if (connected?.capabilities.has("clear")) await clear(connected.send, { all: true }, connected.signal);
			shell.saveWork(ctx.cwd, { ...shell.work(ctx.cwd), notes: {} });
		},
		set(rest, ctx) {
			const [key, value] = rest.split(/\s+/);
			if (!Object.hasOwn(settingsSchema.properties, key ?? "")) throw new Error(`Settings: ${Object.keys(settingsSchema.properties).join(", ")}.`);
			const work = shell.work(ctx.cwd), next = { ...work.settings, [key]: value };
			if (!Value.Check(settingsSchema, next)) throw new Error(`${value} is not a choice for ${key}.`);
			shell.saveWork(ctx.cwd, { ...work, settings: next });
			sync(ctx); shell.show(ctx);
		},
		async approve(rest, ctx) { needSpec(); const id = taskArg(rest); await change(ctx, (plan) => approveTask(plan, id)); shell.show(ctx); },
		async complete(rest, ctx) { needSpec(); const id = taskArg(rest); await change(ctx, (plan) => completeTask(plan, id)); shell.show(ctx); },
		async reopen(rest, ctx) {
			needSpec();
			const id = taskArg(rest);
			await change(ctx, (plan) => reopenTask(plan, id));
			shell.progress(ctx.cwd, id, () => reopened());
			shell.show(ctx);
		},
	};

	pi.registerCommand("pair:options", {
		description: "Show where Pair is and what can be done",
		handler: async (_args, ctx) => { controls.menu("", ctx); },
	});
	pi.registerCommand("pair", {
		description: "Pair on a spec: /pair <name> opens one; /pair --control <action> acts",
		handler: async (args, ctx) => {
			try {
				const input = args.trim();
				const control = /^--control\s+(\S+)\s*([\s\S]*)$/.exec(input);
				if (control) {
					if (!Object.hasOwn(controls, control[1])) throw new Error(`Unknown control. Choose one of: ${Object.keys(controls).join(", ")}.`);
					await controls[control[1]](control[2].trim(), ctx);
				} else if (input) {
					shell.open(ctx, input);
					sync(ctx);
					ctx.ui.notify(`Opened ${shell.spec}: ${shell.view === "progress" ? "Task progress" : "Spec planning"}.`, "info");
				} else {
					shell.on = true;
					shell.persist(); sync(ctx); shell.show(ctx);
					ctx.ui.notify(shell.status(ctx.cwd) ?? "Pair is on.", "info");
				}
			} catch (error) { ctx.ui.notify((error as Error).message, "error"); }
		},
	});
}

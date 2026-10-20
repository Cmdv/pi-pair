/** Native-host acceptance only: real Pi/TUI/permissions with a deterministic, credential-free model. */
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import pair from "../../src/index.ts";
import { contractModel } from "./contract-model.ts";

export default function (pi: ExtensionAPI) {
	const directory = process.env.PI_PAIR_ACCEPTANCE_LOGS, mode = process.env.PI_PAIR_ACCEPTANCE_MODE;
	if (!directory || !mode || !["ask", "allow", "yolo", "none"].includes(mode)) throw new Error("Native permission fixture requires its isolated runner.");
	const file = join(directory, `${mode}.jsonl`);
	let context: ExtensionContext | undefined, request = 0, timer: ReturnType<typeof setInterval> | undefined, previous = "";
	const trace = (kind: string, details: object = {}) => appendFileSync(file, JSON.stringify({ kind, mode, request, ...details }) + "\n", { mode: 0o600 });
	const state = () => {
		if (!context) return;
		const value = { draft: context.ui.getEditorText(), idle: context.isIdle() };
		const key = JSON.stringify(value);
		if (key !== previous) { previous = key; trace("state", value); }
	};
	pi.on("session_start", (_event, ctx) => {
		context = ctx;
		pi.appendEntry("pi-pair", { pair: true, activity: "pairing", spec: "flow", selection: "1" });
		timer = setInterval(state, 50);
		trace("ready", { session: ctx.sessionManager.getSessionId() });
	});
	pi.on("session_shutdown", () => { clearInterval(timer); context = undefined; });
	pi.events.on("permissions:ui_prompt", (raw) => trace("prompt", { prompt: raw }));
	pi.events.on("permissions:decision", (raw) => trace("decision", { decision: raw }));
	pair(pi);
	contractModel(pi, (messages) => {
		const text = (message: any) => typeof message.content === "string" ? message.content : (message.content ?? []).map((part: any) => part.text ?? "").join("\n");
		const index = messages.findLastIndex((message) => message.role === "user" && /^Native permission request \d+$/.test(text(message)));
		if (index < 0 || messages.slice(index + 1).some((message) => message.role === "toolResult")) return [{ type: "text", text: "Native fixture finished; waiting for the developer." }];
		const number = Number(text(messages[index]).match(/\d+$/)![0]);
		return [{ type: "toolCall", id: `native-permission-${number}`, name: "write", arguments: { path: "a.txt", content: `model ${number}\n` } }];
	});
	pi.registerShortcut("f6", { description: "Run one isolated native permission acceptance request", handler: () => {
		request++; trace("requested", { expected: `model ${request}\n` });
		pi.sendUserMessage(`Native permission request ${request}`, { deliverAs: "followUp", expandPromptTemplates: false });
	} });
	pi.on("agent_settled", () => { state(); trace("settled"); });
}

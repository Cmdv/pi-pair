/** A real Pi lifecycle with a deterministic model, the real Pair view, and an optional bridge editor. No tmux or network. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { createAgentSessionFromServices, createAgentSessionRuntime, createAgentSessionServices, initTheme, SessionManager, AssistantMessageComponent, UserMessageComponent, ToolExecutionComponent, SettingsManager, type CreateAgentSessionRuntimeFactory, type ExtensionFactory, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { Container, ScrollView, VStack, stripTerminalSequences, type Component, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { renderLayoutFrame } from "../../node_modules/@earendil-works/pi-tui/dist/layout.js";
import { theme, setThemeInstance, getEditorTheme } from "../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { KeybindingsManager } from "../../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";
import { WorkingStatusIndicator } from "../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/components/status-indicator.js";
import type { CustomEditor } from "@earendil-works/pi-coding-agent";
import pair from "../../src/index.ts";
import type { UnifiedPermissionConfig } from "../../src/permissions/config/config-loader.ts";
import { listenBridge } from "../../protocol/bridge.ts";
import { addTasks, answerQuestions, approveTask, writeTask } from "../../src/core/plan.ts";
import * as store from "../../src/core/store.ts"; // Only seedPlan below serves obsolete, explicitly legacy tests.
import * as fresh from "../../src/core/runtime-store.ts";
import { WorkspaceStore } from "../../src/core/workspace-store.ts";
import { defaultProfile } from "../../src/core/settings.ts";
import { task as canonicalTask } from "../workspace-fixtures.ts";
import { contractModel } from "./contract-model.ts";

initTheme("dark");
export const call = (id: string, name: string, args: object = {}) => ({ type: "toolCall", id, name, arguments: args });
export const textOf = (message: any) => typeof message.content === "string" ? message.content : (message.content ?? []).map((part: any) => part.text ?? "").join("\n");
export const KEY = { up: "\x1b[A", down: "\x1b[B", left: "\x1b[D", right: "\x1b[C", enter: "\r", tab: "\t", focus: "\x1b[27;2u", toggle: "\x1b[47;7u", esc: "\x1b" };
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
export async function until(check: () => boolean, message = "condition") { for (let i = 0; i < 200; i++) { if (check()) return; await tick(); } throw new Error(`Timed out waiting for ${message}`); }

export function seedPlan(cwd: string, { approved = ["1", "2"], style = true } = {}) {
	const entry = store.createPlan(cwd, "Flow", "Do the flow.");
	let plan = addTasks(store.loadPlan(cwd, entry.id), ["First", "Second"]);
	for (const id of ["1", "2"]) {
		plan = writeTask(plan, id, { text: `Text ${id}.`, questions: [{ q: "Which way?", options: ["a", "b"] }] });
		plan = answerQuestions(plan, id, { Q1: "a" }); plan = writeTask(plan, id, { brief: `Brief ${id}.` });
		if (approved.includes(id)) plan = approveTask(plan, id);
	}
	store.savePlan(cwd, entry.id, plan, 0);
	store.updateEntry(cwd, entry.id, { kind: "work" });
	if (style) store.saveWork(cwd, entry.id, { ...store.loadWork(cwd, entry.id), styleChosen: true });
	return entry;
}
export async function harness(t: TestContext, { editor = false, bufferState = true, mode = "tui" as "tui" | "rpc", pairOn = true, place = "work", overview = false, selection = "1", approved = ["1", "2"], style = true, seed = true, startPair = false, extensions = [] as ExtensionFactory[], permissionConfig = { yoloMode: true, reviewEdits: false } as UnifiedPermissionConfig } = {}) {
	const cwd = mkdtempSync(join(tmpdir(), "pair-shell-"));
	const env = ["PI_PAIR_BRIDGE_ENDPOINT", "PI_PAIR_BRIDGE_TOKEN", "PI_PAIR_EDITOR", "PI_CODING_AGENT_DIR"];
	let disposeRuntime: (() => Promise<void>) | undefined;
	const previous = env.map((key) => process.env[key]);
	for (const key of env) delete process.env[key];
	t.after(async () => { await disposeRuntime?.(); env.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; }); rmSync(cwd, { recursive: true, force: true }); });
	let planId = "", workId = "";
	const edit = async <T>(fn: (storage: WorkspaceStore) => Promise<T>) => { const storage = new WorkspaceStore(cwd); storage.acquire(); try { return await fn(storage); } finally { await storage.release(); } };
	if (seed) {
		await edit(async (storage) => {
			const tasks = ["1", "2"].map((id) => { const value = { ...canonicalTask(id), name: id === "1" ? "First" : "Second" }; delete value.approved; return approved.includes(id) ? approveTask({ version: 1, title: "Flow", goal: "Do the flow.", created: new Date().toISOString(), revision: 0, tasks: [value] }, id).tasks[0] : value; });
			const plan = (await storage.createPlan({ title: "Flow", goal: "Do the flow.", tasks })).value; planId = plan.id;
			if (place !== "plan") {
				const work = (await storage.createWork({ title: "Delivery A", plan: { planId, revision: plan.revision }, profile: defaultProfile() })).value; workId = work.id;
				await storage.selectTask({ workId, revision: work.revision }, { planId, revision: storage.inspect()!.plans[planId].revision }, selection);
			}
		});
	}
	const manager = SessionManager.create(cwd, join(cwd, "sessions"));
	manager.appendCustomEntry("pi-pair", { ...(seed ? { subject: workId || planId, selection } : {}) });
	type Step = any[] | ((signal?: AbortSignal) => Promise<any[]>);
	const state = { script: [] as Step[], gate: async (_name: string, _input: any) => {}, bridgeGate: async (_method: string, _args: any) => {}, dirty: false, contracts: [] as string[], tools: [] as string[][], views: [] as [string, any][], focus: [] as boolean[], connections: 0, disconnects: 0, editorText: "", renders: 0, nativeOverlay: false, workingMessage: undefined as string | undefined };
	const notices: string[] = [], errors: unknown[] = [], widgets = new Map<string, unknown>();
	const ok = { ok: true };
	let ready = () => {};
	const editorReady = editor ? new Promise<void>((resolve) => { ready = resolve; }) : Promise.resolve();
	const bridge = editor ? await listenBridge({ root: cwd, editor: "fixture", onConnect: () => { state.connections++; }, onDisconnect: () => { state.disconnects++; }, onHandshake: () => ready(), methods: {
		...(bufferState ? { buffer_state: async (args: any) => { await state.bridgeGate("buffer_state", args); return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified: state.dirty })) }; } } : {}),
		pair_focus: async (args: any) => { state.focus.push(args.navigation); return ok; },
		show: async (args: any) => { state.views.push(["show", args]); return ok; },
		clear: async (args: any) => { state.views.push(["clear", args]); return ok; },
		open: async (args: any) => { state.views.push(["open", args]); return ok; },
		open_location: async (args: any) => { state.views.push(["open_location", args]); return ok; },
		diff: async (args: any) => { state.views.push(["diff", args]); await state.bridgeGate("diff", args); return ok; },
		diff_close: async (args: any) => { state.views.push(["diff_close", args]); await state.bridgeGate("diff_close", args); return ok; },
	} }) : undefined;
	if (bridge) { t.after(() => bridge.dispose()); process.env.PI_PAIR_BRIDGE_ENDPOINT = bridge.endpoint; process.env.PI_PAIR_BRIDGE_TOKEN = bridge.token; }
	let comp: Component | undefined, dialog: Component | undefined, hidden = true, host: { dispose?(): void } | undefined, finishDialog: (() => void) | undefined;
	let viewport = 48, chatHeight = 48, layout: string[] = [], below: string[] = [];
	let nativeMessages: readonly any[] = [];
	const transcript = new ScrollView({ invalidate() {}, render(width: number) {
		const lines: string[] = [];
		for (const message of nativeMessages) {
			if (message.role === "user") lines.push(...new UserMessageComponent(textOf(message)).render(width));
			else if (message.role === "assistant") {
				lines.push(...new AssistantMessageComponent(message).render(width));
				for (const part of message.content) if (part.type === "toolCall") {
					const component = new ToolExecutionComponent(part.name, part.id, part.arguments, undefined, undefined, screen, cwd);
					component.setArgsComplete();
					const result = nativeMessages.find((item) => item.role === "toolResult" && item.toolCallId === part.id);
					if (result) component.updateResult({ content: result.content, isError: result.isError });
					lines.push(...component.render(width));
				}
			}
		}
		return lines;
	} }, { primary: true, follow: "end", scrollbar: "auto" });
	const editorHost = new Container(), editorDock = new VStack([{ component: editorHost, shrink: 0, minSize: 3 }]);
	const nativeRoot = new VStack([{ component: transcript, basis: 0, grow: 1, shrink: 1, minSize: 1 }, { component: editorDock, shrink: 0 }]);
	let editorFactory: Parameters<ExtensionUIContext["setEditorComponent"]>[0], nativeEditor: ReturnType<NonNullable<typeof editorFactory>> | undefined;
	let working: WorkingStatusIndicator | undefined, unsubscribeWorking = () => {};
	const stopWorking = () => { working?.dispose(); working = undefined; (nativeEditor as CustomEditor | undefined)?.setWorkingStatusIndicator(undefined); };
	t.after(() => { unsubscribeWorking(); stopWorking(); });
	const listeners = new Set<(data: string) => { consume?: boolean } | undefined>();
	const screen: any = { mode: "fullscreen", terminal: { rows: 56, columns: 130, hideCursor() {} }, requestRender() { state.renders++; }, getShowHardwareCursor: () => false,
		getPrimaryScrollView: () => transcript, getMountedRoots: () => [nativeRoot], isOverlayFocused: () => state.nativeOverlay, compositeOverlays: (lines: string[], width: number) => { const overlay = comp?.render(width) ?? []; chatHeight = overlay.length || viewport; return overlay.length ? [...overlay, ...lines.slice(overlay.length)] : lines; }, get currentLayout() { return { lines: layout }; }, dispatchMouseToLayout() {}, applySelection: (lines: string[]) => lines,
		showOverlay(component: Component) { comp = component; let removed = false; hidden = false; return { hide() { removed = true; hidden = true; }, setHidden(value: boolean) { hidden = removed || value; }, isHidden: () => hidden, isFocused: () => false, getBounds: () => undefined, focus() {}, unfocus() {} }; } };
	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
	const agentDir = join(cwd, "agent");
	process.env.PI_CODING_AGENT_DIR = agentDir;
	mkdirSync(join(agentDir, "extensions/pi-pair"), { recursive: true });
	writeFileSync(join(agentDir, "extensions/pi-pair/config.json"), JSON.stringify(permissionConfig));
	const createRuntime: CreateAgentSessionRuntimeFactory = async ({ sessionManager, sessionStartEvent }) => {
		const services = await createAgentSessionServices({ cwd, agentDir, settingsManager, resourceLoaderOptions: {
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, agentsFilesOverride: () => ({ agentsFiles: [] }),
			extensionFactories: [...extensions, (pi) => {
				pair(pi);
				contractModel(pi, async (messages, signal, tools) => {
					state.tools.push(tools); const contract = messages.map(textOf).filter((text: string) => text.startsWith("Pair request ")).at(-1); if (contract) state.contracts.push(contract);
					const next = state.script.shift(); return typeof next === "function" ? next(signal) : next ?? [{ type: "text", text: "Finished." }];
				});
				pi.on("tool_call", async (event) => state.gate(event.toolName, event.input));
			}],
		} });
		const result = await createAgentSessionFromServices({ services, sessionManager, sessionStartEvent, thinkingLevel: "off" });
		result.extensionsResult.runtime.flagValues.set("pair", startPair);
		await result.session.setModel(result.session.modelRuntime.getModels("pair-fixture").find((model) => model.id === "fixture")!);
		return { ...result, services, diagnostics: services.diagnostics };
	};
	const runtime = await createAgentSessionRuntime(createRuntime, { cwd, agentDir, sessionManager: manager });
	disposeRuntime = async () => { await runtime.dispose(); };
	let session = runtime.session;
	const bindSession = async () => {
		session = runtime.session;
		await session.bindExtensions({ mode, onError: (error) => errors.push(error),
			commandContextActions: { waitForIdle: () => session.waitForIdle(), newSession: (options) => runtime.newSession(options), switchSession: (path, options) => runtime.switchSession(path, options), fork: (id, options) => runtime.fork(id, options), navigateTree: (id, options) => session.navigateTree(id, options), reload: () => session.reload() },
			uiContext: {
				get theme() { return theme; }, setTheme(value: typeof theme) { setThemeInstance(value); return { success: true }; }, setStatus() {}, notify(message: string) { notices.push(message); },
				setWidget(key: string, factory: any) { if (key !== "pair-host") { if (factory === undefined) widgets.delete(key); else widgets.set(key, factory); return; } host?.dispose?.(); host = typeof factory === "function" ? factory(screen, theme) : undefined; },
				onTerminalInput(listener: any) { listeners.add(listener); return () => listeners.delete(listener); },
				getEditorText: () => state.editorText, setEditorText(text: string) { state.editorText = text; },
				setWorkingMessage(message?: string) { state.workingMessage = message; working?.setMessage(message ?? "working"); },
				getEditorComponent: () => editorFactory, setEditorComponent(factory: typeof editorFactory) {
					editorFactory = factory; editorHost.clear(); nativeEditor = factory?.(screen, getEditorTheme(), new KeybindingsManager());
					if (nativeEditor) { (nativeEditor as CustomEditor).setWorkingStatusIndicator(working); editorHost.addChild(nativeEditor); }
				},
				select: async () => undefined, input: async () => undefined,
				custom: (factory: any) => new Promise((resolve) => {
					let ended = false;
					const done = (value: unknown) => { ended = true; dialog = undefined; finishDialog = undefined; resolve(value); };
					finishDialog = () => done(undefined);
					const component = factory(screen, theme, undefined, done); if (!ended) dialog = component;
				}),
			} as unknown as ExtensionUIContext,
		});
		// Mirror native Pi's one embedded loader, including message updates and session cleanup.
		unsubscribeWorking(); stopWorking(); state.workingMessage = undefined;
		unsubscribeWorking = session.subscribe((event) => {
			if (event.type === "turn_start" && !working) {
				working = new WorkingStatusIndicator(screen, state.workingMessage ?? "working");
				(nativeEditor as CustomEditor | undefined)?.setWorkingStatusIndicator(working);
			} else if (event.type === "agent_settled") stopWorking();
		});
	};
	runtime.setRebindSession(bindSession);
	await bindSession(); if (startPair && mode === "tui") await editorReady;
	writeFileSync(join(cwd, "a.txt"), "before\n");
	const key = (data: string) => { for (const listener of listeners) if (listener(data)?.consume) return true; if (dialog?.handleInput) { dialog.handleInput(data); return true; } return false; };
	const compose = (width: number): string[] => {
		if (hidden) return [];
		nativeMessages = session.messages;
		if (nativeEditor && nativeEditor.getText() !== state.editorText) nativeEditor.setText(state.editorText);
		const dockRows = editorDock.render(width).length;
		layout = renderLayoutFrame(nativeRoot, width, viewport + dockRows, () => {}).lines;
		if (below.length) layout = below;
		return screen.compositeOverlays(layout, width);
	};
	const draw = (width = 130) => compose(width).slice(0, chatHeight);
	const text = (width = 130) => compose(width).map(stripTerminalSequences).join("\n");
	const h = {
		cwd, planId, workId, edit, snapshot: () => fresh.snapshot(cwd)!, record: () => fresh.workRecord(cwd, workId), agentDir, theme, widgets, dialogText: (width = 100) => (dialog?.render(width) ?? []).map(stripTerminalSequences).join("\n"), get session() { return session; }, runtime, state, notices, errors, key, screen: screen as any,
		draw, text, get pair() { return comp; }, nativeDock: (width = 130) => editorDock.render(width).map(stripTerminalSequences).join("\n"), shown: () => !hidden, mouse: (event: Pick<TuiMouseEvent, "type" | "x" | "y"> & Partial<TuiMouseEvent>) => comp?.handleMouse?.({ button: "none", screenX: event.x, screenY: event.y, width: 130, height: viewport, shift: false, alt: false, ctrl: false, ...event }),
		read: (path: string) => readFileSync(join(cwd, path), "utf8"), write: (path: string, content: string) => writeFileSync(join(cwd, path), content),
		plan: () => fresh.loadPlan(cwd, planId), work: () => fresh.loadWork(cwd, workId),
		setSettings: async (change: object) => { const work = fresh.workRecord(cwd, workId); await edit((storage) => storage.updateWork({ workId, revision: work.revision }, { profile: fresh.profileOf({ ...fresh.settingsOf(work.profile), ...change }, work.profile) })); },
		result: (id: string) => session.messages.find((message: any) => message.role === "toolResult" && message.toolCallId === id) as any,
		turn: async () => { for (let i = 0; i < 4; i++) { await tick(); await session.waitForIdle(); } },
		async say(message: string, ...script: Step[]) { state.script = script; await session.prompt(message); await h.turn(); },
		click(label: string, last = false) {
			const lines = draw().map(stripTerminalSequences), hits = lines.flatMap((line, y) => y >= 3 && line.includes(label) ? [{ y, x: line.indexOf(label) + Math.max(0, Math.min(2, label.length - 1)) }] : []), at = last ? hits.at(-1) : hits[0];
			if (!at) throw new Error(`No visible ${label}:\n${lines.join("\n")}`);
			comp?.handleMouse?.({ type: "click", button: "left", ...at } as TuiMouseEvent);
		},
		async pick(label: string, last = false) { h.click(label, last); await h.turn(); },
		async command(message: string) { await session.prompt(message); await h.turn(); },
		resize(rows: number, dock: string[] = []) { viewport = rows; below = dock; },
		block(until: "release" | "abort", then: any[] = []) {
			let entered!: () => void, release!: () => void;
			const waiting = new Promise<void>((resolve) => { entered = resolve; }), released = new Promise<void>((resolve) => { release = resolve; });
			const step: Step = async (signal) => { entered(); await (until === "abort" ? new Promise((resolve) => signal?.addEventListener("abort", resolve, { once: true })) : released); return then; };
			return { step, entered: waiting, release: () => release() };
		},
		disconnect: () => bridge?.dispose(),
		finishDialog: () => { finishDialog?.(); finishDialog = undefined; },
	};
	if (pairOn && mode === "tui") {
		await h.command("/pair:start"); await editorReady; key(KEY.focus);
		if (seed) {
			key(place === "plan" ? "p" : "w");
			if (place !== "plan" && !overview) {
				// Opening is passive. The real explicit request path starts participation later.
				h.click(`${selection}  ${h.plan().tasks.find((task) => task.id === selection)!.name}`); await h.turn();
			}
		}
	}
	return h;
}

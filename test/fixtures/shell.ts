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
import { approveTask } from "../../src/core/plans/plan.ts";
import * as fresh from "../../src/app/workspace.ts";
import { WorkspaceStore } from "../../src/core/storage/workspace-store.ts";
import { defaultProfile } from "../../src/core/work/profile.ts";
import { task as canonicalTask } from "../workspace-fixtures.ts";
import { contractModel } from "./contract-model.ts";
import { RULES } from "../../src/app/requests/prompt.ts";

initTheme("dark");
export const call = (id: string, name: string, args: object = {}) => ({ type: "toolCall", id, name, arguments: args });
export const textOf = (message: any) => typeof message.content === "string" ? message.content : (message.content ?? []).map((part: any) => part.text ?? "").join("\n");
export const KEY = { up: "\x1b[A", down: "\x1b[B", left: "\x1b[D", right: "\x1b[C", enter: "\r", tab: "\t", focus: "\x1b[27;2u", toggle: "\x1b[47;7u", esc: "\x1b" };
/** Pair's header: two bands, the trail, an optional spacing row and (except on Home and π) the item's title. Clicks never target it. */
export const headerRows = (lines: string[]) => { const trail = (lines[2] ?? "").trim(); return /^Home(\s|$)/.test(trail) || trail.startsWith("Pi chat") ? 3 : (lines[3] ?? "").trim() ? 4 : 5; };
/** Join a framed dialog's wrapped text, not the page showing through on either side. */
export const modalWords = (screen: string) => screen.split("\n").map((line) => line.match(/│(.*)│/)?.[1].trim()).filter(Boolean).join(" ");
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
export async function until(check: () => boolean, message = "condition") { for (let i = 0; i < 200; i++) { if (check()) return; await tick(); } throw new Error(`Timed out waiting for ${message}`); }

export async function harness(t: TestContext, { editor = false, editorName = "fixture", bufferState = true, separateHome = false, trusted = true, mode = "tui" as "tui" | "rpc", pairOn = true, place = "work", overview = false, selection = "1", approved = ["1", "2"], style = true, seed = true, startPair = false, fixtureModel = true, extensions = [] as ExtensionFactory[], permissionConfig = { askEdits: "never", askTools: "never", showDiffs: false } as UnifiedPermissionConfig,
	/** A cold restart: a new Pi process on a closed harness's project, with a fresh runtime, session file and store. It seeds nothing and opens on Home. */
	reopen = undefined as { cwd: string; planId?: string; workId?: string } | undefined } = {}) {
	const cwd = reopen?.cwd ?? mkdtempSync(join(tmpdir(), "pair-shell-"));
	const home = separateHome && !reopen ? mkdtempSync(join(tmpdir(), "pair-home-")) : cwd;
	// The harness that removes the directory: a closed one hands it to the harness that reopens it.
	let owns = true;
	const env = ["PI_PAIR_BRIDGE_ENDPOINT", "PI_PAIR_BRIDGE_TOKEN", "PI_PAIR_EDITOR", "PI_CODING_AGENT_DIR"];
	let disposeRuntime: (() => Promise<void>) | undefined;
	const previous = env.map((key) => process.env[key]);
	for (const key of env) delete process.env[key];
	t.after(async () => {
		try { await disposeRuntime?.(); }
		finally {
			// The closed harness's earlier hook already restored the environment from before both.
			if (!reopen) env.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; });
			if (owns) rmSync(cwd, { recursive: true, force: true });
			if (owns && separateHome && !reopen) rmSync(home, { recursive: true, force: true });
		}
	});
	let planId = reopen?.planId ?? "", workId = reopen?.workId ?? "";
	const edit = async <T>(fn: (storage: WorkspaceStore) => Promise<T>) => { const storage = fresh.repository(cwd); storage.acquire(); try { return await fn(storage); } finally { await storage.release(); } };
	if (seed && !reopen) {
		await edit(async (storage) => {
			const tasks = ["1", "2"].map((id) => { const value = { ...canonicalTask(id), name: id === "1" ? "First" : "Second" }; delete value.approved; return approved.includes(id) ? approveTask({ version: 1, title: "Flow", goal: "Do the flow.", created: new Date().toISOString(), revision: 0, tasks: [value] }, id).tasks[0] : value; });
			const plan = (await storage.createPlan({ title: "Flow", goal: "Do the flow.", tasks })).value; planId = plan.id;
			if (place !== "plan") {
				const work = (await storage.createWork({ title: "Delivery A", plan: { planId, revision: plan.revision }, profile: defaultProfile() })).value; workId = work.id;
				await storage.selectTask({ workId, revision: work.revision }, { planId, revision: storage.inspect()!.plans[planId].revision }, selection);
			}
		});
	}
	const manager = SessionManager.create(cwd, join(home, "sessions"));
	manager.appendCustomEntry("pi-pair", { ...(seed && !reopen ? { subject: workId || planId, selection } : {}) });
	type Step = any[] | ((signal?: AbortSignal) => Promise<any[]>);
	const state = { script: [] as Step[], gate: async (_name: string, _input: any) => {}, bridgeGate: async (_method: string, _args: any) => {}, bufferReply: undefined as Record<string, unknown> | undefined, dirty: false, contracts: [] as string[], seen: [] as number[], tools: [] as string[][], views: [] as [string, any][], focus: [] as boolean[], connections: 0, disconnects: 0, editorText: "", renders: 0, nativeOverlay: false, workingMessage: undefined as string | undefined, customOptions: [] as Parameters<ExtensionUIContext["custom"]>[1][] };
	const notices: string[] = [], errors: unknown[] = [], widgets = new Map<string, unknown>(), statuses = new Map<string, string>();
	const ok = { ok: true };
	let ready = () => {};
	const editorReady = editor ? new Promise<void>((resolve) => { ready = resolve; }) : Promise.resolve();
	const bridge = editor ? await listenBridge({ root: cwd, editor: editorName, onConnect: () => { state.connections++; }, onDisconnect: () => { state.disconnects++; }, onHandshake: () => ready(), methods: {
		...(bufferState ? { buffer_state: async (args: any) => { await state.bridgeGate("buffer_state", args); return state.bufferReply ?? { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified: state.dirty })) }; } } : {}),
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
	let screenLines: string[] = [];
	const screen: any = { mode: "fullscreen", terminal: { rows: 56, columns: 130, hideCursor() {} }, requestRender() { state.renders++; }, getShowHardwareCursor: () => false,
		doRender() { screenLines = compose(screen.terminal.columns); },
		getPrimaryScrollView: () => transcript, getMountedRoots: () => [nativeRoot], isOverlayFocused: () => state.nativeOverlay, compositeOverlays: (lines: string[], width: number) => { const overlay = comp?.render(width) ?? []; chatHeight = overlay.length || viewport; return overlay.length ? [...overlay, ...lines.slice(overlay.length)] : lines; }, get currentLayout() { return { lines: layout }; }, dispatchMouseToLayout() {}, applySelection: (lines: string[]) => lines,
		showOverlay(component: Component) { comp = component; let removed = false; hidden = false; return { hide() { removed = true; hidden = true; }, setHidden(value: boolean) { hidden = removed || value; }, isHidden: () => hidden, isFocused: () => false, getBounds: () => undefined, focus() {}, unfocus() {} }; } };
	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } }, { projectTrusted: trusted });
	const agentDir = join(home, "agent");
	process.env.PI_CODING_AGENT_DIR = agentDir;
	mkdirSync(join(agentDir, "extensions/pi-pair"), { recursive: true });
	writeFileSync(join(agentDir, "extensions/pi-pair/config.json"), JSON.stringify(permissionConfig));
	const createRuntime: CreateAgentSessionRuntimeFactory = async ({ sessionManager, sessionStartEvent }) => {
		const services = await createAgentSessionServices({ cwd, agentDir, settingsManager, resourceLoaderOptions: {
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, agentsFilesOverride: () => ({ agentsFiles: [] }),
			extensionFactories: [...extensions, (pi) => {
				pair(pi);
				if (fixtureModel) contractModel(pi, async (messages, signal, tools) => {
					state.tools.push(tools); state.seen.push(messages.length); // The request in force: its brief follows the user's message, so it is the latest user-role text; the standing rules and the request itself come with it.
					const users = messages.filter((message: any) => message.role === "user"), contract = users.length ? textOf(users.at(-1)) : undefined, asked = users.length > 1 ? textOf(users.at(-2)) : "";
					if (contract?.startsWith("Pair request ")) state.contracts.push(/chose Check my changes/.test(contract) ? contract : `${contract}\n\n${asked}\n\n${RULES}`);
					const next = state.script.shift(); return typeof next === "function" ? next(signal) : next ?? [{ type: "text", text: "Finished." }];
				});
				pi.on("tool_call", async (event) => state.gate(event.toolName, event.input));
			}],
		} });
		const result = await createAgentSessionFromServices({ services, sessionManager, sessionStartEvent, thinkingLevel: "off" });
		result.extensionsResult.runtime.flagValues.set("pair", startPair);
		if (fixtureModel) await result.session.setModel(result.session.modelRuntime.getModels("pair-fixture").find((model) => model.id === "fixture")!);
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
				get theme() { return theme; }, setTheme(value: typeof theme) { setThemeInstance(value); return { success: true }; }, setStatus(key: string, text: string | undefined) { if (text === undefined) statuses.delete(key); else statuses.set(key, text); }, notify(message: string) { notices.push(message); },
				setWidget(key: string, factory: any) { if (key !== "pair-host") { if (factory === undefined) widgets.delete(key); else widgets.set(key, factory); return; } host?.dispose?.(); host = typeof factory === "function" ? factory(screen, theme) : undefined; },
				onTerminalInput(listener: any) { listeners.add(listener); return () => listeners.delete(listener); },
				getEditorText: () => state.editorText, setEditorText(text: string) { state.editorText = text; },
				setWorkingMessage(message?: string) { state.workingMessage = message; working?.setMessage(message ?? "working"); },
				getEditorComponent: () => editorFactory, setEditorComponent(factory: typeof editorFactory) {
					editorFactory = factory; editorHost.clear(); nativeEditor = factory?.(screen, getEditorTheme(), new KeybindingsManager());
					if (nativeEditor) { (nativeEditor as CustomEditor).setWorkingStatusIndicator(working); editorHost.addChild(nativeEditor); }
				},
				select: async () => undefined, input: async () => undefined,
				custom: (factory: any, options: Parameters<ExtensionUIContext["custom"]>[1]) => new Promise((resolve) => {
					state.customOptions.push(options);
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
	const key = (data: string) => { if (dialog?.handleInput) { dialog.handleInput(data); return true; } for (const listener of listeners) if (listener(data)?.consume) return true; return false; };
	const compose = (width: number): string[] => {
		if (hidden) return [];
		nativeMessages = session.messages;
		if (nativeEditor && nativeEditor.getText() !== state.editorText) nativeEditor.setText(state.editorText);
		const dockRows = editorDock.render(width).length;
		layout = renderLayoutFrame(nativeRoot, width, viewport + dockRows, () => {}).lines;
		if (below.length) layout = below;
		return screen.compositeOverlays(layout, width);
	};
	// Match Pi's outer synchronous draw boundary, including its repeated prompt measurement.
	const rendered = (width: number) => { screen.terminal.columns = width; screen.doRender(); return screenLines; };
	const draw = (width = 130) => rendered(width).slice(0, chatHeight);
	const text = (width = 130) => rendered(width).map(stripTerminalSequences).join("\n");
	const h = {
		cwd, planId, workId, edit, snapshot: () => fresh.repository(cwd).inspect()!, record: () => fresh.workRecord(cwd, workId), agentDir, theme, widgets, dialogText: (width = 100) => (dialog?.render(width) ?? []).map(stripTerminalSequences).join("\n"), get session() { return session; }, runtime, state, notices, errors, statuses, key, screen: screen as any,
		draw, text, get pair() { return comp; }, nativeDock: (width = 130) => editorDock.render(width).map(stripTerminalSequences).join("\n"), shown: () => !hidden, mouse: (event: Pick<TuiMouseEvent, "type" | "x" | "y"> & Partial<TuiMouseEvent>) => comp?.handleMouse?.({ button: "none", screenX: event.x, screenY: event.y, width: 130, height: viewport, shift: false, alt: false, ctrl: false, ...event }),
		read: (path: string) => readFileSync(join(cwd, path), "utf8"), write: (path: string, content: string) => writeFileSync(join(cwd, path), content),
		plan: () => fresh.loadPlan(cwd, planId), work: () => fresh.loadWork(cwd, workId),
		setSettings: async (change: object) => { const work = fresh.workRecord(cwd, workId); await edit((storage) => storage.updateWork({ workId, revision: work.revision }, { profile: fresh.profileOf({ ...fresh.settingsOf(work.profile), ...change }, work.profile) })); },
		result: (id: string) => session.messages.find((message: any) => message.role === "toolResult" && message.toolCallId === id) as any,
		/** Arm before the gesture: idle can precede dispatch, and a tool result can precede Pair's settlement writes. */
		async settledRequest(description: string, gesture: () => void) {
			let started = false, settled = false;
			const unsubscribe = session.subscribe(event => {
				if (event.type === "agent_start") started = true;
				if (started && event.type === "agent_settled") settled = true;
			});
			try { gesture(); await until(() => settled, `${description} to settle`); }
			finally { unsubscribe(); }
		},
		turn: async () => { for (let i = 0; i < 4; i++) { await tick(); await session.waitForIdle(); } },
		async say(message: string, ...script: Step[]) { state.script = script; await session.prompt(message); await h.turn(); },
		click(label: string, last = false) {
			const lines = draw().map(stripTerminalSequences), top = headerRows(lines), find = (text: string) => lines.flatMap((line, y) => y >= top && line.includes(text) ? [{ y, x: line.indexOf(text) + Math.max(0, Math.min(2, text.length - 1)) }] : []);
			// Prefer a painted choice to the same words in prose or the dimmed page.
			const lower = label.toLowerCase();
			const choices = (caption: string) => [...find(`○ ${caption}  `), ...find(`● ${caption}  `)].sort((a, b) => a.y - b.y);
			let hits = choices(label);
			if (!hits.length) hits = choices(lower);
			if (!hits.length) hits = find(label + "  ");
			if (!hits.length) hits = find(lower + "  ");
			if (!hits.length) hits = find(label);
			if (!hits.length) hits = find(label.toLowerCase());
			if (!hits.length) hits = find(label.replace(/\b(\d+) {2}(?=\S)/g, "$1 "));
			const at = last ? hits.at(-1) : hits[0];
			if (!at) throw new Error(`No visible ${label}:\n${lines.join("\n")}`);
			comp?.handleMouse?.({ type: "click", button: "left", ...at } as TuiMouseEvent);
		},
		async pick(label: string, last = false) { h.click(label, last); await h.turn(); },
		async changes() {
			// Paint a settled handback before navigating, as the interactive TUI does.
			h.draw(); h.key(KEY.left); h.key(KEY.right); h.key(KEY.right);
			await h.turn();
		},
		async command(message: string) { await session.prompt(message); await h.turn(); },
		resize(rows: number, dock: string[] = []) { viewport = rows; below = dock; },
		block(until: "release" | "abort", then: any[] = []) {
			let entered!: () => void, release!: () => void;
			const waiting = new Promise<void>((resolve) => { entered = resolve; }), released = new Promise<void>((resolve) => { release = resolve; });
			const step: Step = async (signal) => { entered(); await (until === "abort" ? new Promise((resolve) => signal?.addEventListener("abort", resolve, { once: true })) : released); return then; };
			return { step, entered: waiting, release: () => release() };
		},
		disconnect: () => bridge?.dispose(),
		/** Quit this Pi process, as a restart does; the project directory then belongs to a harness made with reopen. */
		async close() { const dispose = disposeRuntime; disposeRuntime = undefined; owns = false; await dispose?.(); },
		finishDialog: () => { finishDialog?.(); finishDialog = undefined; },
	};
	if (pairOn && mode === "tui") {
		await h.command("/pair:start"); await editorReady; key(KEY.focus);
		if (seed && !reopen) {
			if (place === "plan") h.click(h.plan().title); else key("w");
			if (place !== "plan" && !overview) {
				// Opening is passive. The real explicit request path starts participation later.
				h.click(`${selection} ${h.plan().tasks.find((task) => task.id === selection)!.name}`); await h.turn();
			}
		}
	}
	return h;
}

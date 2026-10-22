import { appendFileSync, constants, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { Type } from "typebox";
import { createEditToolDefinition, createWriteToolDefinition, withFileMutationQueue, type ExtensionAPI, type ExtensionCommandContext,
	type ExtensionContext, type MessageStartEvent, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Box, Key, Spacer, Text } from "@earendil-works/pi-tui";
import { answeredQuestions, findTask, optionsOf, slug, summaryOf, template } from "./tasks.ts";
import { emptyState, readProfile, readState, renderSpec, stageLabel, stateFile, writeState, type State, type Status, type TaskStatus } from "./state.ts";
import { apply, loadSpec as loadFile, orderSpec, save, validateWrite, writeParameters, type SpecWrite } from "./proposals.ts";
import { allowsWrite, CONTRACT, contractFor, guidance, READ_SPEC, READ_TOOLS, specContext, WEB_TOOLS, WRITE, type Contract, type Intent } from "./contracts.ts";
import { ask as askEditor, bridgeConfigured, bridgeTransport, bufferState, diff as showDiff, expectedEditor, handshake, open as openEditor, rpcTransport } from "./adapter.ts";
import { NEEDS, SHOW_CODE, registerShow, type Connected } from "./show.ts";
import { withLineCount } from "./lines.ts";
import { answerText, askEach, askParameters, askTabs, QUESTION_TITLE, type Answers, type Question } from "./ask.ts";
import { describe, learns, modeName, modeOf, PRESETS, presetOf, profileFrom, profileParameters, profileQuestions, STARTING, TICKS, ticksOf, toggle, type Profile, type Testing } from "./settings.ts";
import { pairContract, pairGuidance, type Guide, type Request } from "./requests.ts";
import { active, authority, beginDecision, close, consume, decide } from "./lifecycle.ts";
import { CHECKS_UNAVAILABLE, CHECK_EFFECTS } from "./execution.ts";
import { changes, reviewChanges, type ReviewSlice, checkWrite, targetParent, landing, openSlice, recordWrite, within } from "./effects.ts";
import { contextRows, controlContext, menu, MenuPages, pageContext, type MenuAction, type MenuResult, type MenuRow } from "./menu.ts";
import { reviewDiff } from "./diff.ts";
import { annotationFromBranch, noteReplies } from "./note-replies.ts";
import { checkReplyResult } from "../protocol/replies.ts";
import pkg from "../package.json" with { type: "json" };

const ENTRY = "pi-pair";
const ASK = "pair_ask";
const PROFILE = "pair_profile";
const REPORT = "pair_report";
const HOME = join(".pi", "pi-pair");
const SPECS = join(HOME, "specs");
const LOGS = join(HOME, "logs"); // One readable trace per Pi session, alongside the specs.
const NEW_SPEC = "New spec";
const EDIT_SPEC = "Edit spec";
const MARK_SPEC_DONE = "Archive spec";
const DELETE_SPEC = "Delete spec";
const COMPLETED_SPECS = "Archived specs";
const NEW_TASK = "New task";
const MAKE_CHANGES = "Make changes…";
const APPROVE_SPEC = "Approve spec & start pairing…";
const UNAPPROVE_SPEC = "Reopen spec for editing";
const SEPARATOR = "────────";
const APPROVE_TASK = "Approve task";
const DISCUSS = "Discuss task…";
const PREPARE_BRIEF = "Prepare task brief";
const COMPILING = "This step uses saved task data only; use Discuss task for source or web research.";
const ORDER = "Change task order…";
const IMPLEMENT = "Implement task";
const IMPLEMENT_PROMPT = "Implement task with instructions…";
const MARK_DONE = "Mark task as done";
const RESET_TASK = "Reset task";
const BACK = "← Back";
const SHOW_SPEC = "Show spec file";
const ALLOW_WRITE = "Allow this write";
const RESPONSES: { label: string; guide?: Guide }[] = [
	{ label: "Continue", guide: "continue" },
	{ label: "Check user changes", guide: "review" },
	{ label: "Explain that differently", guide: "explain" },
	{ label: "Show a hint", guide: "hint" },
	{ label: "Enter a request…" },
];
type ResponseGate = { request: Request; session: string; version: string; controller: AbortController; open: boolean; automatic: boolean };
const OPENING = "What should this spec solve?";
const SOURCE_TOOLS = ["edit", "write"];
const PAIR_TOOLS = [ASK, PROFILE, REPORT, WRITE, READ_SPEC, SHOW_CODE, ...SOURCE_TOOLS];
const STOP = "Pair has no readable spec. Report the problem and wait; do not call tools.";
type Message = MessageStartEvent["message"];
const messageText = (message: Message) => "content" in message ? typeof message.content === "string" ? message.content
	: message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n") : "";
/** Every string in a tool's input, wherever it sits, so a path is found whichever field carries it. */
const strings = (value: unknown): string[] =>
	typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
/** A menu to return to after a request; ancestors are rebuilt on the call stack. */
type Destination = { area: "pairing" | "spec" | "completed"; name?: string; task?: string; order?: string[]; start?: boolean };
/** One menu invocation. */
type Navigation = { revision: number; page?: number; request?: number };
/** Task/request hand-back controls review presentation, never developer-owned completion. */
type Report = { request: Request; task?: string; status: "implemented" | "blocked"; summary: string; review: boolean };

/** A spec on disk, as /pair lists it. */
type Listed = { name: string; created: number; done: boolean };
/** List authoritative state files, newest first; a missing Markdown view can be regenerated. */
function listSpecs(dir: string): Listed[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir).filter((file) => file.endsWith(".state.json")).map((file) => file.slice(0, -".state.json".length))
		.map((name) => {
			const file = join(dir, `${name}.state.json`);
			let state: State | undefined;
			try { state = readState(file); } catch { /* A spec with broken state stays listed, so it can be repaired. */ }
			const created = state ? Date.parse(state.created) : statSync(file).mtimeMs;
			return { name, created, done: state?.done === true };
		}).sort((a, b) => b.created - a.created || a.name.localeCompare(b.name));
}
/** A list row: dd/mm/yy, then the name. */
const specRow = (item: Listed) => `${new Date(item.created).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" })} ${item.name}`;

type Activity = "home" | "pairing" | "spec";

/** Pair is on at home, pairing or writing a spec. Editor connections are separately opt-in. */
export default function (pi: ExtensionAPI) {
	let activity: Activity | undefined;
	const pair = () => activity !== undefined;
	const pairing = () => activity === "pairing";
	const specMode = () => activity === "spec";
	const workingMode = () => pairing() || specMode();
	let spec: string | undefined;
	let selection: string | undefined; // The task being filled in or reviewed; none means the task list.
	let intent: Intent | undefined; // The explicit user action, never inferred from the model's words.
	const finalising = () => specMode() && (!!intent?.finalise || !!intent?.order);
	let specTurnRevision: number | undefined;
	let next: Destination | "progress" | undefined;
	let report: Report | undefined; // The last pair_report, read once by agent_settled so the return is one dialog.
	let requested: string | undefined; // A change request from our dialog, already scoped by where it was typed.
	let revision = 0; // Any scope change invalidates a picker or dialog that is already open.
	let ready = false; // Approval on disk, independent of the activity.
	let profile: Profile | undefined; // The spec's saved profile, or the session's without one; none until the developer chooses.
	let loose: Profile | undefined; // Without a spec the profile belongs to the session, remembered with Pair's other state.
	// Ordinary Pair's requests: recorded when they arrive, served once Pi delivers them, and never saved.
	let pending: Request[] = [];
	let serving: Request | undefined; // The request the model is working on now.
	const calls = new Map<string, { request?: Request; generation: number }>();
	const permissionSessions = new Set<string>();
	let blocked: string | undefined; // Sticky across ordinary messages, cleared only by an explicit scoped start.
	let menus = 0;
	let profiles = 0;
	let terminalStatus: string | undefined;
	let optionsOpen = false;
	const menuPages = new MenuPages();
	let queued: { revision: number; request: number; session: string; name?: string; version?: string;
		label: string; run: () => Promise<MenuAction> } | undefined;
	let requests = 0;
	let replyEpoch = 0; // Even ordinary Home/off input invalidates a composed editor reply.
	let waiting: "review" | undefined; // A full presentation, not request completion or task approval.
	let deferred: { scope: string; task: string; slices: ReviewSlice[] } | undefined; // Session/task-owned evidence, never a write grant.
	let response: ResponseGate | undefined; // Idle, session-owned hand-back; cancel leaves it available to reopen.
	let question: AbortController | undefined; // A model decision belongs only to the request that opened it.
	const cancelQuestion = () => { question?.abort(); question = undefined; };
	let adapter: Promise<Connected | undefined> = Promise.resolve(undefined);
	let adapterAbort: AbortController | undefined;
	let reviewAbort: AbortController | undefined;
	let sessionContext: ExtensionContext | undefined;
	const cancelReview = () => { reviewAbort?.abort(); reviewAbort = undefined; };
	let editorExpected = false;
	let capabilities = new Set<string>();
	let whenOff = false;
	let loadout: string[] | undefined; // The developer's own active tools, kept while Pair narrows them and given back after.

	const preferred = () => profile ?? STARTING;
	const workSection = () => learns(preferred()) ? "Learn" : "Pairing";
	/** Anything resolved before Pair last changed (Stop, task, session) grants nothing. */
	const stale = (request: Request) => {
		if (request.generation !== revision) return true;
		if (!request.plan) return false;
		try {
			const loaded = loadFile(request.plan.file);
			return loaded.text !== request.plan.text || !loaded.view.ready || !!loaded.state.done
				|| !!loaded.view.tasks.find((task) => task.id === request.taskId)?.completed;
		} catch { return true; }
	};
	const effective = () => serving?.profile ?? preferred();
	// A saved permission increase never expands the request already being served.
	const liveRequest = (request?: Request): request is Request => !!request && serving === request
		&& active(request.authority) && !stale(request) && !request.paused;
	const grant = () => pairing() && effective().driver === "model" && preferred().driver === "model"
		&& liveRequest(serving) && !serving.guide ? serving : undefined;
	const unsupportedPermissions = () => !!sessionContext && permissionSessions.has(sessionContext.sessionManager.getSessionId());
	const callRequest = (id: string) => calls.get(id)?.request;
	function requireEffect(id: string): Request {
		const call = calls.get(id), request = call?.request;
		if (!call || call.generation !== revision || !liveRequest(request)) throw new Error("This operation has no active request. Choose fresh scoped work.");
		if (unsupportedPermissions()) throw new Error("Effects are unavailable: the configured permission integration cannot correlate refusal categories to tool calls.");
		return request;
	}
	function refuse(ctx: ExtensionContext, request: Request, reason: string) {
		if (!close(request.authority, "blocked", reason)) return;
		request.failed = true;
		trace(ctx, "request_blocked", { request: request.id, task: request.taskId, reason });
		if (serving !== request || stale(request)) return;
		blocked = reason;
		pi.appendEntry(ENTRY, persisted());
		cancelQuestion();
		cancelReview();
		if (pairing()) report = { request, task: request.taskId, status: "blocked", summary: reason, review: true };
		ctx.ui.notify(`Work blocked: ${reason} Only local inspection remains. Use Options > Start work with a fresh scope.`, "warning");
		syncTools();
	}
	function safety<T>(ctx: ExtensionContext, request: Request, check: () => T): T {
		try { return check(); } catch (error) { refuse(ctx, request, (error as Error).message); throw error; }
	}
	// The profile lives with the spec, not the session, so a task picked up in a new session needs no choosing again.
	const snapshot = () => ({ pair: pair(), activity, spec, selection });
	const persisted = () => ({ ...snapshot(), ...(loose && { loose }), ...(blocked && { blocked }) });
	const savedProfile = (ctx: ExtensionContext) => { try { return spec ? loadSpec(ctx.cwd).state.profile : undefined; } catch { return undefined; } };
	const reviewScope = (request: Request) => request.plan && request.taskId
		? JSON.stringify([request.plan.file, request.plan.text, request.taskId]) : undefined;
	const evidence = (request: Request): ReviewSlice[] => [
		...(deferred && deferred.scope === reviewScope(request) ? deferred.slices : []),
		...(request.slice ? [{ request: request.id, slice: request.slice, partial: !!request.paused || stale(request) }] : []),
	];

	/** Saved profile settings, not a work/completion count or a grant for the active request. */
	const arrangement = () => {
		const { driver, assistance, checkpoint } = preferred();
		return [`Driver: ${driver === "human" ? "user" : "model"}`, `Pause: ${checkpoint === "each_step" ? "after each small change" : "after requested work"}`,
			...(driver === "human" ? [`Assistance: ${assistance}`] : []), `Learning: ${learns(preferred()) ? "on" : "off"}`].join(" · ");
	};
	// Presentation needs Pair on (including Home), not an active task or edit grant.
	const showing = () => pair() || whenOff;
	const showable = () => showing() && Object.values(NEEDS).some((capability) => capabilities.has(capability));
	const specPath = (name = spec) => join(SPECS, `${name}.md`).split(sep).join("/");
	const specFile = (cwd: string, name = spec) => name ? join(cwd, specPath(name)) : undefined;
	const specPaths = (name: string) => [specPath(name), stateFile(specPath(name))];
	// Messages are badged Spec while a spec is being written, so the transcript says which activity spoke.
	const say = (content: string, triggerTurn = false, details: Record<string, unknown> = {}, display = true) => {
		if (triggerTurn && specMode() && details.request === undefined && sessionContext) {
			const request = newRequest(sessionContext, content);
			pending.push(request);
			details = { ...details, request: request.id };
		}
		pi.sendMessage({ customType: ENTRY, content, display, details: { badge: specMode() ? "Spec" : learns(preferred()) ? "Learn" : "Pair", ...details } }, { triggerTurn });
	};
	function trace(ctx: ExtensionContext, event: string, data: Record<string, unknown> = {}) {
		const session = ctx.sessionManager.getSessionId();
		const entry = { event, session, spec, selection, ...data };
		pi.appendEntry("pi-pair-trace", entry);
		// A line per step, so a flow that went wrong can be read back without the session file.
		try {
			mkdirSync(join(ctx.cwd, LOGS), { recursive: true });
			const { event: _event, ...rest } = entry;
			const record = { ...rest, transcript: ctx.sessionManager.getSessionFile() ?? null };
			appendFileSync(join(ctx.cwd, LOGS, `${encodeURIComponent(session)}.log`),
				`${new Date().toISOString()} ${event.padEnd(14)} ${JSON.stringify(record)}\n`, { mode: 0o600 });
		} catch { /* Tracing never blocks the workflow. */ }
	}
	function loadSpec(cwd: string, name = spec) {
		if (!name) throw new Error("No active spec.");
		const file = join(cwd, SPECS, `${name}.md`);
		return { file, ...loadFile(file) };
	}

	const terminalUI = (ctx: ExtensionContext) => ctx.mode === "tui" && typeof ctx.ui.custom === "function";
	function terminalPanel(ctx: ExtensionContext) {
		if (ctx.mode !== "tui") return;
		if (!terminalUI(ctx)) {
			ctx.ui.setWidget?.("pi-pair", pair() && !optionsOpen ? ["Ctrl+Alt+O Options"] : undefined, { placement: "belowEditor" });
			return;
		}
		ctx.ui.setWidget?.("pi-pair", !pair() ? undefined : (_tui, theme) => ({
			invalidate() {},
			render(width) { return terminalStatus ? contextRows(terminalStatus, width, !optionsOpen).map((line) => theme.fg("muted", line)) : []; },
		}), { placement: "belowEditor" });
	}
	function openOptions() {
		if (!optionsOpen) setTimeout(() => pi.sendUserMessage("/pair --control menu", { expandPromptTemplates: true, deliverAs: "followUp" }), 0);
	}

	function show(ctx: ExtensionContext): void {
		let where = specMode() ? `Spec: ${spec}` : pairing() ? "Pairing" : "Pair";
		let approve: string | undefined;
		let tasks = false;
		ready = false;
		if (workingMode() && spec) {
			try {
				const { view } = loadSpec(ctx.cwd);
				ready = view.ready;
				// A hand edit can revoke approval, but approval alone never starts an activity.
				if (pairing() && !ready) return setPair("spec", spec, ctx, selection);
				tasks = view.total > 0;
				const task = view.tasks.find((item) => item.id === selection);
				// Only the control whose requirement is met is offered.
				approve = ready ? undefined : task?.finalised && !task.agreed ? "/pair --control approve Approve task"
					: view.approvable ? `/pair --control approve ${view.completed === view.total ? "Approve spec" : APPROVE_SPEC}` : undefined;
				// Where the developer is, and nothing else: the task under review, or the next one to do.
				const current = nextTask(view);
				const progress = current ? `Task: ${current.id} (${view.tasks.indexOf(current) + 1} of ${view.total})`
					: view.total ? "Tasks: all marked done" : "Tasks: none";
				where = pairing() ? `Pairing: ${spec} · ${progress}` : `Spec: ${spec}`;
			} catch {
				if (pairing()) return setPair("spec", spec, ctx, selection); // An unreadable plan must fail closed, as before.
				where += " · needs attention";
			}
		}
		// Ordinary Pair says who drives and how much help; Spec only plans.
		if (pairing()) where += `${waiting === "review" ? " · Ready for user review" : ""} · ${arrangement()}`;
		if (workingMode() && blocked) where += " · Work blocked: Start work to choose fresh scope";
		if (ctx.mode === "tui") terminalStatus = pair() ? where : undefined;
		ctx.ui.setStatus("pair", pair() && !terminalUI(ctx) && !(ctx.mode === "tui" && menus) ? where : undefined);
		// RPC retains availability data; each frontend decides how to present it.
		if (ctx.mode === "tui") terminalPanel(ctx);
		else ctx.ui.setWidget?.("pi-pair", !pair() ? undefined : [["/pair --control menu Options", ...(approve ? [approve] : []), ...(tasks ? ["/pair --control tasks Tasks"] : []), ...(!specMode() ? ["/pair --control profile Profile"] : []), ...(response && responseEligible() ? ["/pair --control respond Respond"] : []), "/pair --control exit Exit Pair"].join(" · ")]);
	}

	function setPair(mode: Activity | undefined, name: string | undefined, ctx: ExtensionContext, task?: string) {
		if (serving) close(serving.authority, "ended", "Pair activity changed.");
		cancelQueued(ctx, "Pair changed");
		cancelQuestion();
		cancelReview();
		if (mode !== activity || name !== spec) deferred = undefined;
		revision++;
		menuPages.close();
		selection = task;
		intent = undefined;
		specTurnRevision = undefined;
		next = undefined;
		report = undefined;
		requested = undefined;
		waiting = undefined;
		clearResponse();
		activity = mode;
		spec = mode === "home" ? undefined : name;
		profile = mode === "home" ? undefined : spec ? savedProfile(ctx) : loose;
		pi.appendEntry(ENTRY, persisted());
		show(ctx);
		syncTools();
	}

	/** Which extension, or Pi itself, provides a tool now: a name proves nothing, since any extension can take one over. */
	const origin = (name: string) => pi.getAllTools().find((tool) => tool.name === name)?.sourceInfo;
	/** Unknown effect integrations stay unavailable. Tool names and read-only annotations are not enforcement. */
	const localRead = (name: string) => (READ_TOOLS.includes(name) && origin(name)?.source === "builtin")
		|| (name === READ_SPEC && !!spec && origin(name)?.path === origin(ASK)?.path);
	// This independent capability gate also covers reactivated, nested and misleadingly read-only tools.
	const supportedTool = (name: string) => localRead(name) || (PAIR_TOOLS.includes(name)
		&& !!origin(ASK)?.path && origin(name)?.path === origin(ASK)?.path);
	const permitted = (name: string) => localRead(name) || (!unsupportedPermissions() && liveRequest(serving) && (
		name === ASK || (name === PROFILE && pairing()) || (name === REPORT && pairing() && !serving.guide)
		|| (SOURCE_TOOLS.includes(name) && !!grant() && origin(name)?.path === origin(ASK)?.path)));

	function syncTools() {
		const active = pi.getActiveTools();
		// Keep research tools activated by web_enable mid-session, without activating any disabled web capability ourselves.
		const own = [...new Set([...(loadout ?? active.filter((name) => ![SHOW_CODE, ASK, PROFILE, REPORT, READ_SPEC, WRITE].includes(name))),
			...active.filter((name) => WEB_TOOLS.includes(name))])];
		// Only a working activity narrows tools, plus any old Pair request still being served after Stop.
		const narrowed = workingMode() || !!serving;
		loadout = narrowed ? own : undefined;
		if (finalising() && (!serving || liveRequest(serving))) { pi.setActiveTools(unsupportedPermissions() ? [READ_SPEC] : [READ_SPEC, WRITE]); return; }
		if (narrowed && serving && !liveRequest(serving)) {
			pi.setActiveTools([...READ_TOOLS, ...(spec ? [READ_SPEC] : [])].filter(localRead));
			return;
		}
		// Pi snapshots tools before message_start; expose model-driver tools now, but keep execution gated by grant().
		const tools = !narrowed ? [...own] : specMode() ? [...new Set([...own.filter(localRead), ...READ_TOOLS])].filter(localRead)
			: [...new Set([...own, ...READ_TOOLS, ...SOURCE_TOOLS])].filter((name) => SOURCE_TOOLS.includes(name)
				? !unsupportedPermissions() && pairing() && !serving?.guide && effective().driver === "model" && preferred().driver === "model" && origin(name)?.path === origin(ASK)?.path
				: permitted(name));
		if (showable() && !unsupportedPermissions()) tools.push(SHOW_CODE);
		if (workingMode() && !unsupportedPermissions()) tools.push(ASK);
		if (pairing() && !unsupportedPermissions()) tools.push(PROFILE);
		// Hand-back controls presentation; it never completes a task or extends a request's grant.
		if (pairing() && !unsupportedPermissions()) tools.push(REPORT);
		if (specMode() && !unsupportedPermissions()) tools.push(WRITE);
		if (workingMode() && spec) tools.push(READ_SPEC);
		pi.setActiveTools(narrowed ? tools.filter(supportedTool) : tools);
	}

	async function openSpec(ctx: ExtensionContext, name: string) {
		const before = revision;
		const connected = await adapter;
		if (before !== revision) return;
		renderSpec(specFile(ctx.cwd, name)!, loadSpec(ctx.cwd, name).state);
		if (!connected?.capabilities.has("open")) return ctx.ui.notify(`Spec file: ${specPath(name)}`, "info");
		try { await openEditor(connected.send, specPath(name), connected.signal); }
		catch (error) { ctx.ui.notify(`Could not open spec: ${(error as Error).message}`, "warning"); }
	}

	function resetAdapter() {
		cancelReview();
		adapterAbort?.abort();
		adapterAbort = undefined;
		adapter = Promise.resolve(undefined);
		capabilities = new Set();
		whenOff = false;
		syncTools();
	}

	async function requireAdapter(capability: "show" | "present" | "clear" | "buffer_state") {
		const pending = adapter;
		const connected = await pending;
		if (pending !== adapter || !connected || connected.signal.aborted || !connected.capabilities.has(capability)) {
			throw new Error(`The editor connection does not support ${capability}. Update or reconnect the editor integration.`);
		}
		return connected;
	}

	/** Whether the editor holds unsaved changes to PATHS. Throws when an editor is expected but cannot say: a timeout, a malformed
	 * reply, no connection or no buffer_state. With no editor configured, the saved files are all there is. */
	async function unsaved(ctx: ExtensionContext, paths: string[]) {
		const connected = await adapter;
		if (!connected) {
			if (editorExpected) throw new Error("The editor connection is unavailable, so unsaved file changes cannot be checked. Reconnect the editor before retrying.");
			return false;
		}
		if (!connected.capabilities.has("buffer_state")) throw new Error("The connected editor cannot report unsaved file changes. Update or reconnect the editor integration before retrying.");
		const names = [...new Set(paths.map((path) => path.split(sep).join("/")))];
		return (await bufferState(connected.send, names, connected.signal)).some((buffer) => buffer.modified);
	}

	/** The developer's own edits win: nothing is written while a file is modified in the editor, or when that cannot be checked. */
	async function requireSaved(ctx: ExtensionContext, paths = [specPath(), stateFile(specPath())], what = "The spec") {
		let modified: boolean;
		try { modified = await unsaved(ctx, paths); } catch (error) { throw new Error(`${(error as Error).message} This operation did not save changes.`); }
		if (modified) throw new Error(`${what} has unsaved changes in the editor. The user must save them before retrying. This operation did not save changes.`);
	}

	const currentContract = (ctx: ExtensionContext): Contract | undefined => {
		if (!specMode()) return undefined;
		try {
			const contract = contractFor(loadSpec(ctx.cwd), selection, intent);
			return contract;
		} catch { return undefined; }
	};
	const hidden = (ctx: ExtensionContext) => {
		const contract = currentContract(ctx);
		return { customType: CONTRACT, content: contract ? guidance(contract) : STOP, display: false as const };
	};

	// Pair's own prompts and instructions: a solid accent badge, so they read as Pair speaking, not the model.
	pi.registerMessageRenderer(ENTRY, (message, _options, theme) => {
		const box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
		const badge = (message as { details?: { badge?: string } }).details?.badge ?? "Pair";
		box.addChild(new Text(theme.fg("accent", `\x1b[7m ${badge} \x1b[27m`), 0, 0));
		box.addChild(new Spacer(1));
		box.addChild(new Text(theme.fg("customMessageText", messageText(message)), 0, 0));
		return box;
	});

	const clearAnnotations = registerShow(pi, (_ctx, id) => {
		if (!showing() || finalising() || unsupportedPermissions()) return false;
		const request = id ? callRequest(id) : undefined;
		if (!workingMode() && !serving && !request) return true;
		return liveRequest(request) ? request.authority.controller.signal : false;
	}, requireAdapter, () => adapter);

	/** Pi's own edit and write, under the same names and schemas, so no unguarded copy stays reachable. Outside Pair they are
	 * Pi's tools unchanged; in Pair they run Pi's code with file operations bound to the request the call was made in. */
	for (const [name, define] of [["edit", createEditToolDefinition], ["write", createWriteToolDefinition]] as const) {
		const build = define as (cwd: string, options?: { operations?: ReturnType<typeof guardedOps> }) => ToolDefinition<any, any, any>;
		pi.registerTool({
			...build(process.cwd()),
			async execute(id, params, signal, update, ctx) {
				const owned = callRequest(id);
				const request = !workingMode() && !serving && !owned ? undefined : requireEffect(id);
				const tool = !request ? build(ctx.cwd) : build(ctx.cwd, { operations: guardedOps(ctx, request, name, (params as { path: string }).path, signal) });
				return tool.execute(id, params, signal, update, ctx);
			},
		});
	}

	/** One Pair tool call's file operations. Pi runs them inside its queue for the file, after any approval; each write checks
	 * the slice, the file and the editor, then checks the slice and the disk again with nothing awaited before writing. */
	function guardedOps(ctx: ExtensionContext, request: Request | undefined, tool: "edit" | "write", path: string, signal?: AbortSignal) {
		const live = () => {
			if (signal?.aborted) throw new Error("Operation aborted");
			if (unsupportedPermissions()) throw new Error("The configured permission integration cannot correlate refusal categories; this effect path is unavailable.");
			if (!request || grant() !== request) throw new Error(`${refusal(tool, request)} This edit was not saved.`);
			return request.slice ??= openSlice(ctx.cwd, []);
		};
		// Capture the baseline after permission approval, before Pi reads or creates the file.
		safety(ctx, request!, () => openSlice(ctx.cwd, [path], live()));
		return {
			readFile: (path: string) => readFile(path),
			access: (path: string) => access(path, constants.R_OK | constants.W_OK),
			mkdir: async (dir: string) => {
				safety(ctx, request!, () => {
					if (!targetParent(live(), dir)) throw new Error(`${relative(ctx.cwd, dir)} is not the target file's parent. This edit was not saved; check the file path.`);
				}); // Directory creation waits for the final write checks, too.
			},
			writeFile: async (path: string, content: string) => {
				const first = safety(ctx, request!, () => checkWrite(live(), path));
				const root = realpathSync.native(ctx.cwd);
				const name = relative(root, first);
				// The editor checks unsaved buffers by path: project-relative inside, absolute for a target outside the project.
				const check = within(root, first) ? [...new Set([name, live().targets.get(first)!])] : [first];
				try { await requireSaved(ctx, check, name); }
				catch (error) { refuse(ctx, request!, (error as Error).message); throw error; }
				const slice = live(); // Revoked, paused or cancelled while the editor answered.
				safety(ctx, request!, () => {
					const target = checkWrite(slice, path); // Nothing is awaited from here to the effects.
					if (tool === "write") mkdirSync(resolve(target, ".."), { recursive: true });
					writeFileSync(target, content, "utf-8");
					recordWrite(slice, target, content);
				});
			},
		};
	}

	/** Why Pair refuses a tool for this request. */
	const refusal = (name: string, request?: Request) =>
		request && stale(request) ? "The task, session or Pair activity changed after this work started. The user must send a fresh request before the model can continue."
		: request && !active(request.authority) ? `This request is ${request.authority.phase}. Only local read-only inspection remains. Use Options > Start work with a fresh scope.`
		: unsupportedPermissions() && !localRead(name) ? "Effects are unavailable: the configured permission integration cannot correlate refusals to tool calls."
		: request?.paused ? `Changes are paused: ${request.paused}`
		: SOURCE_TOOLS.includes(name) && request?.guide ? "This response is guidance only; the model cannot edit files. The user must explicitly request implementation."
		: SOURCE_TOOLS.includes(name) && grant() ? `${name} is provided by another extension here, so Pair cannot check its writes; it is not used while pairing.`
		: SOURCE_TOOLS.includes(name) && effective().driver === "human"
			? "The user drives: suggest the change for the user to make, or propose Model driving with pair_profile."
		: SOURCE_TOOLS.includes(name) ? "The model can edit only while working on an active user request with Model driving."
		: name === "bash" ? CHECKS_UNAVAILABLE
		: WEB_TOOLS.includes(name) ? `${name} is unavailable in Pair: no supported request-bound execution and refusal integration is configured.`
		: READ_TOOLS.includes(name) ? `${name} is provided by an extension here, not by Pi, so Pair does not let the model use it while pairing.`
		: `${name} is not available while pairing. Use the available tools or ask the user instead.`;

	pi.registerTool({
		name: ASK,
		label: QUESTION_TITLE,
		description: "Open an explicit Pair question for real user decisions or authorization, not questions hidden in a reply. Ask 1–5 short questions with tab labels and 2–5 distinct options, the model's recommendation first; the user can also type an answer or skip. " +
			"Wait for essential answers. On skip/cancel, explain the blocked action and wait for fresh instructions; do not reopen it. Never ask what inspecting code can answer or re-ask settled decisions. " +
			"Answers do not expand work scope, grant tool permissions or change the testing style. Spec's written questions and Learn's response chooser are code-owned; do not duplicate them here.",
		parameters: askParameters,
		executionMode: "sequential",
		async execute(_id, params, signal, _update, ctx): Promise<{ content: { type: "text"; text: string }[]; details: { answers: Answers } }> {
			if (!workingMode()) throw new Error("No Pair activity has started.");
			if (finalising()) throw new Error(COMPILING);
			const request = requireEffect(_id);
			if (!ctx.hasUI) throw new Error("No interactive Pair question UI is available. Ask one clearly labelled Pair question in text and wait for the user's reply; do not claim a dialog or banner appeared.");
			if (question) throw new Error("A Pair question is already open. Wait for its answer.");
			const { questions } = params;
			const decision = `information:${JSON.stringify(questions)}`;
			beginDecision(request.authority, decision);
			const before = revision, count = requests, session = ctx.sessionManager.getSessionId(), version = versionOf(ctx, spec);
			const controller = new AbortController();
			question = controller;
			const cancelled = AbortSignal.any([controller.signal, request.authority.controller.signal, ...(signal ? [signal] : [])]);
			const live = () => {
				try { return !cancelled.aborted && workingMode() && revision === before && requests === count && serving === request
					&& ctx.sessionManager.getSessionId() === session && liveRequest(request)
					&& version === versionOf(ctx, spec); }
				catch { return false; } // An unreadable/replaced plan cannot own an answer.
			};
			try {
				const answers = await askDeveloper(ctx, questions, cancelled, QUESTION_TITLE, live);
				if (!live()) throw new Error("Question no longer active");
				decide(request.authority, decision, answers.every(Boolean));
				return { content: [{ type: "text", text: answerText(questions, answers) }], details: { answers } };
			} catch (error) {
				if (!live()) throw new Error("The Pair question was cancelled or its request, session, task or profile changed. No answer was accepted; wait for fresh user instructions.");
				throw error;
			} finally { if (question === controller) question = undefined; }
		},
	});

	const said = (text: string) => ({ content: [{ type: "text" as const, text }], details: {} });

	pi.registerTool({
		name: PROFILE,
		label: "Propose profile",
		description: "Propose a change to the user's Pair profile (mode: learn, coach or delegate; help level; model pauses), with one line on why. "
			+ "Only the user's Submit changes the profile. Switching from Delegate stops model edits immediately; other settings apply to the next user message or task start. "
			+ "The testing style is the user's alone.",
		parameters: profileParameters,
		executionMode: "sequential",
		async execute(_id, params, signal, _update, ctx) {
			if (!pairing()) throw new Error("There is no Pair profile to change here.");
			const request = requireEffect(_id);
			signal = AbortSignal.any([request.authority.controller.signal, ...(signal ? [signal] : [])]);
			if (!ctx.hasUI) throw new Error("No dialogs available; ask in chat instead.");
			const { reason, ...fields } = params;
			const current = preferred();
			const proposed = Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== undefined && value !== (key === "mode" ? modeOf(current) : current[key as "assistance" | "checkpoint"])));
			if (!Object.keys(proposed).length) return said(`The profile is already ${describe(current)}.`);
			trace(ctx, "profile_proposed", { ...proposed, reason });
			const chosen = await chooseProfile(ctx, { proposed, reason, signal, tool: true, owner: request });
			return said(chosen ? `The user set the profile: ${describe(chosen)}. ${profileTiming()}`
				: `The user kept the profile: ${describe(preferred())}. Continue within those settings.`);
		},
	});

	pi.registerTool({
		name: REPORT,
		label: "Report work status",
		description: "Report the current task as implemented with actual check results and gaps, or blocked; not at every interim pause. Without a spec, report the current user request. "
			+ "Requests that only answer questions or present/annotate existing code are not reportable work; finish those without reporting. "
			+ "Pausing, presenting changes for user review and the user marking a task complete are separate. Call once, then stop; this never marks a task done.",
		parameters: Type.Object({
			task: Type.Optional(Type.String({ minLength: 1, description: "The current task id; omit only when pairing without a spec." })),
			status: Type.Union([Type.Literal("implemented"), Type.Literal("blocked")], { description: "implemented when the requested work is implemented and actual check results and gaps are reported under the testing style; blocked when the model cannot finish it." }),
			summary: Type.String({ minLength: 1, maxLength: 1000, description: "A short note on changes, actual checks and material verification gaps. If blocked, include the cause and next safe user action." }),
			review: Type.Optional(Type.Boolean({ description: "False only when all returned work is trivial prose/documentation and the user did not request a full presentation of changes; default true for consequential work. Presentation only, never permission or the testing style." })),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(_id, params, _signal, _update, ctx) {
			if (!pairing()) throw new Error("There is no task to report on here.");
			const request = requireEffect(_id);
			if (request.guide) throw new Error("Guidance cannot report implementation or change task completion.");
			const task = request.taskId;
			if (params.task !== task) throw new Error(`This request is implementing ${task ? `task ${task}` : "no task"}, not ${params.task}.`);
			if (spec) {
				if (!task) throw new Error("This request has no task to report on.");
				const { view } = loadSpec(ctx.cwd);
				if (!view.ready) throw new Error("The spec is no longer approved; nothing to report.");
				const current = view.tasks.find((item) => item.id === task);
				if (!current) throw new Error(`The spec has no task ${task}.`);
				if (current.completed) throw new Error(`Task ${task} is already done; nothing to report.`);
			}
			report = { request, task, status: params.status, summary: params.summary, review: params.review ?? true };
			close(request.authority, "handed-back", "Work was reported to the user.");
			cancelQuestion();
			syncTools();
			if (task) next = "progress";
			trace(ctx, "reported", { request: request.id, task, status: params.status, summary: params.summary });
			return said(params.status === "implemented"
				? "Work status recorded. The model must stop here. The user reviews the changes and marks the task complete; this report does neither."
				: "Work recorded as blocked. The model must stop and explain the required user action.");
		},
	});

	pi.registerTool({
		name: READ_SPEC,
		label: "Read task",
		description: "Read one task's complete saved content when its summary is not enough to assess an impact or dependency. Does not change focus or authorize edits.",
		parameters: Type.Object({ id: Type.String({ pattern: "^[0-9]+$" }) }, { additionalProperties: false }),
		annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		async execute(_id, params, signal, _update, ctx) {
			signal?.throwIfAborted();
			if (!workingMode() || !spec) throw new Error("An active spec is required.");
			if (finalising() && !currentContract(ctx)?.tools.includes(READ_SPEC)) throw new Error("Result already saved; wait for user review or answers.");
			const snapshot = loadSpec(ctx.cwd);
			const task = findTask(snapshot.parsed, params.id);
			if (!task) throw new Error(`No task ${params.id} in this spec.`);
			return { content: [{ type: "text" as const, text: snapshot.text.split("\n").slice(task.start, task.end).join("\n").trim() }], details: { task: task.id } };
		},
	});

	pi.registerTool({
		name: WRITE,
		label: "Write spec",
		description: "Save task titles, the goal, Summary, Questions or a compact Task brief. First creation of the brief needs Prepare task brief; existing briefs can be patched. With open questions, only the outline/decisions are saved, never a speculative brief. Code validates order suggestions; only the user approves tasks/specs, and related-task writes require permission.",
		parameters: writeParameters,
		executionMode: "sequential",
		async execute(_id, params, signal, _update, ctx) {
			if (!pair() || !spec) throw new Error("An active spec is required.");
			const request = requireEffect(_id);
			params = structuredClone(params); // The confirmation and the eventual save use the same proposal.
			signal = AbortSignal.any([request.authority.controller.signal, ...(signal ? [signal] : [])]);
			const name = spec, generation = revision;
			const contract = request.planning?.contract;
			if (!contract) throw new Error(`This update can change ${scopeText(contract)}. This operation did not save changes.`);
			if (!contract.tools.includes(WRITE)) throw new Error("Result already saved; wait for user review or answers.");
			const expected = request.planning!.revision;
			const finalise = contract.phase === "finalise" ? contract.task ?? undefined : undefined;
			const finishing = contract.phase === "finalise" || contract.phase === "order";
			validateWrite(loadSpec(ctx.cwd), params, finalise, contract.phase === "order");
			const wider = !allowsWrite(contract, params as Record<string, unknown>);
			const decision = wider ? await allowWider(ctx, request, contract, params, signal) : undefined;
			signal?.throwIfAborted();
			const file = specFile(ctx.cwd, name)!;
			let summary = "";
			try {
				await withFileMutationQueue(file, async () => {
					try { await requireSaved(ctx, specPaths(name)); }
					catch (error) { refuse(ctx, request, (error as Error).message); throw error; }
					signal?.throwIfAborted();
					requireEffect(_id);
					if (revision !== generation || spec !== name || !specMode()) throw new Error("The task or Pair activity changed while checking the spec. This update was not saved; the user must choose the work again.");
					const before = loadFile(file);
					safety(ctx, request, () => {
						if (before.state.revision !== expected) throw new Error("The spec changed since this request began. This update was not saved; choose the work again.");
					});
					const prepared = apply(before, params, finalise, contract.phase === "order");
					if (decision) consume(request.authority, decision);
					safety(ctx, request, () => save(file, before, prepared));
					specTurnRevision = request.planning!.revision = loadFile(file).state.revision;
					summary = prepared.summary;
				});
			} catch (error) {
				// A refused write is the model about to loop: the reason belongs in the log, not only in its context.
				trace(ctx, "write_refused", { phase: contract.phase, params, error: (error as Error).message });
				throw error;
			}
			if (generation !== revision) return { content: [{ type: "text" as const, text: `Saved ${summary} before Pair changed.` }], details: { summary } };
			trace(ctx, "wrote", { params, summary });
			const written = loadSpec(ctx.cwd);
			show(ctx);
			const task = selection ? written.view.tasks.find((item) => item.id === selection) : undefined;
			// Explicit menu requests keep their origin; ordinary drafting returns to the resulting list or task.
			if (!next && (!selection || task?.outlined)) next = { area: "spec", name, task: selection };
			if (finishing) { close(request.authority, "handed-back", "The result was saved for user review."); syncTools(); }
			return { content: [{ type: "text" as const, text: `Saved ${summary}.` }], details: { summary }, terminate: finishing };
		},
	});

	/** Q2: a write outside the turn's scope asks the developer first, one key, one write. Declined, cancelled or late, it is refused. */
	async function allowWider(ctx: ExtensionContext, request: Request, contract: Contract, params: { kind: string; id?: string; names?: string[]; sections?: unknown }, signal?: AbortSignal) {
		const before = revision;
		// A decline closes this target for the request, even if the model rephrases its proposed text.
		const action = `spec:${params.kind}:${params.id ?? ""}`;
		beginDecision(request.authority, action);
		const name = params.id ? findTask(loadSpec(ctx.cwd).parsed, params.id)?.name : undefined;
		const what = params.kind === "task" ? `task ${params.id}${name ? `: ${name}` : ""}`
			: params.kind === "order" ? "the task order" : `the goal or task list${params.names?.length ? `, adding ${params.names.join(", ")}` : ""}`;
		const choice = ctx.hasUI ? await ctx.ui.select(`Pair › Spec › ${spec} › Allow write\nThe model wants to update ${what}. The current request covers ${scopeText(contract)}.\n${JSON.stringify(params.sections ?? params, null, 2)}`, [ALLOW_WRITE, BACK], { signal }) : undefined;
		if (revision !== before || !liveRequest(request)) throw new Error("This write decision is no longer active.");
		decide(request.authority, action, choice === ALLOW_WRITE);
		if (choice === ALLOW_WRITE) { trace(ctx, "write_allowed", { scope: contract.write, params }); return action; }
		trace(ctx, "write_declined", { scope: contract.write, params });
		throw new Error(`The user did not allow updating ${what}. The current request covers ${scopeText(contract)}; this update was not saved.`);
	}

	const scopeText = (contract?: Contract) =>
		!contract ? "nothing" : contract.write === "order" ? "task order only" : contract.write === "task" ? `task ${contract.task} only` : contract.write === "tasks" ? "the goal and new tasks" : "any task";

	const openQuestions = (ctx: ExtensionContext, name: string, id: string) =>
		findTask(loadSpec(ctx.cwd, name).parsed, id)?.questions.filter((item) => !item.checked) ?? [];

	/** A task's standing, as the list and its own dialog both put it. */
	const label = (task: TaskStatus) => `${task.outlined ? stageLabel(task.agreed ? task.stage : task.finalised ? "finalised" : "draft") : "empty"}`
		+ (task.openQuestions ? ` · ${task.openQuestions} open question${task.openQuestions === 1 ? "" : "s"}` : "")
		+ (task.openEdges ? ` · ${task.openEdges} open edge case${task.openEdges === 1 ? "" : "s"}` : "");

	/** Questions go to the editor's tabbed dialog when it has one, else Pi's own tabs, else one dialog at a time. */
	async function askDeveloper(ctx: ExtensionContext, questions: Question[], signal?: AbortSignal, title?: string, owned?: () => boolean): Promise<Answers> {
		const live = () => !signal?.aborted && (!owned || owned());
		const blank = questions.map(() => null);
		if (!live()) return blank;
		const editor = ctx.mode === "rpc" ? await adapter : undefined;
		if (!live()) return blank;
		const answers = editor?.capabilities.has("ask")
			? await askEditor(editor.send, questions, signal ? AbortSignal.any([signal, editor.signal]) : editor.signal, title)
			: terminalUI(ctx) ? await askTabs(ctx.ui, questions, signal, title, owned ? { ctx, pages: menuPages, live: owned, openOptions } : undefined)
			: await askEach(ctx.ui, questions, signal, title);
		return live() ? answers : blank;
	}

	const liveMenu = (nav: Navigation) => pair() && nav.revision === revision && (nav.page === undefined || nav.page === menuPages.generation)
		&& (nav.request === undefined || nav.request === requests);
	const navigation = (): Navigation => ({ revision, page: menuPages.generation });

	/** Errors stay at the action's menu; cancellation and stale replies close the whole invocation. */
	async function navigate(ctx: ExtensionContext, nav: Navigation, crumbs: string[], rows: () => MenuRow[], detail?: () => string) {
		let problem = "";
		menus++;
		if (ctx.mode === "tui") {
			ctx.ui.setStatus("pair", undefined);
			terminalPanel(ctx);
		}
		const offered = () => rows().map((row) => ({ ...row, action: async () => {
			problem = "";
			try { return await row.action?.(); }
			catch (error) {
				if (!liveMenu(nav)) return;
				problem = `Could not complete ${row.label}: ${(error as Error).message}`;
				trace(ctx, "menu_error", { menu: crumbs, action: row.label, error: (error as Error).message });
				ctx.ui.notify(problem, "error");
			}
		} }));
		try { return await menu(ctx, crumbs, offered, () => liveMenu(nav), () => [problem, detail?.()].filter(Boolean).join("\n\n"),
			pair() && crumbs[0] !== "Options" ? openOptions : undefined, menuPages); }
		finally {
			menus--;
			if (ctx.mode === "tui" && !menus) {
				ctx.ui.setStatus("pair", terminalUI(ctx) ? undefined : terminalStatus);
				terminalPanel(ctx);
			}
			offerResponse(ctx);
		}
	}

	const versionOf = (ctx: ExtensionContext, name?: string) =>
		JSON.stringify({ ...snapshot(), profile: preferred(), ...(name ? loadSpec(ctx.cwd, name) : {}) });
	function cancelQueued(ctx: ExtensionContext, reason: string) {
		if (!queued) return;
		ctx.ui.notify(`Cancelled queued ${queued.label}: ${reason}.`, "warning");
		queued = undefined;
		ctx.ui.setStatus("pair-pending", undefined);
	}
	/** One explicit action waits outside Pi's request queue; it never steers the active run. */
	async function afterWork(ctx: ExtensionContext, nav: Navigation, name: string | undefined, label: string,
		run: () => Promise<MenuAction>): Promise<MenuAction> {
		if (!liveMenu(nav)) return;
		if (!serving && ctx.isIdle()) return run();
		if (queued) throw new Error(`${queued.label} is already queued. Wait for it or Exit Pair to cancel it.`);
		nav.request = requests;
		queued = { revision, request: requests, session: ctx.sessionManager.getSessionId(), name,
			version: versionOf(ctx, name), label, run: () => {
				nav.page = menuPages.generation; // Queued intent survives browsing, not a changed request or spec.
				return run();
			} };
		ctx.ui.setStatus("pair-pending", `Queued: ${label} · after current work`);
		ctx.ui.notify(`${label} will run after the current work finishes.`, "info");
		return "closed";
	}
	async function dispatchQueued(ctx: ExtensionContext) {
		const action = queued;
		if (!action || !ctx.isIdle()) return;
		try {
			if (action.revision !== revision || action.request !== requests || action.session !== ctx.sessionManager.getSessionId()
				|| action.version !== versionOf(ctx, action.name)) {
				cancelQueued(ctx, "its task, spec, profile or session changed");
				return;
			}
			queued = undefined;
			ctx.ui.setStatus("pair-pending", undefined);
			await action.run();
		} catch (error) {
			queued = undefined;
			ctx.ui.setStatus("pair-pending", undefined);
			ctx.ui.notify(`Could not run queued ${action.label}: ${(error as Error).message}`, "error");
		}
	}

	function activate(ctx: ExtensionContext, nav: Navigation, mode: Activity, name?: string, task?: string) {
		if (!liveMenu(nav)) return;
		setPair(mode, name, ctx, task);
		nav.revision = revision;
	}

	function refreshMenu(ctx: ExtensionContext, nav: Navigation) {
		if (!liveMenu(nav)) return;
		show(ctx);
		nav.revision = revision;
	}

	/** Direct commands and settled turns enter a leaf through the same parents as the home menu. */
	async function homeMenu(ctx: ExtensionContext, nav = navigation(), initial?: Destination): Promise<MenuResult> {
		nav.page ??= menuPages.generation;
		ctx = pageContext(ctx, menuPages, () => liveMenu(nav), openOptions);
		if (initial) {
			const result = await sectionMenu(ctx, nav, initial.area === "pairing" ? "pairing" : "spec", initial);
			if (result !== "back") return result;
		}
		return navigate(ctx, nav, ["Pair"], () => [
			{ label: "Pair", action: () => sectionMenu(ctx, nav, "pairing") },
			{ label: "Specs", action: () => sectionMenu(ctx, nav, "spec") },
		]);
	}

	async function sectionMenu(ctx: ExtensionContext, nav: Navigation, area: "pairing" | "spec", initial?: Destination): Promise<MenuResult> {
		if (initial) {
			const result = await specList(ctx, nav, initial.area, initial);
			if (result !== "back") return result;
		}
		return navigate(ctx, nav, ["Pair", area === "pairing" ? workSection() : "Spec"], () => area === "pairing" ? [
			{ label: "With a spec", action: () => specList(ctx, nav, "pairing") },
			{ label: "Without a spec", action: () => afterWork(ctx, nav, undefined, `${workSection() === "Learn" ? "Learn" : "Pair"} without a spec`, async () => {
				if (!await startPairing(ctx, nav)) return;
				say(`${modeName(preferred())} mode; change it under Options › Profile. ${learns(preferred()) ? "What should the user learn?" : "What should Pair work on?"}`);
				return "closed";
			}) },
		] : [
			{ label: NEW_SPEC, action: () => newSpec(ctx, nav) },
			{ label: EDIT_SPEC, action: () => specList(ctx, nav, "spec") },
			{ label: COMPLETED_SPECS, action: () => specList(ctx, nav, "completed") },
		]);
	}

	const approved = (ctx: ExtensionContext, name: string) => {
		try { return loadSpec(ctx.cwd, name).view.ready; } catch { return false; }
	};

	async function specList(ctx: ExtensionContext, nav: Navigation, area: Destination["area"], initial?: Destination): Promise<MenuResult> {
		const open = async (name: string, target?: Destination) => area === "pairing" ? showProgress(ctx, nav, name, target)
			: area === "completed" ? completedMenu(ctx, nav, name) : specMenu(ctx, nav, name, target);
		if (initial?.name) {
			const result = await open(initial.name, initial);
			if (result !== "back") return result;
		}
		let notified = false;
		return navigate(ctx, nav, ["Pair", area === "pairing" ? workSection() : "Spec",
			area === "pairing" ? "With a spec" : area === "completed" ? COMPLETED_SPECS : EDIT_SPEC], () => {
			const items = listSpecs(join(ctx.cwd, SPECS)).filter((item) => area === "completed" ? item.done
				: !item.done && (area !== "pairing" || approved(ctx, item.name)));
			if (!items.length && !notified) {
				notified = true;
				ctx.ui.notify(area === "pairing" ? "No unfinished approved specs; use Spec to create or approve one."
					: area === "completed" ? "No archived specs." : "No open specs; use New spec.", "info");
			}
			return items.map((item) => ({ label: specRow(item) + (area === "spec" ? ` · ${approved(ctx, item.name) ? "approved" : "draft"}` : ""),
				action: async () => {
					if (area === "pairing" && !serving && ctx.isIdle() && !await startPairing(ctx, nav, item.name)) return;
					return open(item.name);
				} }));
		});
	}

	async function newSpec(ctx: ExtensionContext, nav: Navigation): Promise<MenuAction> {
		const name = (await ctx.ui.input(`Pair › Spec › New spec\nSaved as ${SPECS}/<name>.md`))?.trim();
		if (!liveMenu(nav) || !name) return;
		return afterWork(ctx, nav, undefined, `New spec ${name}`, async () => {
			const { id, created } = ensureSpec(ctx.cwd, name);
			if (created) {
				activate(ctx, nav, "spec", id);
				await openSpec(ctx, id);
				if (!liveMenu(nav)) return;
			}
			return specMenu(ctx, nav, id);
		});
	}

	async function specMenu(ctx: ExtensionContext, nav: Navigation, name: string, initial?: Destination): Promise<MenuResult> {
		if (initial?.start && loadSpec(ctx.cwd, name).state.orderChosen) {
			const result = await afterWork(ctx, nav, name, APPROVE_SPEC, () => approve(ctx, nav, name));
			if (result === "done" || result === "closed" || result === "back") return result;
		}
		if (initial?.task) {
			const result = await taskMenu(ctx, nav, name, initial.task);
			if (result !== "back") return result;
		}
		let problem = "";
		return navigate(ctx, nav, ["Pair", "Spec", name], () => {
			let loaded: ReturnType<typeof loadSpec> | undefined;
			try { loaded = loadSpec(ctx.cwd, name); problem = ""; }
			catch (error) { problem = (error as Error).message; }
			const rows: MenuRow[] = [];
			if (loaded) {
				const { view } = loaded;
				if (!view.total) rows.push({ label: "Set the goal…", action: () => setGoal(ctx, nav, name) });
				else rows.push(...view.tasks.map((task) => ({ label: `${task.id}. ${task.name} · ${label(task)}`,
					action: () => openTask(ctx, nav, name, task.id) })), { label: SEPARATOR });
				rows.push({ label: NEW_TASK, action: () => newTask(ctx, nav, name) });
				if (view.total) {
					rows.push({ label: MAKE_CHANGES, action: () => makeChanges(ctx, nav, name) });
					if (view.orderable && !view.ready) rows.push({ label: ORDER, action: () => afterWork(ctx, nav, name, ORDER, () => chooseOrder(ctx, nav, name)) });
					if (view.ready) {
						rows.push({ label: UNAPPROVE_SPEC, action: () => afterWork(ctx, nav, name, UNAPPROVE_SPEC, async () => {
							await beforeChange(ctx, nav, name);
						}) });
					} else if (view.approvable) rows.push({ label: view.completed === view.total ? "Approve spec" : APPROVE_SPEC, action: () => afterWork(ctx, nav, name, APPROVE_SPEC, () => approve(ctx, nav, name)) });
					rows.push({ label: MARK_SPEC_DONE, action: () => finishSpec(ctx, nav, name) });
				} else rows.push({ label: SEPARATOR });
			}
			rows.push({ label: DELETE_SPEC, action: () => deleteSpec(ctx, nav, name) },
				{ label: SHOW_SPEC, action: () => openSpec(ctx, name) });
			return rows;
		}, () => problem);
	}

	async function taskMenu(ctx: ExtensionContext, nav: Navigation, name: string, id: string): Promise<MenuResult> {
		return navigate(ctx, nav, ["Pair", "Spec", name, `Task ${id}`], () => {
			const task = loadSpec(ctx.cwd, name).view.tasks.find((item) => item.id === id);
			if (!task) throw new Error(`The spec has no task ${id}.`);
			const open = openQuestions(ctx, name, id).length;
			return [
				...(open ? [{ label: `Answer ${open} open question${open === 1 ? "" : "s"}`, action: () => afterWork(ctx, nav, name, `Answer task ${id}`, () => answerTask(ctx, nav, name, id)) }] : []),
				{ label: task.agreed ? "Reopen discussion…" : DISCUSS, action: () => makeChanges(ctx, nav, name, id) },
				...(task.outlined && !task.finalised && !open ? [{ label: PREPARE_BRIEF, action: () => afterWork(ctx, nav, name, `Prepare brief for task ${id}`, () => prepareBrief(ctx, nav, name, id)) }] : []),
				...(task.finalised && !task.agreed ? [{ label: APPROVE_TASK, action: () => afterWork(ctx, nav, name, `Approve task ${id}`, () => approve(ctx, nav, name, id)) }] : []),
			];
		}, () => {
			const { text, parsed, view } = loadSpec(ctx.cwd, name);
			const task = view.tasks.find((item) => item.id === id)!;
			const detail = findTask(parsed, id)!;
			return `${task.name} · ${label(task)}\n\n${summaryOf(detail)}`
				+ (ctx.mode === "rpc" || task.finalised ? `\n---\n${text.split("\n").slice(detail.start, detail.end).join("\n").trim()}`
					: detail.questions.map((q) => `\n${q.id}: ${q.text}${q.checked ? ` — ${q.fields.Answer ?? q.fields["Out of scope"]}` : ""}`).join(""));
		});
	}

	/** Answers are discussion input, never agreement. */
	async function answerTask(ctx: ExtensionContext, nav: Navigation, name: string, id: string): Promise<MenuAction> {
		const original = loadSpec(ctx.cwd, name);
		const open = findTask(original.parsed, id)!.questions.filter((item) => !item.checked).slice(0, 5);
		trace(ctx, "asking", { name, task: id, questions: open.map((item) => item.id) });
		const answers = await askDeveloper(ctx, open.map((item) => ({ label: item.id, question: item.text, options: optionsOf(item) })), undefined,
			ctx.mode === "tui" ? `Pair › Spec › ${name} › Task ${id}` : undefined, () => liveMenu(nav));
		if (!liveMenu(nav)) return;
		const given: Record<string, string> = {};
		open.forEach((item, i) => { const answer = answers[i]; if (answer) given[item.id] = answer.answer; });
		trace(ctx, "answers_received", { name, task: id, answers: given });
		if (!Object.keys(given).length) return;
		const file = specFile(ctx.cwd, name)!;
		await withFileMutationQueue(file, async () => {
			await requireSaved(ctx, specPaths(name));
			if (!liveMenu(nav)) return;
			const snapshot = loadFile(file);
			const task = findTask(snapshot.parsed, id);
			if (!task) throw new Error(`The spec has no task ${id}.`);
			if (snapshot.state.revision !== original.state.revision) throw new Error("The task changed while answering. The answers were not saved; reopen the discussion.");
			save(file, snapshot, apply(snapshot, { kind: "task", id, sections: { Questions: answeredQuestions(task, given) } }));
		});
		if (!liveMenu(nav)) return;
		trace(ctx, "answered", { name, task: id, answers: given });
		refreshMenu(ctx, nav);
	}

	/** A change to the plan from the Spec menu, one task's summary or the Pairing tasks menu. From a list the request is whole-spec,
	 * whatever task was picked for implementation earlier; from Pairing, beforeChange withdraws approval and moves to Spec in place:
	 * same session and spec, implementation grants gone, Spec tools on, before the words reach the model. */
	async function makeChanges(ctx: ExtensionContext, nav: Navigation, name: string, id?: string, from: "spec" | "pairing" = "spec"): Promise<MenuAction> {
		const version = versionOf(ctx, name);
		const crumbs = from === "pairing" ? `Pair › ${workSection()} › ${name} tasks` : `Pair › Spec › ${name}${id ? ` › Task ${id}` : ""}`;
		const text = await ctx.ui.input(`${crumbs} › ${id ? "Discuss task" : "Make changes"}`, id ? "What would you like to discuss or change?" : "What should change in the plan?");
		if (!liveMenu(nav) || !text?.trim()) return;
		if (version !== versionOf(ctx, name)) throw new Error("The plan changed while entering the request; choose it again.");
		return afterWork(ctx, nav, name, `Change plan ${name}${id ? ` task ${id}` : ""}`, async () => {
			if (!await beforeChange(ctx, nav, name, id)) return;
			intent = { scope: id ? "task" : "any" };
			next = { area: "spec", name, task: id };
			requested = text;
			trace(ctx, "requested", { text });
			pi.sendUserMessage(text);
			return "done";
		});
	}

	async function prepareBrief(ctx: ExtensionContext, nav: Navigation, name: string, id: string): Promise<MenuAction> {
		const task = loadSpec(ctx.cwd, name).view.tasks.find((task) => task.id === id);
		if (!task?.outlined || task.openQuestions) throw new Error("Discuss the task and settle its open questions before preparing the brief.");
		if (!await beforeChange(ctx, nav, name, id)) return;
		intent = { scope: "task", finalise: id };
		next = { area: "spec", name, task: id };
		syncTools();
		say(`Prepare a brief from the settled discussion for task ${id}: ${task.name} into a concise implementation brief. Reuse captured findings; if a decision is missing, save only the questions.`, true, { task: id });
		return "done";
	}

	async function chooseOrder(ctx: ExtensionContext, nav: Navigation, name: string): Promise<MenuAction> {
		const original = loadSpec(ctx.cwd, name);
		if (!original.view.orderable) throw new Error("Approve every task before changing the task order.");
		const remaining = [...original.parsed.tasks];
		const ids: string[] = [];
		while (remaining.length) {
			const options = remaining.map((task) => `Task ${task.id}: ${task.name}`);
			const choice = await ctx.ui.select(`Pair › Spec › ${name} › ${ORDER}\nChoose task ${ids.length + 1} of ${original.view.total}`, [...options, BACK]);
			if (!liveMenu(nav) || !choice || choice === BACK) return;
			const at = options.indexOf(choice);
			if (at < 0) return;
			ids.push(remaining.splice(at, 1)[0].id);
		}
		const sequence = ids.map((id, i) => `${i + 1}. ${findTask(original.parsed, id)!.name}`).join("\n");
		if (await ctx.ui.select(`Pair › Spec › ${name} › ${ORDER}\n${sequence}`, ["Save order", BACK]) !== "Save order" || !liveMenu(nav)) return;
		const file = specFile(ctx.cwd, name)!;
		await withFileMutationQueue(file, async () => {
			await requireSaved(ctx, specPaths(name));
			if (!liveMenu(nav)) return;
			save(file, original, orderSpec(original, ids));
		});
		refreshMenu(ctx, nav);
	}

	async function setGoal(ctx: ExtensionContext, nav: Navigation, name: string): Promise<MenuAction> {
		const text = await ctx.ui.input(`Pair › Spec › ${name} › Set the goal\n${OPENING}`);
		if (!liveMenu(nav) || !text?.trim()) return;
		return afterWork(ctx, nav, name, `Set goal for ${name}`, async () => {
			if (!await beforeChange(ctx, nav, name)) return;
			next = { area: "spec", name };
			requested = text;
			pi.sendUserMessage(text);
			return "done";
		});
	}

	async function newTask(ctx: ExtensionContext, nav: Navigation, name: string): Promise<MenuAction> {
		let goal = loadSpec(ctx.cwd, name).parsed.goal;
		if (!goal.trim()) {
			goal = (await ctx.ui.input(`Pair › Spec › ${name} › New task\n${OPENING}`))?.trim() ?? "";
			if (!liveMenu(nav) || !goal) return;
		}
		const task = (await ctx.ui.input(`Pair › Spec › ${name} › New task`))?.trim();
		if (!liveMenu(nav) || !task) return;
		return afterWork(ctx, nav, name, `Add task to ${name}`, async () => {
			const changed = await beforeChange(ctx, nav, name, undefined, { kind: "tasks", goal, names: [task] });
			if (!changed) return;
			const id = changed.ids[0];
			trace(ctx, "task_added", { name, task: id });
			return openTask(ctx, nav, name, id);
		});
	}

	async function showTasks(ctx: ExtensionContext): Promise<void> {
		if (!pair() || !spec) throw new Error("Pick a spec with /pair first.");
		await homeMenu(ctx, navigation(), { area: pairing() ? "pairing" : "spec", name: spec });
	}

	/** The task to do next: the one being implemented, or else the first not yet done. */
	const nextTask = (view: Status) => view.tasks.find((item) => item.id === selection && !item.completed) ?? view.tasks.find((item) => !item.completed);

	async function saveProfile(ctx: ExtensionContext, name: string | undefined, current: Profile, chosen: Profile, live: () => boolean, owner?: Request) {
		const unchanged = (latest?: Profile) => {
			if (!live()) throw new Error("Pair changed; the profile was not applied.");
			if (JSON.stringify(latest ?? STARTING) !== JSON.stringify(current)) throw new Error("The profile changed while the dialog was open; reopen it before submitting.");
		};
		const file = name ? specFile(ctx.cwd, name) : undefined;
		if (file) await withFileMutationQueue(file, async () => {
			try { await requireSaved(ctx, [stateFile(specPath(name))], "The spec's state"); }
			catch (error) { if (owner) refuse(ctx, owner, (error as Error).message); throw error; }
			const state = loadFile(file).state;
			const save = () => { unchanged(state.profile); writeState(stateFile(file), { ...state, profile: chosen }); };
			if (owner) safety(ctx, owner, save); else save();
		});
		else { unchanged(loose); loose = chosen; pi.appendEntry(ENTRY, persisted()); }
	}

	/** One profile dialog for spec startup, the profile control and model proposals; Testing style saves through it too. Only Submit changes it:
	 * the latest choice is saved with the spec, or kept in memory without one. Cancelling, or a reply after Pair changed, keeps what
	 * was there. A submitted permission reduction revokes immediately; other settings apply to the next request. */
	async function chooseProfile(ctx: ExtensionContext,
		proposal: { proposed?: Parameters<typeof profileQuestions>[1]; reason?: string; signal?: AbortSignal; tool?: boolean; owner?: Request;
			pick?: (initial: Profile) => Promise<Profile | undefined> } = {}, target?: { name?: string; start?: boolean }) {
		if (!ctx.hasUI) throw new Error("No dialogs available; the profile was not changed.");
		const before = revision, session = ctx.sessionManager.getSessionId(), page = menuPages.generation;
		const name = target ? target.name : spec;
		const current = target ? (name ? loadSpec(ctx.cwd, name).state.profile : loose) ?? STARTING : preferred();
		const live = () => revision === before && ctx.sessionManager.getSessionId() === session && !proposal.signal?.aborted
			&& (proposal.tool || page === menuPages.generation);
		const order = target?.start && name ? loadSpec(ctx.cwd, name).parsed.tasks.map((task, i) => `${i + 1}. Task ${task.id}: ${task.name}`).join("\n") : "";
		const title = ["Pair", ...(!target && activity === "home" ? [] : [learns(current) ? "Learn" : "Pairing"]), name, "Profile"].filter(Boolean).join(" › ");
		const questions = profileQuestions(current, proposal.proposed, proposal.reason);
		if (order) questions[0].question = `Task order (cancel to change):\n${order}\nSubmit approves this spec and starts its first unfinished task.\n\n${questions[0].question}`;
		let chosen: Profile | undefined;
		menus++;
		profiles++;
		try {
			chosen = proposal.pick ? await proposal.pick(current) : profileFrom(current, await askDeveloper(ctx, questions, proposal.signal,
				title, proposal.tool ? undefined : live));
			if (!chosen || !live()) return undefined;
			await saveProfile(ctx, name, current, chosen, live, proposal.owner);
		} finally { menus--; profiles--; offerResponse(ctx); }
		if (!chosen || !live()) return undefined;
		if (!target) {
			clearResponse();
			cancelQuestion();
			cancelReview();
			profile = chosen;
			// Taking the keyboard back revokes the request, not merely its visible tools.
			if (current.driver === "model" && chosen.driver === "human") for (const request of [serving, ...pending]) {
				if (request) {
					close(request.authority, "ended", "The user is driving now.");
					request.paused ??= "The user is driving now.";
					request.profile = { ...(request.profile ?? current), driver: "human" };
				}
			}
			show(ctx);
			syncTools();
		}
		trace(ctx, "profile", { name, ...chosen });
		return chosen;
	}

	const profileTiming = () => "Saved. These settings apply to the next user message or task start."
		+ (serving ? " Current work keeps its settings, except that leaving Delegate stops model edits immediately." : "");

	/** Testing is a page of ticks, apart from the rest of the profile: a style sets them, and any can still be changed. Save keeps the
	 * result; Back or Esc keeps what was saved. Every [ ] row ticks the same way, with Enter or Space. */
	async function testingPage(ctx: ExtensionContext, nav: Navigation, initial: Profile, name?: string): Promise<Profile | undefined> {
		let testing: Testing = initial.testing, saved = false;
		const box = (on: boolean) => on ? "[x]" : "[ ]";
		await navigate(ctx, nav, ["Pair", workSection(), ...(name ? [name] : []), "Testing style"], () => [
			...Object.values(PRESETS).map((preset) => ({ label: `${box(presetOf(testing) === preset.label)} ${preset.label} · ${preset.about}`,
				action: () => { testing = { ...preset.testing }; return "stay" as const; } })),
			{ label: SEPARATOR },
			...(Object.entries(TICKS) as [keyof typeof TICKS, string][]).map(([key, text]) => ({ label: `${box(ticksOf(testing)[key])} ${text}`,
				action: () => { testing = toggle(testing, key); return "stay" as const; } })),
			{ label: SEPARATOR },
			{ label: "Save testing", save: true, action: () => { saved = true; return "closed" as const; } },
		], () => `Tick a style or any part. Applies to the next user message or task start. ← Back or Esc keeps the saved settings.\n\n${CHECKS_UNAVAILABLE} Saved testing preferences do not enable execution. ${CHECK_EFFECTS}`);
		return saved && JSON.stringify(testing) !== JSON.stringify(initial.testing) ? { ...initial, testing } : undefined;
	}
	const chooseTesting = (ctx: ExtensionContext, nav: Navigation, target?: { name?: string }) =>
		chooseProfile(ctx, { pick: (initial) => testingPage(ctx, nav, initial, target ? target.name : spec) }, target);

	/** Ordinary entry uses saved/default settings; spec approval selects its profile before calling this. */
	async function startPairing(ctx: ExtensionContext, nav: Navigation, name?: string): Promise<boolean> {
		if (name && !approved(ctx, name)) throw new Error("Approve the spec before starting Pairing.");
		if (!liveMenu(nav)) return false;
		activate(ctx, nav, "pairing", name);
		return true;
	}

	async function showProgress(ctx: ExtensionContext, nav: Navigation, name: string, initial?: Destination): Promise<MenuResult> {
		if (initial?.task) {
			const result = await taskAction(ctx, nav, name, initial.task, initial.order);
			if (result !== "back") return result;
		}
		return navigate(ctx, nav, ["Pair", workSection(), `${name} tasks`], () => {
			const { view } = loadSpec(ctx.cwd, name);
			const current = name === spec ? nextTask(view) : view.tasks.find((task) => !task.completed);
			return [
				...view.tasks.map((task) => ({ label: `${task.id}. ${task.name}${task.completed ? " · done" : task.id === current?.id ? " · next" : ""}`,
					action: async () => {
						if (!approved(ctx, name)) throw new Error("The spec is no longer approved; open it under Spec.");
						return taskAction(ctx, nav, name, task.id);
					} })),
				{ label: SEPARATOR },
				...(name === spec && response && responseEligible() ? [{ label: "Respond\u2026", action: async (): Promise<MenuAction> => {
					if (await chooseResponse(ctx)) { nav.revision = revision; return "done"; }
				} }] : []),
				{ label: MAKE_CHANGES, action: () => makeChanges(ctx, nav, name, undefined, "pairing") },
				{ label: MARK_SPEC_DONE, action: () => finishSpec(ctx, nav, name) },
				{ label: "Profile", action: async () => { await chooseProfile(ctx, {}, name === spec ? undefined : { name }); } },
				{ label: "Testing style", action: async () => { await chooseTesting(ctx, nav, name === spec ? undefined : { name }); } },
				{ label: DELETE_SPEC, action: () => deleteSpec(ctx, nav, name, ["Pair", workSection(), `${name} tasks`]) },
				{ label: SHOW_SPEC, action: () => openSpec(ctx, name) },
			];
		});
	}

	async function taskAction(ctx: ExtensionContext, nav: Navigation, name: string, id: string,
		order = [IMPLEMENT, IMPLEMENT_PROMPT, MARK_DONE]): Promise<MenuResult> {
		return navigate(ctx, nav, ["Pair", workSection(), name, `Task ${id}`], () => {
			const task = loadSpec(ctx.cwd, name).view.tasks.find((item) => item.id === id);
			if (!task) throw new Error(`The spec has no task ${id}.`);
			if (task.completed) return [{ label: RESET_TASK, action: () => afterWork(ctx, nav, name, `Reset task ${id}`, () => resetTask(ctx, nav, name, id)) }];
			return order.map((label) => ({ label, action: async (): Promise<MenuAction> => {
				if (label === MARK_DONE) return afterWork(ctx, nav, name, `Mark task ${id} done`, () => markDone(ctx, nav, name, id));
				const version = versionOf(ctx, name);
				const extra = label === IMPLEMENT_PROMPT
					? await ctx.ui.input(`Pair › ${workSection()} › ${name} › Task ${id}\n${task.name}`, "Anything to add before the model starts") : "";
				if (!liveMenu(nav) || extra === undefined) return;
				if (version !== versionOf(ctx, name)) throw new Error("The task changed while entering the request; choose it again.");
				if (!approved(ctx, name)) throw new Error("The spec is no longer approved; open it under Spec.");
				return afterWork(ctx, nav, name, `Implement ${name} task ${id}`, async () => {
					if (!await startPairing(ctx, nav, name)) return;
					const current = loadSpec(ctx.cwd, name).view.tasks.find((item) => item.id === id);
					if (!current || current.completed) throw new Error("The task changed; choose it again.");
					implement(ctx, current, extra);
					nav.revision = revision;
					nav.request = requests;
					next = { area: "pairing", name, task: id };
					return "done";
				});
			} }));
		}, () => {
			const task = loadSpec(ctx.cwd, name).view.tasks.find((item) => item.id === id)!;
			return `${task.name}${task.completed ? " · done" : ""}`;
		});
	}

	async function returnToTask(ctx: ExtensionContext, done: Report): Promise<void> {
		const task = loadSpec(ctx.cwd).view.tasks.find((item) => item.id === done.task);
		if (!task || task.completed) return;
		const order = done.status === "blocked" ? [IMPLEMENT_PROMPT, IMPLEMENT, MARK_DONE] : [MARK_DONE, IMPLEMENT, IMPLEMENT_PROMPT];
		await homeMenu(ctx, navigation(), { area: "pairing", name: spec, task: done.task, order });
	}

	/** A request as it arrives: the developer's words and the task in hand, stamped with the revision so a later Stop, task or
	 * session change leaves it stale. The current profile determines whether it may edit. */
	const newRequest = (ctx: ExtensionContext, text: string, task?: { id: string; name: string }): Request => {
		cancelReview();
		const owner = authority();
		if (blocked) close(owner, "blocked", blocked);
		const contract = currentContract(ctx);
		return { id: ++requests, generation: revision, text, authority: owner, taskId: task?.id, task: task && `${task.id}: ${task.name}`,
			...(contract ? { planning: { contract, revision: loadSpec(ctx.cwd).state.revision } } : {}),
			profile: { ...preferred() }, ...(spec && pairing() ? { plan: { file: specFile(ctx.cwd)!, text: loadSpec(ctx.cwd).text } } : {}) };
	};

	/** The approved spec's task being worked on; none without an approved spec. */
	function taskInHand(ctx: ExtensionContext) {
		if (!pairing() || !spec || !ready) return undefined;
		try { return nextTask(loadSpec(ctx.cwd).view); } catch { return undefined; }
	}

	/** The task handed over, here or in a fresh session. Who changes the code is the request's contract, not this line. */
	const implementation = (task: { id: string; name: string }, how = "Pair on") =>
		`${how} task ${task.id}: ${task.name} from ${specPath()}. Read the task first: the spec is the plan, and its discussion is already settled there.`;

	const responseEligible = () => pairing() && preferred().driver === "human" && learns(preferred());
	function clearResponse() {
		response?.controller.abort();
		response = undefined;
	}
	const liveResponse = (ctx: ExtensionContext, gate: ResponseGate) => response === gate && !gate.controller.signal.aborted
		&& responseEligible() && gate.session === ctx.sessionManager.getSessionId() && gate.request.id === requests
		&& !stale(gate.request) && !gate.request.paused && gate.version === versionOf(ctx, spec);

	/** A menu already open at settlement keeps priority; offer the pending gate when that UI closes. */
	function offerResponse(ctx: ExtensionContext) {
		const gate = response;
		if (!gate?.automatic || menus || optionsOpen) return;
		setTimeout(() => {
			try {
				if (!gate.automatic || menus || optionsOpen || !ctx.isIdle()) return;
				void chooseResponse(ctx).catch((error) => ctx.ui.notify((error as Error).message, "error"));
			} catch { /* A disposed runtime owns no UI. */ }
		}, 0);
	}

	/** Saved code seen in the latest guidance is the review baseline, not a repository-wide diff. */
	async function reviewContext(ctx: ExtensionContext, request: Request): Promise<string | undefined> {
		const saved = request.saved;
		if (!saved?.size) return "No saved user-code context is available. Ask the user to save or share the relevant edit and stay on this step.";
		try {
			if (await unsaved(ctx, [...saved.keys()])) return "The relevant code has unsaved edits. Ask the user to save or share them and stay on this step; do not judge the edit.";
			const current = await Promise.all([...saved].map(async ([path, before]) => (await readFile(resolve(ctx.cwd, path), "utf8")) !== before));
			if (!current.some(Boolean)) return "No saved change since the latest guidance was found. Ask the user to save or share the change and stay on this step; do not claim the edit passed.";
		} catch { return "The saved user edit or editor state could not be checked. Ask the user to save or share the change and stay on this step; do not claim the edit passed."; }
	}

	/** One idle chooser, reused after each response. No model call until an action is submitted and revalidated. */
	async function chooseResponse(ctx: ExtensionContext): Promise<boolean> {
		const gate = response;
		if (!gate || gate.open || !liveResponse(ctx, gate) || serving || !ctx.isIdle()) return false;
		gate.automatic = false;
		if (!ctx.hasUI) {
			ctx.ui.notify("Pair is waiting for a user response. No interactive question UI is available; the user can send a message to continue.", "warning");
			return false;
		}
		gate.open = true;
		ctx = pageContext(ctx, menuPages, () => liveResponse(ctx, gate), openOptions);
		const title = `Pair › ${workSection()} › Respond`;
		try {
			const choice = await ctx.ui.select(`${title}\n${gate.request.task ?? "Current work"}: choose how the model should continue the latest guidance. The model is idle until the user responds.`,
				RESPONSES.map((item) => item.label), { signal: gate.controller.signal });
			if (!liveResponse(ctx, gate) || choice === undefined) return false;
			const picked = RESPONSES.find((item) => item.label === choice);
			if (!picked) return false;
			const text = picked.guide ? picked.label : (await ctx.ui.input(`${title} › Specific request`, "User request", { signal: gate.controller.signal }))?.trim();
			if (!text || !liveResponse(ctx, gate)) return false;
			const review = picked.guide === "review" ? await reviewContext(ctx, gate.request) : undefined;
			if (!liveResponse(ctx, gate) || serving || !ctx.isIdle()) return false;
			const request: Request = { ...newRequest(ctx, text), task: gate.request.task, taskId: gate.request.taskId,
				guide: picked.guide, saved: new Map(gate.request.saved),
				response: { request: gate.request.id, text: gate.request.response?.text ?? gate.request.text, ...(review ? { review } : {}) } };
			clearResponse();
			pending.push(request);
			trace(ctx, "respond", { guide: picked.guide, request: request.id, previous: gate.request.id });
			show(ctx);
			say(text, true, { request: request.id, ...(picked.guide ? { guide: picked.guide } : {}) });
			return true;
		} finally { gate.open = false; }
	}

	function implement(ctx: ExtensionContext, task: { id: string; name: string }, extra: string) {
		blocked = undefined; // Explicit task start supplies fresh scope, never a chat inference.
		selection = task.id;
		cancelQuestion();
		clearResponse();
		revision++; // A new task start: whatever arrived before it is stale.
		pi.appendEntry(ENTRY, persisted());
		const request = newRequest(ctx, `${implementation(task)}${extra ? `\n\n${extra}` : ""}`, task);
		trace(ctx, "implementing", { task: task.id, request: request.id, ...(extra ? { prompt: extra } : {}) });
		pending.push(request);
		show(ctx);
		say(request.text, true, { task: task.id, request: request.id });
	}

	/** Only the developer marks an already agreed task complete. */
	async function markDone(ctx: ExtensionContext, nav: Navigation, name: string, id: string): Promise<MenuAction> {
		const file = specFile(ctx.cwd, name)!;
		await withFileMutationQueue(file, async () => {
			await requireSaved(ctx, specPaths(name));
			if (!liveMenu(nav)) return;
			const snapshot = loadFile(file);
			const task = findTask(snapshot.parsed, id);
			if (!task) throw new Error(`The spec has no task ${id}.`);
			const state = structuredClone(snapshot.state);
			if (!snapshot.view.tasks.find((task) => task.id === id)?.agreed) throw new Error("Approve the task before marking it done.");
			state.tasks[id] = "done";
			writeState(stateFile(file), state);
		});
		if (!liveMenu(nav)) return;
		if (spec === name && deferred?.task === id) deferred = undefined;
		if (spec === name && selection === id) { selection = undefined; pi.appendEntry(ENTRY, persisted()); }
		trace(ctx, "done", { name, task: id });
		refreshMenu(ctx, nav);
		return "parent"; // Back to the task list to pick what comes next.
	}

	async function resetTask(ctx: ExtensionContext, nav: Navigation, name: string, id: string) {
		const file = specFile(ctx.cwd, name)!;
		await withFileMutationQueue(file, async () => {
			await requireSaved(ctx, specPaths(name));
			if (!liveMenu(nav)) return;
			const snapshot = loadFile(file);
			const task = findTask(snapshot.parsed, id);
			if (!task) throw new Error(`The spec has no task ${id}.`);
			const state = structuredClone(snapshot.state);
			if (state.tasks[id] !== "done") throw new Error("Only a completed task can be reset.");
			state.tasks[id] = "agreed";
			writeState(stateFile(file), state);
		});
		if (!liveMenu(nav)) return;
		trace(ctx, "reset", { name, task: id });
		refreshMenu(ctx, nav);
	}

	/** Explicit unapproval or a submitted change withdraws approval; browsing never comes through here. */
	async function reopenSpec(ctx: ExtensionContext, nav: Navigation, name: string, change?: SpecWrite) {
		const file = specFile(ctx.cwd, name)!;
		let ids: string[] = [];
		await withFileMutationQueue(file, async () => {
			await requireSaved(ctx, specPaths(name));
			if (!liveMenu(nav)) return;
			const before = loadFile(file);
			if (change) {
				const prepared = apply(before, change);
				prepared.state.specAgreed = false;
				save(file, before, prepared);
				ids = prepared.ids;
			} else if (before.state.specAgreed) writeState(stateFile(file), { ...before.state, specAgreed: false });
		});
		return liveMenu(nav) ? { ids } : undefined;
	}

	async function beforeChange(ctx: ExtensionContext, nav: Navigation, name: string, id?: string, change?: SpecWrite) {
		const changed = await reopenSpec(ctx, nav, name, change);
		if (!changed) return;
		blocked = undefined; // A submitted, scoped Spec action is an explicit start, unlike ordinary discussion.
		activate(ctx, nav, "spec", name, id);
		trace(ctx, "reopened", { name, task: id });
		return changed;
	}

	async function openTask(ctx: ExtensionContext, nav: Navigation, name: string, id: string): Promise<MenuAction> {
		const task = loadSpec(ctx.cwd, name).view.tasks.find((item) => item.id === id);
		if (!task) return;
		if (task.outlined || task.populated) return taskMenu(ctx, nav, name, id);
		return afterWork(ctx, nav, name, `Fill in task ${id}`, async () => {
			if (!await beforeChange(ctx, nav, name, id)) return;
			next = { area: "spec", name, task: id };
			trace(ctx, "task_selected", { name, task: id });
			say(`Fill in task ${id}: ${task.name}.`, true, { task: id });
			return "done";
		});
	}

	/** Task approval reviews content; spec approval selects a profile and then starts implementation. */
	async function approve(ctx: ExtensionContext, nav: Navigation, name: string, id?: string): Promise<MenuAction> {
		const file = specFile(ctx.cwd, name)!;
		const original = loadFile(file);
		const first = original.view.tasks.find((task) => !task.completed);
		let expected = original.state.revision;
		if (!id) {
			if (original.view.ready) throw new Error("The spec is already approved.");
			if (!original.view.approvable) throw new Error("Approve every task before approving the spec.");
			if (!original.state.orderChosen) {
				if (!await beforeChange(ctx, nav, name)) return;
				intent = { scope: "order", order: true };
				next = { area: "spec", name, start: true };
				syncTools();
				say("Suggest the implementation order for the approved tasks. Use their saved dependencies, save only the ordered task IDs, and stop. The user will review the order and choose a profile before any work starts.", true);
				return "done";
			}
			if (first) {
				if (!await chooseProfile(ctx, {}, { name, start: true }) || !liveMenu(nav)) return;
				expected++; // Profile Submit is the only permitted intervening state change.
			}
		}
		await withFileMutationQueue(file, async () => {
			await requireSaved(ctx, specPaths(name));
			if (!liveMenu(nav)) return;
			const snapshot = loadFile(file);
			const state = structuredClone(snapshot.state);
			if (snapshot.state.revision !== expected) throw new Error("The spec changed while approving. Review it again before approving.");
			if (id) {
				if (!snapshot.view.tasks.find((item) => item.id === id)?.finalised) throw new Error(`Prepare the brief for task ${id} and settle its open questions before approving the task.`);
				if (state.tasks[id] !== "done") state.tasks[id] = "agreed";
			} else {
				if (!snapshot.view.approvable || !state.orderChosen || state.done) throw new Error("The spec changed; review its tasks and order before approving it.");
				state.specAgreed = true;
			}
			writeState(stateFile(file), state);
		});
		if (!liveMenu(nav)) return;
		trace(ctx, "approved", { name, task: id });
		refreshMenu(ctx, nav);
		if (id) return "parent";
		if (!first) return;
		if (!await startPairing(ctx, nav, name)) return;
		ctx.ui.setEditorText("");
		implement(ctx, first, "");
		nav.revision = revision;
		next = { area: "pairing", name, task: first.id };
		return "done";
	}

	async function openTesting(ctx: ExtensionCommandContext) {
		if (terminalUI(ctx) && profiles) return;
		if (!pair() || specMode()) return ctx.ui.notify("Testing style is available at Home or while Pairing/Learning.", "warning");
		try { await chooseTesting(controlContext(ctx), navigation()); } catch (error) { ctx.ui.notify((error as Error).message, "error"); }
	}

	const controls: Record<string, (args: string, ctx: ExtensionCommandContext) => Promise<void>> = {
		clear: clearAnnotations,
		exit: async (_args, ctx) => exitPair(ctx),
		async menu(_args, ctx) {
			if (optionsOpen) return;
			if (!pair() || !ctx.hasUI) {
				menuPages.close();
				return ctx.ui.notify(!pair() ? "Turn Pair on with /pair before opening Options." : "Pair needs a UI for explicit choices.", "warning");
			}
			const nav: Navigation = { revision };
			let choice: string | undefined;
			optionsOpen = true;
			try {
				await navigate(controlContext(ctx), nav, ["Options"], () => ["Home", ...(workingMode() ? ["Start work…"] : []), ...(spec ? ["Task list"] : []), ...(!specMode() ? ["Profile", "Testing style"] : []), "Exit Pair"]
					.map((label) => ({ label, action: () => { choice = label; return "closed"; } })));
			} catch (error) { ctx.ui.notify((error as Error).message, "error"); }
			finally {
				optionsOpen = false;
				terminalPanel(ctx);
			}
			if ((choice !== undefined && choice !== "Profile") || !liveMenu(nav)) {
				menuPages.close();
				await new Promise((resolve) => setTimeout(resolve, 0)); // Let the old menu unwind before opening its replacement.
			}
			if (!liveMenu(nav)) return;
			if (choice === "Home") await homeMenu(ctx, nav);
			else if (choice === "Start work…") await controls.start("", ctx);
			else if (choice === "Task list") await controls.tasks("", ctx);
			else if (choice === "Profile") await controls.profile("", ctx);
			else if (choice === "Testing style") await openTesting(ctx);
			else if (choice === "Exit Pair") await controls.exit("", ctx);
			offerResponse(ctx);
		},
		async approve(_args, ctx) {
			const nav = navigation();
			const name = spec;
			try {
				const selected = name && selection ? loadSpec(ctx.cwd, name).view.tasks.find((task) => task.id === selection) : undefined;
				const id = selected && !selected.agreed ? selected.id : undefined;
				await ctx.waitForIdle();
				if (!liveMenu(nav)) return;
				if (!name) throw new Error("Pick a spec with /pair first.");
				if (ready) throw new Error("The spec is already approved.");
				const result = await approve(ctx, nav, name, id);
				if (result !== "done" && liveMenu(nav)) await homeMenu(ctx, nav, { area: "spec", name, task: result === "parent" ? undefined : id });
			} catch (error) { trace(ctx, "approval_blocked", { error: (error as Error).message }); ctx.ui.notify((error as Error).message, "error"); }
		},
		async profile(_args, ctx) {
			if (terminalUI(ctx) && profiles) return;
			if (!pair() || specMode()) return ctx.ui.notify("Profiles are available at Home or while Pairing/Learning.", "warning");
			try { await chooseProfile(controlContext(ctx)); } catch (error) { ctx.ui.notify((error as Error).message, "error"); }
		},
		async start(_args, ctx) {
			if (!workingMode()) return ctx.ui.notify("Choose Pairing or a spec before starting work.", "warning");
			const nav = navigation(), version = versionOf(ctx, spec);
			const text = (await ctx.ui.input("Pair › Start work", "Fresh work scope"))?.trim();
			if (!text || !liveMenu(nav)) return;
			if (version !== versionOf(ctx, spec)) return ctx.ui.notify("The scope changed. Choose Start work again.", "warning");
			await afterWork(ctx, nav, spec, "Start work", async () => {
				if (!liveMenu(nav) || version !== versionOf(ctx, spec)) return;
				blocked = undefined;
				if (serving) close(serving.authority, "ended", "Fresh scoped work started.");
				revision++;
				pi.appendEntry(ENTRY, persisted());
				const request = newRequest(ctx, text, taskInHand(ctx));
				pending.push(request);
				say(text, true, { request: request.id });
				return "done";
			});
		},
		async respond(_args, ctx) {
			if (!pairing()) return ctx.ui.notify("Start Pairing with /pair before choosing a response.", "warning");
			if (!responseEligible()) return ctx.ui.notify("The response chooser requires user-driving with Learning on.", "warning");
			if (!response) return ctx.ui.notify("No guidance response is waiting. Response choices appear after the model finishes eligible Learning guidance.", "info");
			try { await chooseResponse(ctx); } catch (error) { ctx.ui.notify((error as Error).message, "error"); }
		},
		async tasks(_args, ctx) {
			try { await showTasks(controlContext(ctx)); }
			catch (error) { ctx.ui.notify((error as Error).message, "error"); }
		},
		async next(_args, ctx) {
			try {
				if (!pair() || !spec) throw new Error("Pick a spec with /pair first.");
				const { view } = loadSpec(ctx.cwd);
				if (!view.ready) throw new Error("Approve the spec before handing off to a new session.");
				const task = nextTask(view);
				if (!task) throw new Error("Every task in the active spec is done.");
				const content = implementation(task);
				const kept = { ...persisted(), activity: "pairing" as const, selection: task.id };
				const parentSession = ctx.sessionManager.getSessionFile();
				await ctx.newSession({
					...(parentSession ? { parentSession } : {}),
					setup: async (manager) => { manager.appendCustomEntry(ENTRY, kept); },
					withSession: async (fresh) => { await fresh.sendMessage({ customType: ENTRY, content, display: true }, { triggerTurn: false }); },
				});
			} catch (error) { ctx.ui.notify((error as Error).message, "warning"); }
		},
	};

	/** Done changes only the flag; agreement, completion and profile survive restoration. */
	async function setDone(ctx: ExtensionContext, nav: Navigation, name: string, done: boolean): Promise<boolean> {
		const file = specFile(ctx.cwd, name)!;
		await withFileMutationQueue(file, async () => {
			await requireSaved(ctx, specPaths(name));
			if (!liveMenu(nav)) return;
			writeState(stateFile(file), { ...loadFile(file).state, done });
		});
		if (!liveMenu(nav)) return false;
		trace(ctx, done ? "spec_done" : "spec_restored", { name });
		if (done && spec === name) activate(ctx, nav, "home");
		return true;
	}

	async function finishSpec(ctx: ExtensionContext, nav: Navigation, name: string): Promise<MenuAction> {
		const { view } = loadSpec(ctx.cwd, name);
		const open = view.total - view.completed;
		if (open) {
			const confirm = "Archive spec with unfinished tasks";
			const choice = await ctx.ui.select(`Pair › Spec › ${name} › ${MARK_SPEC_DONE}\n`
				+ (open === 1 ? "There is still 1 open task." : `There are still ${open} open tasks.`)
				+ "\nArchive this spec? Open tasks will stay unfinished; archiving does not mark them done.", [confirm, BACK]);
			if (choice !== confirm) return;
		}
		return afterWork(ctx, nav, name, `Mark spec ${name} done`, async () => {
			if (!await setDone(ctx, nav, name, true)) return;
			ctx.ui.notify(`${name} is archived; find it under Spec › Archived specs.`, "info");
			return "parent";
		});
	}

	async function completedMenu(ctx: ExtensionContext, nav: Navigation, name: string): Promise<MenuResult> {
		const crumbs = ["Pair", "Spec", COMPLETED_SPECS, name];
		return navigate(ctx, nav, crumbs, () => [
			{ label: "Restore", action: () => afterWork(ctx, nav, name, `Restore ${name}`, async () => {
				if (await setDone(ctx, nav, name, false)) return "parent";
			}) },
			{ label: DELETE_SPEC, action: () => deleteSpec(ctx, nav, name, crumbs) },
			{ label: SHOW_SPEC, action: () => openSpec(ctx, name) },
		]);
	}

	async function deleteSpec(ctx: ExtensionContext, nav: Navigation, name: string,
		crumbs = ["Pair", "Spec", name]): Promise<MenuAction> {
		let deleted = false;
		const result = await navigate(ctx, nav, [...crumbs, DELETE_SPEC], () => [{ label: DELETE_SPEC, action: () => afterWork(ctx, nav, name, `Delete spec ${name}`, async () => {
			const file = specFile(ctx.cwd, name)!;
			await withFileMutationQueue(file, async () => {
				await requireSaved(ctx, specPaths(name));
				if (!liveMenu(nav)) return;
				for (const path of [file, stateFile(file)]) {
					if (existsSync(path) && statSync(path).isDirectory()) throw new Error(`${path} is not a spec file; nothing was deleted.`);
				}
				rmSync(file, { force: true });
				rmSync(stateFile(file), { force: true });
				deleted = true;
			});
			if (!liveMenu(nav) || !deleted) return;
			trace(ctx, "spec_deleted", { name });
			if (spec === name) activate(ctx, nav, "home");
			ctx.ui.notify(`${name} deleted.`, "info");
			return "parent";
		}) }]);
		return deleted && liveMenu(nav) ? "parent" : result;
	}

	function ensureSpec(cwd: string, name: string) {
		const id = slug(name);
		if (!id) throw new Error(`"${name}" has no letters or digits to name a spec file.`);
		const file = join(cwd, SPECS, `${id}.md`);
		const created = !existsSync(stateFile(file));
		if (created) writeState(stateFile(file), emptyState(undefined, template(name.replace(/\s+/g, " "))));
		if (created) renderSpec(file, loadFile(file).state);
		return { id, created };
	}

	/** The hard way out: whatever Pair is doing is cancelled, and Pi is ordinary again. */
	async function exitPair(ctx: ExtensionCommandContext) {
		cancelQueued(ctx, "Exit Pair");
		cancelQuestion();
		cancelReview();
		clearResponse();
		next = undefined;
		report = undefined;
		revision++;
		menuPages.close();
		if (!ctx.isIdle()) { ctx.abort(); await ctx.waitForIdle(); }
		trace(ctx, "exited");
		setPair(undefined, spec, ctx);
	}

	pi.registerShortcut?.(Key.ctrlAlt("o"), {
		description: "Open Pair options",
		handler: () => { if (!optionsOpen) pi.sendUserMessage("/pair --control menu", { expandPromptTemplates: true, deliverAs: "followUp" }); },
	});

	pi.registerCommand("pair", {
		description: "Pair or manage Specs; /pair <name> opens a spec",
		handler: async (args, ctx) => {
			const input = args.trim();
			if (/^--control(?:\s|=|$)/.test(input)) {
				const match = /^--control\s+(\S+)(?:\s+([\s\S]*))?$/.exec(input);
				const action = match?.[1], value = match?.[2] ?? "";
				if (!action || !Object.hasOwn(controls, action)) return ctx.ui.notify("Unknown Pair control. Open /pair to choose an action.", "warning");
				if (action !== "clear" && value) return ctx.ui.notify(`The ${action} control takes no arguments.`, "warning");
				return controls[action](value, ctx);
			}
			if (!ctx.hasUI) return ctx.ui.notify("Pair needs a UI for explicit choices.", "warning");
			try {
				if (!pair()) setPair("home", undefined, ctx);
				else { cancelQuestion(); cancelReview(); clearResponse(); revision++; menuPages.close(); } // Opening a menu revokes old grants, not the running activity.
				const before = revision;
				if (!ctx.isIdle()) await ctx.waitForIdle();
				if (before !== revision) return;
				const nav = navigation();
				if (!args.trim()) { await homeMenu(ctx, nav); return; }
				const { id, created } = ensureSpec(ctx.cwd, args.trim());
				let chosen: ReturnType<typeof loadSpec>;
				try { chosen = loadSpec(ctx.cwd, id); }
				catch { await homeMenu(ctx, nav, { area: "spec", name: id }); return; }
				if (chosen.state.done) { await homeMenu(ctx, nav, { area: "completed", name: id }); return; }
				if (chosen.view.ready) {
					if (!await startPairing(ctx, nav, id)) {
						if (liveMenu(nav)) await homeMenu(ctx, nav, { area: "pairing" });
						return;
					}
				} else activate(ctx, nav, "spec", id);
				if (created) await openSpec(ctx, id);
				if (liveMenu(nav)) await homeMenu(ctx, nav, { area: chosen.view.ready ? "pairing" : "spec", name: id });
			} catch (error) { ctx.ui.notify((error as Error).message, "error"); }
		},
	});

	pi.registerCommand("pair:options", {
		description: "Open Pair options",
		handler: async (args, ctx) => {
			if (args.trim()) return ctx.ui.notify("The pair:options command takes no arguments.", "warning");
			return controls.menu("", ctx);
		},
	});

	function restore(ctx: ExtensionContext) {
		if (serving) close(serving.authority, "ended", "The session or branch changed.");
		serving = undefined;
		cancelQueued(ctx, "session changed");
		cancelQuestion();
		cancelReview();
		revision++;
		menuPages.close();
		next = undefined;
		report = undefined;
		requested = undefined;
		intent = undefined;
		waiting = undefined;
		deferred = undefined;
		clearResponse();
		// Only the active branch counts, and a slice's grant never outlives its turn; the spec holds the profile.
		const entry = ctx.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === ENTRY) as
			{ data?: { pair?: boolean; activity?: Activity; spec?: string; selection?: string; loose?: unknown; blocked?: string } } | undefined;
		const name = entry?.data?.spec;
		spec = typeof name === "string" && name && slug(name) === name ? name : undefined;
		activity = undefined;
		selection = entry?.data?.selection;
		loose = readProfile(entry?.data?.loose);
		blocked = entry?.data?.blocked;
		try {
			if (entry?.data?.pair === true && (name === undefined || spec !== undefined)) {
				const saved = entry.data.activity;
				if (saved === "home") { activity = "home"; spec = selection = undefined; }
				else {
					const loaded = spec ? loadSpec(ctx.cwd) : undefined;
					// Old entries had no home: no spec meant Pairing; approval distinguished Pairing from Spec.
					activity = saved === "pairing" || saved === "spec" ? saved : loaded && !loaded.view.ready ? "spec" : "pairing";
					if (activity === "spec" && !loaded) throw new Error("Spec activity has no spec.");
					if (!loaded?.parsed.tasks.some((task) => task.id === selection)) selection = undefined;
				}
			}
		} catch (error) { activity = undefined; ctx.ui.notify(`Pair not resumed: ${(error as Error).message}`, "error"); }
		profile = activity === "home" ? undefined : spec ? savedProfile(ctx) : loose;
		show(ctx);
		syncTools();
	}

	pi.events.on("permissions:ready", (raw) => {
		const id = (raw as { sessionId?: unknown } | undefined)?.sessionId;
		if (typeof id !== "string") return;
		permissionSessions.add(id);
		if (sessionContext && id === sessionContext.sessionManager.getSessionId()) {
			if (liveRequest(serving)) refuse(sessionContext, serving, "The configured permission integration cannot correlate refusal categories to tool calls.");
			syncTools();
			// v41 decisions lack toolCallId; a preview cannot make this an eligible effect path.
			cancelReview();
		}
	});

	// Bind at issuance, before permission waits or sibling execution. Never adopt the request current at execute time.
	pi.on("message_end", (event) => {
		if (event.message.role !== "assistant") return;
		for (const part of event.message.content) if (part.type === "toolCall") {
			calls.set(part.id, { request: serving, generation: revision });
		}
	});
	pi.on("tool_execution_start", (event, ctx) => {
		if (event.parentToolCallId) {
			const parent = calls.get(event.parentToolCallId);
			if (parent) calls.set(event.toolCallId, parent);
		}
		const request = callRequest(event.toolCallId);
		if (!liveRequest(request) || localRead(event.toolName)) return;
		// Unknown/disabled tools may never reach tool_call; refuse their effect path here too.
		if (unsupportedPermissions() || !supportedTool(event.toolName)
			|| (SOURCE_TOOLS.includes(event.toolName) && grant() !== request)) {
			refuse(ctx, request, refusal(event.toolName, request));
		}
	});
	pi.on("tool_execution_end", (event) => { calls.delete(event.toolCallId); });

	pi.on("session_start", (event, ctx) => {
		resetAdapter();
		sessionContext = ctx;
		loose = undefined;
		restore(ctx);
		const generation = revision;
		const startPair = event.reason === "startup" && ctx.mode === "tui" && bridgeConfigured() && !pair();
		editorExpected = expectedEditor(ctx);
		if (!editorExpected) return;
		const controller = new AbortController();
		adapterAbort = controller;
		const receiveReply = noteReplies({
			scope: () => JSON.stringify([revision, requests, replyEpoch, versionOf(ctx, spec), ctx.sessionManager.getSessionId()]),
			busy: () => !ctx.isIdle() || ctx.hasPendingMessages() || !!menus || !!profiles || optionsOpen || !!queued || !!response?.open,
			annotation: (id) => annotationFromBranch(ctx.sessionManager.getBranch(), id),
			send: (text) => pi.sendUserMessage(text, { expandPromptTemplates: false }),
		});
		const send = bridgeConfigured() ? bridgeTransport(ctx, controller.signal, () => {
			if (controller.signal.aborted) return;
			controller.abort();
			// SDK disposal can retire the context without session_shutdown.
			try { ctx.isIdle(); } catch { return; }
			capabilities = new Set();
			whenOff = false;
			syncTools();
			ctx.ui.notify("Editor disconnected. Pair cannot safely edit files until the user reconnects the editor. For VS Code, restart Pi with Pi Pair: Start.", "warning");
		}, receiveReply) : rpcTransport(ctx);
		// RPC replies are read only after session_start returns; bridge setup must not hold startup either.
		adapter = handshake(send, pkg.version, controller.signal).then(async (reported) => {
			if (controller.signal.aborted) return undefined;
			capabilities = reported.capabilities;
			whenOff = reported.showWhenOff;
			if (bridgeConfigured() && capabilities.has("reply_enable")) {
				try {
					const enabled = checkReplyResult(await send("reply_enable", { version: 1 }, controller.signal));
					if (!enabled.ok) throw new Error(enabled.error);
				} catch (error) { if (!controller.signal.aborted) ctx.ui.notify(`Editor note replies unavailable: ${(error as Error).message}`, "warning"); }
			}
			if (controller.signal.aborted) return undefined;
			syncTools();
			if (startPair && generation === revision && ctx.isIdle()) {
				pi.sendUserMessage("/pair", { expandPromptTemplates: true, deliverAs: "followUp" });
			}
			return { send, capabilities, signal: controller.signal };
		}).catch((error) => {
			if (!controller.signal.aborted) ctx.ui.notify(`Editor connection failed. Pair cannot safely edit files until the connection works. ${(error as Error).message}`, "warning");
			return undefined;
		});
	});
	// The loadout is forgotten last, so the next session starts from its own tools, not this one's narrowed set.
	pi.on("session_shutdown", (_event, ctx) => { if (serving) close(serving.authority, "ended", "Session closed."); cancelQueued(ctx, "session closed"); cancelQuestion(); clearResponse(); deferred = undefined; revision++; menuPages.close(); pending = []; serving = undefined; resetAdapter(); loadout = undefined; });
	pi.on("session_tree", (_event, ctx) => restore(ctx));
	pi.on("agent_start", () => menuPages.closeIdle());

	/** Presentation runs in the background; it neither holds the permission UI nor grants further work. */
	async function presentReview(ctx: ExtensionContext, request: Request, files: ReturnType<typeof reviewChanges>, partial: boolean) {
		cancelReview();
		const controller = new AbortController(), generation = revision, latest = requests;
		reviewAbort = controller;
		const connection = await adapter;
		if (!connection?.capabilities.has("diff") || controller.signal.aborted || generation !== revision || latest !== requests) return;
		const signal = AbortSignal.any([controller.signal, connection.signal]);
		try {
			await showDiff(connection.send, reviewDiff(ctx.cwd, request.id, request.task ?? null, partial, files), signal);
		} catch (error) {
			if (!signal.aborted && generation === revision && latest === requests) ctx.ui.notify(`Editor review unavailable: ${(error as Error).message} Recorded change evidence remains in Pair.`, "warning");
		} finally { if (reviewAbort === controller) reviewAbort = undefined; }
	}

	pi.on("agent_settled", (_event, ctx) => {
		// Request grants always expire here, independently of presentation or task approval.
		const ended = serving;
		if (ended) close(ended.authority, "ended", "The model finished this request.");
		cancelQuestion();
		serving = undefined;
		intent = undefined;
		specTurnRevision = undefined;
		syncTools();
		const todo = next;
		const reported = report;
		if (ended) {
			const current = ended.slice ? changes(ended.slice) : [];
			const slices = evidence(ended);
			const recorded = reviewChanges(slices);
			const files = recorded.map(({ target, ...file }) => file);
			const handedBack = reported?.request === ended;
			const blocked = handedBack && reported.status === "blocked";
			const full = files.length > 0 && !ended.guide && (ended.review || (handedBack ? reported.review : !ended.taskId));
			const interrupted = !!ended.paused || ended.authority.phase === "blocked" || stale(ended);
			const partial = interrupted || slices.some((item) => item.partial) || blocked;
			const scope = reviewScope(ended);
			if (scope && !stale(ended)) deferred = { scope, task: ended.taskId!, slices };
			if (pairing() && (ended.slice || full || ended.failed || blocked)) {
				const since = [...new Set((full ? files : current).filter((file) => file.changedSince).map((file) => file.path))];
				const subject = ended.task ? `Task ${ended.task}` : "Requested work";
				const notices: string[] = [];
				if (blocked) notices.push(`${subject} — work blocked. ${reported.summary} Use Options > Start work with a fresh scope; discussion does not restart effects.`);
				else {
					if (full && !partial) notices.push(`${subject} — changes ready for user review.${ended.task ? " The user marks the task complete." : ""}`);
					if (partial && (files.length || ended.failed)) notices.push("Work was interrupted or blocked; some saved changes may be incomplete. Inspect the saved changes before continuing.");
					if (ended.failed) notices.push("A tool failed; check the tool result and model response before retrying.");
				}
				if (since.length) notices.push(`${since.join(", ")} changed again after a recorded model write. Inspect the latest saved files before requesting further edits.`);
				const content = notices.join(" ");
				const details = full ? { review: { request: ended.id, task: ended.task ?? null, partial, files } }
					: { summary: { request: ended.id, task: ended.task ?? null, partial, files: current } };
				waiting = full && !partial ? "review" : undefined;
				// Keep the same evidence payload for consumers, without a routine banner or a new model turn.
				say(content || "Pair change evidence.", false, details, !!content);
				if (full && ended.authority.phase !== "blocked" && !stale(ended)) void presentReview(ctx, ended, recorded, partial);
				trace(ctx, "handed_back", { request: ended.id, task: ended.task, changed: current.map((file) => file.path), partial, full: !!full });
				show(ctx);
			}
		}
		next = undefined;
		report = undefined;
		// Settlement is notification-only. The chooser opens later, leaving Pi idle until an explicit response.
		const eligible = ended && ended.id === requests && !pending.length && !stale(ended) && !ended.paused
			&& ended.authority.phase === "ended" && ended.profile?.driver === "human" && learns(ended.profile) && responseEligible();
		if (eligible) {
			clearResponse();
			response = { request: ended, session: ctx.sessionManager.getSessionId(), version: versionOf(ctx, spec), controller: new AbortController(), open: false, automatic: true };
			show(ctx);
		}
		if (!todo && !queued && !eligible) return;
		const generation = revision, request = requests;
		setTimeout(() => {
			if (generation !== revision || request !== requests) return;
			// A disposed runtime can retire its context without a session_shutdown event.
			try { if (!ctx.isIdle()) return; } catch { return; }
			if (queued) { void dispatchQueued(ctx); return; }
			if (menus || !workingMode()) return;
			const present = async () => {
				if (eligible) { await chooseResponse(ctx); return; }
				if (!spec) return;
				if (todo === "progress") {
					if (!pairing() || !reported || !ended || reported.request !== ended || stale(ended) || ended.paused) return;
					await returnToTask(ctx, reported);
				} else if (todo) await homeMenu(ctx, navigation(), todo);
			};
			void present().catch((error) => ctx.ui.notify((error as Error).message, "error"));
		}, 0);
	});

	pi.on("input", (event, ctx) => {
		replyEpoch++;
		// Retired shortcut packets must not fall through to the model as ordinary chat.
		if (event.text.startsWith("/pair:")) {
			ctx.ui.notify("Pair now registers only /pair. Update the editor integration, or use /pair to open the menu.", "warning");
			return { action: "handled" as const };
		}
		cancelQueued(ctx, "a newer request arrived");
		cancelQuestion();
		clearResponse();
		if (serving) {
			close(serving.authority, "ended", "The user sent another message; wait for it.");
			serving.paused = "The user sent another message; wait for it.";
			trace(ctx, "slice_suspended", { request: serving.id });
			syncTools();
		}
		if (pairing()) {
			pending.push(newRequest(ctx, event.text, taskInHand(ctx)));
			return;
		}
		if (!specMode()) return;
		revision++;
		specTurnRevision = -1; // New instructions revoke writes until Pi delivers the message.
		trace(ctx, "input", { text: event.text, source: event.source });
		// A submitted change keeps its menu's scope; other messages get the active step's scope.
		if (event.text === requested) requested = undefined;
		else {
			intent = undefined;
			if (next && next !== "progress" && next.start) next = { area: "spec", name: spec };
		}
		// An unreadable spec stops the conversation rather than guessing at it.
		try { loadSpec(ctx.cwd); } catch (error) {
			trace(ctx, "input_blocked", { text: event.text, error: (error as Error).message });
			ctx.ui.notify(`${(error as Error).message} Nothing was sent to the model.`, "error");
			return { action: "handled" as const };
		}
		pending.push(newRequest(ctx, event.text));
	});

	/** Pi delivers requests later than they arrive (queued steer and follow-ups), so the request served is the one delivered:
	 * matched by text in arrival order, as Pi's own queue matches it, or by id for Pair's own task starts. */
	pi.on("message_start", (event, ctx) => {
		const message = event.message;
		const id = message.role === "custom" && message.customType === ENTRY ? (message.details as { request?: number } | undefined)?.request : undefined;
		if (message.role !== "user" && id === undefined) return;
		const text = messageText(message);
		const i = pending.findIndex((request) => id === undefined ? request.text === text : request.id === id);
		const delivered = i === -1 ? undefined : pending.splice(i, 1)[0];
		// A new message after Stop is ordinary Pi; one queued before Stop is still Pair's, and stale.
		if (serving) close(serving.authority, "ended", "A different message was delivered.");
		if (!workingMode() && !delivered) { serving = undefined; syncTools(); return; }
		if (workingMode() && spec) {
			// Re-read the spec: one reopened by hand is Spec again, with its own contract and gates.
			show(ctx);
			if (specMode()) specTurnRevision = delivered?.planning?.revision ?? -1;
		}
		serving = delivered ?? unresolved(ctx, text);
		if (deferred && deferred.scope !== reviewScope(serving)) deferred = undefined;
		show(ctx);
		syncTools();
	});

	/** A model call Pair never recorded: it reads only. */
	const unresolved = (ctx: ExtensionContext, text: string): Request => ({ ...newRequest(ctx, text), paused: "Pair could not match this work to a user request. The user must send a fresh request before the model can act." });

	/** read sees the saved file. In Pair, the model is told when the editor holds unsaved changes to it, or cannot say. */
	pi.on("tool_result", async (event, ctx) => {
		const request = callRequest(event.toolCallId);
		if (pairing() && request && event.isError && [...SOURCE_TOOLS, "bash"].includes(event.toolName)) request.failed = true;
		if (event.isError || !pairing() || !liveRequest(request)) return;
		if (request && effective().driver === "model" && !request.guide && event.toolName === SHOW_CODE && event.input.mode === "annotate") request.review = true;
		// Keep only code actually read or presented in this response; never scan unrelated workspace files.
		const paths = event.toolName === "read" ? [String(event.input.path ?? "")]
			: event.toolName === SHOW_CODE ? ((event.input.ranges ?? []) as { path: string }[]).map((range) => range.path) : [];
		if (request?.profile?.driver === "human" && learns(request.profile)) for (const path of new Set(paths)) {
			try {
				const text = await readFile(resolve(ctx.cwd, path), "utf8");
				if (serving === request) (request.saved ??= new Map()).set(path, text);
			} catch { /* Missing code cannot be verified by the review gate. */ }
		}
		if (event.toolName !== "read") return;
		const target = landing(ctx.cwd, String(event.input.path ?? ""));
		if (!target) return;
		const root = realpathSync.native(ctx.cwd);
		const path = within(root, target) ? relative(root, target) : target;
		const modified = await unsaved(ctx, [path]).catch(() => undefined);
		if (modified === false) return;
		const note = modified ? `${path} has unsaved changes in the editor` : `Pair could not check the editor for unsaved changes to ${path}`;
		return { content: [{ type: "text" as const, text: `Pair: ${note}; this is the saved file. Ask the user to save it or paste the part that matters before commenting on it precisely.` }, ...event.content] };
	});

	/** pair_show_code refuses lines past the end and the model guesses where a file ends, so every read says. Pi core's read tool
	 * is the proper home for this; until it reports the editor's count, the result is augmented here, never replaced. */
	pi.on("tool_result", async (event, ctx) => {
		if (event.toolName !== "read" || event.isError || !showable()) return;
		const target = landing(ctx.cwd, String(event.input.path ?? ""));
		const content = target && await withLineCount(target, event.content);
		if (content) return { content };
	});

	pi.on("tool_call", (event, ctx) => {
		const owner = callRequest(event.toolCallId);
		const narrowed = workingMode() || !!serving || !!owner;
		if (narrowed && !supportedTool(event.toolName)) {
			const reason = `${event.toolName} is not a supported Pair capability. ${CHECKS_UNAVAILABLE}`;
			if (liveRequest(owner)) refuse(ctx, owner, reason);
			return { block: true, reason };
		}
		if (narrowed && !localRead(event.toolName)) {
			try { requireEffect(event.toolCallId); }
			catch (error) {
				if (liveRequest(owner)) refuse(ctx, owner, (error as Error).message);
				return { block: true, reason: (error as Error).message };
			}
		}
		if (narrowed && localRead(event.toolName) && owner && !liveRequest(owner)) return;
		if (finalising()) {
			const tools = currentContract(ctx)?.tools ?? [];
			if (!tools.includes(event.toolName)) return { block: true, reason: tools.length ? COMPILING : "Result already saved; wait for user review or answers." };
		}
		if (event.toolName === READ_SPEC && origin(READ_SPEC)?.path !== origin(ASK)?.path) return { block: true, reason: "pair_read is provided by another extension; Pair cannot guarantee saved-task-only access." };
		if (event.toolName === SHOW_CODE) {
			if (!showable()) return { block: true, reason: "Showing code in the editor is unavailable; cite path:line in text instead." };
			// Deferred task evidence permits notes on earlier owned changes, but never on a replaced model version.
			const input = event.input as { mode?: string; ranges?: { path?: string; start_line?: number; end_line?: number }[] };
			const slices = !specMode() && serving && !serving.guide && effective().driver === "model" ? evidence(serving) : [];
			if (!slices.length || input.mode !== "annotate") return;
			const spans = new Map(reviewChanges(slices).flatMap((file) => file.span && !file.changedSince
				? [[file.target, { path: file.path, ...file.span }] as const] : []));
			const outside = (input.ranges ?? []).find(({ path = "", start_line = 0, end_line = start_line }) => {
				const span = spans.get(landing(ctx.cwd, path) ?? "");
				return !span || start_line < span.start_line || end_line > span.end_line;
			});
			if (!outside) return;
			trace(ctx, "note_blocked", { request: serving?.id, range: outside });
			const allowed = [...spans.values()].map((span) => `${span.path}:${span.start_line}-${span.end_line}`).join(", ") || "none yet";
			return { block: true, reason: `Notes explaining the model's changes go only on the changed lines (${allowed}); ${outside.path}:${outside.start_line} is not one of them. `
				+ "Cite other code as path:line in text." };
		}
		if (!specMode()) {
			const request = owner;
			if (!narrowed) return; // Ordinary Pi, including Pair home.
			// Pair, or a request it resolved still running after Stop: deny by default. Other handlers' refusals still apply.
			if (!permitted(event.toolName)) {
				trace(ctx, "tool_blocked", { tool: event.toolName, request: request?.id });
				const reason = refusal(event.toolName, request);
				if (request) refuse(ctx, request, reason);
				return { block: true, reason };
			}
			if (!SOURCE_TOOLS.includes(event.toolName)) return;
			// An early answer for a wrong file; the write itself is checked again where it happens.
			try {
				const path = String((event.input as { path?: unknown }).path ?? "");
				const target = landing(ctx.cwd, path);
				const slice = target && request!.slice?.targets.has(target) ? request!.slice : openSlice(ctx.cwd, [path]);
				checkWrite(slice, path);
			}
			catch (error) {
				trace(ctx, "write_blocked", { tool: event.toolName, request: request?.id, input: event.input });
				if (request) refuse(ctx, request, (error as Error).message);
				return { block: true, reason: (error as Error).message };
			}
			return;
		}
		if (event.toolName === ASK || event.toolName === READ_SPEC) return;
		if (READ_TOOLS.includes(event.toolName)) {
			// The files under .pi/pi-pair are the developer's view of the spec; the contract is the model's.
			const home = join(ctx.cwd, HOME);
			const inside = strings(event.input).find((value) => { const path = resolve(ctx.cwd, value); return path === home || path.startsWith(home + sep); });
			if (inside === undefined) return;
			trace(ctx, "read_blocked", { tool: event.toolName, path: inside });
			return { block: true, reason: `Nothing under ${HOME} is read in Spec: the contract carries the spec's content, and pair_write changes it.` };
		}
		if (event.toolName !== WRITE) {
			const reason = "Spec plans, it never implements. Only local reading and supported Pair tools are available; no shell, web, source edits or delegation.";
			trace(ctx, "tool_blocked", { tool: event.toolName });
			if (owner) refuse(ctx, owner, reason);
			return { block: true, reason };
		}
		const contract = owner?.planning?.contract;
		try {
			if (!contract) throw new Error(STOP);
			validateWrite(loadSpec(ctx.cwd), event.input, contract.phase === "finalise" ? contract.task ?? undefined : undefined, contract.phase === "order");
		} catch (error) {
			trace(ctx, "write_blocked", { phase: contract?.phase, input: event.input });
			return { block: true, reason: (error as Error).message };
		}
		// Scope confirmation happens in execute, where direct and nested calls cannot bypass it.
	});

	pi.on("before_agent_start", async (event, ctx) => {
		await adapter;
		if (!workingMode()) return;
		if (waiting === "review") waiting = undefined; // A new request ends the review.
		show(ctx); // Reads the files, so a hand edit that reopened the spec is seen here, before the tools are set.
		syncTools();
		const fallback = showable() && pi.getActiveTools().includes(SHOW_CODE) ? "" : "\nShowing code in the editor is unavailable; cite path:line in text instead.";
		if (pairing() && !spec) return { systemPrompt: `${event.systemPrompt}\n\nPair is on without a spec. Pair tools are available; no spec is being written.${fallback}` };
		if (pairing()) return { systemPrompt: `${event.systemPrompt}\n\n${working(ctx)}${fallback}` };
		try { specTurnRevision = loadSpec(ctx.cwd).state.revision; } catch { specTurnRevision = undefined; }
		return { systemPrompt: `${event.systemPrompt}\n\nPair Spec: plan and agree, never implement. Follow the hidden turn contract.${fallback}`, message: hidden(ctx) };
	});

	/** Pairing with an approved spec: the plan is in the prompt, and the ordinary tools are back. */
	function working(ctx: ExtensionContext) {
		const snapshot = loadSpec(ctx.cwd);
		const current = nextTask(snapshot.view);
		return `Pair is on with the approved spec ${specPath()}; the selected task and related-task summaries are below. Use pair_read only when another task's full detail is needed. The Markdown file is only a generated view.\n`
			+ specContext(snapshot, current?.id) + "\n\nPause at the time chosen in the profile, with a brief interim summary. Call pair_report when returning finished or blocked task work to the user, with actual check results and gaps, not at every pause. Never start another task or mark it done. Present the model's changes for user review when returning task work; tests follow the testing style.";
	}

	pi.on("context", (event, ctx) => {
		// A contract from an earlier step never survives into a later request, including after exiting Pair.
		const messages = event.messages.filter((message) => message.role !== "custom" || (message.customType !== CONTRACT
			&& !(message.customType === ENTRY && message.display === false))); // UI-hidden evidence is not a model instruction.
		if (specMode() && (!serving || liveRequest(serving))) {
			messages.push({ role: "custom", ...hidden(ctx), timestamp: Date.now() });
			return { messages };
		}
		// Ordinary Pair: one contract on every model call, tool continuations included, for the request being served.
		if (pairing() && !serving) serving = unresolved(ctx, "");
		if (serving) messages.push({ role: "custom", customType: CONTRACT, display: false, timestamp: Date.now(),
			content: pairGuidance(pairContract(serving, effective(), stale(serving), showable() && capabilities.has(NEEDS.annotate), !unsupportedPermissions())) });
		return { messages };
	});
}

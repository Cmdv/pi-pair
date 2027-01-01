/** Pair's non-capturing overlay. Pi keeps its prompt; Pair routes navigation and shared cancellation unless a Pi dialog is up. */
import { type ExtensionAPI, type ExtensionCommandContext, type ExtensionContext, type InputEvent } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, Key, matchesKey, parseKey, truncateToWidth, type OverlayHandle, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { pairFocus } from "../../integrations/editor/adapter.ts";
import { busyMessage, userMessage } from "../../core/messages.ts";
import { emptyConversation, modelSetupNeeded, previousSession, sessionAvailable } from "../../integrations/pi/sessions.ts";
import type { SessionReference } from "../../core/storage/global/sessions.ts";
import type { GlobalProject } from "../../core/storage/global/catalog.ts";
import { editProjectLocation, deleteSavedProject } from "../../app/projects/manage.ts";
import type { PlanRecord } from "../../core/storage/model.ts";
import { approved, findTask, initialOutlineReady, workable } from "../../core/plans/plan.ts";
import * as store from "../../app/workspace/queries.ts";
import { createPlan, createWork } from "../../app/workspace/commands.ts";
import { defaultProfile, type Profile } from "../../core/work/profile.ts";
import { DRIVE_UNAVAILABLE } from "../../core/projects/directory.ts";
import { contextTask, learningActive, learningEnabled } from "../../core/work/presentation.ts";
import type { ProfileTarget } from "../pages/settings/profile.ts";
import { planImpact } from "../../app/workspace-runtime.ts";
import { reviewKey } from "../components/review/navigator.ts";
import { leaveWelcome } from "../pages/home/pull.ts";
import { advanceHomeMotion, homeFrameMs, releaseHomeArt } from "../pages/home/animation.ts";
import { createPlanActions } from "../pages/plans/actions.ts";
import { briefKey } from "../pages/plans/brief.ts";
import { focusQuestions, planQuestionKey, questionsFocused } from "../pages/plans/questions.ts";
import { createWorkActions } from "../pages/work/actions.ts";
import { createReviewActions } from "../pages/work/review-actions.ts";
import type { PageActionHost } from "./action-host.ts";
import { ENTRY, type PromptRequest, type Shell } from "../../app/session.ts";
import { painter, safeText } from "../theme/paint.ts";
import { isLabel, stateMark } from "../components/status.ts";
import { NEW_WORK_KEY } from "../components/sheet.ts";
import { pageColour } from "../theme/pages.ts";
import { frame, atPage } from "./frame.ts";
import { homeOf, unreadKey, TALK, type Home, type Place } from "../../app/requests/routing.ts";
import { filterOf, fits, isListModal, PARENT, PLACES, showsItem, listy, workDetail, hasTaskWorkflow, subjectOf, ownsView, routeOf, foreignWork, viewSnapshot, tabAvailable, planOf, type Ask, type CardsReturn, type LessonPlace, type LessonReturn, type Ctx, type Modal, type Nav, type Rect, type State, type TalkPanel } from "./state.ts";
import { presentWork } from "./presentation.ts";
import { learningStartPrompt, lessonView, LEARNING_OFF, LEARNING_ON } from "../pages/learning/page.ts";
import { lessonOverview, overviewRow } from "../pages/learning/overview.ts";
import { hit, move, moveRows, scrollbar, hideScrollbars, scrollTo, scrollKey } from "./navigation.ts";
import { choose, formKey, modalOptions } from "../components/modal.ts";
import { openQuestionsPane, questionKey } from "../components/question-pane.ts";
import { panelKey, type PanelItem } from "../components/action-panel.ts";
import { dialogOptions, manageMenu } from "../components/dialog.ts";
import { moveSettings, selectSection } from "../pages/settings/settings.ts";
import { boundChat, boundSelection, chatRows, nativeChatRows, nativeInputFocused, scrollNativeChat, watchLayout, watchPromptMouse } from "../../integrations/pi/layout.ts";
import { pairTheme } from "../theme/native.ts";
import { pairPrompt, type PromptDock } from "../../integrations/pi/prompt.ts";
import { chatQueue, inLearningThread, invalidateConversation, words } from "../conversation/conversation.ts";
import { activityAnimating, planActivity } from "../conversation/activity.ts";
import { canStartElsewhere, nextUp, openTaskWarning, workActions, workBusy, workStatus } from "../pages/work/page.ts";
import { lessonOf, readerIdentity, savedCardsOf } from "../pages/learning/cards.ts";
import { readingOf, readingQuestion, readingTextKey, stepListKey, stepTextKey } from "../pages/learning/steps.ts";
import { threadTitle } from "../pages/learning/reader.ts";
import { referenceIds } from "../../core/learning/subjects.ts";
import { findLesson, journeyFor, lessonOfCard, lessonsOf, stepOfCard } from "../../core/learning/lesson.ts";
import { shortTaskName, workspaceColumns, tasksFoldedByDefault } from "../components/workspace-layout.ts";
import { workPanel, workTaskRows } from "../components/task-layout.ts";
import { cardsView, collectionFor, collectionOf, EARLIER, intervalPages, openReader, selectedPage } from "../pages/work/cards.ts";
import { showTask, savedPlanConversation } from "../pages/plans/page.ts";
import { chooseSetup, goalDraft, setupBack, setupKey, type WorkSetup } from "../pages/work/setup.ts";
import { textDialog, textEditor } from "../components/text-input.ts";
import { viewportKey } from "../components/modal-frame.ts";
import type { Run } from "../../app/requests/run.ts";
import { atQuestion, displayedReplies, replyHome } from "./unread.ts";
import { helpContext } from "../help/content.ts";
import { helpEntry, helpFrame, helpKey, helpMouse, isHelpKey, openHelp } from "../help/reader.ts";

export type PairView = ReturnType<typeof createView>;
/** Plain intent can cross Pi's runtime replacement; no callbacks or captured request grants. */
type LearningSelection = LessonPlace & { step: string; pathRevision: number; pathId?: string };
type WorkCardSelection = { group: string; card: string; revision: number };
type Handoff = import("../../core/learning/handoff.ts").Handoff;
type Interaction = { id: string; resume?: string; created?: true; place: Place; task?: string; contextId?: string; lesson?: LearningSelection; workCard?: WorkCardSelection; outline?: boolean; retryRevision?: number; answer?: true | string[]; send?: PromptRequest; action?: { kind: "work" | "learning" | "work-card" | "lesson-choice"; label: string; handoff?: Handoff; taskHandoff?: import("../../core/learning/handoff.ts").TaskHandoff }; input?: Pick<InputEvent, "text" | "images"> };
type Destination = { title: string; kind: "work" | "plan"; id?: string };
const destinationName = (item: Destination) => `${item.kind === "work" ? "Work" : "Plan"} · ${item.title}`;
// Other interactions (e.g. grading a saved choice) can be entirely local. Their actual model calls gate themselves.
function sendsImmediately(request: Interaction): boolean {
	const { created, input, send, outline, retryRevision, action } = request;
	return !!(created || input || send || outline || retryRevision !== undefined || action &&
		(["Start learning", "Start task", "Start lesson", "Check my changes"].includes(action.label) || action.handoff?.implement || action.taskHandoff));
}
class SavedWorkActivationError extends Error {
	readonly item: store.Entry;
	readonly cwd: string;
	constructor(item: store.Entry, cwd: string, reason: string) {
		super(`Work “${item.title}” was saved with its name, goal and profile, but starting it did not complete. ${reason}`);
		this.item = item; this.cwd = cwd;
	}
}
const TOGGLE = "\x1b[47;7u";
const arrow = (data: string) => matchesKey(data, Key.up) ? "up" : matchesKey(data, Key.down) ? "down" : matchesKey(data, Key.left) ? "left" : matchesKey(data, Key.right) ? "right" : undefined;
const fresh = (): State => ({ place: "home", visited: {}, sel: {}, open: new Set(), prompt: false, frame: 0, rects: [], navRects: [], scroll: {}, scrollbars: {}, filters: {}, modalSel: 0, unread: new Set(), replyHomes: new Map() });
export function createView(pi: ExtensionAPI, shell: Shell, sync: (ctx: ExtensionContext) => void, permissions: import("../../permissions/index.ts").Permissions, start: (ctx: ExtensionContext) => Promise<void>, switchProject: (ctx: ExtensionContext, project: GlobalProject, mark: { activity: number; generation: number }) => Promise<void>, activity: () => number) {
	let ctx: ExtensionContext | undefined, tui: TUI | undefined, handle: OverlayHandle | undefined, foreign = false;
	let s = fresh(), last = { w: 100, h: 30 }, unsub: (() => void) | undefined, restoreMouse: (() => void) | undefined, restoreLayout: (() => void) | undefined, timer: ReturnType<typeof setInterval> | undefined;
	let followed: string | undefined, promptBeforeDialog = false, prompt: ReturnType<typeof pairPrompt> | undefined;
	let afterStop: { run: Run; start(): void } | undefined;
	const taskBookmark = (workId: string, taskId: string, place: Place) => `${workId}/task/${taskId}/${place}`;
	let restoreChat: (() => void) | undefined, theme: ReturnType<typeof pairTheme> | undefined;
	let selection: ReturnType<typeof boundSelection> | undefined;
	let rendered: { key: unknown[]; lines: string[] } | undefined, workingMessage: string | undefined, presentedAsk: Ask | undefined;
	let lastLines: string[] = [];
	// Saved Plan asks are rebuilt as answers settle; retain alternate custom text only in this Pi process.
	const planOtherDrafts = new Map<string, Record<string, string>>();
	const online = () => !shell.active || !ctx || shell.projectReady(ctx.cwd);
	const offlineFrame = (width: number) => [DRIVE_UNAVAILABLE, "", "Reconnect the original project directory to continue.", "Nothing will be sent or changed while it is unavailable."].map((line) => truncateToWidth(line, width));
	const native = () => s.place === "talk" && !!s.nativeChat;
	const composing = () => s.prompt && !s.error && !s.modal && !s.help;
	function helpShortcut(data: string) {
		const modal = s.modal, typing = !modal && (composing() || filterOf(s).typing || questionsFocused({ s }) && !!s.planQuestions?.ask.input
			|| s.inPanel && s.changes?.model?.typing) || isListModal(modal) && modal.filter.typing
			|| modal?.kind === "form" && modal.field < 2 || modal?.kind === "work-setup" && !!modal.controls[s.modalSel]?.input
			|| modal?.kind === "ask" && !!modal.input;
		return isHelpKey(data, !typing);
	}
	const textInputs = new Map<AbortController, Modal | undefined>();
	function newInput() {
		const state = s, generation = shell.generation;
		const active = () => {
			if (s !== state || generation !== shell.generation || !tui || !shell.on || foreign || s.error || s.help || (s.prompt && !s.modal) || !online() || nativeInputFocused(tui)) return false;
			const modal = s.modal;
			if (modal?.kind === "work-setup") return !modal.committed && modal.controls[s.modalSel]?.input === input;
			if (modal?.kind === "form") return !modal.pending && (modal.field === 0 ? modal.name : modal.field === 1 ? modal.goal : undefined) === input;
			if (modal?.kind === "ask") return modal.input === input;
			if (isListModal(modal)) return modal.filter.typing && modal.filter.input === input;
			return !modal && (filterOf(s).typing && filterOf(s).input === input || (s.place === "plan" || s.place === "task") && questionsFocused({ s }) && s.planQuestions?.ask.input === input);
		};
		const input = textEditor(tui!, ctx!.ui.theme, { keybindings: () => prompt?.keybindings(), isActive: active, onError: (message) => ctx?.ui.notify(message, "error"), onPaste() {
			const modal = s.modal, filter = isListModal(modal) ? modal.filter : filterOf(s);
			if (filter.input === input) filter.query = input.getExpandedText().replace(/\n/g, " ");
			if (modal?.kind === "work-setup") { modal.controls[s.modalSel]?.changed?.(); modal.error = ""; }
			if (modal?.kind === "form") modal.error = "";
			s.reveal = true; redraw();
		} });
		return input;
	}
	async function readText(next: ExtensionContext, label: string, signal?: AbortSignal, initial?: string, title?: string) {
		const controller = new AbortController(), state = s, generation = shell.generation;
		const cancelled = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
		textInputs.set(controller, s.modal);
		try { const value = await textDialog(next, label, cancelled, () => Math.max(3, last.h - 5), initial, title); return !cancelled.aborted && s === state && generation === shell.generation ? value : undefined; }
		finally { textInputs.delete(controller); }
	}
	const rows = () => chatRows(tui!, ctx!.ui.getEditorText(), prompt?.height(), native() && shell.on ? 4 : 0);
	let focusConnection: typeof shell.editor.connection | undefined, reportedNavigation: boolean | undefined, enterAfter = 0;
	const c = (width = last.w): Ctx => ({ redraw, switchForeignWork(workId, projectId) {
		const view = c(), item = subjectOf(view);
		if (!foreignWork(view) || s.previewProject?.projectId !== projectId || item?.kind !== "work" || item.id !== workId) throw new Error("The selected Work changed. Choose it again.");
		openForeignWork(item);
	}, repaint, visibleFrame: false, p: painter(ctx!.ui.theme, !s.modal && !s.error, pageColour(s.place)), t: ctx!.ui.theme, s, w: width, h: s.place === "plan" ? last.h : undefined, shell, ctx: ctx!, permissions });
	function redraw() {
		try { return store.painting(redrawFrame); }
		catch (error) { failed(error, false); try { tui?.requestRender(); } catch { /* Retired terminal. */ } }
	}
	/** Like Pi's ScrollView, wheel/scrollbar input only changes geometry and queues paint.
	 * Saved-data validation belongs to the coalesced frame, not every wheel packet. */
	let reviewCheckPending = false;
	function repaint() { rendered = undefined; reviewCheckPending = true; tui?.requestRender(); }
	function validateReviews() {
		if (s.modal?.kind === "review" && !s.modal.valid()) close(false);
		if (s.changes && !s.changes.model.valid()) closeChanges();
	}
	function redrawFrame() {
		rendered = undefined;
		if (!tui) return;
		if (!online()) { tui.requestRender(); return; }
		if (!s.help) { validateReviews(); reviewCheckPending = false; }
		// Reveal each new question once, without replacing another interaction or discarding a draft.
		const ask = s.ask;
		if (!s.help && shell.on && ask && ask !== presentedAsk && (!ask.home || atQuestion(s, ask.home, home())) && !foreign && !nativeInputFocused(tui) && !permissions.count && !s.modal && !s.error && !filterOf(s).typing && !s.planQuestions?.ask.input && !(s.inPanel && s.changes?.model?.typing) && !(s.prompt && ctx?.ui.getEditorText())) {
			presentedAsk = ask;
			s.prompt = false; s.modal = ask; openQuestionsPane(s, ask);
			delete s.scroll.modal; delete s.scroll.modalChoice; delete s.scroll.modalTab;
		}
		if (!s.help && (!shell.on || foreign || s.modal || s.error || native())) selection?.reset();
		theme?.refresh(shell.on);
		// Native permission UI makes Pair foreign (or hidden), but its queue still owns the wait.
		const message = permissions.count ? `⚠ Waiting for your permission · ${permissions.home}${permissions.count > 1 ? ` · ${permissions.count} queued` : ""}`
			: shell.on && !foreign && s.ask ? "? questions · Waiting for your answers" : undefined;
		if (message !== workingMessage) { workingMessage = message; ctx?.ui.setWorkingMessage(message); }
		const inlineAnswer = (s.place === "plan" || s.place === "task") && questionsFocused({ s }) && !!s.planQuestions?.ask.input;
		const connection = shell.editor.connection, navigation = shell.on && !s.help && !s.prompt && !foreign && !s.modal && !s.error && !filterOf(s).typing && !inlineAnswer;
		if (connection !== focusConnection || navigation !== reportedNavigation) {
			focusConnection = connection; reportedNavigation = navigation;
			void connection.then(async (connected) => {
				if (!tui || connection !== focusConnection || navigation !== reportedNavigation || !connected?.capabilities.has("pair_focus") || connected.signal.aborted) return;
				await pairFocus(connected.send, navigation, connected.signal);
			}).catch((error) => { if (tui && connection === focusConnection) ctx?.ui.notify(safeText(userMessage(error)), "warning"); }).catch(failed);
		}
		tui.requestRender();
	}
	function failed(error: unknown, repaint = true) {
		if (!online()) { if (repaint) tui?.requestRender(); return; }
		const text = safeText(userMessage(error));
		if (shell.on && error instanceof SavedWorkActivationError) {
			askModal({ kind: "choice", title: "Work saved · start incomplete", text, options: [["Reopen Work", () => {
				if (ctx!.cwd !== error.cwd) throw new Error("Return to this Work's project before reopening it.");
				const item = store.entryOf(error.cwd, error.item.id); if (!item) throw new Error("This Work is no longer available.");
				pick(item); ready(true);
			}], ["Close", () => {}]] }); return;
		}
		if (!shell.on) { try { if (ctx?.hasUI && ctx.mode === "tui") void ctx.ui.select(`Pair error\n\n${text}`, ["Close"]).catch(() => {}); else ctx?.ui.notify(text, "warning"); } catch { /* Retired session. */ } return; }
		s.error = { text: s.error && !s.error.text.includes(text) ? `${s.error.text}\n\n${text}` : text, prompt: s.error?.prompt ?? s.prompt, top: 0, end: 0 };
		s.prompt = false; if (repaint) redraw();
	}
	function dismissError() { const error = s.error; s.error = undefined; s.scrollbars.error?.dispose(); delete s.scrollbars.error; s.rects = []; s.navRects = []; if (error) s.prompt = error.prompt; redraw(); }
	function run(action: () => unknown) {
		if (!online()) return;
		const generation = shell.generation;
		try {
			const value = action();
			if (value && typeof (value as PromiseLike<unknown>).then === "function") void Promise.resolve(value).then(() => { if (generation === shell.generation) redraw(); }).catch((error) => { if (generation === shell.generation) failed(error); });
		} catch (error) { failed(error); }
		redraw();
	}
	function toPrompt(on: boolean) { s.prompt = on && (!s.previewProject || !!foreignWork(c())); redraw(); }
	function showHelp() {
		if (s.help || !ctx || !shell.on) return;
		s.help = openHelp(helpContext(c()), lastLines);
		redraw();
	}
	function closeHelp() { s.help = undefined; redraw(); }
	function close(restore = true) {
		const modal = s.modal;
		s.scrollbars.modal?.dispose(); delete s.scrollbars.modal;
		if (modal?.kind === "settings") modal.top = s.scroll.modal ?? 0;
		s.modal = undefined; s.modalSel = 0; delete s.scroll.modal; delete s.scroll.modalChoice; delete s.scroll.modalTab;
		if (modal?.kind === "choice" || modal?.kind === "review") modal.close?.();
		if (restore && modal?.kind === "choice" && modal.returnChoice) {
			s.modal = modal.returnChoice.modal; s.modalSel = modal.returnChoice.selected; s.scroll.modal = modal.returnChoice.top; s.scroll.modalChoice = s.modalSel;
		} else if (restore && modal?.returnSetup) {
			s.modal = modal.returnSetup.draft; s.modalSel = modal.returnSetup.selected; s.scroll.modal = modal.returnSetup.top;
		} else if (restore && modal?.returnSettings) {
			s.modal = modal.returnSettings; s.scroll.modal = modal.returnSettings.top;
			s.modalSel = Math.max(0, modal.returnSettings.controls.findIndex(control => control.id === s.sel.settings));
		} else if (restore && modal?.kind === "settings") s.prompt = modal.prompt;
	}
	function go(place: Place, resume = false, preserveScroll = false) {
		selection?.reset();
		if (place === "settings") {
			s.sel.settings = "section:1";
			askModal({ kind: "settings", section: 1, controls: [], prompt: s.prompt, top: 0 }); toPrompt(false); return;
		}
		if (s.place === "home" && place !== "home") leaveWelcome(s);
		if (place !== s.place) shell.unwatch();
		if (place === "task" && !s.task) return;
		if (s.previewProject?.kind !== (PARENT[place] ?? place)) s.previewProject = undefined;
		keepCard(); close(false); hideScrollbars(s); s.chatFocus = undefined;
		// Home has no task list: a list focus left from a Work would swallow the tree's first →.
		if (place === "home") s.listFocus = false;
		// New chat visits start at the latest message; bookmarks and cards preserve their reading position.
		const chatLanes = place === "talk" || place === "tasks" ? ["main"] : place === "work" || place === "learn" ? ["main", "side"] : place === "plan" || place === "task" ? ["side"] : [];
		if (!preserveScroll) for (const lane of chatLanes) { const key = pageScroll(place, lane); delete s.scroll[key]; delete s.scroll[`${key}:end`]; delete s.chatMessage?.[key]; }
		if ((place === "learn" || place === "work") && !preserveScroll) reopenCard(place);
		if (place === "task" && !resume) { delete s.scroll[pageScroll(place)]; delete s.scroll[pageScroll(place, "side")]; delete s.scroll[`${pageScroll(place, "side")}:fixed`]; s.sel.task = undefined; }
		s.place = place; s.visited[PARENT[place] ?? place] = place; s.came = undefined;
		if ((place === "work" || place === "learn" || place === "tasks") && s.routes?.work) s.routes.work.panel = place === "learn" ? "learning" : s.workTask || !hasTaskWorkflow(c()) ? "conversation" : "tasks";
		if ((place === "task" || place === "plan") && s.routes?.plan) s.routes.plan.taskId = place === "task" ? s.task : undefined;
		if (place === "talk" && !resume) { delete s.scroll["talk:main"]; s.sel.talk = undefined; }
		followCard(); redraw();
	}
	function rememberView() {
		const item = subjectOf(c()); if (!item || !["plan", "task", "work", "learn", "tasks"].includes(s.place)) return;
		const places = item.kind === "plan" ? ["plan", "task"] : ["work", "learn", "tasks"];
		const bookmark = (s.bookmarks ??= {})[item.id] = { place: s.place, task: s.task, stepRow: s.stepRow, workTask: s.workTask, browseTask: s.browseTask && { ...s.browseTask }, lesson: s.lesson && { ...s.lesson }, workCards: s.workCards && { ...s.workCards }, listFocus: s.listFocus, chatFocus: s.chatFocus,
			previewProject: s.previewProject && { ...s.previewProject }, cardScroll: structuredClone(s.cardScroll), chatMessage: { ...s.chatMessage }, panelSel: { ...s.panelSel }, zones: { ...s.zones },
			panels: { planChat: s.planChat, workPanel: s.workPanel, readerChat: s.readerChat, learnChat: s.learnChat, wideTalk: s.wideTalk, foldTasks: s.foldTasks, foldCards: s.foldCards, inPanel: s.inPanel, changesSelected: s.changesSelected, changesDescription: s.changesDescription },
			sel: Object.fromEntries(Object.entries(s.sel).filter(([key]) => places.includes(key))), scroll: Object.fromEntries(Object.entries(s.scroll).filter(([key]) => places.some((place) => key.startsWith(`${place}:`)))) };
		if (item.kind === "work" && s.workTask && (s.place === "learn" || s.place === "work")) {
			const task = (s.browseTask?.workId === item.id && s.browseTask.id) || viewSnapshot(c())?.works[item.id]?.contexts[s.routes!.work!.contextId]?.binding;
			const id = typeof task === "string" ? task : task && "taskId" in task ? task.taskId : undefined;
			if (id) s.bookmarks[taskBookmark(item.id, id, s.place)] = bookmark;
		}
	}
	function restoreView(id: string) {
		const saved = s.bookmarks?.[id]; if (!saved) return false;
		s.place = saved.place; s.task = saved.task; s.stepRow = saved.stepRow; s.chatFocus = saved.chatFocus; s.listFocus = saved.listFocus;
		if (["work", "learn", "tasks"].includes(saved.place)) { s.workTask = saved.workTask; s.browseTask = saved.browseTask && { ...saved.browseTask }; s.lesson = saved.lesson && { ...saved.lesson }; s.workCards = saved.workCards && { ...saved.workCards }; }
		s.previewProject = saved.previewProject && { ...saved.previewProject }; s.cardScroll = structuredClone(saved.cardScroll);
		Object.assign(s.chatMessage ??= {}, saved.chatMessage); Object.assign(s.panelSel ??= {}, saved.panelSel); Object.assign(s.zones ??= {}, saved.zones);
		const places = ["plan", "task"].includes(saved.place) ? ["plan", "task"] : ["work", "learn", "tasks"];
		for (const key of Object.keys(s.scroll)) if (places.some((place) => key.startsWith(`${place}:`))) delete s.scroll[key];
		Object.assign(s, saved.panels); Object.assign(s.sel, saved.sel); Object.assign(s.scroll, saved.scroll); s.visited[PARENT[s.place] ?? s.place] = s.place;
		return true;
	}
	function visit(place: Place) {
		rememberView(); s.routes ??= {}; s.note = undefined;
		if (place === "plan" && !s.routes.plan) {
			const linked = s.routes.work && store.entryOf(ctx!.cwd, s.routes.work.workId);
			const planId = linked?.kind === "work" && linked.planId;
			if (planId) s.routes.plan = { kind: "plan", planId };
		}
		if (place === "work" && !s.routes.work && s.routes.plan) {
			const works = store.entries(ctx!.cwd).filter((work) => work.kind === "work" && work.planId === s.routes!.plan!.planId).sort((a, b) => Number(!a.open) - Number(!b.open) || b.changed.localeCompare(a.changed));
			if (works.length === 1) { pick(store.entryOf(ctx!.cwd, works[0].id)!); return; }
			if (works.length > 1) {
				askModal({ kind: "choice", title: "Works in this Plan", text: "", anchor: "tab:work", options: works.map((work) => [ `${work.title} · ${work.learning ? "Learning" : "Build"} · ${work.status} · ${work.changed.slice(0, 16).replace("T", " ")}`, () => pick(store.entryOf(ctx!.cwd, work.id)!) ]) }); return;
			}
		}
		if (!tabAvailable(c(), place)) { s.note = place === "work" ? "Choose new Work in the selected Plan to create one." : "Choose a Plan on Home first."; redraw(); return; }
		const id = place === "plan" ? s.routes.plan?.planId : place === "work" ? s.routes.work?.workId : undefined;
		const saved = id ? s.bookmarks?.[id] : undefined;
		if (saved?.task) s.task = saved.task;
		go(saved?.place ?? s.visited[place] ?? place, true, true);
		if (id) restoreView(id);
		redraw();
	}
	function askModal(modal: Modal) {
		if (modal.kind === "ask") { presentedAsk = modal; s.prompt = false; }
		const parent = modal.kind === "choice" && modal.dialog?.kind === "confirm" && s.modal?.kind === "choice" && s.modal.dialog?.kind === "menu" ? { modal: s.modal, selected: s.modalSel, top: s.scroll.modal ?? 0 } : undefined;
		const settings = s.modal?.kind === "settings" ? s.modal : s.modal?.returnSettings;
		const setup = s.modal?.kind === "work-setup" ? { draft: s.modal, selected: s.modalSel, top: s.scroll.modal ?? 0 } : s.modal?.returnSetup;
		close(false); modal.returnSettings = settings; modal.returnSetup = setup; s.modal = modal;
		if (modal.kind === "choice" && parent) modal.returnChoice = parent;
		if (modal.kind === "choice" && !modal.anchor && !modal.reading && !modal.dialog) modal.options = dialogOptions(modal.options);
		s.modalSel = modal.kind === "choice" ? modal.anchor ? modal.selected ?? 0 : modal.choices?.length ? 0 : modal.selected !== undefined && modal.options[modal.selected] && !modal.disabled?.includes(modal.options[modal.selected][0]) ? modal.selected : Math.max(0, modal.options.findIndex(([label]) => !modal.disabled?.includes(label))) : 0;
		if (modal.kind === "action-panel") s.modalSel = modal.selected;
		if (modal.kind === "ask") openQuestionsPane(s, modal, modal.tab >= modal.questions.length);
		delete s.scroll.modal; redraw();
	}
	const home = () => s.previewProject && !foreignWork(c()) ? TALK : homeOf(atPage({ s, ctx: ctx!, shell }));
	/** The prompt's border redraws with every keystroke; like a frame, it reads the saved workspace once. */
	function promptDock(): PromptDock {
		if (!online()) return { label: DRIVE_UNAVAILABLE, hint: false };
		// Pi also measures its editor outside our overlay. A stale display must not escape that boundary or redirect input.
		try { return store.painting(dock); }
		catch (error) { failed(error, false); return { label: online() ? "Pair error" : DRIVE_UNAVAILABLE, hint: false }; }
	}
	function dock(): PromptDock {
		if (s.help) return { label: "Help", hint: false };
		if (s.error) return { label: "Pair error", hint: false };
		if (s.modal?.kind === "work-setup") return { label: s.modal.editing ? "Edit goals" : "Work setup", hint: false };
		if (pausedLearning()) return { label: "Lessons · Read-only · Learning off", hint: false };
		const busy = !!shell.runs.serving?.open || shell.runs.pending.length > 0 || !ctx!.isIdle(), text = ctx!.ui.getEditorText();
		const at = atPage({ s, ctx: ctx!, shell }), displayed = at.subject;
		// Only the dock uses the compact title; sending still captures the original home and task ID.
		const task = at.task && { ...at.task, name: shortTaskName(at.task.name) }, target = homeOf({ ...at, task });
		const learning = at.place === "learn" && displayed?.kind === "work";
		// A task's page sends to that task's discussion, the Plan page to the whole Plan's: name the one it is.
		const destination = learning && (at.step || at.card) ? target.label : s.place === "work" && at.card ? at.card.label : displayed?.kind === "plan" ? !displayed.open ? "Pi (finished Plan)" : target.key.startsWith("task:") ? target.label : `Plan · ${displayed.title}`
			: s.place === "tasks" ? "Task list" : task ? task.name : target.place === "learn" ? "Learning" : target.place === "talk" ? "Pi" : PLACES.find(([place]) => place === target.place)?.[1] ?? "Pi";
		const command = text.trimStart().startsWith("/"), label = command ? "Run command" : `${busy || shell.queue.length ? "Queue" : "Send"} to`;
		const state = permissions.count || s.ask || busy ? undefined : workStatus(c()), mark = state && isLabel(state) ? stateMark(state) : undefined;
		const status = permissions.count ? `⚠ Waiting for your permission${permissions.count > 1 ? ` (${permissions.count})` : ""}` : s.ask ? "? questions" : busy ? "working" : mark ? `${mark.glyph} ${mark.word}` : state;
		const compact = learning && !!at.lessonLabel && !command && !busy && !shell.queue.length;
		return { label: compact ? destination : label, destination: command || compact ? undefined : `${destination}${shell.queue.length ? ` (${shell.queue.length} queued)` : ""}`, status, tone: mark?.tone, hint: s.prompt || !s.modal && !filterOf(s).typing };
	}
	/** Typing on a narrow Learning page shows the conversation it was sent to; Show cards goes back. */
	function sent(target: Home, typed = false) {
		if (!shell.on) return;
		if (typed && (target.place === "learn" && s.place === "learn" || ["plan", "task"].includes(s.place) && ["plan", "task"].includes(target.place))) fold("talk", true);
		if (target.key === "talk" && s.place !== "talk") { const from = s.place; go("talk"); s.came = from; }
		redraw();
		if (typed) tui?.renderNow?.();
	}
	function dispatch(text: string, target = home(), purpose?: Parameters<Shell["dispatch"]>[3], scope?: Parameters<Shell["dispatch"]>[4], label?: string, systemNote = false) {
		if (!shell.dispatch(ctx!, text, target, purpose, scope, label, systemNote)) return;
		sent(target);
	}
	shell.holdModelAction = (label, retry) => {
		const item = ctx && shell.entry(ctx.cwd);
		return !!item && holdForModel(`${destinationName(item)} · ${label}`, retry);
	};
	// Custom button messages skip Pi's input event. Gate them here too, before creating any Run or changing ownership.
	shell.requestSession = (current, request) => {
		const subject = request.scope?.subject ?? request.home.subject ?? shell.subject;
		if (!shell.on) return false;
		if (request.home.key === "talk" || !subject || shell.ownsDestination(current.cwd, subject, request.scope?.step)) {
			const item = subject && store.entryOf(current.cwd, subject);
			return holdForModel(item ? `${destinationName(item)} · ${request.label}` : request.home.label,
				() => dispatch(request.text, request.home, request.purpose, request.scope, request.label, request.systemNote));
		}
		if (ctx !== current) throw new Error("The current session changed. Send the request again.");
		const item = store.entryOf(current.cwd, subject);
		if (!item) throw new Error("This item is no longer here.");
		openItem(item, { send: structuredClone(request) });
		return true;
	};
	function taskPlace(record: import("../../core/storage/model.ts").WorkRecord, id?: string) {
		const local = id ? Object.values(record.contexts).find(c => contextTask(c) === id) : record.contexts[record.selectedContextId];
		return learningEnabled(record, local) ? "learn" : "work";
	}
	function pausedLearning() {
		if (s.place !== "learn") return false;
		if (!showsItem(c()) || subjectOf(c())?.kind !== "work") return true;
		return !learningActive((ownsView(c()) ? c() : presentWork(c())).shell.work(ctx!.cwd));
	}
	/** Keep an open reader (including a planless goal's implicit Lesson) and its draft in place. */
	function refreshLearning() {
		if (s.place !== "learn" && s.place !== "work" || s.workCards) return;
		const view = ownsView(c()) ? c() : presentWork(c());
		const place = learningActive(view.shell.work(ctx!.cwd)) ? "learn" : "work";
		if (place === s.place || s.place === "learn" && (readingOf(view).lesson || ctx!.ui.getEditorText())) return;
		shell.unwatch(); s.place = s.visited.work = place; s.chatFocus = undefined; s.inPanel = false;
		s.sel[place] = s.listFocus && view.shell.selection ? `work-task:${view.shell.selection}` : undefined;
		if (s.routes?.work) s.routes.work.panel = place === "learn" ? "learning" : "conversation";
	}
	function ready(focusPrompt = false) {
		const item = subjectOf(c()), view = item?.kind === "work" ? presentWork(c()) : undefined;
		const task = view?.shell.selectedTask(ctx!.cwd) ?? view?.shell.load(ctx!.cwd).tasks[0];
		s.workTask = !!task || undefined;
		if (task && !view!.shell.selectedTask(ctx!.cwd)) s.browseTask = { workId: item!.id, id: task.id };
		go(view ? taskPlace(view.shell.work(ctx!.cwd).origin!.record, task?.id) : "work"); toPrompt(focusPrompt); enterAfter = Date.now() + 500;
	}
	/** Opening the task list starts on its topmost box; coming Back from a task lands on that task's card. */
	function workOverview() {
		const selected = s.browseTask?.id ?? shell.selection;
		s.listFocus = true; s.chatFocus = undefined; s.inPanel = false;
		s.sel[s.place] = selected ? `work-task:${selected}` : undefined; s.reveal = true; toPrompt(false); redraw();
	}
	async function openWorkTask(id: string) {
		const entry = subjectOf(c()), state = viewSnapshot(c());
		if (!entry || entry.kind !== "work" || !state || !findTask(store.presentationTasks(state, entry.id), id)) throw new Error("Choose an existing task in this Work first.");
		rememberView(); keepCard();
		s.browseTask = { workId: entry.id, id }; s.workTask = true; s.sel.work = s.sel.learn = undefined; s.lesson = undefined; s.workCards = undefined; s.stepRow = undefined; s.inPanel = false; s.listFocus = true;
		const place = taskPlace(state.works[entry.id], id), key = taskBookmark(entry.id, id, place);
		if (s.bookmarks?.[key]?.place === place && restoreView(key)) { s.browseTask = { workId: entry.id, id }; s.reveal = false; }
		else go(place);
		// A bookmark can contain the row clicked when leaving this task.
		if (!s.lesson && !s.workCards) { s.listFocus = true; s.chatFocus = undefined; s.inPanel = false; }
		if (s.listFocus) s.sel[s.place] = `work-task:${id}`;
		toPrompt(false);
	}
	function setupWork(entry?: store.Entry, linkedPlan?: store.Entry) {
		const owner = shell.subject, generation = shell.generation, before = { place: s.place, prompt: s.prompt }, cwd = ctx!.cwd;
		const state = store.snapshot(cwd), saved = entry ? store.workRecord(cwd, entry.id) : undefined;
		const allPlans = Object.values(state?.plans ?? {}), eligible = (plan: PlanRecord) => !plan.closed && workable(plan);
		const option = ({ id, title, revision, tasks }: PlanRecord) => ({ id, title, revision, firstTask: tasks[0]?.name });
		const plans = allPlans.filter(eligible).map(option);
		// Editing preserves the saved link even if the Plan can no longer start a new Work.
		const initialPlan = saved?.planId ? option(state!.plans[saved.planId]) : plans.find(plan => plan.id === linkedPlan?.id);
		const name = newInput(), intent = newInput();
		const hasLinkedWorks = (planId: string) => Object.values(store.snapshot(cwd)?.works ?? {}).some((work) => work.planId === planId);
		const suggestedName = (plan: { id: string; title: string }) => hasLinkedWorks(plan.id) ? "" : plan.title.slice(0, store.MAX_WORK_TITLE).replace(/[\uD800-\uDBFF]$/, "");
		let prefilled = !saved && initialPlan ? suggestedName(initialPlan) : "";
		name.setText(saved?.title ?? prefilled); intent.setText(saved?.intent ?? "");
		const currentSession = () => { if (ctx!.cwd !== cwd || shell.generation !== generation || shell.subject !== owner || !shell.active) throw new Error("The current item changed. Reopen setup."); };
		const modal: WorkSetup = { kind: "work-setup", step: "details", editing: !!saved, editingTitle: saved?.title, name, intent,
			mode: initialPlan ? "plan" : "none", plan: initialPlan, plans, hasPlans: !!allPlans.length,
			profile: structuredClone(saved?.profile ?? defaultProfile()), goals: (saved?.learningGoals ?? []).map((goal) => goalDraft(goal, newInput())), newInput,
			error: "", committed: false, controls: [], rects: [],
			validate(title, plan) {
				currentSession();
				if (plan && Object.values(store.snapshot(cwd)?.works ?? {}).some((work) => work.id !== saved?.id && work.planId === plan.id && work.title.trim().toLowerCase() === title.trim().toLowerCase())) throw new Error("A Work from this Plan already uses that name.");
				if (saved && store.workRecord(cwd, saved.id).revision !== saved.revision) throw new Error("This Work changed; reopen its settings before saving.");
				if (!saved && plan) {
					const current = store.planRecord(cwd, plan.id);
					if (current.revision !== plan.revision) throw new Error("The chosen Plan changed. Reopen setup and review its current context.");
					if (!eligible(current)) throw new Error("Accept every task in an open Plan before starting a linked Work.");
				}
			},
			selectPlan(plan) {
				if (!name.getExpandedText().trim() || name.getExpandedText() === prefilled) { prefilled = suggestedName(plan); name.setText(prefilled); }
			},
			async done(draft, plan) {
				if (saved) {
					await shell.runtime(cwd).controlWork({ workId: saved.id, revision: saved.revision }, { title: draft.title, intent: draft.intent, learningGoals: draft.learningGoals }, currentSession);
					if (shell.generation !== generation) return;
					close(); go(before.place); toPrompt(before.prompt); sync(ctx!); return;
				}
				const idle = () => { currentSession(); if (!ctx!.isIdle() || shell.runs.serving?.open || shell.runs.pending.length || shell.queue.length || shell.checking) throw new Error(busyMessage()); };
				const created = await createWork(cwd, draft.title, { intent: draft.intent, profile: draft.profile, learningGoals: draft.learningGoals, ...(plan ? { plan: { planId: plan.id, revision: plan.revision } } : {}) }, idle);
				if (shell.generation !== generation) {
					ctx?.ui.notify(savedWorkError(created, new Error("The current item changed after saving the Work.")).message, "warning"); return;
				}
				try {
					close(); pick(created); // A cancelled or failed activation leaves the saved Work available to open later.
					const record = store.workRecord(cwd, created.id);
					// Saving an empty Build Work sends nothing, so it must not adopt or switch a Pi session.
					if (record.profile.learning.enabled || record.planId && nextUp(presentWork(c())) || !record.planId && record.intent?.trim()) openItem(created, { created: true });
					else toPrompt(true);
				} catch (error) { failed(savedWorkError(created, error)); }
			},
			cancel() { close(); toPrompt(before.prompt); },
		};
		askModal(modal); toPrompt(false);
	}
	function setWorkRoute(item: store.Entry) {
		const record = store.workRecord(ctx!.cwd, item.id);
		(s.routes ??= {}).work = { kind: "work", workId: record.id, contextId: record.selectedContextId, panel: record.planId || record.outline?.length || record.profile.learning.enabled ? "tasks" : "conversation" };
	}
	function startItem(item: store.Entry, from?: Place) {
		if (subjectOf(c())?.id !== item.id) shell.unwatch();
		rememberView(); shell.select(ctx!, item.id); s.lessonSubmission = undefined; s.workTask = item.kind === "work" && !!shell.selection || undefined; s.routes ??= {};
		if (item.kind === "work") setWorkRoute(item); else s.routes.plan = { kind: "plan", planId: item.id };
		go(from && fits(from, item) ? from : item.kind === "work" ? "work" : "plan"); sync(ctx!);
	}
	/** Completed creation starts exactly one request; reopening a saved Work stays passive. */
	async function startCreatedWork(item: store.Entry) {
		s.browseTask = undefined; startItem(item); ready(true);
		const record = store.workRecord(ctx!.cwd, item.id), goal = record.intent?.trim();
		const send = async (text: string, target: Home, purpose?: Parameters<Shell["newRun"]>[3], scope?: Parameters<Shell["newRun"]>[4], label = text, systemNote = false) => {
			await shell.dispatchStart(ctx!, text, target, purpose, scope, label, systemNote); sent(target); toPrompt(true);
		};
		if (record.profile.learning.enabled) {
			const next = nextUp(c());
			if (next) { await shell.selectTask(ctx!, next.task.id); s.browseTask = undefined; setWorkRoute(item); ready(); }
			await send(learningStartPrompt(record.profile.learning.approach), { key: "learn", place: "learn", label: next?.task.name ?? "Learning", overview: true }, "guide", { subject: item.id, task: next?.task.id }, "Start learning", true);
		} else if (record.planId) {
			const next = nextUp(c());
			if (next) {
				await shell.selectTask(ctx!, next.task.id); s.workTask = true; setWorkRoute(item); ready();
				await send(`Begin task ${next.task.id}: ${next.task.name}.`, { key: "work", place: "work", label: `Work · ${record.title}` }, undefined, { subject: item.id, task: next.task.id }, `Beginning ${next.task.name}…`, true);
			}
		} else if (goal) await send(goal, { key: "work", place: "work", label: `Work · ${record.title}` }, undefined, { subject: item.id });
	}
	/** Finish the captured items before releasing their owner. Browsing a finished item stays passive. */
	async function finishItems(ids: readonly string[], save: () => Promise<unknown>) {
		const current = ctx!, generation = shell.generation, owner = shell.subject;
		const release = !!owner && ids.includes(owner);
		if (release) shell.requireIdle(current);
		await save();
		if (ctx !== current || generation !== shell.generation || shell.subject !== owner) return false;
		if (release) { await shell.retarget(current); sync(current); redraw(); }
		return true;
	}
	function offerClosePlan(chosen?: string) {
		const cwd = ctx!.cwd, generation = shell.generation, state = store.snapshot(cwd), subject = shell.subject;
		const planId = chosen ?? (subject && (state?.plans[subject] ? subject : state?.works[subject]?.planId)), plan = planId && state?.plans[planId];
		if (!plan || plan.closed) return;
		const impact = planImpact(state!, plan.id), linked = Object.values(state!.works).filter((work) => work.planId === plan.id);
		askModal({ kind: "choice", title: "Finish the Plan?", text: `Finish “${plan.title}” without finishing its Works. The Plan's tasks stay saved. Each Work keeps its completed tasks and learning progress and can carry on.\nLinked Works stay unchanged:\n${linked.map((work) => `- ${work.title}`).join("\n") || "None."}`, options: [["Cancel", () => {}], ["Finish", async () => {
			if (ctx!.cwd !== cwd || generation !== shell.generation || subjectOf(c())?.id !== plan.id) throw new Error("The current item or displayed Plan changed during confirmation; ask again.");
			await finishItems([plan.id], () => shell.runtime(cwd).closePlan({ planId: plan.id, revision: plan.revision }, true, impact));
		}]] });
	}
	function offerFinishClosures(workId: string) {
		const cwd = ctx!.cwd, generation = shell.generation, state = store.snapshot(cwd), current = state?.works[workId], plan = current?.planId && state?.plans[current.planId];
		if (!plan || !current) return;
		const linked = Object.values(state!.works).filter((work) => work.planId === plan.id), impact = planImpact(state!, plan.id);
		const selected = new Set<string>(); let closePlan = false;
		const warnings = () => linked.filter((work) => selected.has(work.id)).flatMap((work) => {
			const warning = openTaskWarning(work, plan); return warning ? [`${work.title}: ${warning}`] : [];
		});
		const finishSelected = () => {
			const chosen = linked.filter((work) => selected.has(work.id)), open = warnings();
			const apply = async () => {
				if (ctx!.cwd !== cwd || shell.generation !== generation || subjectOf(c())?.id !== workId || foreignWork(c())) throw new Error("The current item or displayed Work changed; review a fresh choice.");
				shell.requireIdle(ctx!);
				await finishItems([...selected, ...(closePlan ? [plan.id] : [])], () => shell.runtime(cwd).closeLinked({ planId: plan.id, revision: plan.revision }, chosen.map((work) => ({ workId: work.id, revision: work.revision })), closePlan, impact));
			};
			if (!open.length) return apply();
			const planChoice = `Plan “${plan.title}”: ${closePlan ? "finish" : "leave unchanged"}.`;
			askModal({ kind: "choice", title: "Finish selected Works?",
				text: [`“${current.title}” is already finished. Cancelling keeps it finished.`, planChoice,
					...chosen.map((work) => `Finish “${work.title}” and stop any model work running or waiting there.`), ...open, "Finish anyway?"].join("\n"),
				options: [["Finish", apply], ["Cancel", () => {}]] });
			return undefined;
		};
		const modal: Extract<Modal, { kind: "choice" }> = { kind: "choice", title: "Finish anything else?",
			text: `“${current.title}” is finished. Nothing is deleted. Select any Plan or Works to finish, then confirm with Finish. Other Works may still have tasks to do; you'll see their names before finishing. Finishing a Work stops model work running or waiting there. Cancel leaves everything else unchanged and keeps this Work finished.`,
			choices: [], confirmSelection: "Finish", disabled: ["Finish"], options: [["Finish", finishSelected], ["Cancel", () => {}]] };
		const update = () => { modal.disabled = selected.size || closePlan ? [] : ["Finish"]; };
		if (!plan.closed) modal.choices!.push({ label: `finish plan “${plan.title}”`, verbatim: true, selected: false, set(value) { closePlan = value; update(); } });
		for (const work of linked.filter((work) => work.status !== "finished")) modal.choices!.push({ label: `finish work “${work.title}”`, verbatim: true, selected: false,
			set(value) { if (value) selected.add(work.id); else selected.delete(work.id); update(); } });
		if (modal.choices!.length) askModal(modal);
	}
	shell.offerClosePlan = () => offerClosePlan();
	function deleteItem(item: store.Entry) {
		const cwd = ctx!.cwd, generation = shell.generation, revision = item.kind === "plan" ? store.planRecord(cwd, item.id).revision : store.workRecord(cwd, item.id).revision;
		// Delete is a database operation and doesn't need to wait for the model.
		const blockers = item.kind === "plan" ? Object.values(store.snapshot(cwd)?.works ?? {}).filter((work) => work.planId === item.id) : [];
		if (blockers.length) {
			askModal({ kind: "choice", title: `Cannot delete ${store.displayTitle(item)}`, text: `This Plan can't be deleted while these Works are linked:\n${blockers.map((work) => `- ${work.title}`).join("\n")}\nDelete those Works separately first. Nothing was changed.`, options: [["Back", () => {}]] }); return;
		}
		askModal({ kind: "choice", title: `Delete ${store.displayTitle(item)}?`,
			text: item.kind === "plan" ? "Delete this Plan and its Pair conversation. A Plan with linked Works can't be deleted. Source files, Pi conversations and global learning memory are kept. This cannot be undone." : "Delete this Work and all of its Pair-owned data: cards, conversation history, task progress, learning steps and saved change snapshots. The Plan and other Works are not changed. Source files, Pi conversations and global learning memory are kept. This cannot be undone.",
			options: [["Delete", async () => {
				if (ctx!.cwd !== cwd || shell.generation !== generation) throw new Error("The current item changed. Choose it again before deleting it.");
				if (!store.entryOf(cwd, item.id)) throw new Error("This item is no longer here.");
				const runtime = shell.runtime(cwd);
				if (item.kind === "plan") await runtime.deletePlan({ planId: item.id, revision });
				else await runtime.deleteWork({ workId: item.id, revision });
				if (shell.subject !== item.id) return;
				shell.generation++; shell.subject = shell.selection = undefined;
				shell.runs.clear(); shell.ledger.clear(); shell.returned = undefined; shell.nextInput = undefined;
				shell.persist();
				s.task = undefined; s.visited = {}; s.sel = {}; s.routes = {}; s.bookmarks = {}; s.open.clear();
				go("home"); sync(ctx!);
			}], ["Cancel", () => {}]] });
	}
	/** Browsing changes presentation only, even while another item is working. */
	function pick(item: store.Entry, _from?: Place) {
		if (subjectOf(c())?.id !== item.id) shell.unwatch();
		rememberView(); s.note = undefined;
		const active = store.activeProject(ctx!.cwd);
		if (item.project && item.project.id !== active?.projectId) {
			const latest = store.projectEntries(ctx!.cwd, item.project.id).find((entry) => entry.id === item.id && entry.kind === item.kind);
			if (!latest) throw new Error("This item is no longer available in that project.");
			close(); s.previewProject = undefined; go(item.kind === "plan" ? "plan" : "work", true);
			s.previewProject = { projectId: item.project.id, entryId: item.id, kind: item.kind }; s.workTask = undefined; s.browseTask = undefined; s.lesson = undefined; s.workCards = undefined;
			if (item.kind === "plan") (s.routes ??= {}).plan = { kind: "plan", planId: item.id };
			if (item.kind === "work") {
				const record = store.projectPresentation(ctx!.cwd, item.project.id)?.works[item.id];
				if (!record) throw new Error("This Work is no longer available in that project.");
				(s.routes ??= {}).work = { kind: "work", workId: record.id, contextId: record.selectedContextId, panel: record.planId || record.outline?.length || record.profile.learning.enabled ? "tasks" : "conversation" };
			}
			s.prompt = false; s.sel[s.place] = undefined;
			if (!restoreView(item.id)) rememberView(); redraw(); return;
		}
		const latest = store.entryOf(ctx!.cwd, item.id);
		if (!latest || latest.kind !== item.kind) throw new Error("This item is no longer here.");
		close(); s.previewProject = undefined; s.routes ??= {}; s.workTask = undefined; s.browseTask = undefined; s.lesson = undefined; s.workCards = undefined;
		const place = latest.kind === "plan" ? "plan" : "work";
		if (latest.kind === "plan") { s.routes.plan = { kind: "plan", planId: latest.id }; s.task = undefined; }
		else setWorkRoute(latest);
		s.sel[place] = undefined; go(place, true, true);
		if (!restoreView(latest.id)) {
			if (latest.kind === "plan") s.task = store.planRecord(ctx!.cwd, latest.id).tasks[0]?.id;
			else {
				const record = store.workRecord(ctx!.cwd, latest.id), local = record.contexts[record.selectedContextId], tasks = store.presentationTasks(store.snapshot(ctx!.cwd)!, latest.id).tasks;
				const saved = record.profile.learning.enabled && local.focus !== "build" && (local.lessonPath || local.path) ? tasks.find(task => task.id === contextTask(local) && !record.completedTasks?.includes(task.id)) : undefined;
				const task = saved ?? tasks.find(task => !record.completedTasks?.includes(task.id)) ?? tasks[0];
				if (task) void openWorkTask(task.id); else go(taskPlace(record));
			}
		}
		toPrompt(false);
	}
	/** Open a captured reply's saved conversation, without changing the Pi session owner or sending a request. */
	function returnReply(target = [...s.replyHomes].reverse().find(([key]) => s.unread.has(key))?.[1]) {
		if (!target) return;
		if (target.key === "talk") { go("talk"); return; }
		const item = target.subject && store.entryOf(ctx!.cwd, target.subject);
		if (!item) throw new Error("That reply's saved destination is no longer available.");
		if (target.place === "plan" || target.place === "task") {
			if (item.kind !== "plan") throw new Error("That reply's Plan is no longer available.");
			if (target.place === "task" && !store.planRecord(ctx!.cwd, item.id).tasks.some((task) => `task:${task.id}` === target.key))
				throw new Error("That reply's Plan task is no longer available.");
			pick(item);
			if (target.place === "task") { showTask({ s }, target.key.slice(5)); go("task"); }
			else go("plan");
			fold("talk", true);
			if (s.ask && atQuestion(s, s.ask.home, home())) askModal(s.ask);
			return;
		}
		if (item.kind !== "work" || !target.contextId || (target.key !== "work" && target.key !== "learn"))
			throw new Error("That reply's Work context is no longer available.");
		const work = store.workRecord(ctx!.cwd, item.id), context = work.contexts[target.contextId];
		if (!context) throw new Error("That reply's Work context is no longer available.");
		const taskId = contextTask(context);
		// pick snapshots the saved selection for send-time validation. Browse the reply
		// independently, just like a task-row click; never adopt it on navigation.
		if (!taskId && work.selectedContextId !== context.id) throw new Error("That Work conversation is no longer active. Reopen the Work from Home.");
		pick(item);
		s.lesson = undefined; s.workCards = undefined; s.inPanel = false; s.listFocus = false;
		s.sel.work = s.sel.learn = taskId ? `work-task:${taskId}` : undefined;
		s.workTask = true;
		s.browseTask = taskId ? { workId: item.id, id: taskId } : undefined;
		if (target.key === "learn") {
			go("learn");
			if (context.lessonPath) {
				const path = context.lessonPath, part = path.lessons.find((part) => part.id === target.lesson);
				if (target.pathId && target.pathId !== path.id || target.lesson && !part || target.stepId && !part?.steps.some((step) => step.id === target.stepId)) throw new Error("That reply's learning subject is no longer available.");
				if (part) openLesson(part.id, target.stepId, { native: true, ...(!target.stepId ? { subject: "step" } : {}) }); else openLesson();
				fold("talk", true); return;
			}
			const path = context.path, step = target.stepId ? path?.steps.find((part) => part.id === target.stepId) : target.card ? path?.steps[stepOfCard(path, target.card)] : target.lesson ? findLesson(path, target.lesson)?.step : target.step ? path?.steps[target.step - 1] : undefined;
			if (step) openLesson(step.id, target.card ?? (target.lesson ? `prose:${target.lesson}` : undefined), { lesson: target.lesson, collection: target.card ? target.reference ? "references" : "lesson" : undefined, subject: target.card || target.lesson ? "lesson" : "step" });
			else { if (target.stepId || target.lesson || target.card) throw new Error("That reply’s learning subject is no longer available."); openLesson(); }
			fold("talk", true);
		} else {
			s.workCards = undefined;
			go(target.place === "tasks" ? "tasks" : "work");
			if (target.card) {
				const found = collectionFor(ownsView(c()) ? c() : presentWork(c()), target.card);
				if (!found) throw new Error("That reply's Work card is no longer available.");
				openCards(found.id, target.card);
				fold("talk", true);
			} // Ordinary Work replies are in the main chat, not the Interval side panel.
		}
	}
	/** A saved card selection is display intent, never a captured lesson or source grant. */
	function learningSelection(): LearningSelection | undefined {
		if (s.place !== "learn" || subjectOf(c())?.kind !== "work") return undefined;
		const view = ownsView(c()) ? c() : presentWork(c()), direct = readingOf(view), selected = direct.legacy;
		if (direct.path && direct.lesson) return { native: true, task: direct.task, step: direct.lesson.id, lesson: direct.lesson.id, readStep: direct.selected?.id, pathId: direct.path.id, pathRevision: direct.path.revision, chat: s.lesson?.chat ?? (s.listFocus ? "lesson" : "step") };
		if (!selected.journey || !selected.step) return undefined;
		if (s.lesson?.card && !selected.card) throw new Error("The learning card changed. Choose it again.");
		return { task: selected.task, step: selected.step.id, lesson: selected.passage?.id, subject: selected.thread.stepId ? "step" : "lesson", collection: selected.card?.reference ? "references" : selected.collection, card: selected.card?.id.startsWith("prose:") ? undefined : selected.card?.id, readStep: selected.card?.id, pathRevision: selected.journey.revision, chat: s.lesson?.chat ?? (s.listFocus ? "lesson" : "step") };
	}
	/** A Work card selection is also display intent; the saved card is checked again after activation. */
	function workCardSelection(): WorkCardSelection | undefined {
		if (s.place !== "work" || !s.workCards) return undefined;
		const view = ownsView(c()) ? c() : presentWork(c()), item = subjectOf(c());
		const found = collectionOf(view, s.workCards.group);
		const card = found?.cards.find((entry) => entry.id === s.workCards!.card);
		const record = item?.kind === "work" ? viewSnapshot(c())?.works[item.id] : undefined;
		if (!found || !card || !record) throw new Error("The Work card changed. Choose it again.");
		return { group: found.id, card: card.id, revision: record.revision };
	}
	async function activateItem(request: Interaction) {
		const item = store.entryOf(ctx!.cwd, request.id);
		if (!item || shell.subject !== item.id) throw new Error("The selected Plan/Work changed. Choose it again.");
		if (item.kind === "work" && request.contextId && store.workRecord(ctx!.cwd, item.id).selectedContextId !== request.contextId) throw new Error("This Work's selected task changed. Choose it again before sending.");
		if (request.workCard && (item.kind !== "work" || request.place !== "work" || store.workRecord(ctx!.cwd, item.id).revision !== request.workCard.revision)) throw new Error("The Work card changed. Choose it again.");
		if ("setup" in request) throw new Error("Learning setup has been removed. Open the task or goal instead.");
		if (sendsImmediately(request) && holdForModel(`${destinationName(item)} in this Pi session`, () => activateItem(request), () => {
			if (request.input && !ctx!.ui.getEditorText()) { ctx!.ui.setEditorText(request.input.text); toPrompt(true); }
		})) return;
		if (request.created) {
			try { return await startCreatedWork(item); } catch (error) { throw savedWorkError(item, error); }
		}
		if (item.kind === "work" && request.task) await shell.selectTask(ctx!, request.task);
		const overview = s.lesson?.overview;
		s.browseTask = undefined; startItem(item);
		if (item.kind === "work") {
			// Sending from a card keeps the reader open on it, still returning where it was opened.
			const back = s.workCards?.back;
			s.workCards = undefined;
			if (request.workCard) {
				const found = collectionOf(c(), request.workCard.group) ?? collectionFor(c(), request.workCard.card);
				if (!found?.cards.some((entry) => entry.id === request.workCard!.card)) throw new Error("The Work card changed. Choose it again.");
				s.workCards = { group: found.id, card: request.workCard.card, ...(back ? { back } : {}) };
			}
		}
		if (item.kind === "work" && request.place === "learn") {
			s.lesson = undefined;
			if (request.lesson) {
				const task = shell.selectedTask(ctx!.cwd)?.id, journey = journeyFor(shell.work(ctx!.cwd), task), selected = request.lesson;
				if (selected.native) {
					const path = shell.work(ctx!.cwd).lessonPath, at = path?.lessons.findIndex((part) => part.id === selected.lesson) ?? -1, part = path?.lessons[at];
					if (task !== selected.task || !path || path.id !== selected.pathId || path.revision !== selected.pathRevision || !part || at > path.position || selected.readStep && !part.steps.some((part) => part.id === selected.readStep)) throw new Error("That lesson changed. Open it again before continuing.");
					s.lesson = { task, native: true, lesson: part.id, readStep: selected.readStep, chat: selected.chat, overview };
				} else {
				const step = journey?.steps.find((entry) => entry.id === selected.step);
				const origin = shell.work(ctx!.cwd).origin!, member = selected.card ? lessonOfCard(step, selected.card) : undefined, ref = selected.collection === "references";
				if (task !== selected.task || journey?.revision !== selected.pathRevision || !step || selected.lesson && !lessonsOf(step).some((p) => p.id === selected.lesson) || selected.card && (ref ? !referenceIds(origin.record, origin.contextId, step.id).includes(selected.card) : !member || selected.lesson && member.id !== selected.lesson)) throw new Error("The learning card changed. Choose it again.");
				s.lesson = { task, step: step.id, readStep: selected.readStep ?? selected.card, lesson: selected.lesson ?? member?.id, subject: selected.subject, card: selected.card, chat: selected.chat, overview };
				}
			} else if (!shell.selectedTask(ctx!.cwd) && (shell.work(ctx!.cwd).lessonPath || journeyFor(shell.work(ctx!.cwd), undefined))) {
				// The default goal landing is a Lesson (or a preserved legacy passage). Adopting a goal for an overview
				// conversation must not silently turn that prompt into a lesson reply.
				s.lesson = { overviewOnly: true };
			}
		}
		if (item.kind === "plan" && request.place === "task" && request.task) { s.task = request.task; go("task"); }
		if (item.kind === "work") {
			if (request.input || request.action && (request.task || request.place === "learn")) { s.workTask = true; go(request.place === "tasks" ? "tasks" : request.place === "learn" ? "learn" : "work"); }
			else ready();
		}
		toPrompt(false);
		if (request.action?.kind === "work-card") {
			const step = cardsView(c(), nav)?.step;
			if (!request.workCard || request.action.label !== "Check my changes" || !step?.labels.includes(request.action.label) || step.disabled?.includes(request.action.label)) throw new Error("The Work card action changed. Choose it again.");
			return workCard(request.action.label, request.workCard.card);
		}
		if (request.action?.handoff) return shell.handoffTry(ctx!, request.action.handoff);
		if (request.action?.taskHandoff) return shell.handoffTask(ctx!, request.action.taskHandoff);
		if (request.action?.kind === "lesson-choice") return chooseLesson(request.action.label || undefined);
		if (request.action?.kind === "learning") {
			const { step, continueGoal } = lessonView(c(), nav);
			if (request.action.label === "Continue goal" && continueGoal) return continueGoal();
			if (!step.labels.includes(request.action.label) || step.disabled?.includes(request.action.label)) throw new Error("The learning action changed. Choose it again.");
			return step.act(request.action.label);
		}
		if (request.action?.kind === "work") {
			const label = request.action.label;
			const learningStart = label === "Start learning" && request.place === "learn" && shell.lessonOpen(ctx!.cwd, item.id, shell.selection);
			if (!workActions(c()).includes(label) && !learningStart && nextUp(c())?.action !== label) throw new Error("The Work action changed. Choose it again.");
			return work(label);
		}
		if (request.retryRevision !== undefined && item.kind === "plan") {
			const warning = planActivity(c());
			if (request.outline) await shell.retryPlanOutline(ctx!, request.retryRevision);
			else if (request.task) await shell.retryPlanTask(ctx!, request.task, request.retryRevision);
			else throw new Error("Choose the current Plan task before trying again.");
			warning.dismiss(); return;
		}
		if (request.answer) return requestAnswer(request.answer === true ? undefined : request.answer);
		if (request.send) {
			const { text, home: target, purpose, scope, label, systemNote } = request.send;
			return dispatch(text, target, purpose, scope, label, systemNote);
		}
		if (request.outline) outline();
		if (request.input) {
			const { text, images } = request.input;
			// Bind before sending: another extension may await input while the user browses elsewhere.
			return shell.newRun(ctx!.cwd, text, home()).then((run) => {
				shell.nextInput = run;
				pi.sendUserMessage(images?.length ? [{ type: "text", text }, ...images] : text, { expandPromptTemplates: true });
			});
		}
	}
	/** Keep the original intent in this view while Pi handles /login or /model. No picker event sends it. */
	function holdForModel(destination: string, retry: () => unknown, cancel: () => void = () => {}, id?: string, cancelText?: string) {
		const current = ctx!, reason = modelSetupNeeded(current);
		if (!reason) return false;
		const state = s, generation = shell.generation, owner = shell.subject, place = s.place, target = unreadKey(home());
		const item = id ? store.entryOf(current.cwd, id) : subjectOf(c());
		const version = () => {
			if (!item) return;
			const saved = store.snapshot(current.cwd);
			if (item.kind === "plan") return saved?.plans[item.id]?.revision;
			const work = saved?.works[item.id];
			return work && `${work.revision}:${work.planId ? saved?.plans[work.planId]?.revision : ""}`;
		};
		const revision = version();
		let consumed = false;
		const message = (why: string) => `${why}\nNot sent: ${destination}.\nIn Pi, use /login to configure a provider or /model to select a configured model. Return with /pair:start, then choose Retry send.${cancelText ? `\n${cancelText}` : ""}`;
		const modal: Extract<Modal, { kind: "choice" }> = { kind: "choice", title: "Set up a model", text: message(reason), closeOnChoose: false,
			options: [["Configure in Pi", hide], ["Retry send", () => {
				if (consumed || s.modal !== modal) return;
				if (ctx !== current || s !== state || shell.generation !== generation || shell.subject !== owner || s.place !== place || unreadKey(home()) !== target || revision !== version()) {
					close(false); throw new Error("The destination changed. Review it before sending again.");
				}
				const why = modelSetupNeeded(current); if (why) { modal.text = message(why); return; }
				shell.requireIdle(current); consumed = true; close(false); return retry();
			}], ["Cancel", () => close(false)]], close: () => { if (!consumed) queueMicrotask(() => { if (ctx === current && s === state && shell.generation === generation) run(cancel); }); } };
		askModal(modal); toPrompt(false); return true;
	}
	/** The only destination chooser: the first prompt, not browsing, commits a native session. */
	function choosePiSession(item: Destination, confirm: (choice: "current" | "new" | "previous", previous?: SessionReference) => void, cancel: () => void, cancelText: string, modelSend = true) {
		const current = ctx!, state = s, generation = shell.generation, owner = shell.subject;
		const name = destinationName(item), idleEmpty = () => !owner && emptyConversation(current);
		const discovery = new AbortController();
		let chosen = false, previous: SessionReference | undefined;
		const select = (choice: "current" | "new" | "previous", implicit = false) => {
			if (ctx !== current || s !== state || shell.generation !== generation || shell.subject !== owner || !shell.active) throw new Error("The current item changed. Start again.");
			chosen = true;
			const submit = () => confirm(choice, previous);
			// Configuration can take long enough for a draft, conversation or previous session to appear.
			const retry = implicit ? () => choosePiSession(item, confirm, cancel, cancelText, modelSend) : submit;
			if (!modelSend || !holdForModel(`${name} in the ${choice} Pi session`, retry, cancel, item.id, cancelText)) submit();
		};
		const direct = modelSend && !s.modal && idleEmpty();
		if (direct && !item.id) { select("current", true); return; } // An unsaved Plan has no previous session.
		const entry = owner && store.entryOf(current.cwd, owner), open = entry ? destinationName(entry) : undefined;
		const chooser: Extract<Modal, { kind: "choice" }> = { kind: "choice", helpTopic: "dialog:pi-session", title: "Which Pi session?",
			text: `${open ? `${open} is open in this Pi session. Using current leaves ${open} saved.\n` : ""}Send to ${name}. Keep current uses this conversation; Start new uses a separate one.\n${cancelText}`,
			options: [["Keep current session", () => select("current")], ["Start new session", () => select("new")], ["Cancel", () => {}]],
			close: () => { discovery.abort(); queueMicrotask(() => run(() => { if (!chosen) cancel(); })); } };
		// A cancellable discovery is not itself a choice. Don't offer or assume a previous session before verifying it.
		const pending: typeof chooser = { kind: "choice", title: "Checking saved conversation", text: `${name}\n${cancelText}`, options: [["Cancel", () => {}]], close: chooser.close };
		const shown = direct ? pending : chooser;
		askModal(shown); toPrompt(false);
		if (item.id) void previousSession(current, { kind: item.kind, id: item.id }, store.lastSession(current.cwd, { kind: item.kind, id: item.id }), discovery.signal).then((session) => {
			if (ctx !== current || s !== state || s.modal !== shown || shell.subject !== owner || shell.generation !== generation || chosen) return;
			if (direct) {
				if (!shell.on || foreign || s.help || s.error) { close(false); return; }
				pending.close = undefined; close(false);
				if (!session && idleEmpty()) { select("current", true); return; }
				askModal(chooser);
			}
			if (!session) return;
			previous = session;
			const focused = modalOptions(chooser)[s.modalSel];
			chooser.options.splice(chooser.options.length - 1, 0, ["Resume previous session", () => select("previous")]);
			s.modalSel = Math.max(0, modalOptions(chooser).indexOf(focused));
			redraw();
		}).catch((error) => { if (!discovery.signal.aborted && ctx === current && s.modal === shown) { close(false); failed(error); } });
	}
	function openItem(item: store.Entry, intent: Pick<Interaction, "input" | "outline" | "answer" | "action" | "retryRevision" | "created" | "send"> = {}) {
		if (foreignWork(c())) return openForeignWork(item, intent);
		const latest = store.entryOf(ctx!.cwd, item.id);
		if (!latest) throw new Error("This item is no longer here.");
		// Opening a saved item (for example Edit plan) is browsing, not a request.
		if (!Object.keys(intent).length) { if (subjectOf(c())?.id !== latest.id) pick(latest); toPrompt(true); return; }
		const route = routeOf(c());
		const contextId = latest.kind === "work" ? route?.kind === "work" && route.workId === latest.id ? route.contextId : store.workRecord(ctx!.cwd, latest.id).selectedContextId : undefined;
		if (contextId && store.workRecord(ctx!.cwd, latest.id).selectedContextId !== contextId) throw new Error("This Work's selected task changed. Choose it again before sending.");
		const lesson = learningSelection(), selectedCard = workCardSelection();
		const request: Interaction = { id: latest.id, place: s.place, ...(s.place === "task" ? { task: s.task } : s.browseTask?.workId === latest.id ? { task: s.browseTask.id } : {}), ...(contextId ? { contextId } : {}), ...(lesson ? { lesson } : {}), ...(selectedCard ? { workCard: selectedCard } : {}), ...intent };
		if (shell.subject === latest.id) {
			const current = ctx!, generation = shell.generation;
			const serving = shell.runs.serving;
			if (serving && canStartElsewhere(c()) && request.action && ["Start learning", "Start task"].includes(request.action.label)) {
				const target = s.browseTask!, state = s, stillHere = () => ctx === current && s === state && shell.generation === generation && shell.subject === latest.id && s.browseTask === target && subjectOf(c())?.id === latest.id;
				askModal({ kind: "choice", title: `Stop and begin task ${target.id}?`, text: `Beginning task ${target.id} stops the running request for ${serving.scope.task ? `task ${serving.scope.task}` : latest.title}. Cancel keeps it running.`,
					options: [["Stop and begin", () => {
						if (!stillHere() || serving !== shell.runs.serving || !canStartElsewhere(c())) throw new Error("The running task changed. Choose the task action again.");
						afterStop = { run: serving, start() { if (stillHere() && shell.on && !s.modal) run(() => activateItem(request)); } };
						current.abort();
					}], ["Cancel", () => {}]] }); return;
			}
			void activateItem(request).catch((error) => {
				if (intent.input && ctx === current && shell.generation === generation && shell.subject === request.id && !current.ui.getEditorText()) { current.ui.setEditorText(intent.input.text); s.prompt = true; }
				failed(error);
			});
			return;
		}
		shell.requireIdle(ctx!);
		const current = ctx!, state = s, generation = shell.generation, owner = shell.subject, draft = intent.input?.text, place = s.place;
		let acceptedGeneration: number | undefined;
		const restoreDraft = () => {
			if (draft === undefined || ctx !== current || shell.generation !== generation && (shell.generation !== acceptedGeneration || shell.subject !== request.id)) return;
			if (!current.ui.getEditorText()) current.ui.setEditorText(draft);
			// Return to the native prompt only if this is still the same view and no other dialog owns focus.
			if (s === state && s.place === place && subjectOf(c())?.id === request.id && !s.modal && !foreign) s.prompt = true;
		};
		const confirm = (choice: "current" | "new" | "previous", previous?: SessionReference) => {
			void (async () => {
				if (ctx !== current || shell.generation !== generation || shell.subject !== owner || !shell.active) throw new Error("The current item changed during confirmation. Choose the item again.");
				shell.requireIdle(current);
				const target = store.entryOf(current.cwd, request.id);
				if (!target) throw new Error("This item is no longer here.");
				if (request.contextId && store.workRecord(current.cwd, request.id).selectedContextId !== request.contextId) throw new Error("This Work's selected task changed. Choose it again before sending.");
				if (choice === "previous") {
					if (!previous || !await sessionAvailable(current.cwd, previous)) throw new Error("The previous conversation is no longer available. Start again and choose Current or New.");
					if (ctx !== current || s !== state || shell.generation !== generation || shell.subject !== owner || !shell.on || s.place !== place || subjectOf(c())?.id !== request.id) throw new Error("The destination changed. Choose the item again.");
					shell.requireIdle(current);
					pi.sendUserMessage(`/pair:start --resume ${JSON.stringify({ session: previous, interaction: request })}`, { expandPromptTemplates: true }); return;
				}
				if (choice === "new") { pi.sendUserMessage(`/pair:start --session ${JSON.stringify({ id: request.id, interaction: request, ...(request.created ? { created: true } : {}) })}`, { expandPromptTemplates: true }); return; }
				await shell.retarget(current, request.id);
				acceptedGeneration = shell.generation;
				await activateItem(request);
			})().catch((error) => { try { restoreDraft(); } finally { failed(error); } }).catch(failed);
		};
		choosePiSession(latest, confirm, restoreDraft, request.created ? "If you cancel, this Work stays saved and will not start." : request.input ? "If you cancel, your message stays unsent." : "If you cancel, nothing is sent.", sendsImmediately(request));
	}
	/** A foreign Work can be browsed, but interaction first switches the project. */
	function openForeignWork(item: store.Entry, intent: Pick<Interaction, "input" | "outline" | "answer" | "action"> = {}) {
		const current = ctx!, preview = s.previewProject, state = s, generation = shell.generation, owner = shell.subject, mark = { activity: activity(), generation };
		if (!preview || preview.kind !== "work" || preview.entryId !== item.id) throw new Error("Choose a Work in that project first.");
		const project = store.globalProjects(current.cwd).find((entry) => entry.id === preview.projectId);
		if (!project || !store.projectPresentation(current.cwd, preview.projectId)?.works[item.id]) throw new Error("This Work or project is no longer available.");
		shell.requireIdle(current);
		const wasPrompt = s.prompt, submitted = intent.input?.text;
		let chosen = false, cleared: string | undefined;
		const restore = () => {
			if (ctx !== current || shell.generation !== generation) return;
			const draft = cleared ?? submitted;
			if (draft !== undefined && !current.ui.getEditorText()) current.ui.setEditorText(draft);
			if (s === state && s.previewProject === preview && !s.modal && !foreign && (wasPrompt || submitted !== undefined)) s.prompt = true;
		};
		const confirm = () => {
			chosen = true;
			void (async () => {
				if (ctx !== current || shell.generation !== generation || shell.subject !== owner || s !== state || s.previewProject !== preview) throw new Error("The view changed. Choose the Work again.");
				if (!store.projectPresentation(current.cwd, preview.projectId)?.works[item.id]) throw new Error("This Work is no longer available.");
				cleared = current.ui.getEditorText() || submitted;
				if (current.ui.getEditorText()) current.ui.setEditorText("");
				await switchProject(current, project, mark);
			})().catch((error) => { try { restore(); } finally { failed(error); } }).catch(failed);
		};
		askModal({ kind: "choice", title: "Switch project?", text: `Current: ${current.cwd}\nDestination: ${project.root}\n\nPair will close here and restart in the destination project. Your prompt or action will not be carried over; type it or repeat it after switching.`,
			options: [["Switch project", confirm], ["Cancel", () => {}]], close: () => { queueMicrotask(() => run(() => { if (!chosen) restore(); })); } });
		toPrompt(false);
	}
	/** Called before input admission: a preview cannot silently send into Pi or the old owner. */
	function interact(input: Pick<InputEvent, "text" | "images">): boolean {
		if (shell.on && pausedLearning()) {
			if (!ctx!.ui.getEditorText()) ctx!.ui.setEditorText(input.text);
			toPrompt(false); failed(new Error("Lessons are read-only. Enable Learning before sending. Nothing was sent.")); return true;
		}
		if (!shell.on || s.previewProject && !foreignWork(c()) || !["plan", "task", "work", "learn", "tasks"].includes(s.place) || ownsView(c())) return false;
		const item = subjectOf(c());
		// Browsing the already-current task needs no adoption or page reset. Pi still
		// admits this input against its existing context, including queued prompts.
		if (item?.kind === "work" && displaysCurrentContext(presentWork(c()))) return false;
		if (!item) { if (foreignWork(c())) { if (!ctx!.ui.getEditorText()) ctx!.ui.setEditorText(input.text); s.prompt = true; failed(new Error("This Work is no longer available. Choose it again.")); return true; } return false; }
		try { openItem(item, { input: structuredClone(input) }); }
		catch (error) { if (!ctx!.ui.getEditorText()) ctx!.ui.setEditorText(input.text); s.prompt = true; failed(error); }
		return true;
	}
	/** A new Plan's first request: Pair outlines its tasks from what the user wrote, while the Plan's page shows them arrive. */
	function outline() { dispatch("Outline the tasks for this plan from what I want to work on.", home(), undefined, undefined, "Outline tasks"); }
	function savedPlanError(item: store.Entry, error: unknown) {
		const reason = error instanceof Error ? error.message : String(error);
		return new Error(`Plan "${item.title}" remains saved (${item.id}). Reopen it from Home to outline its tasks. ${reason}`);
	}
	function savedWorkError(item: store.Entry, error: unknown) {
		const reason = error instanceof Error ? error.message : String(error);
		return error instanceof SavedWorkActivationError ? error : new SavedWorkActivationError(item, ctx!.cwd, reason);
	}
	function newPlan() {
		if (!tui || !ctx) return;
		const current = ctx, generation = shell.generation, owner = shell.subject, state = s, place = s.place;
		const goal = newInput();
		const form: Extract<Modal, { kind: "form" }> = { kind: "form", name: newInput(), goal, field: 0, error: "", done: (name, text) => {
			// Choosing a session is still reversible: do not persist the Plan until confirmation.
			if (shell.subject && workBusy(c())) throw new Error(busyMessage());
			close();
			const confirm = (choice: "current" | "new" | "previous") => {
				void (async () => {
					let item: store.Entry | undefined;
					try {
						if (ctx !== current || s !== state || shell.generation !== generation || shell.subject !== owner || !shell.active) throw new Error("The current item changed during confirmation. Create the Plan again.");
						shell.requireIdle(current);
						item = await createPlan(current.cwd, name, text, "drafting");
						if (ctx !== current || s !== state || s.place !== place || s.modal || shell.generation !== generation || shell.subject !== owner || !shell.active) throw new Error("The view or current item changed after saving the Plan.");
						if (choice === "new") {
							pi.sendUserMessage(`/pair:start --session ${JSON.stringify({ id: item.id, createdPlan: true })}`, { expandPromptTemplates: true });
						} else {
							await shell.retarget(current, item.id);
							await activateItem({ id: item.id, place: "plan", outline: true });
						}
					} catch (error) {
						if (item) failed(savedPlanError(item, error));
						else if (ctx === current && s === state && shell.generation === generation) { form.error = userMessage(error); askModal(form); toPrompt(false); }
						else failed(error);
					}
				})();
			};
			choosePiSession({ title: name, kind: "plan" }, confirm, () => {
				if (ctx === current && s === state && s.place === place && shell.generation === generation && !s.modal) { askModal(form); toPrompt(false); }
			}, "If you cancel, you return to your draft. No Plan is created.");
		} };
		askModal(form);
	}
	function newWork() { setupWork(); }

	const actionHost: PageActionHost = { get ctx() { return ctx!; }, get state() { return s; }, shell, c, home, dispatch, askModal, close, go, toPrompt, redraw, failed };
	const { answer, approve } = createPlanActions(actionHost);
	function inlineQuestions() {
		const item = subjectOf(c());
		if (item?.kind !== "plan" || !s.task || s.previewProject) return;
		const plan = store.loadPlan(ctx!.cwd, item.id), task = findTask(plan, s.task); if (!task?.questions.length) return;
		const key = `${item.id}:${task.id}`, stamp = JSON.stringify([task.questions, task.pendingAnswers, item.open, initialOutlineReady(plan)]);
		const readOnly = !item.open || !initialOutlineReady(plan) || workBusy(c()), old = s.planQuestions;
		if (old?.key === key && (old.stamp === stamp && (!old.ask.reviewOnly || readOnly) || old.ask.input || old.ask.answers.some((value, i) => value?.answer !== old.ask.recorded?.[i]?.answer))) return old.ask;
		const ask = answer(undefined, "review", true); if (!ask) return;
		const draftScope = JSON.stringify([ctx!.cwd, item.id, task.id]);
		ask.otherDrafts = planOtherDrafts.get(draftScope) ?? {};
		planOtherDrafts.set(draftScope, ask.otherDrafts);
		const sameQuestions = old?.key === key && JSON.stringify(old.ask.questions) === JSON.stringify(ask.questions);
		if (sameQuestions) ask.tab = Math.min(old.ask.tab, ask.questions.length - 1);
		s.planQuestions = { key, stamp, ask, index: sameQuestions ? old.index : ask.tab };
		return ask;
	}
	function requestAnswer(ids?: string[], at?: "review") {
		// Saved questions are always open in the page: ? only gives them the keys, on the question already selected.
		if (!ids && (s.place === "task" || s.place === "plan") && inlineQuestions()) { focusQuestions(c()); return; }
		const item = subjectOf(c());
		if (s.previewProject || !item || item.kind !== "plan" || !item.open || store.planRecord(ctx!.cwd, item.id).initialOutline === "drafting") return;
		const task = findTask(store.loadPlan(ctx!.cwd, item.id), s.task ?? "");
		if (!at && !ids && task?.questions.length && task.questions.every((q) => q.answer !== undefined) && !Object.keys(task.pendingAnswers ?? {}).length) at = "review";
		const unsent = !ids && !!task && Object.keys(task.pendingAnswers ?? {}).length > 0;
		if (!task || !(at === "review" && task.questions.length || unsent || task.questions.some((q) => q.answer === undefined && (!ids || ids.includes(q.id))))) return;
		return answer(ids, at);
	}
	const { reviews, review, workingTree, refreshChanges, closeChanges, resetIntervalScroll } = createReviewActions(actionHost);
	const { work, workCard, showPlanFile } = createWorkActions(actionHost, { pick, setupWork, deleteItem, offerClosePlan, finishItems, offerFinishClosures, back, workOverview, openWorkTask, visit, review, async leaveWork(id) {
		if (shell.subject !== id) throw new Error("You can only leave the current item.");
		await shell.retarget(ctx!);
		closeChanges(); s = fresh(); go("home"); sync(ctx!);
	} });
	/** Card positions use the displayed item's scroll identity, including passive views. */
	const openCardOf = (place: Place) => place === "learn" ? s.lesson?.step ? s.lesson.card : undefined : place === "work" ? s.workCards?.card : undefined;
	function pageScroll(place: Place, lane = "main") { return scrollKey({ ...c(), s: { ...s, place } }, lane); }
	function keepCard() {
		const card = openCardOf(s.place);
		if (card && !s.rects.some((rect) => rect.id === "chat:main")) (s.cardScroll ??= {})[card] = { top: s.scroll[pageScroll(s.place)] ?? 0, w: last.w };
	}
	function reopenCard(place: Place = s.place) { const card = openCardOf(place), kept = card ? s.cardScroll?.[card] : undefined; if (kept?.w === last.w) s.scroll[pageScroll(place)] = kept.top; }
	/** Recognize Pi's unchanged context without making the presentation an execution owner. */
	function displaysCurrentContext(view: Ctx): boolean {
		const route = s.routes?.work;
		return !!route && !foreignWork(c()) && route.workId === shell.subject
			&& store.workRecord(ctx!.cwd, route.workId).selectedContextId === route.contextId && view.shell.selection === shell.selection;
	}
	function markDisplayedCard(card: string | undefined, view: Ctx, owned: boolean) {
		if (!card) return;
		if (owned || displaysCurrentContext(view)) shell.markRead(ctx!.cwd, [card]);
		// A Work browsed beside Pi's own still records what you displayed: a read mark only, never a selection or request.
		else if (s.routes?.work && !foreignWork(c())) shell.markDisplayed(ctx!.cwd, s.routes.work.workId, [card]);
	}
	function lessonReturn(place: LessonPlace): LessonReturn {
		const local = <T>(values: Record<string, T> = {}) => Object.fromEntries(Object.entries(values).filter(([key]) => key.startsWith("learn:")));
		return { place, stepRow: s.stepRow, sel: s.sel.learn, scroll: local(s.scroll), chatMessage: local(s.chatMessage), listFocus: s.listFocus, chatFocus: s.chatFocus, foldCards: s.foldCards, learnChat: s.learnChat };
	}
	function restoreLesson(back: LessonReturn | undefined, overview?: LessonReturn) {
		keepCard(); s.lesson = back ? { ...back.place, overview } : undefined;
		for (const values of [s.scroll, s.chatMessage ?? {}]) for (const key of Object.keys(values)) if (key.startsWith("learn:") && !key.startsWith("learn:reader:")) delete values[key];
		if (back) { Object.assign(s.scroll, back.scroll); Object.assign(s.chatMessage ??= {}, back.chatMessage); }
		s.sel.learn = back?.sel; s.stepRow = back?.stepRow; s.chatFocus = back?.chatFocus; s.listFocus = back?.listFocus;
		if (back) { s.foldCards = back.foldCards; s.learnChat = back.learnChat; }
		s.reveal = false; redraw();
	}
	/** Selection is UI memory only. Only the explicit Next action changes path progress. */
	function openLesson(step?: string, card?: string, options: NonNullable<Parameters<Nav["lesson"]>[2]> = {}) {
		const view = ownsView(c()) ? c() : presentWork(c()), before = readingOf(view), { work, task } = before;
		if (!step) { shell.unwatch(); restoreLesson(s.lesson?.overview); if (before.goal) s.lesson = { overviewOnly: true }; redraw(); return; }
		const native = !!options.native, path = work.lessonPath, journey = before.legacy.journey;
		const resume = options.resume;
		if (resume) {
			const origin = work.origin!, saved = path ?? origin.record.contexts[origin.contextId].path;
			if (s.place !== "learn" || origin.record.id !== resume.workId || origin.contextId !== resume.contextId || task !== resume.task || saved?.id !== resume.pathId) return;
			const now = lessonOverview(work, task, view.shell.readCards(ctx!.cwd)).resume;
			if (!now || now.lesson !== step || now.step !== card) return;
		}
		const at = native ? path?.lessons.findIndex((part) => part.id === step) ?? -1 : journey?.steps.findIndex((part) => part.id === step) ?? -1;
		if (at < 0 || at > (native ? path!.position : journey!.position)) return;
		const choices = native ? path!.lessons[at].steps : savedCardsOf(work, journey!.steps[at]);
		const id = readerIdentity(work, native ? path!.id : work.origin!.record.contexts[work.origin!.contextId].path?.id, step);
		const wanted = card ?? (!options.fresh ? s.readerSteps?.[id] : undefined), chosen = choices.find((part) => part.id === wanted) ?? choices[0];
		if (card && chosen?.id !== card) return;
		if ((before.native ? before.lesson?.id : before.legacy.step?.id) !== step || before.selected?.id !== chosen?.id) shell.unwatch();
		const was = s.lesson?.task === task ? s.lesson : undefined, overview = was?.overview ?? (!before.goal ? lessonReturn({ task }) : undefined);
		s.lesson = { task, ...(native ? { native: true as const, lesson: step } : { step }), readStep: chosen?.id, chat: options.subject === "step" ? "lesson" : "step", ...(chosen && !native ? { card: chosen.id } : {}), overview };
		if (chosen) { (s.readerSteps ??= {})[id] = chosen.id; if (options.fresh) { delete s.scroll[stepTextKey(id, chosen.id)]; delete s.scroll[stepTextKey(id, chosen.id, true)]; delete s.scroll[stepListKey(id)]; delete s.scroll[`${stepListKey(id)}:choice`]; } }
		s.stepRow = step; s.chatFocus = undefined; s.listFocus = options.subject === "step"; s.inPanel = false;
		s.sel.learn = s.listFocus ? `rail-step:${step}` : chosen ? `read-step:${chosen.id}` : "reading-heading";
		const side = pageScroll("learn", "side"); delete s.scroll[side]; delete s.chatMessage?.[side];
		s.reveal = true;
		if (s.place !== "learn") go("learn", true, true); else redraw();
	}
	/** An inline answer captures authority only after its Work/task is active, never while browsing. */
	function chooseLesson(choice?: string) {
		if (pausedLearning()) return;
		if (!choice) {
			const open = readingOf(ownsView(c()) ? c() : presentWork(c())), question = readingQuestion(open);
			if (!question || question.attempt || open.index !== open.position || s.lessonSubmission) return;
			// Choosing the answer action reveals its inline options, even when chat is using the centre.
			if (wideTalkShown()) s.wideTalk = { ...s.wideTalk, learnChat: false };
			learningChat("step"); s.listFocus = false; s.chatFocus = undefined; s.sel.learn = `qopt:${question.options[0].id}`; s.reveal = true; redraw(); return;
		}
		if (!ownsView(c()) && !displaysCurrentContext(presentWork(c()))) {
			const item = subjectOf(c());
			if (item?.kind === "work") openItem(item, { action: { kind: "lesson-choice", label: choice } });
			return;
		}
		const open = readingOf(c()), question = readingQuestion(open);
		if (!question || question.attempt || open.index !== open.position || s.lessonSubmission || !shell.lessonOpen(ctx!.cwd, shell.subject, open.task)) return;
		shell.requireIdle(ctx!);
		if (!question.options.some((option) => option.id === choice)) throw new Error("The question choices changed. Choose again.");
		learningChat("step"); s.listFocus = false; s.chatFocus = undefined; s.sel.learn = `qopt:${choice}`; s.reveal = true;
		const submission = { question: question.id, choice };
		const target = open.native ? shell.nativeQuestionTarget(ctx!.cwd, { workId: open.work.lessonPath!.workId, contextId: open.work.lessonPath!.contextId, pathId: open.work.lessonPath!.id, revision: open.work.lessonPath!.revision, lesson: open.lesson!.id, step: open.selected!.id, question: question.id }) : undefined;
		s.lessonSubmission = submission; redraw();
		const pending = target ? shell.submitNativeQuestion(ctx!, target, choice) : shell.submitLessonAnswer(ctx!, shell.lessonTarget(ctx!.cwd, open.legacy.journey!.revision, open.legacy.step!.id, question.id), choice);
		return pending.then(() => { if (readingQuestion(readingOf(c()))?.id === question.id) { s.sel.learn = `qresult:${question.id}`; s.reveal = true; } }).finally(() => {
			if (s.lessonSubmission === submission) s.lessonSubmission = undefined;
			redraw();
		});
	}
	/** The Cards reader opens a collection (an interval's cards, or the one holding CARD) on CARD, else its first (newest) card.
	 * Opened from the Work page, it keeps that page's row, interval, reading positions and panels for one Back to restore. */
	function openCards(group?: string, card?: string) {
		const owned = ownsView(c()), view = owned ? c() : presentWork(c());
		const found = (group ? collectionOf(view, group) : undefined) ?? (card ? collectionFor(view, card) : undefined);
		if (!found?.cards.length) return;
		const chosen = found.cards.find((item) => item.id === card) ?? found.cards[0];
		if (s.workCards?.group !== found.id || s.workCards?.card !== chosen.id) shell.unwatch();
		const back: CardsReturn | undefined = s.place === "work" && s.workCards ? s.workCards.back : s.place === "work" ? {
			sel: s.sel.work, scroll: Object.fromEntries(Object.entries(s.scroll).filter(([key]) => key.startsWith("work:"))), changesSelected: s.changesSelected,
			inPanel: s.inPanel, workPanel: s.workPanel, foldTasks: s.foldTasks, listFocus: s.listFocus, chatFocus: s.chatFocus } : undefined;
		keepCard(); s.workCards = { group: found.id, card: chosen.id, ...(back ? { back } : {}) }; s.inPanel = false; s.listFocus = false;
		// Explicitly reading a card may mark the current context read without adopting a browsed task.
		markDisplayedCard(chosen.id, view, owned);
		s.sel.work = `wcard:${chosen.id}`; s.chatFocus = undefined; s.reveal = true;
		for (const lane of ["main", "side"]) { const key = pageScroll("work", lane); delete s.scroll[key]; delete s.scroll[`${key}:end`]; delete s.chatMessage?.[key]; }
		reopenCard("work");
		if (s.place !== "work") go("work"); else redraw();
	}
	/** One Back from the Cards reader (its chat included) returns exactly where it was opened: the same interval, row,
	 * reading positions and panels, never the last card read or the latest interval. */
	function closeCards() {
		const open = s.workCards; keepCard(); s.workCards = undefined; s.chatFocus = undefined;
		for (const key of Object.keys(s.scroll)) if (key.startsWith("work:")) delete s.scroll[key];
		for (const key of Object.keys(s.chatMessage ?? {})) if (key.startsWith("work:")) delete s.chatMessage![key];
		const back = open?.back, view = ownsView(c()) ? c() : presentWork(c());
		if (back) {
			Object.assign(s.scroll, back.scroll);
			Object.assign(s, { inPanel: back.inPanel, workPanel: back.workPanel, foldTasks: back.foldTasks, listFocus: back.listFocus, chatFocus: back.chatFocus });
			s.sel.work = back.sel;
			if (back.changesSelected !== s.changesSelected) { closeChanges(); s.changesSelected = back.changesSelected; }
			s.reveal = false;
		} else if (open) {
			// Opened from elsewhere (a reply): land on the card's row in its interval.
			const page = intervalPages(view).find((item) => item.id === open.group);
			if (page) {
				if (page.id !== selectedPage(view)?.id) { closeChanges(); s.changesSelected = page.id; }
				s.sel.work = `cgroup:${page.id}:${open.card}`; s.inPanel = true; s.workPanel = true; s.reveal = true;
			}
		}
		redraw();
	}
	/** Show one Interval page, moving the keys into the panel on its first file or card. Pages never wrap. */
	function showPage(id: string) {
		const view = ownsView(c()) ? c() : presentWork(c()), page = intervalPages(view).find((item) => item.id === id);
		if (!page) return;
		if (page.group) return review(page.id);
		closeChanges(); close(false); s.changesSelected = page.id; s.workPanel = true; s.inPanel = true; s.chatFocus = undefined;
		s.sel.work = page.cards?.[0] ? `cgroup:${page.id}:${page.cards[0].id}` : "change:pager"; resetIntervalScroll(); s.reveal = true;
		redraw();
	}
	/** The reader's own keys: < > choose the previous or next card (no wrap); ← from the titles returns where it was opened. */
	function cardsKey(data: string): boolean {
		if (s.place !== "work" || !s.workCards || s.modal || s.chatFocus || subjectOf(c())?.kind !== "work") return false;
		if (data === "<" || data === ">") {
			const open = openReader(ownsView(c()) ? c() : presentWork(c())), next = open?.cards[open.cards.indexOf(open.card) + (data === "<" ? -1 : 1)];
			if (open && next) openCards(open.id, next.id);
			return true;
		}
		const dir = arrow(data), chosen = /^wcard:/.test(s.sel.work ?? "wcard:");
		if (dir === "left" && chosen) { closeCards(); return true; }
		// ↑↓ on the titles choose the card above or below, stopping at either end.
		if ((dir === "up" || dir === "down") && chosen && !s.prompt) {
			const open = openReader(ownsView(c()) ? c() : presentWork(c())), next = open?.cards[open.cards.indexOf(open.card) + (dir === "up" ? -1 : 1)];
			if (open && next) openCards(open.id, next.id);
			return true;
		}
		return false;
	}
	/** Only selecting a learning lane changes its chat; chat/composer/bar focus keeps this subject. */
	function learningChat(level: "lesson" | "step") {
		if (s.place !== "learn") return;
		const open = readingOf(ownsView(c()) ? c() : presentWork(c())); if (!open.lesson) return;
		s.lesson ??= { task: open.task, ...(open.native ? { native: true, lesson: open.lesson.id } : { step: open.lesson.id }), readStep: open.selected?.id };
		s.lesson.chat = level;
	}
	/** Lesson/Step navigation and reading scroll are presentation, never a check or Next. */
	function lessonKey(data: string) {
		if (s.place !== "learn" || s.modal || s.prompt || s.chatFocus || filterOf(s).typing) return false;
		const dir = arrow(data), id = s.sel.learn ?? "", view = ownsView(c()) ? c() : presentWork(c()), open = readingOf(view);
		if (!open.lesson) {
			const overview = lessonOverview(open.work, open.task, view.shell.readCards(ctx!.cwd));
			const brief = s.navRects.find(rect => rect.id === "learning-brief"), list = s.navRects.find(rect => rect.id === "viewport:task-lessons");
			if (dir === "right" && s.listFocus && overview.rows.length) {
				if (brief && (!list || (s.scroll[`${brief.scroll}:end`] ?? 0) > 0)) focusControl(brief);
				else { s.listFocus = false; s.stepRow ??= (overview.rows[overview.position] ?? overview.rows.at(-1))?.id; if (s.stepRow) s.sel.learn = overviewRow(overview, s.stepRow); s.reveal = true; }
				return true;
			}
			if (brief && id === brief.id && (dir === "up" || dir === "down" || matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown))) {
				const key = brief.scroll ?? scrollKey(view), top = s.scroll[key] ?? 0, rows = s.scroll[`${key}:rows`] ?? 1, end = Math.max(0, brief.h - rows);
				const up = dir === "up" || matchesKey(data, Key.pageUp), by = dir ? 1 : Math.max(1, rows - 1);
				if (!list && dir === "down" && top >= end) move(s, "down");
				else scrollTo(view, key, Math.max(0, Math.min(end, top + (up ? -by : by))));
				return true;
			}
			if (!list && brief && dir === "up" && id === overviewRow(overview, overview.rows[0]?.id ?? "")) { focusControl(brief); return true; }
			if (dir === "left" && !s.listFocus) {
				const task = s.navRects.find((rect) => rect.id === `work-task:${open.task}`);
				if (task) { s.listFocus = true; s.sel.learn = task.id; s.reveal = true; return true; }
			}
			return false;
		}
		// Removed reader buttons keep their navigation shortcuts without adding hint rows.
		if (data === "l" && open.task) { nav.lesson(); return true; }
		if ((data === "t" || data === "a") && open.task && view.shell.load(ctx!.cwd).tasks.length > 1) {
			const labels = lessonView(view, nav).step.labels, taskKey = labels.includes("Start lesson") ? labels.includes("Approve step") ? undefined : "a" : "t";
			if (data === taskKey) {
				askModal({ kind: "choice", helpTopic: "dialog:work-tasks", title: "Tasks", text: "", options: workTaskRows(view, nav).filter(row => row.id.startsWith("work-task:")).map(row => [row.name, row.act, "verbatim"]) }); return true;
			}
		}
		const selected = open.selected, question = learningActive(open.work) ? readingQuestion(open) : undefined, inText = /^(reading-|detail:|qopt:|qresult:)/.test(id), titles = id.startsWith("read-step:");
		if (question && /^[0-9]$/.test(data)) return true;
		if (id.startsWith("qopt:") && question && !question.attempt && open.index === open.position) {
			if (dir === "up" || dir === "down") { const at = question.options.findIndex((option) => `qopt:${option.id}` === id), next = Math.max(0, Math.min(question.options.length - 1, at + (dir === "up" ? -1 : 1))); s.sel.learn = `qopt:${question.options[next].id}`; s.reveal = true; return true; }
			if (matchesKey(data, Key.enter) || data === " ") { run(() => chooseLesson(id.slice(5))); return true; }
		}
		const options = open.native ? { native: true as const } : {};
		if (s.listFocus && id.startsWith("rail-step:") && (dir === "up" || dir === "down")) {
			const lessons = open.path?.lessons ?? open.legacy.journey?.steps;
			const focused = lessons?.findIndex((lesson) => `rail-step:${lesson.id}` === id) ?? -1;
			// Browse available lessons without leaving the rail or moving saved progress.
			const at = Math.max(0, Math.min(open.position, (focused < 0 ? open.index : focused) + (dir === "up" ? -1 : 1)));
			const next = lessons?.[at];
			if (next && (next.id !== open.lesson.id || id !== `rail-step:${next.id}`)) openLesson(next.id, undefined, { ...options, subject: "step" });
			return true;
		}
		if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown) || inText && !id.startsWith("qopt:") && (dir === "up" || dir === "down")) {
			if (selected) { const key = readingTextKey(open.key, selected), rect = s.rects.find((r) => r.id === "viewport:reading"), page = matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown); scrollTo(view, key, (s.scroll[key] ?? 0) + (dir === "up" || matchesKey(data, Key.pageUp) ? -1 : 1) * (page ? Math.max(1, (rect?.h ?? 5) - 1) : 1)); }
			return true;
		}
		if (matchesKey(data, Key.enter) && (titles || inText) && selected) {
			if (id.startsWith("qopt:")) return false;
			if (selected.at) { if (foreignWork(c())) nav.error(new Error("Open this Work in its own project to open its source files.")); else void shell.editAt(selected.at).catch(nav.error); }
			else if (question && !question.attempt && open.index === open.position) chooseLesson();
			return true;
		}
		if ((titles && (dir === "up" || dir === "down")) || data === "<" || data === ">") {
			const next = open.steps[open.steps.indexOf(selected!) + (dir === "up" || data === "<" ? -1 : 1)];
			if (next) { openLesson(open.lesson.id, next.id, options); if (inText) s.sel.learn = "reading-text"; } return true;
		}
		if (dir === "right" && s.listFocus) { openLesson(id.startsWith("rail-step:") ? id.slice(10) : open.lesson.id, undefined, options); return true; }
		if (dir === "right" && titles) { if (question && !question.attempt && open.index === open.position) chooseLesson(); else { s.sel.learn = "reading-text"; s.reveal = false; } return true; }
		if (dir === "right" && inText) { if (s.navRects.some((r) => r.chat && r.lane === "side")) s.chatFocus = "side"; s.reveal = false; return true; }
		if (dir === "left" && inText) { s.sel.learn = selected ? `read-step:${selected.id}` : "reading-heading"; s.reveal = true; return true; }
		if (dir === "left" && titles) { s.foldCards = false; s.listFocus = true; s.sel.learn = `rail-step:${open.lesson.id}`; learningChat("lesson"); s.reveal = true; return true; }
		return false;
	}
	/** Folding never replaces the centre or moves either chat's reading position. */
	function fold(side: "cards" | "talk", show = false) {
		const plan = s.place === "plan" || s.place === "task", reading = s.place === "work" && !!s.workCards;
		const item = subjectOf(c()); if (!item || !showsItem(c())) return;
		const view = plan ? ownsView(c()) || s.previewProject ? c() : savedPlanConversation(c(), item.id) : ownsView(c()) ? c() : presentWork(c());
		const learn = s.place === "learn" ? lessonOf(view) : undefined, steps = !!learn && !!readingOf(view).lesson;
		const listed = plan || steps || !reading && hasTaskWorkflow(c());
		if (side === "cards") {
			if (!listed) return;
			if (last.w < 52) {
				if (steps) {
					const overview = lessonOverview(learn!.work, learn!.task, view.shell.readCards(ctx!.cwd));
					const labels = overview.rows.map((part, i) => `${i + 1} · ${part.title}`);
					return askModal({ kind: "choice", helpTopic: "dialog:lessons", title: "Lessons", text: "", disabled: labels.slice(overview.position + 1), options: labels.map((label, i) => [label, () => openLesson(overview.rows[i].id, undefined, overview.native ? { native: true } : {}), "verbatim"]) });
				}
				return askModal({ kind: "choice", helpTopic: plan ? undefined : "dialog:work-tasks", title: "Tasks", text: "", options: plan ? planOf(c()).tasks.map((task) => [`${task.id} · ${task.name}`, () => { showTask(c(), task.id); go("task"); }, "verbatim"]) : workTaskRows(view, nav).map((row) => [row.name, row.act, "verbatim"]) });
			}
			const key = steps ? "foldCards" : "foldTasks"; s[key] = !(s[key] ?? tasksFoldedByDefault(c()));
		} else {
			const key = plan ? "planChat" : s.place === "learn" ? "learnChat" : reading ? "readerChat" : "workPanel", cols = workspaceColumns(c(), true, s[key] ?? true, steps ? s.foldCards : s.foldTasks, listed);
			if (!cols.side && !workspaceColumns(c(), true, true, steps ? s.foldCards : s.foldTasks, listed).side) {
				if (!plan && s.place === "work" && !reading) return nav.work("View changes");
				const keys = plan ? ["plan", ...(s.task ? [`task:${s.task}`] : [])] : learn?.step ? ["learn"] : ["learn", "work"];
				const messages = keys.flatMap((key) => view.shell.page(ctx!.cwd, key)).filter((item) => words(item) && (learn ? inLearningThread(item, learn.thread) : reading ? (item.card ?? item.scope?.workCard) === s.workCards!.card : !item.card)).sort((a, b) => a.time - b.time);
				const text = messages.map((item) => `${item.who}\n${item.text}`);
				if (plan) text.push(...chatQueue(view, keys).map((item) => `◌ Queued ${item.label}`));
				const shown = messages.length && !s.previewProject ? displayedReplies(s, home(), plan ? item.id : undefined) : [];
				askModal({ kind: "choice", helpTopic: plan ? undefined : learn ? "dialog:lesson-chat" : reading ? "dialog:work-cards" : undefined, displayedReplies: shown, title: plan ? "Plan chat" : learn ? threadTitle(learn) : reading ? "Work card chat" : "Task chat", text: text.join("\n\n") || "No messages yet. Write in the prompt to begin.", reading: true, options: [], ...(learn?.collection ? { close: () => restoreLesson(s.lesson?.back, s.lesson?.overview) } : {}) });
				return;
			}
			if (!show || !cols.side) s[key] = !cols.side;
			s.inPanel = false;
		}
		s.chatFocus = undefined; redraw();
	}
	function resizeTalk(panel: TalkPanel) {
		s.wideTalk = { ...s.wideTalk, [panel]: !s.wideTalk?.[panel] };
		s.reveal = false; rendered = undefined; redraw();
	}
	function projectManager(project: GlobalProject, filter: string) {
		const context = ctx!, active = store.activeProject(context.cwd), same = project.id === active?.projectId;
		const back = () => chooseProjects("manage", filter, project.id);
		const changed = (id: string) => { if (s.projectScope === id) { leaveWelcome(s); s.projectScope = undefined; } if (s.previewProject?.projectId === id) s.previewProject = undefined; redraw(); };
		askModal({ kind: "choice", title: `Manage ${project.root}`, text: `${project.plans} Plans · ${project.works} Work\n${same ? "This is the current project. Open Pair from another project to manage it." : "Editing keeps its saved data and ID. Deleting permanently removes its saved Plans and Work, not source files, Pi conversations or learning memory."}`,
			options: [["Edit location", () => nav.type("New project directory", (path) => {
				askModal({ kind: "choice", title: "Change project location?", text: `From: ${project.root}\nTo: ${path.trim()}\n\nThe project's saved Plans and Work keep their IDs. No source files are moved.`, options: [["Cancel", back], ["Save location", async () => {
					if (ctx !== context || !active) throw new Error("The current project changed. Choose it again.");
					const result = await editProjectLocation(active, project, path);
					for (const warning of result.warnings) context.ui.notify(warning, "warning");
					if (ctx === context) chooseProjects("manage", filter, project.id);
				}]] });
			}, project.root)], ["Delete project", () => askModal({ kind: "choice", title: "Delete saved project?", text: `Delete ${project.root} and its ${project.plans} Plans and ${project.works} Work permanently?\n\nThe project directory, source files, native Pi conversations and learning memory are NOT deleted. This cannot be undone.`, options: [["Cancel", back], ["Delete saved project", async () => {
				if (ctx !== context || !active) throw new Error("The current project changed. Choose it again.");
				const result = await deleteSavedProject(active, project);
				for (const warning of result.warnings) context.ui.notify(warning, "warning");
				if (ctx === context) { changed(project.id); chooseProjects("manage", filter); }
			}]] })], ["Back", back]], disabled: same ? ["Edit location", "Delete project"] : undefined });
	}
	function chooseProjects(tab: "choose" | "manage" = "choose", query = "", selected?: string) {
		const active = store.activeProject(ctx!.cwd), current = active?.projectId ?? "current", items = store.globalProjects(ctx!.cwd);
		if (!items.some((item) => item.id === current)) items.unshift({ id: current, root: active?.project.root ?? ctx!.cwd, kind: active?.project.kind ?? "directory", plans: 0, works: 0 });
		const visible = items.filter((item) => `${item.root}`.toLowerCase().includes(query.toLowerCase()));
		askModal({ kind: "projects", title: "Choose project", items, current, tab, filter: { query, typing: false }, top: 0, rows: 10, done: (id) => {
			leaveWelcome(s);
			s.projectScope = id === current ? undefined : id; s.previewProject = undefined;
			s.sel[s.place] = undefined; delete s.scroll[`${s.place}:main`];
			go("home", true, true);
		}, manage: (project) => projectManager(project, query) });
		if (selected) s.modalSel = Math.max(0, visible.findIndex((item) => item.id === selected) + (tab === "choose" && !query ? 1 : 0));
	}
	/** Home controls act on a captured row, without binding this Pi session to it. */
	function manage(item: store.Entry, tools: PanelItem[] = []) {
		if (item.project && item.project.id !== store.activeProject(ctx!.cwd)?.projectId) throw new Error("Open this project before managing its saved items.");
		const cwd = ctx!.cwd, generation = shell.generation, state = s, data = store.snapshot(cwd)!;
		const record = item.kind === "work" ? data.works[item.id] : data.plans[item.id];
		if (!record) throw new Error("This item is no longer available.");
		const workRecord = item.kind === "work" ? data.works[item.id] : undefined, plan = item.kind === "plan" ? data.plans[item.id] : workRecord?.planId ? data.plans[workRecord.planId] : undefined;
		const unaccepted = plan?.tasks.filter((task) => !approved(task)) ?? [];
		const warning = workRecord ? openTaskWarning(workRecord, plan) : unaccepted.length ? `${unaccepted.map((task) => task.name).join(", ")} ${unaccepted.length === 1 ? "has" : "have"} not been accepted. Drafts and answers stay saved; linked Works are unchanged.` : "";
		const impact = plan && planImpact(data, plan.id);
		const guard = () => { if (s !== state || ctx!.cwd !== cwd || shell.generation !== generation) throw new Error("The current item changed. Open Manage again."); shell.requireIdle(ctx!); };
		const menu = manageMenu(item.kind === "plan" ? "Plan" : "Work", item.title, shell.subject === item.id, !ctx!.isIdle() || !!shell.runs.serving, !item.open, !!warning, (action) => run(async () => {
			guard();
			if (action === "Leave") { if (shell.subject !== item.id) throw new Error("You can only leave the current item."); await shell.retarget(ctx!); sync(ctx!); go("home"); return; }
			if (action === "Delete") return deleteItem(item);
			const apply = async () => {
				guard();
				const save = () => workRecord ? shell.runtime(cwd).controlWork({ workId: item.id, revision: record.revision }, { status: action === "Reopen" ? "open" : "finished" }, guard)
					: shell.runtime(cwd).closePlan({ planId: item.id, revision: record.revision }, action !== "Reopen", impact);
				if (action === "Finish") await finishItems([item.id], save); else await save();
			};
			if (action === "Finish" && warning) askModal({ kind: "choice", title: `Finish “${item.title}”?`, text: `${warning}\nFinish anyway?`, options: [["Finish", apply], ["Cancel", () => {}]] });
			else await apply();
		}));
		if (item.kind === "work") return askModal(menu);
		const linked = Object.values(data.works).filter(work => work.planId === item.id);
		const descriptions: Record<string, string> = {
			Leave: "Return to Home without closing this Plan. Drafts and linked Works stay as they are.",
			Finish: `Mark this Plan finished. You can reopen it later. ${warning || "Linked Works keep their own state."}`,
			Reopen: "Open this finished Plan for editing again. Linked Works keep their own state.",
			Delete: linked.length ? `This Plan cannot be deleted while linked to ${linked.map(work => work.title).join(", ")}. Review the linked Works before deciding what to do.` : "Delete this Plan and its Pair conversation. You will be asked to confirm before anything is removed.",
		};
		const items = menu.options.filter(([label]) => label !== "Cancel").map(([button, run]) => {
			const label = button.replace(/…$/, ""), disabled = menu.disabled?.includes(button);
			return { label, detail: descriptions[label] + (disabled ? ` ${busyMessage()}` : ""), buttons: [{ label: `${label} Plan${button.endsWith("…") ? "…" : ""}`, disabled, run }] };
		});
		askModal({ kind: "action-panel", helpTopic: "dialog:manage-plan", title: "Manage Plan", caption: `${item.title} · ↑↓ select an option · Tab to its actions`, selected: 0, items: [
			...items.filter(row => row.label !== "Delete"), { label: "Plan file", detail: "Read the generated Markdown for this Plan in your connected editor or here in Pair.", buttons: [{ label: "View plan file", run: () => showPlanFile(item.id) }] }, ...tools, ...items.filter(row => row.label === "Delete"),
		] });
	}
	const nav: Nav = {
		go, visit, back, help: showHelp, returnReply(target) { run(() => {
			returnReply(target);
			if (s.ask && s.ask.home === target && s.modal !== s.ask) askModal(s.ask);
		}); },
		retryOutline() { run(() => {
			const item = subjectOf(c()); if (item?.kind !== "plan" || !item.open || s.previewProject) throw new Error("Open an unfinished Plan in this project first.");
			shell.requireIdle(ctx!);
			openItem(item, { retryRevision: planOf(c()).revision, outline: true });
		}); },
		retryPlanTask(id, revision) { const item = subjectOf(c()); if (item?.kind === "plan" && s.task === id) openItem(item, { retryRevision: revision }); }, lesson: openLesson, lessonChoice(choice) { run(() => chooseLesson(choice)); }, cards: openCards, fold, resizeTalk,
		chooseProject() { run(() => chooseProjects()); },
		changes(id) { run(() => showPage(id)); },
		reviewWorkingTree() { run(workingTree); },
		newInput,
		attachOutput(target) { run(() => shell.attachNativeTryOutput(ctx!, target, initial => readText(ctx!, "Paste selected output for this Exercise. Pair will not run commands; this is learner-reported output.", undefined, initial, "Attach output"))); },
		async type(label, submit, initial) {
			const state = s, modal = s.modal, text = await readText(ctx!, label, undefined, initial);
			if (text !== undefined && s === state && s.modal === modal) return submit(text);
			return undefined;
		}, filter() { const filter = filterOf(s); filter.typing = true; if (s.place === "home") { s.sel.home = "filter"; s.reveal = true; } }, error: failed,
		manage(item, tools) { run(() => manage(item, tools)); },
		startWork(plan) { run(() => {
			if (plan?.project && plan.project.id !== store.activeProject(ctx!.cwd)?.projectId) throw new Error("Open this project before starting Work from its Plan.");
			return plan ? setupWork(undefined, plan) : newWork();
		}); },
		toggle(id) { if (!s.open.delete(id)) s.open.add(id); }, modal: askModal, close, pick, openItem, newPlan, newWork,
		editWork() { run(() => {
			const entry = ["work", "learn", "tasks"].includes(s.place) && showsItem(c()) ? subjectOf(c()) : shell.entry(ctx!.cwd);
			if (entry?.kind !== "work") throw new Error("Choose a Work first.");
			if (foreignWork(c())) return openForeignWork(entry);
			return setupWork(entry);
		}); },
		planQuestions: inlineQuestions,
		answer(ids, at) { run(() => requestAnswer(ids, at)); }, approve() { run(approve); },
		work(action) { run(async () => {
			// Saved interval inspection uses the displayed Work/task, never a session adoption or a model send.
			if (action === "Review changes" && subjectOf(c())?.kind === "work") return review();
			if (action === LEARNING_OFF || action === LEARNING_ON) {
				const item = subjectOf(c()); if (item?.kind !== "work") return;
				if (foreignWork(c())) return openForeignWork(item);
				const current = ctx!, generation = shell.generation, view = presentWork(c()), task = view.shell.selectedTask(current.cwd);
				if (!task) throw new Error("Choose a task first.");
				const record = store.workRecord(current.cwd, item.id), here = () => current === ctx && generation === shell.generation && subjectOf(c())?.id === item.id && !foreignWork(c()) && presentWork(c()).shell.selectedTask(current.cwd)?.id === task.id;
				await shell.runtime(current.cwd).setTaskFocus({ workId: item.id, revision: record.revision }, task.id, action === LEARNING_OFF ? "build" : "learn", () => {
					if (!here()) throw new Error("The displayed task changed. Choose it again.");
					shell.requireIdle(current);
				});
				if (here()) await openWorkTask(task.id);
				return;
			}
			if (foreignWork(c()) && action === "View task plan") {
				const preview = s.previewProject!, record = viewSnapshot(c())?.works[preview.entryId];
				const plan = record?.planId && store.projectEntries(ctx!.cwd, preview.projectId).find((entry) => entry.kind === "plan" && entry.id === record.planId);
				if (!plan) throw new Error("This Work's Plan is no longer available.");
				const task = presentWork(c()).shell.selectedTask(ctx!.cwd)?.id;
				pick(plan); if (task && s.previewProject?.kind === "plan") s.previewProject.taskId = task;
				return;
			}
			if (ownsView(c()) || action === "View task plan" || s.place === "plan" && showsItem(c()) && subjectOf(c())?.kind === "plan") return work(action);
			if (action === "Write first prompt") return toPrompt(true);
			const item = subjectOf(c());
			if (item?.kind !== "work") throw new Error("Choose a Work first.");
			if (foreignWork(c())) return openForeignWork(item);
			if (["Start task", "Start learning", "Check my changes"].includes(action)) return openItem(item, { action: { kind: "work", label: action } });
			return work(action);
		}); },
		handoff(target) { run(() => {
			if (ownsView(c()) || displaysCurrentContext(presentWork(c()))) return shell.handoffTry(ctx!, target);
			const item = subjectOf(c()); if (item?.kind === "work" && item.id === target.workId) openItem(item, { action: { kind: "learning", label: `Handoff ${target.scope}`, handoff: target } });
		}); },
		implementTask(target) { run(() => {
			if (foreignWork(c())) throw new Error("Switch to this Work's project first.");
			if (ownsView(c()) || displaysCurrentContext(presentWork(c()))) return shell.handoffTask(ctx!, target);
			const item = subjectOf(c()); if (item?.kind === "work" && item.id === target.workId) openItem(item, { action: { kind: "work", label: "Model implements task", taskHandoff: target } });
		}); },
		learningAction(action) { run(() => {
			if (pausedLearning()) return;
			if (ownsView(c()) || displaysCurrentContext(presentWork(c()))) {
				const { step, continueGoal } = lessonView(c(), nav);
				if (action === "Continue goal" && continueGoal) return continueGoal();
				if (step.labels.includes(action) && !step.disabled?.includes(action)) return step.act(action);
				return;
			}
			const item = subjectOf(c()); if (item?.kind === "work") openItem(item, { action: { kind: "learning", label: action } });
		}); },
		workTask(id) { run(() => openWorkTask(id)); }, workCard(action, id) { run(() => {
			if (ownsView(c())) return workCard(action, id);
			const item = subjectOf(c());
			if (item?.kind !== "work") throw new Error("Choose a Work first.");
			if (foreignWork(c())) return openForeignWork(item);
			if (action === "Check my changes" && id === s.workCards?.card) return openItem(item, { action: { kind: "work-card", label: action } });
			return workCard(action, id);
		}); },
		profile(profile: Profile, target: ProfileTarget) {
			const cwd = ctx!.cwd, generation = shell.generation, owner = shell.subject, state = s;
			const selected = ["work", "learn", "tasks"].includes(s.place) && showsItem(c()) ? subjectOf(c()) : undefined;
			const current = () => {
				if (ctx!.cwd !== cwd || generation !== shell.generation || shell.subject !== owner || !shell.active || s !== state || selected?.kind === "work" && (!showsItem(c()) || subjectOf(c())?.id !== selected.id || foreignWork(c()))) throw new Error("The Work or current item changed; reopen Settings before saving.");
			};
			run(async () => {
				if (target.workId !== (selected?.kind === "work" ? selected.id : owner)) throw new Error("The Work changed; reopen Settings before saving.");
				if (selected?.kind === "work" && foreignWork(c())) return openForeignWork(selected);
				current();
				const changed = selected?.kind === "work" && selected.profile?.learning.enabled !== profile.learning.enabled;
				await shell.runtime(cwd).controlWork({ workId: target.workId, revision: target.revision }, { profile }, current);
				if (changed && s === state && subjectOf(c())?.id === target.workId) refreshLearning();
				sync(ctx!); redraw();
			});
		},
	};
	function back(): boolean {
		if (s.modal) { const modal = s.modal; if (modal.kind === "work-setup") { setupBack(s, modal); return true; } close(); return true; }
		if (s.place === "home" && s.homeWelcome) { leaveWelcome(s); return true; }
		shell.unwatch();
		if (s.changes && !s.changes.passive && s.inPanel && !s.chatFocus) {
			const { model } = s.changes;
			if (model.showing) { model.hide(); s.sel.work = model.selected < 0 ? "change:empty" : `change:file:${model.selected}`; }
			else if (model.query || model.typing) { model.query = ""; model.typing = false; }
			else {
				s.changes.passive = true; s.inPanel = false;
				if (s.navRects.some((rect) => rect.chat && !rect.lane)) s.chatFocus = "main";
				else s.workPanel = false;
			}
			s.reveal = true; return true;
		}
		const filter = filterOf(s);
		if (filter.typing || listy(c()) && filter.query) { filter.query = ""; filter.typing = false; return true; }
		if (s.place === "home") return true;
		if (s.place === "talk") { visit(s.came ?? "home"); return true; }
		// One Back from anywhere in the Cards reader, its chat included, returns where the reader was opened.
		if (s.place === "work" && s.workCards && subjectOf(c())?.kind === "work") { closeCards(); return true; }
		if (s.place === "learn" && s.lesson?.collection) { restoreLesson(s.lesson.back, s.lesson.overview); return true; }
		if (s.place === "learn" && s.lesson?.native && s.lesson.task) { const id = s.lesson.lesson!; restoreLesson(s.lesson.overview); s.stepRow = id; s.sel.learn = `llesson:${id}`; s.listFocus = false; return true; }
		if (s.place === "learn" && s.lesson?.step && s.lesson.task) { const id = s.lesson.step; restoreLesson(s.lesson.overview); s.stepRow = id; s.sel.learn = `lstep:${id}`; s.listFocus = false; return true; }
		const chosen = s.sel[s.place];
		if (!wideTalkShown() && (s.inPanel || s.chatFocus === "side" || /^(foot|chip|back):/.test(chosen ?? ""))) {
			s.inPanel = false; s.chatFocus = s.navRects.some((rect) => rect.chat && !rect.lane) ? "main" : undefined; s.sel[s.place] = undefined; s.listFocus = false; redraw(); return true;
		}
		if (ctx && showsItem(c())) {
			if (!s.listFocus && s.navRects.some((rect) => rect.scroll?.endsWith(":rail"))) {
				s.listFocus = true; s.chatFocus = undefined; s.sel[s.place] = s.navRects.find((rect) => rect.current && rect.scroll?.endsWith(":rail"))?.id; redraw(); return true;
			}
			const item = subjectOf(c()); rememberView(); go("home", true, true); s.sel.home = item?.project ? `${item.project.id}:${item.id}` : item?.id; s.reveal = true; redraw(); return true;
		}
		go("home", true, true); return true;
	}
	function pageModal(data: string) {
		const state = { top: s.scroll.modal ?? 0, end: s.scroll["modal:end"] ?? 0, rows: s.scroll["modal:rows"] ?? 1 };
		if (!viewportKey(state, data)) return false;
		scrollTo(c(), "modal", state.top); return true;
	}
	function focusMessage(rect: Rect, reveal = false) {
		s.listFocus = false; s.chatFocus = rect.lane ?? "main";
		if (s.chatFocus === "main") s.inPanel = false;
		(s.chatMessage ??= {})[scrollKey(c(), s.chatFocus)] = rect.id;
		s.reveal = reveal;
	}
	/** Focus is independent of activation: clicking a pane's empty space must not open a file or card. */
	function focusControl(rect: Rect, reveal = true) {
		filterOf(s).typing = false;
		s.chatFocus = undefined; s.listFocus = /^(ptask:|work-task:|rail-step:)/.test(rect.id);
		s.inPanel = s.place === "work" && !s.workCards && rect.lane === "side" && /^(change|cgroup):/.test(rect.id);
		if (s.inPanel) { s.workPanel = true; if (s.changes) s.changes.passive = false; }
		s.sel[s.place] = rect.id; s.reveal = reveal;
		(s.panelSel ??= {})[`${s.place}|${rect.lane ?? "main"}|${rect.scroll ?? ""}`] = rect.id;
		if (/^(rail-step:|read-step:|reading-|qopt:)/.test(rect.id)) learningChat(rect.id.startsWith("rail-step:") ? "lesson" : "step");
	}
	function focusPane(rect: Rect) {
		if (rect.chat) { filterOf(s).typing = false; activate(rect); return; }
		const controls = s.navRects.filter(r => !r.mouseOnly && r.region === "page" && r.scroll === rect.scroll && r.lane === rect.lane);
		const visible = controls.filter(r => s.rects.some(v => v.id === r.id && v.scroll === r.scroll && v.lane === r.lane));
		const memory = s.panelSel?.[`${s.place}|${rect.lane ?? "main"}|${rect.scroll ?? ""}`];
		const chosen = visible.find(r => r.id === s.sel[s.place]) ?? visible.find(r => r.id === memory) ?? visible.find(r => r.current) ?? visible[0] ?? controls.find(r => r.current) ?? controls[0];
		if (chosen) { focusControl(chosen, false); return; }
		// Empty panes can still take focus without inventing an actionable row.
		filterOf(s).typing = false; s.chatFocus = undefined; s.listFocus = rect.scroll?.endsWith(":rail") ?? false;
		s.inPanel = s.place === "work" && !s.workCards && rect.lane === "side";
		if (s.inPanel) { s.workPanel = true; if (s.changes) s.changes.passive = false; }
		s.reveal = false;
	}
	const talkWidthControl = (rect: Rect) => rect.id === "talk:expand" || rect.id === "talk:restore";
	const wideTalkShown = () => s.navRects.some(rect => rect.id === "talk:restore");
	/** The widened conversation borders the list directly; don't send arrows into the hidden reader. */
	function wideTalkArrow(dir: ReturnType<typeof arrow>): boolean {
		if ((dir !== "left" && dir !== "right") || !wideTalkShown()) return false;
		if (dir === "right" && s.listFocus) activate(s.navRects.find(rect => rect.id === "chat:side"));
		if (dir === "left" && !s.listFocus) {
			const list = s.navRects.filter(rect => !rect.mouseOnly && rect.scroll?.endsWith(":rail"));
			const row = list.find(rect => rect.id === s.sel[s.place]) ?? list.find(rect => rect.current) ?? list[0];
			if (row) { s.listFocus = true; s.chatFocus = undefined; s.sel[s.place] = row.id; s.reveal = true; }
		}
		return true;
	}
	/** Message focus never enters the footer or replaces the remembered task control. */
	function chatKey(data: string, dir: ReturnType<typeof arrow>): boolean {
		if (s.listFocus) { if (dir !== "right") return false; s.listFocus = false; s.chatFocus = s.navRects.some((rect) => rect.chat && !rect.lane) ? "main" : undefined; return true; }
		// Setup's static centre has no chat focus, but Left still returns the keys to its task rail.
		if (dir === "left" && s.chatFocus === "main" && s.navRects.some((rect) => rect.scroll?.endsWith(":rail"))) { s.listFocus = true; s.chatFocus = undefined; s.sel[s.place] = s.navRects.find((rect) => rect.scroll?.endsWith(":rail") && rect.current)?.id ?? s.navRects.find((rect) => rect.scroll?.endsWith(":rail") && !rect.mouseOnly)?.id; return true; }
		// Work's card panel sits right of its conversation: → steps into the panel, ← back to the conversation.
		if (s.place === "work" && !s.workCards && s.navRects.some((rect) => rect.lane === "side" && /^(cgroup|change):/.test(rect.id))) {
			const panel = s.navRects.filter((rect) => rect.lane === "side" && !rect.mouseOnly && /^(cgroup|change):/.test(rect.id));
			if (dir === "right" && (!s.inPanel || s.chatFocus === "main") && panel.length) {
				s.inPanel = true; s.workPanel = true; s.chatFocus = undefined;
				const passive = s.changes?.passive;
				if (s.changes) s.changes.passive = false;
				if (passive || !panel.some((rect) => rect.id === s.sel.work)) s.sel.work = (panel.find((rect) => rect.id.startsWith("change:file:")) ?? panel[0]).id;
				s.reveal = true; return true;
			}
			if (dir === "left" && s.inPanel) { s.inPanel = false; s.chatFocus = "main"; s.reveal = false; return true; }
			if (s.inPanel) return false;
		}
		const chats = s.navRects.filter((rect) => rect.chat), side = chats.find((rect) => rect.lane === "side");
		const chosen = s.navRects.find((rect) => !rect.chat && rect.id === s.sel[s.place]);
		if (dir === "right" && side) {
			if (s.chatFocus !== "side") {
				const before = s.sel[s.place];
				if (!s.chatFocus) {
					move(s, "right");
					const next = s.navRects.find((rect) => !rect.chat && rect.id === s.sel[s.place]);
					// Keep moving within a main-lane card row before crossing into chat.
					if (next && !next.lane && next.id !== before && next.x > (chosen?.x ?? -1)) return true;
				}
				s.sel[s.place] = before; s.chatFocus = "side"; s.reveal = false;
			}
			return true;
		}
		if (dir === "left" && s.chatFocus === "side") {
			s.chatFocus = chats.some((rect) => !rect.lane) ? "main" : undefined;
			if (!s.chatFocus && chosen?.lane === "side") move(s, "left");
			s.reveal = true; return true;
		}
		const active = chats.find((rect) => (rect.lane ?? "main") === s.chatFocus);
		if (!active) return false;
		s.chatFocus = active.lane ?? "main";
		const key = scrollKey(c(), s.chatFocus);
		if (dir === "up" || dir === "down") {
			const messages = s.navRects.filter((rect) => rect.message && (rect.lane ?? "main") === s.chatFocus);
			const at = messages.findIndex((rect) => rect.id === s.chatMessage?.[key]), current = messages[at];
			const visible = messages.filter((rect) => rect.y < active.y + active.h && rect.y + rect.h > active.y);
			if (current && visible.includes(current) && (dir === "up" ? current.y < active.y : current.y + current.h > active.y + active.h)) {
				// Read through a large block before moving focus beyond its edge.
				scrollTo(c(), key, (s.scroll[key] ?? 0) + (dir === "up" ? -1 : 1));
				return true;
			}
			// After wheel/page scrolling, start from what is visible, not an old offscreen selection.
			const next = !current || !visible.includes(current) ? (dir === "up" ? visible.at(-1) : visible[0]) ?? current ?? messages.at(-1)
				: messages[Math.max(0, Math.min(messages.length - 1, at + (dir === "up" ? -1 : 1)))];
			if (next) focusMessage(next, true);
		} else if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
			const by = (matchesKey(data, Key.pageUp) ? -1 : 1) * Math.max(1, active.h - 1);
			scrollTo(c(), key, (s.scroll[key] ?? 0) + by);
		}
		return true;
	}
	function activate(rect: Rect | undefined, expand = false) {
		if (!rect) return;
		if (rect.region === "modal") {
			if (rect.id === "dropdown-menu") return;
			if (rect.id === "list-filter" && isListModal(s.modal)) { s.modal.filter.typing = true; return; }
			if (rect.id.startsWith("project-tab:") && s.modal?.kind === "projects") return rect.act?.();
			return s.modal?.kind === "review" || (s.modal?.kind === "ask" || s.modal?.kind === "plan-brief") && rect.act ? rect.act?.() : choose(s, nav, Number(rect.id.slice(4)));
		}
		if (rect.region === "place") return rect.act?.();
		if (rect.id.startsWith("viewport:") && !rect.chat) return focusPane(rect);
		if (rect.chat) {
			filterOf(s).typing = false;
			s.listFocus = false; s.chatFocus = rect.lane ?? "main"; s.reveal = false;
			if (s.chatFocus === "main") s.inPanel = false;
			const visible = s.rects.filter((r) => r.message && (r.lane ?? "main") === s.chatFocus);
			const message = visible.find((r) => r.id === s.chatMessage?.[scrollKey(c(), s.chatFocus!)]) ?? visible.at(-1);
			if (message) focusMessage(message);
			return;
		}
		if (rect.message) { filterOf(s).typing = false; focusMessage(rect); }
		else if (!rect.mouseOnly) focusControl(rect);
		return expand ? rect.expand?.() : rect.act?.();
	}
	// Accept both literal capitals and the modified key sequences sent by extended-keyboard terminals.
	const pageKeypress = (data: string) => matchesKey(data, "alt+p") ? "π" : matchesKey(data, "shift+p") ? "P" : matchesKey(data, "shift+w") ? "W" : data;
	function input(data: string): boolean { return store.painting(() => handleInput(data)); }
	function handleInput(data: string): boolean {
		if (!ctx || !tui) return false;
		if (s.help) { if (helpKey(s.help, data)) closeHelp(); else repaint(); return true; }
		if (helpShortcut(data)) { showHelp(); return true; }
		const selectedBefore = s.sel[s.place]; frame(c(), nav, last.h);
		// A refresh may move focus off a removed/filtered row, but that is not activation of its replacement.
		if (!s.modal && !filterOf(s).typing && selectedBefore && selectedBefore !== s.sel[s.place] && (matchesKey(data, Key.enter) || matchesKey(data, Key.tab))) { redraw(); return true; }
		const dir = arrow(data), filter = filterOf(s), modal = s.modal, key = pageKeypress(data);
		const tab = PLACES.find(([, , k]) => k === key)?.[0];
		s.userScroll = !!dir || matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown);
		if (s.error) { if (matchesKey(data, Key.escape) || matchesKey(data, Key.enter)) dismissError(); else if (dir === "left" || dir === "right") scrollError((dir === "left" ? -1 : 1) * Math.max(1, last.h - 4)); redraw(); return true; }
		// The visible header action is navigation, including from a foreign preview. Never intercept typed text.
		if (data === "r" && !modal && !filter.typing && !(questionsFocused({ s }) && s.planQuestions?.ask.input) && !(s.inPanel && s.changes?.model?.typing)) {
			const reply = s.navRects.find(rect => rect.id === "return:reply");
			if (reply) { run(() => activate(reply)); redraw(); return true; }
		}
		// A foreign preview is presentation only: none of the owning session's keyboard actions apply.
		if (s.previewProject && !foreignWork(c()) && !modal) {
			if (matchesKey(data, Key.escape)) back();
			else if (tab) visit(tab);
			else if (data === "s") go("settings");
			else if (data === "[") fold("cards");
			else if (data === "]") fold("talk");
			else if (data === "a" && s.task) run(approve);
			else if (data === "v") run(() => s.navRects.find((rect) => rect.key === "v")?.act?.());
			else if (dir) move(s, dir, true);
			else if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) { const key = scrollKey(c()); scrollTo(c(), key, (s.scroll[key] ?? 0) + (matchesKey(data, Key.pageUp) ? -1 : 1) * Math.max(1, last.h - 6)); }
			else if (matchesKey(data, Key.enter) || matchesKey(data, Key.tab)) run(() => s.navRects.find((rect) => !rect.mouseOnly && rect.id === s.sel[s.place])?.act?.());
			redraw(); return true;
		}
		if (modal?.kind === "ask") { if (modal.input || !pageModal(data)) run(() => questionKey(s, nav, modal, data)); }
		else if (modal?.kind === "review") run(() => reviewKey(modal, data, close));
		else if (modal?.kind === "plan-brief") briefKey(c(), modal, data, close);
		else if (modal?.kind === "work-setup") run(() => setupKey(s, data));
		else if (modal?.kind === "action-panel") { if (!pageModal(data)) run(() => panelKey(s, nav, modal, data)); }
		else if (modal?.kind === "settings") {
			if (matchesKey(data, Key.escape)) close();
			else if (dir) moveSettings(s, dir);
			else if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) moveSettings(s, matchesKey(data, "shift+tab") ? "backtab" : "tab");
			else if (matchesKey(data, Key.enter) || data === " ") {
				if (s.sel.settings?.startsWith("section:")) moveSettings(s, "right"); else run(() => choose(s, nav, s.modalSel));
			} else if (/^[1-4]$/.test(data)) selectSection(s, Number(data), true);
			else if (!pageModal(data)) { const i = modal.controls.findIndex(r => r.key === data); if (i >= 0) run(() => choose(s, nav, i)); }
		}
		else if (modal?.kind === "choice" && modal.anchor) {
			const n = (modal.choices?.length ?? 0) + modal.options.length;
			if (matchesKey(data, Key.escape) || data === "v" && modal.anchor === "home:view") close();
			else if (dir === "up" || dir === "down") s.modalSel = Math.max(0, Math.min(n - 1, s.modalSel + (dir === "up" ? -1 : 1)));
			else if (matchesKey(data, Key.home) || matchesKey(data, Key.end)) s.modalSel = matchesKey(data, Key.home) ? 0 : n - 1;
			else if (matchesKey(data, Key.enter) || data === " ") run(() => choose(s, nav, s.modalSel));
			else if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) {
				if (modal.returnSetup) { close(); setupKey(s, data); }
				else if (modal.returnSettings) { close(); moveSettings(s, matchesKey(data, "shift+tab") ? "backtab" : "tab"); }
				else {
					const controls = s.navRects.filter(rect => rect.region === "page" && !rect.mouseOnly && rect.w > 0), at = controls.findIndex(rect => rect.id === modal.anchor);
					close(); const next = controls[Math.max(0, Math.min(controls.length - 1, at + (matchesKey(data, "shift+tab") ? -1 : 1)))];
					if (next) { s.sel[s.place] = next.id; s.reveal = true; }
				}
			}
		}
		else if (modal?.kind === "form") run(() => formKey(s, nav, data));
		else if (isListModal(modal)) {
			if (modal.filter.typing) { const before = modal.filter.query; filterKey(modal.filter, data); if (before !== modal.filter.query) { s.modalSel = 0; s.scroll.modal = 0; s.reveal = true; } }
			else if (matchesKey(data, Key.escape)) { if (modal.filter.query) { modal.filter.query = ""; s.modalSel = 0; s.scroll.modal = 0; s.reveal = true; } else close(); }
			else if (data === "f") modal.filter.typing = true;
			else if (modal.kind === "projects" && (dir === "left" || dir === "right")) {
				const id = (modal.tab === "choose" && !modal.filter.query ? [{ id: "all" }] : []).concat(modal.items.filter((item) => `${item.root}`.toLowerCase().includes(modal.filter.query.toLowerCase()))).at(s.modalSel)?.id;
				modal.tab = dir === "left" ? "choose" : "manage";
				const choices = [...(modal.tab === "choose" && !modal.filter.query ? [{ id: "all" }] : []), ...modal.items.filter((item) => `${item.root}`.toLowerCase().includes(modal.filter.query.toLowerCase()))];
				s.modalSel = Math.max(0, choices.findIndex((item) => item.id === id)); s.reveal = true;
			}
			else if (dir) { const next = moveRows(modal.controlsRect ?? [], `opt:${s.modalSel}`, dir, modal.rowSel ??= {}); if (next) { s.modalSel = Number(next.id.slice(4)); s.reveal = true; } }
			else if (pageModal(data)) { /* Shared content viewport. */ }
			else if (matchesKey(data, Key.enter)) run(() => choose(s, nav, s.modalSel));
		} else if (!modal && !filter.typing && wideTalkArrow(dir)) { /* The chat is beside the list, not beside the reader. */ }
		else if (changesKey(data) || cardsKey(data) || lessonKey(data)) { /* The focused Interval panel, or the Cards reader, owns only its local controls. */ }
		else if (filter.typing && !modal) filterKey(filter, data);
		else if (!modal && (s.place === "task" || s.place === "plan") && planQuestionKey(c(), nav, data)) { /* Inline questions own their text and local arrows, including Esc in Other. */ }
		else if (!modal && (matchesKey(data, "}") || matchesKey(data, "shift+}") || matchesKey(data, "shift+]"))) activate(s.navRects.find(talkWidthControl));
		else if (matchesKey(data, Key.escape)) back();
		else if (data === "i" && !modal) toPrompt(true);
		else if (modal) {
			const n = modalOptions(modal).length;
			if (modal.kind === "choice" && modal.reading && (matchesKey(data, Key.home) || matchesKey(data, Key.end))) scrollTo(c(), "modal", matchesKey(data, Key.home) ? 0 : s.scroll["modal:end"] ?? 0);
			else if (modal.kind === "choice" && modal.reading && (dir === "up" || dir === "down" || matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown))) {
				const by = (dir === "up" || matchesKey(data, Key.pageUp) ? -1 : 1) * (dir ? 1 : Math.max(1, (s.scroll["modal:rows"] ?? last.h - 6) - 1));
				scrollTo(c(), "modal", (s.scroll.modal ?? 0) + by);
			}
			else if (pageModal(data)) { /* Every modal pages only its content. */ }
			else if ((matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) && n) {
				const by = matchesKey(data, "shift+tab") ? -1 : 1;
				for (let step = 1; step <= n; step++) {
					const i = (s.modalSel + n + step * by) % n;
					if (modal.kind !== "choice" || !modal.disabled?.includes(modalOptions(modal)[i])) { s.modalSel = i; break; }
				}
			}
			else if (dir && n) {
				const next = moveRows(modal.controlsRect ?? [], `opt:${s.modalSel}`, dir, modal.rowSel ??= {});
				if (next) { s.modalSel = Number(next.id.slice(4)); s.reveal = true; }
			}
			else if (matchesKey(data, Key.enter)) run(() => choose(s, nav, s.modalSel));
		} else if (data === "a" && (s.place === "task" || s.place === "plan") && s.task && !wideTalkShown() && subjectOf(c())?.kind === "plan") run(approve);
		else if ((data === "f" || data === "/") && listy(c()) && s.navRects.some(rect => rect.id === "filter")) nav.filter();
		else if (s.place === "home" && data === "m" && s.navRects.some(rect => rect.id === "filter")) { const item = s.navRects.find((rect) => rect.id === s.sel.home)?.tree?.item; if (item) nav.manage(item); }
		// The pictured buttons have no hit targets during the pull, but explicit creation shortcuts still work.
		else if (s.place === "home" && s.homeWelcome?.pull && key === "P") nav.newPlan();
		else if (s.place === "home" && s.homeWelcome?.pull && key === NEW_WORK_KEY) nav.startWork();
		else if (s.place === "talk" && data === "d") nav.toggle("pi-details");
		else if (data === "k" && s.place === "learn" && readingOf(ownsView(c()) ? c() : presentWork(c())).selected?.kind === "try") nav.learningAction?.("Check my changes");
		else if (data === "s") go("settings");
		else if (tab) visit(tab);
		else if (data === "?") { if (s.ask) askModal(s.ask); else if (!wideTalkShown() && (s.place === "task" || s.place === "plan" && s.task)) run(() => requestAnswer()); }
		else if (native() && !/^[a-z0-9? ]$/.test(data)) {
			if (dir === "up" || dir === "down") scrollNativeChat(tui, dir === "up" ? -1 : 1);
			else if (!dir && !matchesKey(data, Key.enter) && !matchesKey(data, Key.tab)) return false;
		} else if ((dir || matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) && chatKey(data, dir)) { /* Chat consumed the navigation key. */ }
		else if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
			// In a step's card list, paging reads the open card.
			const chosen = s.navRects.find((rect) => rect.id === s.sel[s.place]), key = /^w?card:/.test(chosen?.id ?? "") ? scrollKey(c()) : chosen?.scroll ?? scrollKey(c());
			scrollTo(c(), key, (s.scroll[key] ?? 0) + (matchesKey(data, Key.pageUp) ? -1 : 1) * Math.max(1, (s.scroll[`${key}:rows`] ?? last.h - 4) - 1));
		}
		else if (dir) {
			const chosen = s.navRects.find((rect) => rect.id === s.sel[s.place]), key = chosen?.scroll ?? scrollKey(c());
			if (chosen?.dropdown && s.place !== "home" && (dir === "left" || dir === "right")) { /* Only Enter opens a closed field. */ }
			else if ((dir === "up" || dir === "down") && chosen?.reading && (s.scroll[`${key}:end`] ?? 0) > 0) scrollTo(c(), key, (s.scroll[key] ?? 0) + (dir === "up" ? -1 : 1));
			else {
				move(s, dir, listy(c()));
				// A step's card list opens the card the arrows reach.
				const id = s.sel[s.place];
				if (s.place === "learn" && /^(lstep:|llesson:)/.test(id ?? "")) s.stepRow = id!.slice(id!.indexOf(":") + 1);
				if (s.place === "work" && s.workCards && id?.startsWith("wcard:") && id.slice(6) !== s.workCards.card) { openCards(s.workCards.group, id.slice(6)); s.sel.work = id; s.reveal = true; }
				// The Plan landing page already shows a task. Browsing another row opens its view, not a request.
				if ((s.place === "plan" || s.place === "task") && id?.startsWith("ptask:") && id.slice(6) !== s.task) {
					showTask({ s }, id.slice(6)); s.sel.task = id; s.reveal = true;
					if (s.place === "plan") go("task", true, true);
				}
				if (s.listFocus && id?.startsWith("work-task:") && id.slice(10) !== s.browseTask?.id) { void openWorkTask(id.slice(10)); s.listFocus = true; s.sel[s.place] = id; }
			}
		}
		else if (data === "]" && ["plan", "task", "work", "learn"].includes(s.place)) fold("talk");
		else if (data === "[" && ["plan", "task", "work", "learn"].includes(s.place)) fold("cards");
		else if (s.place === "home" && (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab"))) {
			// Each populated section is a Tab stop, using its first visible row after independent scrolling.
			const sections = new Map<string | undefined, string>();
			for (const rect of s.navRects) if (rect.tree && !sections.has(rect.scroll)) sections.set(rect.scroll, rect.id);
			const areas = [...["project-scope", "filter", "home:view"].filter(id => s.navRects.some(rect => rect.id === id)), ...sections.values(), ...(s.navRects.some(rect => rect.id === "a:New plan") ? ["a:New plan"] : [])], chosen = s.navRects.find((rect) => rect.id === s.sel.home);
			const id = chosen?.tree ? sections.get(chosen.scroll) : chosen?.id.startsWith("a:") ? "a:New plan" : chosen?.id;
			const at = Math.max(0, areas.indexOf(id ?? "")), by = matchesKey(data, "shift+tab") ? -1 : 1;
			s.sel.home = areas[(at + by + areas.length) % areas.length]; s.reveal = true;
			// Tabbing onto Filter puts the cursor in it, as f does.
			if (s.sel.home === "filter") filterOf(s).typing = true;
		}
		else if (matchesKey(data, Key.tab) && !s.chatFocus && s.sel[s.place] === "now:steps") run(() => activate(s.rects.find((rect) => rect.id === "now:steps"), true));
		else if ((matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) && taskZones().length) cycleZone(matchesKey(data, "shift+tab") ? -1 : 1);
		else if (data === " ") run(() => activate(s.rects.find((rect) => rect.dropdown && rect.id === s.sel[s.place])));
		else if (matchesKey(data, Key.enter) || matchesKey(data, Key.tab)) {
			const rect = s.chatFocus ? s.rects.find((r) => r.message && (r.lane ?? "main") === s.chatFocus && r.id === s.chatMessage?.[scrollKey(c(), s.chatFocus!)])
				: s.rects.find((r) => r.region === "page" && !r.mouseOnly && r.id === s.sel[s.place]);
			if (rect?.reading && matchesKey(data, Key.tab)) move(s, "down", true);
			else if (rect) run(() => activate(rect, matchesKey(data, Key.tab)));
		}
		else if (s.place === "home" && (matchesKey(data, "*") || matchesKey(data, "shift+*") || matchesKey(data, "shift+8"))) {
			if (s.homeWelcome) leaveWelcome(s);
			else run(() => activate(s.rects.find(r => r.id === "utility:home-toggle")));
		}
		else if (key.length === 1) {
			const option = s.navRects.find((r) => r.key === key || key === "!" && r.id === "activity:error");
			if (option) run(() => activate(option));
		}
		followCard(); redraw(); return true;
	}
	/** Tab and Shift+Tab visit the task's visible panels in order, including its read-only card. */
	function taskZones(): [string, Rect[]][] {
		if (subjectOf(c())?.kind !== "work" || !(workDetail(c()) || s.place === "learn" && showsItem(c()))) return [];
		// Learning's card list and middle panel remain distinct even with the conversation folded.
		// A narrow, conversation-only card still keeps normal chat keys.
		if (s.place !== "learn" && !s.navRects.some((rect) => rect.chat && rect.lane === "side")) return [];
		const zones: [string, (rect: Rect) => boolean][] = [["step", (rect) => /^(step|rail-step|work-task):/.test(rect.id)], ["brief", (rect) => rect.id === "learning-brief"], ["cards", (rect) => /^(lstep|llesson|read-step|wcard):/.test(rect.id)], ["content", (rect) => !!rect.focusGutter || /^(qopt:|reading-text$)/.test(rect.id)], ["chat", (rect) => !!rect.chat && rect.lane === "side"]];
		const visible = zones.map(([name, test]): [string, Rect[]] => [name, s.navRects.filter((rect) => rect.w > 0 && (!rect.mouseOnly || rect.chat) && test(rect))]).filter(([, rects]) => rects.length);
		return visible.length > 1 ? visible : [];
	}
	function cycleZone(by: 1 | -1) {
		const zones = taskZones(), chosen = s.sel[s.place], at = s.chatFocus ? zones.findIndex(([name]) => name === "chat") : zones.findIndex(([, rects]) => rects.some((rect) => rect.id === chosen));
		if (at >= 0 && !s.chatFocus && chosen) (s.zones ??= {})[zones[at][0]] = chosen;
		const [name, rects] = zones[((at < 0 ? (by > 0 ? -1 : 0) : at) + by + zones.length) % zones.length];
		if (name === "chat") return activate(rects[0]);
		const taskLessons = name === "cards" && s.navRects.find((rect) => rect.id === "viewport:task-lessons");
		const shown = taskLessons ? rects.filter((rect) => s.rects.some((hit) => hit.id === rect.id && hit.scroll === taskLessons.scroll)) : rects;
		const targets = shown.length ? shown : rects;
		s.chatFocus = undefined; s.listFocus = name === "step"; s.sel[s.place] = (targets.find((rect) => rect.id === s.zones?.[name]) ?? (name === "content" ? targets.find((rect) => rect.id.startsWith("qopt:")) : undefined) ?? targets.find((rect) => rect.current) ?? targets[0]).id;
		if (name === "step" || name === "cards" || name === "content") learningChat(name === "step" ? "lesson" : "step");
		s.reveal = !taskLessons || !shown.length;
		return undefined;
	}
	function changesKey(data: string): boolean {
		if (s.place !== "work" || s.workCards || s.chatFocus || s.modal) return false;
		const id = s.sel.work ?? "", m = s.changes?.model, dir = arrow(data);
		if (s.inPanel && !m?.typing && /^(change|cgroup):/.test(id) && (data === "<" || data === ">")) {
			const view = ownsView(c()) ? c() : presentWork(c()), pages = intervalPages(view), at = pages.indexOf(selectedPage(view, pages)!), next = pages[at + (data === "<" ? -1 : 1)];
			if (at >= 0 && next) showPage(next.id);
			return true;
		}
		// ↑↓ move through the interval's files, then its cards, stopping at either end.
		if (s.inPanel && !m?.typing && !m?.reader && /^(change|cgroup):/.test(id) && (dir === "up" || dir === "down")) {
			const rows = s.navRects.filter((r) => !r.mouseOnly && /^(change|cgroup):/.test(r.id)), at = rows.findIndex((r) => r.id === id);
			if (rows.length) { s.sel.work = rows[Math.max(0, Math.min(rows.length - 1, at + (dir === "up" ? -1 : 1)))].id; s.reveal = true; return true; }
		}
		if (!m || !s.inPanel || !/^(change|cgroup):/.test(id)) return false;
		if (data === " " && !m.typing && id.startsWith("change:")) return true;
		if (!m.typing && (data === "[" || data === "]") && (id.startsWith("change:file:") || id === "change:reader")) {
			if (id.startsWith("change:file:")) m.select(Number(id.slice(12)));
			if ((m.files[m.selected]?.records.length ?? 0) > 1) { reviewKey(m, data, () => {}); delete s.scroll["work:changes"]; s.reveal = true; return true; }
		}
		if (m.typing || !m.reader && ["/", "u", "j"].includes(data)) {
			if (!m.typing && id.startsWith("change:file:")) m.select(Number(id.slice(12)));
			reviewKey(m, !m.typing && data === "j" ? "n" : data, () => {});
			s.sel.work = m.selected < 0 ? "change:empty" : `change:file:${m.selected}`; s.reveal = true; return true;
		}
		if (matchesKey(data, Key.enter) && (id.startsWith("change:file:") || id === "change:reader")) {
			s.changes!.passive = false;
			if (id.startsWith("change:file:")) m.select(Number(id.slice(12)));
			const active = m.active; m.open();
			if (m.active !== active) delete s.scroll["work:changes"];
			return true;
		}
		if (m.reader && (matchesKey(data, Key.home) || matchesKey(data, Key.end))) {
			const rect = s.navRects.find((r) => r.id === "change:reader"), key = rect?.scroll ?? "work:changes";
			scrollTo(c(), key, matchesKey(data, Key.home) ? 0 : s.scroll[`${key}:end`] ?? 0); return true;
		}
		return false;
	}
	function filterKey(filter: import("./state.ts").Filter, data: string) {
		// Home's filter types whenever it has focus: Esc clears it, and Esc in an empty filter returns to the list.
		const home = s.place === "home" && !s.modal && !!filter.input, scope = s.navRects.some((rect) => rect.id === "project-scope");
		const list = () => s.navRects.find((rect) => rect.tree && !rect.tree.dim)?.id ?? "a:New plan";
		if (matchesKey(data, Key.escape)) {
			if (home && !filter.query) { filter.typing = false; s.sel.home = list(); s.reveal = true; return; }
			filter.query = ""; filter.input?.setText(""); if (!home) filter.typing = false; return;
		}
		if (home) {
			if (arrow(data) === "up") { if (scope) { filter.typing = false; s.sel.home = "project-scope"; s.reveal = true; } }
			else if (matchesKey(data, Key.enter) || arrow(data) === "down" || matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) {
				filter.typing = false;
				s.sel.home = matchesKey(data, Key.tab) ? "home:view" : matchesKey(data, "shift+tab") ? scope ? "project-scope" : "a:New plan" : list(); s.reveal = true;
			} else { filter.input!.handleInput(data); filter.query = filter.input!.getText().replace(/\n/g, " "); }
			return;
		}
		if (matchesKey(data, Key.enter) || arrow(data) === "down" || arrow(data) === "up") {
			filter.typing = false;
			if (s.place === "home" && !s.modal) {
				const ids = new Set(store.entries(ctx!.cwd).map((item) => item.project ? `${item.project.id}:${item.id}` : item.id));
				const first = s.navRects.find((rect) => ids.has(rect.id));
				if (first) { s.sel.home = first.id; s.reveal = true; }
			}
		}
		else if (matchesKey(data, Key.backspace)) filter.query = [...filter.query].slice(0, -1).join("");
		else if (!/[\x00-\x1f\x7f]/.test(data)) filter.query += data;
	}
	function followCard() {
		if (s.place === "work" && !s.modal && !s.chatFocus && s.sel.work?.startsWith("change:file:") && s.changes) {
			const open = s.changes, index = Number(s.sel.work.slice(12));
			open.model.select(index); open.passive = false;
		}
		// A request's card in Work follows the selected card in its list, else the open one; a lesson card the same way.
		const chosen = s.sel[s.place];
		const owned = ownsView(c()), view = ctx && (s.place === "work" || s.place === "learn") && subjectOf(c())?.kind === "work" ? owned ? c() : presentWork(c()) : undefined;
		// Previewing a range is presentation only, so browsing a Work shows its source too; another project's files stay out.
		const follows = !!view && !foreignWork(c());
		const work = s.place === "work" && s.workCards && follows ? !s.chatFocus && chosen?.startsWith("wcard:") ? chosen.slice(6) : s.workCards.card : undefined;
		const learning = !work && s.place === "learn" && follows && view ? readingOf(view) : undefined;
		const selected = learning && !s.listFocus ? learning.selected : undefined;
		// An owned Work's cards are in the session's own Work; a browsed Work's range comes from the collection on screen.
		const pinned = work && !owned && view && s.workCards ? collectionOf(view, s.workCards.group)?.cards.find((entry) => entry.id === work)?.pinned : undefined;
		const range = pinned ? { path: pinned.path, start_line: pinned.start_line, end_line: pinned.end_line } : selected?.at, key = work ?? (range ? `step:${learning!.key}:${selected!.id}:${range.path}:${range.start_line}:${range.end_line}` : undefined);
		if (key === followed) return;
		followed = key; s.highlightError = undefined;
		const state = s, generation = shell.generation;
		void (work && owned ? shell.showCard(ctx!, work) : range ? shell.showRange(range) : shell.clearHighlight()).catch((error) => {
			if (s !== state || shell.generation !== generation || followed !== key) return;
			s.highlightError = error instanceof Error ? error.message : String(error); redraw();
		});
	}
	function scrollError(by: number) {
		if (!s.error) return;
		const before = s.error.top;
		s.error.top = Math.max(0, Math.min(before + by, s.error.end));
		if (s.error.top !== before) scrollbar(c(), "error").activity();
	}
	function mouse(event: TuiMouseEvent) {
		try { return store.painting(() => handleMouse(event)); }
		catch (error) { failed(error); return { handled: true }; }
	}
	function handleMouse(event: TuiMouseEvent) {
		if (foreign || !shell.on) return undefined;
		if (!online()) return { handled: true };
		if (s.help) { if (helpMouse(s.help, event)) closeHelp(); else repaint(); return { handled: true }; }
		// The utility footer stays available over dialogs and while composing, without changing either focus.
		if (event.type === "click" && event.button === "left" && hit(s.rects.filter(r => r.id === "utility:help"), event.x, event.y)) { showHelp(); return { handled: true }; }
		if (native() && !s.modal && !s.error && event.y >= 3 && event.y < last.h) return undefined;
		// A native word/line selection can also emit a click on release. Do not turn
		// that copy gesture into an action (or clear it by consuming the click).
		if (event.type === "click" && (tui as unknown as { hasActiveSelection?: () => boolean })?.hasActiveSelection?.()
			&& s.textAreas?.some((area) => event.x >= area.x && event.x < area.x + area.w && event.y >= area.y && event.y < area.y + area.h)) return undefined;
		if (s.error) {
			const rect = hit(s.rects.filter((r) => r.region === "modal"), event.x, event.y);
			if (event.type === "wheel") scrollError(event.wheelDelta ?? 0);
			else if (event.type === "click" && event.button === "left") { if (rect?.id === "opt:0") dismissError(); else if (rect?.id === "modal-scroll") scrollError(Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * s.error.end) - s.error.top); }
			redraw(); return { handled: true };
		}
		if (!s.modal && event.type === "click" && event.button === "left") {
			const width = hit(s.rects.filter(talkWidthControl), event.x, event.y);
			if (width) { activate(width); return { handled: true }; }
		}
		const viewport = !s.modal ? hit(s.rects.filter((rect) => rect.chat || rect.id.startsWith("viewport:")), event.x, event.y) : undefined;
		const chat = viewport?.chat ? viewport : undefined;
		if (chat && (event.type === "wheel" || event.type === "click" && event.button === "left")) {
			s.listFocus = false; s.chatFocus = chat.lane ?? "main"; s.reveal = false;
			if (s.chatFocus === "main") s.inPanel = false;
		}
		else if (!s.modal && event.type === "wheel" && !s.prompt) s.chatFocus = undefined;
		if (s.prompt && event.type === "click") {
			const target = hit(s.rects, event.x, event.y);
			// Open the captured chip before collapsing the prompt moves the page bar.
			if (target?.id.startsWith("activity:error") || target?.id === "activity:details" || target?.id === "utility:settings") { run(() => activate(target)); return { handled: true }; }
			toPrompt(false);
			if (s.place !== "talk" && target?.region !== "place") {
				// Use the geometry clicked before the prompt collapses, without activating a control
				// that may move during that collapse. One click still puts the keys in the chosen pane.
				if (target?.region === "page" && !target.mouseOnly) focusControl(target, false);
				else if (viewport) focusPane(viewport);
				redraw(); return { handled: true };
			}
		}
		if (event.type === "wheel") {
			const by = event.wheelDelta ?? 0;
			if (viewport?.scroll) {
				// The last layout already resolved this lane, including browsed contexts.
				// Accumulate every delta before Pi's next frame without reopening SQLite.
				scrollTo({ s }, viewport.scroll, (s.scroll[viewport.scroll] ?? 0) + by);
				repaint(); return { handled: true };
			}
			// Beside a long task list, wheel over the pinned rail to browse; wheel over details to read.
			if (s.modal?.kind === "action-panel" && hit(s.rects.filter(r => r.region === "modal" && r.current !== undefined), event.x, event.y)) {
				choose(s, nav, Math.max(0, Math.min(s.modal.items.length - 1, s.modal.selected + Math.sign(by))));
			} else if (s.modal?.kind === "review") {
				const m = s.modal;
				if (m.reader) m.readerTop = Math.max(0, Math.min(m.readerEnd, m.readerTop + by));
				else if (m.pane === "details") m.detailTop = Math.max(0, Math.min(m.detailEnd, m.detailTop + by));
				else m.move(by);
			} else if (s.modal?.kind === "choice" && s.modal.anchor) s.modalSel = Math.max(0, Math.min(s.modal.options.length - 1, s.modalSel + Math.sign(by)));
			else if (s.modal) scrollTo(c(), "modal", (s.scroll.modal ?? 0) + by);
			else { const side = s.scroll[`${scrollKey(c(), "side")}:left`], lane = chat ? chat.lane ?? "main" : side !== undefined && event.x >= side ? "side" : "main", key = viewport?.scroll ?? scrollKey(c(), lane); scrollTo(c(), key, (s.scroll[key] ?? 0) + by); }
			followCard(); redraw(); return { handled: true };
		}
		if (event.type !== "click" || event.button !== "left") return undefined;
		const rect = hit(s.rects.filter((r) => !s.modal || r.region === "modal"), event.x, event.y);
		if (s.modal?.kind === "choice" && s.modal.anchor && !rect) {
			const anchor = s.modal.anchor, field = hit(s.rects.filter((r) => r.dropdown), event.x, event.y);
			const parent = s.modal.returnSettings, setup = s.modal.returnSetup;
			close(); if (field && field.id !== anchor) run(() => setup ? chooseSetup(s, Number(field.id.slice(4))) : parent ? choose(s, nav, parent.controls.findIndex((rect) => rect.id === field.id)) : activate(field));
			redraw(); return { handled: true }; // Dismiss without activating a list row underneath.
		}
		if (!s.modal && viewport && rect?.region === "page") focusPane(viewport);
		if (rect?.id === "modal-scroll") scrollTo(c(), "modal", Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * s.scroll["modal:end"]));
		else if (rect?.id.startsWith("scroll:")) { const key = rect.scroll ?? scrollKey(c(), rect.id.slice(7)); scrollTo(c(), key, Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * s.scroll[`${key}:end`])); }
		else if (rect?.id.startsWith("field:") && s.modal?.kind === "form") s.modal.field = Number(rect.id.slice(6)) as 0 | 1;
		else run(() => activate(rect, !!rect?.expand));
		followCard(); redraw(); return { handled: true };
	}
	const foreground = () => !!(tui && shell.on && handle && !handle.isHidden() && !foreign && !nativeInputFocused(tui));
	function render(width: number) {
		try { return store.painting(() => renderFrame(width)); }
		catch (error) {
			failed(error, false);
			const text = s.error?.text ?? safeText(userMessage(error));
			return ["Pair error", "", ...text.split("\n"), "", "Close this message, then try again."].map((line) => truncateToWidth(line, width));
		}
	}
	function renderFrame(width: number) {
		if (s.homeMotion) s.homeMotion.visible = false;
		if (!ctx || !tui) return [];
		if (!online()) return offlineFrame(width);
		last = { w: width, h: rows() };
		if (s.help) return helpFrame(c(width), last.h);
		if (reviewCheckPending) { validateReviews(); reviewCheckPending = false; }
		theme?.refresh(shell.on);
		// Present each completed edit, even during execution, without moving focus or opening a diff. A new interval shows
		// only while you were on the latest; an older one you chose stays chosen.
		const earlier = () => intervalPages(ownsView(c(width)) ? c(width) : presentWork(c(width))).some((page) => page.id === EARLIER);
		if (shell.on && shell.active && !foreign && !s.modal && !s.error && !s.workCards && workDetail(c(width)) && workPanel(c(width))) {
			const groups = reviews(), latest = groups.at(-1);
			// Cards from before intervals listed them have no files to preview.
			if (s.changesSelected === EARLIER && earlier()) { if (s.changes) closeChanges(); }
			else if (latest && s.changesSeen !== latest.id) {
				const following = !s.changesSelected || s.changesSelected === s.changesSeen || !groups.some((group) => group.id === s.changesSelected);
				s.changesSeen = latest.id;
				if (following && (!s.changes || !s.inPanel)) { review(latest.id, true); resetIntervalScroll(); }
				else if (!s.changes) { const selected = groups.find((group) => group.id === s.changesSelected) ?? latest; review(selected.id, true); }
			} else if (!s.changes) {
				const selected = groups.find((group) => group.id === s.changesSelected) ?? latest;
				if (selected) review(selected.id, true);
			}
			refreshChanges(groups);
		}
		// Editor/foreign-dialog redraws don't change the underlay. Reuse its geometry
		// while Pi owns the dialog, but still observe width/theme and external saves.
		let key: unknown[] | undefined;
		if ((composing() || foreign) && !native()) {
			// The immutable presentation retains identity only while the opened file's version
			// is unchanged. Never serialize all history/diffs just to reuse an underlay while typing.
			key = [width, last.h, ctx.ui.theme.colors, ctx.ui.theme.appearance, ctx.ui.theme.getColorMode(),
				s.place === "home" ? store.catalogStamp(ctx.cwd) : store.snapshot(ctx.cwd), shell.subject, foreground()];
			const prior = rendered;
			if (prior && key.length === prior.key.length && key.every((value, i) => value === prior.key[i])) return prior.lines;
		}
		// Only a visible paint can acknowledge a lesson member. Input measures frames too, and following
		// a compact reply can select its card underneath a chat dialog without ever showing its detail.
		const workId = s.routes?.work?.workId;
		let detail: string | undefined;
		shell.beginSavedChanges();
		let lines: string[];
		try { lines = frame({ ...c(width), visibleFrame: foreground() && (!native() || !!s.modal), displayedDetail: (id) => { detail = id; } }, nav, last.h, native() ? nativeChatRows(tui) : undefined); }
		finally { shell.endSavedChanges(); }
		if (detail && s.place === "learn" && workId && (detail.startsWith("lesson-v2:") || s.lesson?.card === detail) && shell.on && !handle?.isHidden() && !foreign && !s.previewProject && !s.modal && !s.error && !permissions.count && !nativeInputFocused(tui) && !shell.readCardsOf(ctx.cwd, workId).has(detail)) shell.markDisplayed(ctx.cwd, workId, [detail]);
		queueMicrotask(() => { try { if (online() && !s.help) store.painting(followCard); } catch (error) { failed(error); } });
		lastLines = lines;
		rendered = key ? { key, lines } : undefined;
		return native() && !s.modal && !s.error ? [] : lines;
	}
	function show(): Promise<void> {
		const reveal = () => { ctx?.ui.setStatus("pair-return", undefined); if (!tui) attach(ctx!); shell.on = true; if (online()) shell.persist(); handle?.setHidden(false); toPrompt(false); sync(ctx!); redraw(); };
		if (shell.active) { reveal(); return Promise.resolve(); }
		return start(ctx!).then(reveal);
	}
	function hide() { s.help = undefined; shell.unwatch(); cancelSavedFiles?.(); ctx?.ui.setStatus("pair-return", "Pair hidden · Ctrl+Alt+/ returns to Pair"); closeChanges(); if (s.modal?.kind === "review" || s.modal?.kind === "choice" && s.modal.toolError !== undefined) close(false); for (const controller of textInputs.keys()) controller.abort(); shell.on = false; s.learnChat = undefined; s.workPanel = undefined; s.readerChat = undefined; s.wideTalk = undefined; s.inPanel = false; s.foldCards = undefined; s.planChat = undefined; s.foldTasks = undefined; prompt?.native(); hideScrollbars(s); if (online()) shell.persist(); toPrompt(false); handle?.setHidden(true); sync(ctx!); redraw(); }
	function dispose() { releaseHomeArt(); s.help = undefined; lastLines = []; shell.unwatch(); cancelSavedFiles?.(); afterStop = undefined; closeChanges(); if (s.modal?.kind === "review" || s.modal?.kind === "choice" && s.modal.toolError !== undefined) close(false); rendered = undefined; if (workingMessage) ctx?.ui.setWorkingMessage(undefined); workingMessage = undefined; invalidateConversation(s); selection?.dispose(); selection = undefined; hideScrollbars(s); for (const controller of textInputs.keys()) controller.abort(); unsub?.(); unsub = undefined; restoreMouse?.(); restoreMouse = undefined; restoreLayout?.(); restoreLayout = undefined; restoreChat?.(); restoreChat = undefined; const themed = theme; theme = undefined; themed?.refresh(false); prompt?.dispose(); prompt = undefined; handle?.hide(); handle = undefined; if (timer) clearInterval(timer); timer = undefined; s.ask?.cancel?.(); tui = undefined; focusConnection = undefined; reportedNavigation = undefined; }
	let cancelSavedFiles: (() => void) | undefined;
	shell.confirmSavedFiles = (paths, signal, reported) => new Promise((resolve, reject) => {
		if (!ctx || !shell.on || !online() || signal.aborted) { resolve(false); return; }
		const context = ctx, state = s, generation = shell.generation, subject = shell.subject, destination = unreadKey(home());
		let finished = false;
		const finish = (proceed: boolean) => {
			if (finished) return;
			finished = true; signal.removeEventListener("abort", cancel); cancelSavedFiles = undefined;
			const current = ctx === context && s === state && shell.on && online() && shell.generation === generation && shell.subject === subject && unreadKey(home()) === destination;
			if (s.modal === modal) close();
			if (proceed && !current) reject(new Error("The selected Work or step changed during confirmation; check again."));
			else resolve(proceed && !signal.aborted);
			redraw();
		};
		const cancel = () => finish(false);
		const modal: Extract<Modal, { kind: "choice" }> = { kind: "choice", title: "No editor attached",
			text: `Attach a supported editor (VS Code or Emacs) so Pair can detect unsaved edits.\nWithout one, unsaved buffers cannot be detected. Only these captured disk files will be checked:\n${paths.join("\n")}${reported ? `\n\nLearner-reported output (not run by Pair):\n${reported}` : ""}`,
			options: [["Check saved files only", () => finish(true)], ["Cancel", cancel]], selected: 1, closeOnChoose: false, close: cancel };
		cancelSavedFiles = cancel; signal.addEventListener("abort", cancel, { once: true }); askModal(modal); toPrompt(false);
	});
	shell.changed = redraw;
	permissions.changed = redraw;
	shell.problem = failed;
	shell.askInView = (questions, signal, title, target) => new Promise((resolve) => {
		let finished = false;
		const finish = (answers: import("../../integrations/pi/ask.ts").Answers) => { if (finished) return; finished = true; signal.removeEventListener("abort", cancel); for (const [controller, owner] of textInputs) if (owner === ask) controller.abort(); if (s.modal === ask) close(); if (s.ask === ask) s.ask = undefined; resolve(answers); redraw(); };
		const cancel = () => finish(questions.map(() => null));
		const ask: Ask = { kind: "ask", title, home: shell.runs.serving ? replyHome({ home: target, scope: shell.runs.serving.scope }) : target, questions, tab: 0, answers: questions.map(() => null), done: finish, cancel };
		s.ask = ask; signal.addEventListener("abort", cancel, { once: true }); if (signal.aborted) cancel(); redraw();
	});
	function attach(next: ExtensionContext) {
		dispose(); ctx = next; s = fresh(); foreign = false; followed = undefined;
		const owner = shell.entry(next.cwd);
		if (owner?.kind === "work") {
			setWorkRoute(owner);
			const record = store.workRecord(next.cwd, owner.id), selected = contextTask(record.contexts[record.selectedContextId]);
			const task = selected ?? shell.load(next.cwd).tasks[0]?.id;
			if (task && !selected) s.browseTask = { workId: owner.id, id: task };
			s.place = taskPlace(record, task); s.visited.work = s.place; s.workTask = !!task || undefined;
		}

		if (!shell.active || !next.hasUI || next.mode !== "tui") return;
		next.ui.setWidget("pair-host", (t) => {
			tui = t; theme = pairTheme(next.ui);
			const chrome = (width: number) => {
				if (!shell.on || !online() || !native()) return [];
				if (s.help) return s.help.background.slice(0, 3);
				try { return store.painting(() => { theme?.refresh(true); return frame({ ...c(width), visibleFrame: foreground() && !s.modal && !s.error }, nav, Math.max(12, rows())).slice(0, 3); }); }
				catch (error) { failed(error, false); return [truncateToWidth(`Pair error: ${s.error?.text ?? "Unable to render"}`, width)]; }
			};
			restoreChat = boundChat(t, { invalidate() {}, render: chrome, handleMouse: mouse },
				() => shell.on && !!handle && !handle.isHidden() && (!native() || !!s.help) && !foreign && !nativeInputFocused(t),
				{ shown: () => true, entries: () => ctx!.sessionManager.buildContextEntries() },
				{ invalidate() {}, render(width) {
					if (!shell.on || !online() || !native()) return [];
					const entry = helpEntry({ t: next.ui.theme, w: width }, Math.max(0, rows() - 1));
					return [" ".repeat(entry.rect.x) + entry.text];
				}, handleMouse(event) {
					// Pi dispatches layout targets in component-local coordinates; the footer's row is always zero.
					const entry = helpEntry({ t: next.ui.theme, w: event.width }, 0);
					if (event.type === "click" && event.button === "left" && event.y === 0 && event.x >= entry.rect.x) {
						showHelp(); return { handled: true };
					}
					return undefined;
				} });
			s.nativeChat = !!restoreChat;
			handle = t.showOverlay({ invalidate() { rendered = undefined; invalidateConversation(s); }, render, handleMouse: mouse }, { anchor: "top-left", row: 0, col: 0, width: "100%", nonCapturing: true });
			handle.setHidden(!shell.on);
			restoreLayout = watchLayout(t, () => shell.on ? foreign || composing() ? "native" : "pair" : undefined,
				(draw) => shell.on && !foreign ? store.painting(draw) : draw());
			selection = boundSelection(t, () => shell.on && !foreign && !native() && !nativeInputFocused(t) ? s.textAreas : undefined,
				(source, top) => {
					rendered = undefined;
					if (source.scroll === "error" && s.error) s.error.top = Math.max(0, Math.min(top, s.error.end));
					else scrollTo(c(), source.scroll, top);
				}, () => !!s.help);
			restoreMouse = watchPromptMouse(t, (event) => { if (shell.on && !foreign && s.modal?.kind !== "work-setup" && event.y >= rows()) toPrompt(true); }, () => !!s.help);
			return { invalidate() { redraw(); }, render: () => [], dispose };
		});
		prompt = pairPrompt(next.ui, () => !composing(), () => shell.on && !foreign, promptDock);
		const terminalInput = (data: string) => {
			// Raw listeners run before Pi filters releases; matchesKey also matches key-up.
			// Leave those events to Pi without navigating or changing focus a second time.
			if (isKeyRelease(data) || foreign) return undefined;
			// Native capturing dialogs still take priority. Help takes every other key before the composer or cancellation.
			if (shell.on && !nativeInputFocused(tui!) && online()) {
				if (s.help || helpShortcut(data)) return input(data) ? { consume: true } : undefined;
			}
			if (data === "\x1f") return undefined;
			// Native completion gets the first Escape; the next one leaves the prompt.
			if (s.prompt && !s.error && matchesKey(data, Key.escape) && prompt?.isCompleting()) return undefined;
			if (data === TOGGLE && shell.active) { if (shell.on) hide(); else void show().catch(failed); return { consume: true }; }
			if (!shell.on || nativeInputFocused(tui!)) return undefined;
			if (!online()) return { consume: true };
			if (matchesKey(data, Key.ctrl("c"))) {
				// Fullscreen text selection still owns Copy, ahead of cancellation.
				const selected = tui as (TUI & { hasActiveSelection?: () => boolean; copyActiveSelectionToClipboard?: () => Promise<boolean> }) | undefined;
				if (selected?.hasActiveSelection?.() && selected.copyActiveSelectionToClipboard) void selected.copyActiveSelectionToClipboard().catch(failed);
				else run(() => {
					if (!next.isIdle()) next.abort();
					if (!s.modal && !s.error) { filterOf(s).typing = false; toPrompt(true); }
				});
				return { consume: true }; // Never fall through to Pi's clear/exit actions.
			}
			if (!s.modal && matchesKey(data, Key.enter) && Date.now() < enterAfter) return { consume: true };
			if (s.modal?.kind === "work-setup" && !s.error) return input(data) ? { consume: true } : undefined;
			if (s.error) return input(data) ? { consume: true } : undefined;
			// Keep Shift+Esc as an alias for terminals that already provide it.
			if ((s.prompt && matchesKey(data, Key.escape)) || (parseKey(data) === "shift+escape" && !s.modal)) { toPrompt(false); return { consume: true }; }
			// Browsing another project stays passive until the user starts typing.
			if (s.prompt && !s.modal && foreignWork(c())) {
				const key = parseKey(data);
				const typing = data.startsWith("\x1b[200~") || !data.startsWith("\x1b") && [...data].some((ch) => ch >= " " && ch !== "\x7f")
					|| !!key && !key.includes("ctrl+") && !key.includes("alt+") && ([...key].length === 1 || key.startsWith("shift+") && [...key.slice(6)].length === 1);
				if (typing) { const item = subjectOf(c()); if (!item) throw new Error("This Work is no longer available."); openForeignWork(item); return { consume: true }; }
			}
			// A waiting question may use ? from an empty composer, never steal punctuation from a draft.
			if (data === "?" && s.ask && !s.modal && !next.ui.getEditorText()) { askModal(s.ask); return { consume: true }; }
			// Pi forwards to the real editor, then requests its immediate render itself.
			if (s.prompt) return undefined;
			return input(data) ? { consume: true } : undefined;
		};
		unsub = next.ui.onTerminalInput((data) => { try { return terminalInput(data); } catch (error) { failed(error); return { consume: true }; } });
		let pulse = Date.now(), lastDriveCheck = pulse, lastHomeTick = pulse, homeElapsed = 0;
		let homeOwner: State["homeMotion"];
		timer = setInterval(() => {
			const now = Date.now(), elapsed = now - lastHomeTick; lastHomeTick = now;
			// An idle page (or pending permission) still notices disconnect/reconnect without input.
			if (now - lastDriveCheck >= 1000) { lastDriveCheck = now; online(); }
			// Pi's foreground dialog/loader owns repainting; don't invalidate its static underlay.
			if (foreign) { homeElapsed = 0; return; }
			const tick = now - pulse >= 120;
			if (tick) { s.frame++; pulse = now; }
			// Start after the first visible picture, excluding cold geometry preparation.
			const homeAdvanced = s.homeMotion === homeOwner && !permissions.count && advanceHomeMotion(s, elapsed, foreground());
			homeOwner = s.homeMotion;
			homeElapsed = homeAdvanced ? homeElapsed + Math.min(200, Math.max(0, elapsed)) : 0;
			const cadence = homeFrameMs(s), homeChanged = homeAdvanced && homeElapsed >= cadence;
			if (homeChanged) homeElapsed %= cadence; // Keep the remainder; don't round both cadence and scene time.
			if (shell.on && (activityAnimating(s) || tick && (shell.runs.serving?.open || shell.runs.pending.length))) redraw();
			else if (shell.on && homeChanged) tui?.requestRender(); // No review validation/focus/theme work for decoration alone.
		}, 16); timer.unref();
		redraw();
	}
	return {
		attach,
		projectLost() {
			afterStop = undefined; followed = undefined; presentedAsk = undefined;
			for (const controller of textInputs.keys()) controller.abort();
			s.ask?.cancel?.(); closeChanges(); close(false); selection?.reset(); hideScrollbars(s);
			if (workingMessage) ctx?.ui.setWorkingMessage(undefined);
			workingMessage = undefined; rendered = undefined; s = { ...fresh(), nativeChat: s.nativeChat };
		},
		stop() {
			close(); dispose();
			ctx?.ui.setWidget("pair-host", undefined);
			s = fresh(); foreign = false; followed = undefined;
		},
		dispose, refresh: redraw, error: failed,
		/** Reasons, paths and corrections are literal dialog text, never chat or commands. */
		promptInput: readText,
		/** Permissions share question dialogs' fixed proportion of the visible Pair window. */
		dialogHeight: () => shell.on && tui ? Math.max(1, Math.floor(last.h * .55)) : undefined,
		dialog(active: boolean) { if (active) { prompt?.native(); promptBeforeDialog = s.prompt; s.prompt = true; } else s.prompt = promptBeforeDialog; foreign = active; redraw(); },
		get state() { return s; },
		home: () => shell.on && ctx ? home() : TALK,
		show, hide,
		async settings(command: ExtensionCommandContext) {
			if (!shell.active) { command.ui.notify("Start Pair with /pair:start before opening Settings.", "info"); return; }
			if (ctx?.cwd !== command.cwd) throw new Error("The current item changed; reopen Settings.");
			if (s.modal?.kind === "settings") return;
			if (s.help || s.modal || s.error) throw new Error("Close the current Pair dialog before opening Settings.");
			await show();
			if (online()) go("settings");
		},
		sent, interact,
		/** Native submissions (including images) bypass button dispatch. Bind the held input on explicit retry only. */
		holdInput(input: Pick<InputEvent, "text" | "images">, target: Home, queued?: Run) {
			if (!ctx || !shell.on || !modelSetupNeeded(ctx)) return false;
			const current = ctx, { text, images } = structuredClone(input), item = target.subject && store.entryOf(current.cwd, target.subject);
			const restore = () => { if (!current.ui.getEditorText()) current.ui.setEditorText(text); if (!s.modal) toPrompt(true); };
			const purpose = queued?.purpose ?? shell.purposeFor(current.cwd, target), scope = queued?.scope ?? shell.scopeFor(current.cwd, target, purpose);
			// Drop a provisional Run; retry may only recreate it against the original binding, never a newly acquired grant.
			if (queued) { queued.close(); shell.runs.pending = shell.runs.pending.filter(run => run !== queued); }
			return holdForModel(`${item ? `${destinationName(item)} · ` : ""}${target.label} in this Pi session`, async () => {
				try {
					if (queued?.append?.origin) shell.runtime(current.cwd).validate(queued.append.origin);
					const run = await shell.newRun(current.cwd, text, target, purpose, scope, queued?.binding);
					shell.nextInput = run;
					pi.sendUserMessage(images?.length ? [{ type: "text", text }, ...images] : text, { expandPromptTemplates: true });
				} catch (error) { restore(); throw error; }
			}, restore, target.subject);
		},
		/** Setup cannot accidentally dispatch a native prompt; dialog text never enters this path. */
		typed(): boolean { return shell.on && (!!s.help || s.modal?.kind === "work-setup"); },
		beforeWork(): boolean { return false; }, // Setup is saved explicitly, never inserted into a pending request.
		stopped(run: Run) { const pending = afterStop; afterStop = undefined; if (pending?.run === run) setTimeout(pending.start, 0); },
		replied(run: Run) {
			const target = replyHome(run);
			if (run.hasReply || run.report) {
				const key = unreadKey(target);
				s.unread.add(key); s.replyHomes.delete(key); s.replyHomes.set(key, target); // Latest arrival first, even in a previously unread thread.
			}
			redraw();
		},
		async command(command: ExtensionCommandContext, args: string) {
			if (!shell.active && !command.isIdle()) throw new Error(busyMessage());
			await show();
			if (!online()) return;
			if (args === "--tasks") {
				if (s.modal || s.error) throw new Error("Close the current dialog before opening task-list discussion.");
				visit("work");
				if (s.modal || subjectOf(c())?.kind !== "work") return;
				if (foreignWork(c())) throw new Error("Switch to this project before discussing its task list.");
				rememberView(); s.lesson = undefined; s.workCards = undefined; s.workTask = true; go("tasks"); toPrompt(false); return;
			}
			if (args.startsWith("--resume ")) {
				const request = JSON.parse(args.slice(9)) as { session: SessionReference; interaction: Interaction }, interaction = request.interaction;
				const generation = shell.generation, state = s, text = interaction?.input?.text;
				const restore = () => {
					if (text === undefined || generation !== shell.generation || ctx?.cwd !== command.cwd) return;
					if (!command.ui.getEditorText()) command.ui.setEditorText(text);
					if (s === state && !s.modal && !foreign) { s.prompt = true; redraw(); }
				};
				try {
					shell.requireIdle(command);
					const item = interaction && store.entryOf(command.cwd, interaction.id), saved = item && store.lastSession(command.cwd, item);
					if (!item) throw new Error("This subject is no longer in the Library.");
					if (saved && (saved.id !== request.session?.id || saved.file !== request.session?.file)) throw new Error("The last used conversation changed. Choose the item again.");
					if (!request.session || !await sessionAvailable(command.cwd, request.session)) throw new Error("The previous conversation is no longer available. Start again and choose Current or New.");
					if (interaction.contextId && store.workRecord(command.cwd, item.id).selectedContextId !== interaction.contextId) throw new Error("This Work's selected task changed. Choose it again before sending.");
					const result = await command.switchSession(request.session.file, { withSession: async (next) => {
						await next.sendUserMessage(`/pair:start --activate ${JSON.stringify({ ...interaction, resume: request.session.id })}`, { expandPromptTemplates: true });
					} });
					if (result.cancelled) restore();
					return result;
				} catch (error) { restore(); throw error; }
			}
			if (args.startsWith("--session ")) {
				const request = JSON.parse(args.slice(10)) as { id: string; last?: boolean; start?: boolean; ready?: boolean; created?: boolean; createdPlan?: boolean; view?: "plan"; outline?: boolean; interaction?: Interaction }, item = store.entryOf(command.cwd, request.id);
				if (!item) throw new Error("This subject is no longer in the Library.");
				if (request.view === "plan" && !item.onPlan) throw new Error("This item has no plan to view.");
				if (request.interaction && request.interaction.id !== item.id) throw new Error("The requested interaction belongs to another item.");
				const open = request.interaction ? `/pair:start --activate ${JSON.stringify(request.interaction)}` : `/pair:start${request.view === "plan" ? " --view-plan" : request.createdPlan ? " --outline-created" : request.created ? " --created" : request.ready ? " --ready" : request.outline ? " --outline" : request.start ? " --start" : ""}`;
				const generation = shell.generation, state = s, place = s.place, text = request.interaction?.input?.text;
				const restore = () => {
					if (text === undefined || generation !== shell.generation || ctx?.cwd !== command.cwd) return;
					if (!command.ui.getEditorText()) command.ui.setEditorText(text);
					if (s === state && s.place === place && subjectOf(c())?.id === request.id && !s.modal && !foreign) { s.prompt = true; redraw(); }
				};
				try {
					shell.requireIdle(command);
					// Native session references are provenance, not paths to switch or execution grants.
					const result = await command.newSession({ setup: async (manager) => { manager.appendCustomEntry(ENTRY, { on: true, subject: item.id }); }, withSession: async (next) => { await next.sendUserMessage(open, { expandPromptTemplates: true }); } });
					if (result.cancelled) {
						if (request.createdPlan) throw new Error("Opening a new conversation was cancelled after saving the Plan.");
						if (request.created) throw new Error("Opening a new conversation was cancelled after saving the Work.");
						restore();
					}
					return result;
				} catch (error) {
					restore();
					throw request.createdPlan && item.kind === "plan" ? savedPlanError(item, error) : request.created && item.kind === "work" ? savedWorkError(item, error) : error;
				}
			}
			if (args.startsWith("--activate ")) {
				const request = JSON.parse(args.slice(11)) as Interaction;
				if (request.resume) {
					if (command.sessionManager.getSessionId() !== request.resume || !store.entryOf(command.cwd, request.id)) throw new Error("The reopened conversation changed. Choose the item again.");
					if (request.contextId && store.workRecord(command.cwd, request.id).selectedContextId !== request.contextId) throw new Error("This Work's selected task changed. Choose it again before sending.");
					await shell.retarget(command, request.id);
				}
				await activateItem(request); return;
			}
			if (args === "--view-plan" && shell.subject) {
				if (!shell.entry(command.cwd)?.onPlan) throw new Error("This item has no plan to view.");
				const owner = shell.entry(command.cwd)!; pick(store.entryOf(command.cwd, owner.planId!)!); return;
			}
			if (args === "--created" && shell.subject) {
				const item = shell.entry(command.cwd)!;
				if (item.kind !== "work") throw new Error("Only Work can finish Work setup.");
				await activateItem({ id: item.id, place: "work", created: true }); return;
			}
			if (args === "--ready" && shell.subject) {
				const item = shell.entry(command.cwd)!;
				startItem(item, "work"); ready(true); return;
			}
			if (args === "--start" && shell.subject) { startItem(shell.entry(command.cwd)!); return; }
			if ((args === "--outline" || args === "--outline-created") && shell.subject) {
				// A Plan just created from another item's session: its page, and Pair outlining its tasks.
				const item = shell.entry(command.cwd)!;
				try {
					startItem(item, "plan");
					if (item.kind === "plan" && !store.planRecord(command.cwd, item.id).tasks.length) outline();
				} catch (error) { throw args === "--outline-created" && item.kind === "plan" ? savedPlanError(item, error) : error; }
				return;
			}
			if (args.trim()) {
				const item = store.entryOf(command.cwd, args.trim());
				if (!item) throw new Error("Choose an existing Work or Plan by its stable ID, or use its collection row.");
				pick(item, "plan");
			}
			return undefined;
		},
	};
}

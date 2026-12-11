/** The view's state, separate from plans and work. No plan content is kept here. */
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { Editor } from "@earendil-works/pi-tui";
import type { Answers, Question } from "../../integrations/pi/ask.ts";
import type { Shell } from "../../app/session.ts";
import { entries, entryOf, loadPlan, projectEntries, projectPresentation, snapshot, type Entry } from "../../app/workspace/queries.ts";
import type { Home, Place, Route } from "../../app/requests/routing.ts";
import type { Paint } from "../theme/paint.ts";
import { actualShell } from "./presentation.ts";
import type { Scrollbar } from "./scrollbar.ts";
import type { HelpReader } from "../help/reader.ts";
import type { HelpTopic } from "../help/content.ts";

export type Rect = { id: string; x: number; y: number; w: number; h: number; region: "page" | "modal" | "place"; lane?: "side"; act?: () => unknown; expand?: () => unknown; key?: string; label?: string; mouseOnly?: boolean; chat?: boolean; message?: boolean; reading?: boolean; scroll?: string; dropdown?: boolean;
	/** Static introductory text is a keyboard stop only when it exceeds the visible reading height. */ overflowOnly?: boolean;
	/** A reserved blank column where the frame can paint a focus cursor without covering content. */ focusGutter?: boolean;
	/** The open row of a panel's list (the open task or card): moving into that panel lands here. */ current?: boolean;
	/** Choices in one logical row, even when they wrap onto several lines. */ row?: string;
	/** The first row of this control's section, shown with it when it is revealed and both fit (a heading above a pane). */ revealFrom?: number;
	/** A Home result's identity and optional parent; never an execution binding. */ tree?: { item: Entry; parent?: string; dim?: boolean } };
/** A part of Pair's screen that Pi's native text selection keeps to: a drag, double or triple click there copies only
 * its own text. `lines` is the whole scrollable text (`count` rows; read only when a selection needs it), `top` the first
 * row shown, `inset` columns at its left that hold no text. */
export type TextArea = { key: string; scroll: string; x: number; y: number; w: number; h: number; top: number; count: number; readonly lines: string[]; inset: number };
/** A text area whose copy text is made only when a selection reads it, not on every frame. */
export function textArea(area: Omit<TextArea, "lines" | "count">, rows: string[], copy: (line: string, row: number) => string): TextArea {
	let made: string[] | undefined;
	return { ...area, count: rows.length, get lines() { return made ??= rows.map(copy); } };
}
export type Filter = { query: string; typing: boolean; input?: Editor };
/** Where a Cards reader was opened from: the Work page's selected row, interval, reading positions and panels, restored by one Back. */
export type CardsReturn = { sel?: string; scroll: Record<string, number>; changesSelected?: string; inPanel?: boolean; workPanel?: boolean; foldTasks?: boolean; listFocus?: boolean; chatFocus?: "main" | "side" };
export type LessonPlace = { task?: string; native?: true; readStep?: string; chat?: "lesson" | "step"; overviewOnly?: true; step?: string; lesson?: string; subject?: "step" | "lesson"; collection?: "lesson" | "references"; card?: string };
/** Snapshot of a reader's parent, not progress or authority. */
export type LessonReturn = { place: LessonPlace; sel?: string; stepRow?: string; scroll: Record<string, number>; chatMessage?: Record<string, string>; listFocus?: boolean; chatFocus?: "main" | "side"; foldCards?: boolean; learnChat?: boolean };
export type HomeView = Partial<Record<"Plans" | "Without a plan" | "Learning" | "Build" | "Finished", boolean>>;
/** Plan task questions save each answer individually and stay editable; Submit answers tells Pair. Live choices are local until submission. */
export type Ask = { kind: "ask"; title: string; home: Home; seen?: boolean; questions: Question[]; tab: number; input?: Editor; answers: Answers; done: (answers: Answers) => unknown; cancel?: () => void;
	/** Saved Plan questions, including previously recorded answers. A review-only dialog never writes. */
	saved?: true; inline?: true; recorded?: Answers; reviewOnly?: true; save?: (index: number, answer: NonNullable<Answers[number]>) => void;
	/** Measured question dialog only; inline questions keep using their page's navigation. */
	textOverflows?: boolean;
	/** Session-only custom answers, separate from the currently selected, possibly persisted answer. */
	otherDrafts?: Record<string, string>;
	/** Saved Plan questions: ids answered or changed since Pair last saw them; Submit answers is offered only for these. */ unsent?: () => readonly string[];
	/** The answer Pi last received for a question waiting to be submitted: null when it has none yet. */ sent?: (id: string) => string | null | undefined;
	/** Why a new Submit can't go now (Pi is busy), rechecked when it is pressed; picks still save. */ blocked?: () => string | undefined };
export type SettingsModal = { kind: "settings"; section: number; controls: Rect[]; prompt: boolean; top: number; rowSel?: Record<string, string> };
export type Modal = (Ask
	| SettingsModal
	| import("../components/action-panel.ts").ActionPanel
	| { kind: "plan-brief"; planId: string; taskId: string; tab: 0 | 1 }
	| import("../pages/work/setup.ts").WorkSetup
	| import("../components/review/navigator.ts").Review
	| { kind: "choice"; title: string; text: string; diff?: string; reading?: boolean; displayedReplies?: Home[]; toolError?: string; disabled?: string[]; confirmSelection?: string; choices?: { label: string; verbatim?: boolean; selected: boolean; set(selected: boolean): void }[]; options: [string, () => unknown, "verbatim"?][]; close?: () => void; closeOnChoose?: boolean; anchor?: string; selected?: number; dialog?: import("../components/scoped-dialog.ts").ScopedDialog; returnChoice?: { modal: Modal; selected: number; top: number } }
	| { kind: "grade"; title: string; question: string; options: { id: string; text: string }[]; selected?: string; submit: (choice: string) => unknown }
	| { kind: "list"; title: string; items: Entry[]; filter: Filter; top: number; rows: number; from?: Place }
	| { kind: "rules"; title: string; items: import("../../permissions/config/store.ts").PermissionRule[]; filter: Filter; top: number; rows: number; done: (rule: import("../../permissions/config/store.ts").PermissionRule) => unknown }
	| { kind: "projects"; title: string; items: import("../../core/storage/global/catalog.ts").GlobalProject[]; current?: string; tab: "choose" | "manage"; filter: Filter; top: number; rows: number; done: (id: string) => unknown; manage: (project: import("../../core/storage/global/catalog.ts").GlobalProject) => unknown }
	| { kind: "form"; purpose?: "task"; context?: string; name: Editor; goal: Editor; field: 0 | 1 | 2 | 3; error: string; pending?: boolean; done: (name: string, goal: string) => unknown }) & { /** Stable help identity for dialogs whose kind alone does not identify their purpose. */ helpTopic?: HelpTopic; returnSettings?: SettingsModal; returnSetup?: { draft: import("../pages/work/setup.ts").WorkSetup; selected: number; top: number }; rowSel?: Record<string, string>; controlsRect?: Rect[] };
export type State = {
	/** Browsed identities never replace Shell.subject or its captured requests. */
	routes?: { plan?: Extract<Route, { kind: "plan" }>; work?: Extract<Route, { kind: "work" }> };
	/** Presentation scope only; absent means the current project. */
	projectScope?: string;
	homeView?: HomeView;
	/** Present only on an explicit visit from the library. The library keeps its own scroll keys. */
	homeWelcome?: { selected?: string; count: number; pull?: import("../pages/home/pull.ts").LibraryPull };
	/** Ephemeral decorative welcome; never workspace data, request activity or execution authority. */
	homeMotion?: { time: number; opening: number; visible: boolean };
	/** Home's rows in display order, including rows a section has scrolled out of view; arrows move through this. */
	homeTree?: { id: string; parent?: string }[];
	/** Disposable inline question controller, not saved answers or request authority. */
	planQuestions?: { key: string; stamp: string; ask: Ask; index: number };
	previewProject?: { projectId: string; entryId: string; kind: "plan" | "work"; taskId?: string };
	place: Place; task?: string; workTask?: true; browseTask?: { workId: string; id: string }; visited: Partial<Record<Place, Place>>; sel: Partial<Record<Place, string>>; open: Set<string>; prompt: boolean; frame: number;
	rects: Rect[]; navRects: Rect[]; scroll: Record<string, number>; scrollbars: Record<string, Scrollbar>; filters: Partial<Record<Place, Filter>>;
	/** Chat message focus is separate from the last selected task/footer control. */
	chatFocus?: "main" | "side";
	/** Chat uses Pi's mounted viewport, not Pair's transcript renderer. */
	nativeChat?: boolean;
	chatMessage?: Record<string, string>;
	/** Learning's conversation opened or folded with ], once chosen, for every Learning page until Pair is left or reloaded. */ learnChat?: boolean;
	/** A step's card list folded to a rail of numbers ([), for every step until Pair is left or reloaded. */ foldCards?: boolean;
	/** Work's cards panel opened or folded with ], once chosen, until Pair is left or reloaded. */ workPanel?: boolean;
	/** The Cards reader's chat, opened or folded with ] on its own: folding the Interval leaves it alone. */ readerChat?: boolean;
	/** Width is independent of folding, and specific to each kind of right-hand conversation. */ wideTalk?: Partial<Record<TalkPanel, boolean>>;
	/** Arrow focus sits in Work's cards panel rather than the conversation. */ inPanel?: boolean;
	/** Work's open Cards reader: the collection (an interval, earlier cards, or one card), the card read in it, and where Back returns. */ workCards?: { group: string; card?: string; back?: CardsReturn };
	/** One owned, read-only preview controller for the visible handback's files. */ changes?: { group: string; model: import("../components/review/navigator.ts").Review; passive?: boolean; revision?: number };
	/** Selected handback, separate from its disposable preview controller. */ changesSelected?: string;
	/** Present a new handback once without moving keyboard focus. */ changesSeen?: string;
	/** The handback whose description is expanded; its files stay visible either way. */ changesDescription?: string;
	/** A Plan's and its tasks' conversation opened or folded with ] (until chosen, open once something was said), until Pair is left or reloaded. */ planChat?: boolean;
	/** Each panel's last place (`place|lane|scroll` → rect id): arrows moving back into a panel return there. */ panelSel?: Record<string, string>;
	/** Each index page's last choice within a logical filter row. */ rowSel?: Partial<Record<Place, Record<string, string>>>;
	/** A Plan task's list of the Plan's tasks folded to a rail of numbers ([), until Pair is left or reloaded. */ foldTasks?: boolean;
	/** Build card-reader text positions at each reading width. */ cardScroll?: Record<string, { top: number; w: number }>;
	/** Direct Step selection, scoped by Work/context/path/Lesson identity. */ readerSteps?: Record<string, string>;
	/** This frame's selectable parts (each lane, or only the open dialog's text), exposed to Pi's native mouse selection. */
	textAreas?: TextArea[];
	/** Bring the cursor into view after navigation, not while the user scrolls to read. */
	reveal?: boolean;
	/** A user key/wheel may reveal an offscreen control; layout/follow changes must not flash bars. */
	userScroll?: boolean;
	error?: { text: string; prompt: boolean; top: number; end: number };
	highlightError?: string;
	/** The task page remembers each zone's selection across Tab. */ zones?: Record<string, string>;
	/** Ephemeral expansion of the current task's saved learning steps, never progress or authority. */
	nowSteps?: { key: string; open: boolean; page: number };
	/** Learning's open step and card for a task; presentation intent only. */ lesson?: LessonPlace & { back?: LessonReturn; overview?: LessonReturn };
	/** Highlight in a task's Lessons overview, independent of the action bar and the current path position. */
	stepRow?: string;
	/** An answer being saved, separate from card navigation; never a reusable authority grant. */ lessonSubmission?: { question: string; choice: string };
	/** A passive overlay, independent of the live page and any nested modal controller. */
	help?: HelpReader;
	modal?: Modal; modalSel: number;
	/** Presentation-only position, retained independently for the chosen Plan and Work. */
	bookmarks?: Record<string, { place: Place; task?: string; stepRow?: string; workTask?: true; browseTask?: State["browseTask"]; lesson?: State["lesson"]; workCards?: State["workCards"]; previewProject?: State["previewProject"]; sel: State["sel"]; scroll: State["scroll"]; chatFocus?: State["chatFocus"]; listFocus?: boolean; cardScroll?: State["cardScroll"]; chatMessage?: State["chatMessage"]; panelSel?: State["panelSel"]; zones?: State["zones"]; panels?: Pick<State, "planChat" | "workPanel" | "readerChat" | "learnChat" | "wideTalk" | "foldTasks" | "foldCards" | "inPanel" | "changesSelected" | "changesDescription"> }>;
	listFocus?: boolean;
	note?: string;
	came?: Place; unread: Set<string>;
	/** Captured reply destinations for a return cue; presentation only, never request authority. */
	replyHomes: Map<string, Home>;
	permissionScope?: import("../../permissions/config/store.ts").ConfigScope;
	ask?: Ask;
};
export type Ctx = { viewportWidth?: number; visibleFrame?: boolean; openDropdown?: string; dropdownPreview?: number; controlFocus?: string; displayedDetail?(card: string): void; redraw(): void; repaint?(): void; switchForeignWork?(workId: string, projectId: string): void; p: Paint; t: Theme; s: State; w: number; h?: number; shell: Shell; ctx: ExtensionContext; permissions: import("../../permissions/index.ts").Permissions };
export type TalkPanel = "planChat" | "learnChat" | "readerChat";
export type Nav = {
	go(place: Place, resume?: boolean, preserveScroll?: boolean): void; visit(place: Place): void; back(): void; returnReply(target?: Home): void; retryOutline?(): void; retryPlanTask(id: string, revision: number): void; newInput(): Editor; type(label: string, submit: (text: string) => unknown, initial?: string): void; filter(): void;
	error(error: unknown): void; toggle(id: string): void; modal(modal: Modal): void; close(restore?: boolean): void; help?(): void;
	pick(item: Entry, from?: Place): void; openItem(item: Entry): void;
	manage(item: Entry, tools?: import("../components/action-panel.ts").PanelItem[]): void; startWork(plan?: Entry): void; newPlan(): void; newWork(): void; editWork(): void; chooseProject(): void;
	/** Open a task's questions: the first open one, or with "review" the answer summary, where saved answers can be changed and sent. */ answer(ids?: string[], at?: "review"): void; planQuestions?(): Ask | undefined; approve(): void; work(action: string): void; workTask(id: string): void; workCard(action: string, id?: string): void; learningAction?(action: string): void; handoff?(target: import("../../core/learning/handoff.ts").Handoff): void; implementTask?(target: import("../../core/learning/handoff.ts").TaskHandoff): void;
	/** Focus the embedded question, or submit its answer; activate its Work first if needed. */ lessonChoice?(choice?: string): void;
	/** Explicit output selection for this captured Exercise, never an automatic chat import. */
	attachOutput?(target: import("../../app/session.ts").NativeTryTarget): void;
	/** Opens a Lesson and a saved Step; fresh Next starts at its first Step, reopening restores UI memory. */ lesson(step?: string, card?: string, options?: { resume?: { workId: string; contextId: string; task?: string; pathId: string }; native?: true; fresh?: boolean; lesson?: string; collection?: "lesson" | "references"; subject?: "step" | "lesson" }): void;
	/** Opens a collection of Work cards (an interval's, or the one holding CARD) on CARD or its first; Back returns here. */ cards(group?: string, card?: string): void;
	/** Selects a handback, or toggles the selected handback's description without hiding its files. */ changes(id: string): void;
	/** Local on-demand current-project comparison; never an interval or assessment input. */ reviewWorkingTree?(): void;
	/** Folds the Lessons/task rail ([) or its conversation (]); `show` opens chat without toggling. */ fold(side: "cards" | "talk", show?: boolean): void;
	resizeTalk(panel: TalkPanel): void;
	profile(profile: import("../../core/work/profile.ts").Profile, target: import("../pages/settings/profile.ts").ProfileTarget): void;
};
export const isListModal = (modal: Modal | undefined): modal is Extract<Modal, { kind: "list" | "rules" | "projects" }> => modal?.kind === "list" || modal?.kind === "rules" || modal?.kind === "projects";
/** Pair's top-level places: name, key and, where it differs from the name, the tab's text. Pi's own chat is the π tab, typed with
 * ⌥P on a Mac; Alt+P works too, while p/w visit the chosen Plan/Work and i writes in Pi's prompt. */
export const PLACES: [Place, string, string, string?][] = [["home", "Home", "h"], ["plan", "Plan", "p"], ["work", "Work", "w"], ["talk", "π", "π"]];
export const PARENT: Partial<Record<Place, Place>> = { task: "plan", learn: "work", tasks: "work" };
export const filterOf = (s: State) => s.filters[s.place] ??= { query: "", typing: false };
export const isOn = (c: Ctx, id: string) => c.s.modal?.kind === "settings" ? c.s.sel.settings === id : !c.s.modal && !c.s.chatFocus && c.s.sel[c.s.place] === id;
export const routeOf = (c: Pick<Ctx, "s">) => c.s.place === "plan" || c.s.place === "task" ? c.s.routes?.plan : ["work", "learn", "tasks"].includes(c.s.place) ? c.s.routes?.work : undefined;
export const foreignWork = (c: Pick<Ctx, "s">) => c.s.previewProject?.kind === "work" && (c.s.place === "work" || c.s.place === "learn");
/** Saved presentation only; never use this snapshot for request authority. */
export const viewSnapshot = (c: Pick<Ctx, "s" | "ctx">) => foreignWork(c) ? projectPresentation(c.ctx.cwd, c.s.previewProject!.projectId) : snapshot(c.ctx.cwd);
export const subjectOf = (c: Pick<Ctx, "s" | "ctx" | "shell">) => {
	const route = routeOf(c);
	if (c.s.previewProject) return projectEntries(c.ctx.cwd, c.s.previewProject.projectId).find((item) => item.kind === c.s.previewProject!.kind && item.id === c.s.previewProject!.entryId);
	return route ? entryOf(c.ctx.cwd, route.kind === "plan" ? route.planId : route.workId) : c.shell.entry(c.ctx.cwd);
};
export const ownsView = (c: Pick<Ctx, "s" | "ctx" | "shell">) => { const item = subjectOf(c), route = routeOf(c), shell = actualShell(c.shell); return !foreignWork(c) && !!item && item.id === shell.subject && (route?.kind !== "work" || !c.s.browseTask) && (route?.kind !== "work" || snapshot(c.ctx.cwd)?.works[item.id]?.selectedContextId === route.contextId); };
export const planOf = (c: Ctx) => { const item = subjectOf(c); if (!item?.planId) throw new Error("Choose an existing Plan."); return loadPlan(c.ctx.cwd, item.planId); };
export const readOnlyPlan = (c: Ctx) => { const item = subjectOf(c); return !ownsView(c) || item?.kind !== "plan" || !item.open; };
export const fits = (place: Place, item: Entry) => place === "plan" ? item.kind === "plan" : place === "work" ? item.kind === "work" : place === "learn" ? item.kind === "work" : false;
export const showsItem = (c: Pick<Ctx, "s" | "ctx" | "shell">, place = c.s.place) => { const item = subjectOf(c); return !!item && fits(PARENT[place] ?? place, item); };
/** A tab is available only when it has a chosen item or the specified linked-item fallback. */
export function tabAvailable(c: Pick<Ctx, "s" | "ctx" | "shell">, place: Place): boolean {
	if (place !== "plan" && place !== "work") return true;
	const { plan, work } = c.s.routes ?? {};
	if (!plan && !work) return false;
	const catalog = entries(c.ctx.cwd);
	if (place === "plan") return !!(plan && (c.s.bookmarks?.[plan.planId]?.previewProject || catalog.some(item => item.kind === "plan" && item.id === plan.planId))
		|| work && catalog.some(item => item.kind === "work" && item.id === work.workId && item.planId));
	return !!(work && (c.s.bookmarks?.[work.workId]?.previewProject || c.s.previewProject?.kind === "work" || catalog.some(item => item.kind === "work" && item.id === work.workId))
		|| plan && catalog.some(item => item.kind === "work" && item.planId === plan.planId));
}
export const hasTaskWorkflow = (c: Pick<Ctx, "s" | "ctx" | "shell">) => {
	const item = subjectOf(c); if (item?.kind !== "work") return false;
	const work = viewSnapshot(c)?.works[item.id];
	return !!item.onPlan || !!work?.outline?.length || !!item.profile?.learning.enabled;
};
export const workDetail = (c: Ctx) => c.s.place === "work" && showsItem(c) && (!hasTaskWorkflow(c) || !!c.s.workTask);
export const chatPage = (c: Ctx) => c.s.place === "talk" || ownsView(c) && (workDetail(c) || c.s.place === "learn" && showsItem(c));
export const listy = (c: Ctx) => c.s.place === "home";

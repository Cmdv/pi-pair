/** The view's state, separate from plans and work. No plan content is kept here. */
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { Editor, Input, ScrollView } from "@earendil-works/pi-tui";
import type { Answers, Question } from "../ask.ts";
import type { LessonTarget, Shell } from "../shell.ts";
import { entryOf, loadPlan, snapshot, type Entry } from "../core/runtime-store.ts";
import type { Home, Place, Route } from "./routing.ts";
import type { Paint } from "./paint.ts";
import type { Scrollbar } from "./scrollbar.ts";

export type Rect = { id: string; x: number; y: number; w: number; h: number; region: "page" | "modal" | "place"; lane?: "side"; act?: () => unknown; expand?: () => unknown; key?: string; mouseOnly?: boolean; chat?: boolean; message?: boolean; reading?: boolean; scroll?: string };
export type ChatSelection = { key: string; scroll: string; x: number; y: number; w: number; h: number; top: number; lines: string[] };
export type Filter = { query: string; typing: boolean };
export type Ask = { kind: "ask"; title: string; home: Home; questions: Question[]; tab: number; answers: Answers; done: (answers: Answers) => unknown; cancel?: () => void };
export type OptionsModal = { kind: "options"; controls: Rect[]; jumps: Rect[]; prompt: boolean; top: number; profileScope?: "work" | "defaults" };
export type Modal = (Ask
	| OptionsModal
	| import("./work-setup.ts").WorkSetup
	| { kind: "choice"; title: string; text: string; diff?: string; reading?: boolean; keys?: Record<string, string>; options: [string, () => unknown][]; close?: () => void }
	| { kind: "grade"; title: string; question: string; options: { id: string; text: string }[]; selected?: string; submit: (choice: string) => unknown }
	| { kind: "list"; title: string; items: Entry[]; filter: Filter; top: number; rows: number; from?: Place }
	| { kind: "rules"; title: string; items: import("../permissions/config/store.ts").PermissionRule[]; filter: Filter; top: number; rows: number; done: (rule: import("../permissions/config/store.ts").PermissionRule) => unknown }
	| { kind: "form"; name: Input; goal: Editor; field: 0 | 1 | 2; error: string; done: (name: string, goal: string) => unknown }
	| { kind: "keys"; here: [string, string][] }) & { returnOptions?: OptionsModal };
export type State = {
	/** Browsed identities never replace Shell.subject or its captured requests. */
	routes?: { plan?: Extract<Route, { kind: "plan" }>; work?: Extract<Route, { kind: "work" }> };
	workFilter?: "all" | "on" | "off";
	place: Place; task?: string; workTask?: true; visited: Partial<Record<Place, Place>>; sel: Partial<Record<Place, string>>; open: Set<string>; prompt: boolean; frame: number;
	rects: Rect[]; navRects: Rect[]; scroll: Record<string, number>; scrollbars: Record<string, Scrollbar>; filters: Partial<Record<Place, Filter>>;
	/** Chat message focus is separate from the last selected task/footer control. */
	chatFocus?: "main" | "side";
	/** Chat uses Pi's mounted viewport, not Pair's transcript renderer. */
	nativeChat?: boolean;
	chatMessage?: Record<string, string>;
	/** Learning's Show/Hide conversation, once chosen, for every Learning page until Pair is left or reloaded. */ learnChat?: boolean;
	/** Where each Learning card was scrolled to, at the width it was read; another width starts at the top. */ cardScroll?: Record<string, { top: number; w: number }>;
	/** The current virtual conversation, exposed to Pi's native mouse selection. */
	chatSelection?: ChatSelection;
	/** Bring the cursor into view after navigation, not while the user scrolls to read. */
	reveal?: boolean;
	/** A user key/wheel may reveal an offscreen control; layout/follow changes must not flash bars. */
	userScroll?: boolean;
	error?: { text: string; prompt: boolean; top: number; end: number };
	highlightError?: string;
	notesMode?: "open" | "all"; noteId?: string; /** The task page remembers each zone's selection across Tab. */ zones?: Record<string, string>;
	/** Learn/Build choices made while reviewing a proposed route, kept until it is accepted. */ routeFocus?: Record<string, "learn" | "build">;
	/** Learning's open step and card for a task, and a question choice not yet submitted. */ lesson?: { task?: string; step?: string; card?: string; choice?: string; target?: LessonTarget };
	/** Notes are a detour: returning restores the source page and its reading position. */
	notesReturn?: { place: Place; came?: Place; scroll: Record<string, number>; chatFocus?: "main" | "side" };
	noteViewport?: { id: string; view: ScrollView; end: number };
	modal?: Modal; modalSel: number; pending?: { label: string; submit: (text: string) => unknown; cancel?: () => void; literal?: boolean };
	listing: Partial<Record<Place, boolean>>; came?: Place; unread: Set<string>; legend: [string, string][];
	permissionScope?: import("../permissions/config/store.ts").ConfigScope;
	ask?: Ask;
};
export type Ctx = { redraw(): void; p: Paint; t: Theme; s: State; w: number; h?: number; shell: Shell; ctx: ExtensionContext; permissions: import("../permissions/index.ts").Permissions };
export type Nav = {
	go(place: Place): void; visit(place: Place): void; back(): void; type(label: string, submit: (text: string) => unknown): void; filter(): void;
	error(error: unknown): void; toggle(id: string): void; modal(modal: Modal): void; close(): void;
	pick(item: Entry, from?: Place): void; openItem(item: Entry): void; newPlan(): void; newWork(): void; editWork(): void;
	answer(ids?: string[]): void; approve(): void; work(action: string): void; workTask(id: string): void; note(action: string, id?: string): void;
	notes(mode: "open" | "all", id?: string): void;
	/** Opens a lesson step's cards, or one card; neither opens the task's path list. */ lesson(step?: string, card?: string): void;
	profile(profile: import("../core/settings.ts").Profile, target: import("./profile.ts").ProfileTarget): void;
};
export const isListModal = (modal: Modal | undefined): modal is Extract<Modal, { kind: "list" | "rules" }> => modal?.kind === "list" || modal?.kind === "rules";
export const PLACES: [Place, string][] = [["home", "Home"], ["plan", "Plans"], ["work", "Work"], ["talk", "Chat"], ["options", "Options"]];
export const PARENT: Partial<Record<Place, Place>> = { task: "plan", notes: "work", learn: "work" };
export const filterOf = (s: State) => s.filters[s.place] ??= { query: "", typing: false };
export const isOn = (c: Ctx, id: string) => c.s.modal?.kind === "options" ? c.s.sel.options === id : !c.s.modal && !c.s.chatFocus && c.s.sel[c.s.place] === id;
export const routeOf = (c: Pick<Ctx, "s">) => c.s.place === "plan" || c.s.place === "task" ? c.s.routes?.plan : ["work", "learn", "notes"].includes(c.s.place) ? c.s.routes?.work : undefined;
export const subjectOf = (c: Pick<Ctx, "s" | "ctx" | "shell">) => { const route = routeOf(c); return route ? entryOf(c.ctx.cwd, route.kind === "plan" ? route.planId : route.workId) : c.shell.entry(c.ctx.cwd); };
export const ownsView = (c: Pick<Ctx, "s" | "ctx" | "shell">) => { const item = subjectOf(c), route = routeOf(c); return !!item && item.id === c.shell.subject && (route?.kind !== "work" || snapshot(c.ctx.cwd)?.works[item.id]?.selectedContextId === route.contextId); };
export const planOf = (c: Ctx) => { const item = subjectOf(c); if (!item?.planId) throw new Error("Choose an existing Plan."); return loadPlan(c.ctx.cwd, item.planId); };
export const readOnlyPlan = (c: Ctx) => { const item = subjectOf(c); return !ownsView(c) || item?.kind !== "plan" || !!item.used || !item.open; };
export const fits = (place: Place, item: Entry) => place === "plan" ? item.kind === "plan" : place === "work" ? item.kind === "work" : place === "learn" ? item.kind === "work" : false;
export const showsItem = (c: Ctx, place = c.s.place) => { const item = subjectOf(c); return !!item && fits(place, item) && !c.s.listing[place]; };
export const workDetail = (c: Ctx) => c.s.place === "work" && showsItem(c) && (!subjectOf(c)?.onPlan || !!c.s.workTask);
export const chatPage = (c: Ctx) => c.s.place === "talk" || ownsView(c) && (workDetail(c) || c.s.place === "learn" && showsItem(c));
export const listy = (c: Ctx) => c.s.place === "home" || ["plan", "work"].includes(c.s.place) && !showsItem(c);

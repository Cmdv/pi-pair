/** The view's state, separate from plans and work. No plan content is kept here. */
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { Editor, Input, ScrollView } from "@earendil-works/pi-tui";
import type { Answers, Question } from "../ask.ts";
import type { Shell } from "../shell.ts";
import type { Entry } from "../core/store.ts";
import type { Home, Place } from "./routing.ts";
import type { Paint } from "./paint.ts";

export type Rect = { id: string; x: number; y: number; w: number; h: number; region: "page" | "modal" | "place"; lane?: "side"; act?: () => unknown; expand?: () => unknown; key?: string };
export type Filter = { query: string; typing: boolean };
export type Ask = { kind: "ask"; title: string; home: Home; questions: Question[]; tab: number; answers: Answers; done: (answers: Answers) => unknown; cancel?: () => void };
export type Modal = Ask
	| { kind: "choice"; title: string; text: string; diff?: string; options: [string, () => unknown][]; close?: () => void }
	| { kind: "list"; title: string; items: Entry[]; filter: Filter; top: number; rows: number; from?: Place }
	| { kind: "rules"; title: string; items: import("../permissions/config/store.ts").PermissionRule[]; filter: Filter; top: number; rows: number; done: (rule: import("../permissions/config/store.ts").PermissionRule) => unknown }
	| { kind: "form"; name: Input; goal: Editor; field: 0 | 1 | 2; error: string; done: (name: string, goal: string) => unknown }
	| { kind: "keys"; here: [string, string][] };
export type State = {
	place: Place; task?: string; visited: Partial<Record<Place, Place>>; sel: Partial<Record<Place, string>>; open: Set<string>; prompt: boolean; frame: number;
	rects: Rect[]; navRects: Rect[]; scroll: Record<string, number>; chatScrollbar: ScrollView; filters: Partial<Record<Place, Filter>>;
	/** Bring the cursor into view after navigation, not while the user scrolls to read. */
	reveal?: boolean;
	error?: { text: string; prompt: boolean; top: number; end: number };
	modal?: Modal; modalSel: number; pending?: { label: string; submit: (text: string) => unknown; cancel?: () => void };
	listing: Partial<Record<Place, boolean>>; came?: Place; unread: Set<string>; legend: [string, string][];
	permissionScope?: import("../permissions/config/store.ts").ConfigScope;
	ask?: Ask; style?: { back: Place; then: () => unknown; cancel?: () => void };
};
export type Ctx = { redraw(): void; p: Paint; t: Theme; s: State; w: number; shell: Shell; ctx: ExtensionContext; permissions: import("../permissions/index.ts").Permissions };
export type Nav = {
	go(place: Place): void; visit(place: Place): void; back(): void; type(label: string, submit: (text: string) => unknown): void; filter(): void;
	error(error: unknown): void; toggle(id: string): void; modal(modal: Modal): void; close(): void;
	pick(item: Entry, from?: Place): void; newPlan(): void; newWork(): void;
	answer(ids?: string[]): void; approve(): void; work(action: string): void; note(action: string, id?: string): void;
	settings(change: Partial<import("../core/settings.ts").Settings>): void;
};
export const isListModal = (modal: Modal | undefined): modal is Extract<Modal, { kind: "list" | "rules" }> => modal?.kind === "list" || modal?.kind === "rules";
export const PLACES: [Place, string][] = [["home", "Home"], ["plan", "Plan"], ["work", "Work"], ["learn", "Learn"], ["talk", "Chat"], ["options", "Options"]];
export const PARENT: Partial<Record<Place, Place>> = { task: "plan", notes: "work" };
export const filterOf = (s: State) => s.filters[s.place] ??= { query: "", typing: false };
export const isOn = (c: Ctx, id: string) => !c.s.modal && c.s.sel[c.s.place] === id;
export const subjectOf = (c: Ctx) => c.shell.entry(c.ctx.cwd);
export const fits = (place: Place, item: Entry) => place === "plan" ? item.onPlan : place === "work" ? item.kind === "work" : place === "learn" ? item.kind === "lesson" : false;
export const showsItem = (c: Ctx, place = c.s.place) => { const item = subjectOf(c); return !!item && fits(place, item) && !c.s.listing[place]; };
export const listy = (c: Ctx) => c.s.place === "home" || ["plan", "work", "learn"].includes(c.s.place) && !showsItem(c);

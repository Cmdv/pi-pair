/** Where a message goes, as PAIR-IN-PI.md's Agreed 30 sets it out: its home (fixed when it is sent, from where Pair is), what the
 * label above the prompt says, the queue of requests waiting for the model, and the places with a reply not yet seen. Pure. */
export type Place = "home" | "plan" | "task" | "work" | "learn" | "tasks" | "talk" | "settings";
/** A message's home: where its reply shows. KEY is talk, plan, work, learn, route or task:<id>. */
export type Home = { key: string; label: string; place: Place; subject?: string; contextId?: string; pathId?: string; /** Exact captured card context; replies stay in this card's chat. */ card?: string; /** Runtime-only step thread identity; card still captures the exact code/context. */ step?: number;
	/** The learning step this was sent from, by its stable id: its conversation unless a lesson or card is named. */ stepId?: string;
	/** The lesson this was sent from, by its stable id: its conversation unless a card is named, and the lesson a card it adds joins. */ lesson?: string; reference?: true; overview?: true };
/** Presentation identity is independent of the session's mutable execution owner. */
export type Route = { kind: "plan"; planId: string; taskId?: string } | { kind: "work"; workId: string; contextId: string; panel: "conversation" | "learning" | "tasks" };
export const TALK: Home = { key: "talk", label: "Pi", place: "talk" };

/** Presentation identity: the page, its selected task and the item being browsed. */
export type At = { place: Place; task?: { id: string; name: string }; subject?: { id?: string; title: string; kind: "plan" | "work"; onPlan: boolean; open?: boolean; learning?: boolean }; contextId?: string; pathId?: string; preview?: boolean; setup?: boolean; step?: number; card?: { id: string; label: string };
	/** Stable ids of the open learning step and lesson, captured with what is sent from them. */ stepId?: string; lesson?: string; lessonLabel?: string; reference?: true };

/** A task's page sends to the task; Work to the work (or the card open there); Learn to the lesson; the plan's page to the plan. Anywhere else
 * (Home, Settings, Talk) it is Talk. */
export function homeOf(at: At): Home {
	if (at.preview || at.subject?.kind === "plan" && at.subject.open === false) return TALK;
	const owner = { ...(at.subject?.id ? { subject: at.subject.id } : {}), ...(at.contextId ? { contextId: at.contextId } : {}), ...(at.pathId ? { pathId: at.pathId } : {}) };
	if (at.place === "task" && at.task && at.subject?.kind === "plan") return { key: `task:${at.task.id}`, label: `Task ${at.task.id} · ${at.task.name}`, place: "task", ...owner };
	const subject = at.subject;
	if (!subject) return TALK;
	const topic = at.task ? `Task ${at.task.id} · ${at.task.name}` : subject.title;
	if (at.place === "tasks" && subject.kind === "work") return { key: "work", label: "Task-list changes", place: "tasks", ...owner };
	if (at.place === "work" && subject.kind === "work" && at.setup) return { key: "route", label: "Learning setup", place: "work", ...owner };
	if (at.place === "work" && subject.kind === "work") return { key: "work", label: at.card ? `Ask about ${at.card.label}` : `Work · ${topic}`, place: "work", ...owner, ...(at.card ? { card: at.card.id } : {}) };
	if (at.place === "learn" && subject.kind === "work" && subject.learning) return { key: "learn", label: at.card?.label ?? at.lessonLabel ?? (at.step ? `Step ${at.step}` : `Learning · ${topic}`), place: "learn", ...owner, ...(at.step ? { step: at.step } : {}),
		...(!at.step ? { overview: true as const } : {}), ...(at.reference ? { reference: true as const } : {}), ...(at.stepId ? { stepId: at.stepId } : {}), ...(at.lesson ? { lesson: at.lesson } : {}), ...(at.card ? { card: at.card.id } : {}) };
	if (at.place === "plan" && subject.onPlan && subject.kind === "plan") return { key: "plan", label: `Plan · ${subject.title}`, place: "plan", ...owner };
	return TALK;
}
/** What the label above the prompt says sending TEXT from here does. PENDING: text a page asked for goes there. */
export function sendsTo(at: At, text: string, pending?: string): string {
	if (text.trimStart().startsWith("/")) return "Pi (a command)";
	if (pending) return pending;
	const home = homeOf(at);
	return home !== TALK ? home.label : at.place === "talk" ? "Pi" : "Pi (opens it)";
}
/** The page on screen, as a home's key. */
export const pageKey = (place: Place, task?: string) => place === "task" ? `task:${task}` : place === "tasks" ? "work" : place;
/** Setup belongs to its Work; task/step replies retain their captured context and thread identity. */
export const unreadKey = (home: Pick<Home, "key" | "subject" | "contextId" | "card" | "step" | "lesson" | "stepId" | "pathId">) => [home.key, home.subject ?? "", home.key === "route" ? "" : home.contextId ?? "", home.card ?? (home.pathId && home.lesson ? JSON.stringify([home.pathId, home.lesson, home.stepId ?? null]) : home.lesson ? `lesson:${home.lesson}${home.stepId ? `:step:${home.stepId}` : ""}` : home.stepId || home.step ? `step:${home.stepId ?? home.step}` : "")].join("\0");
/** Highlight the parent tab too: Plan for task replies, Work for Learning replies. */
export const unreadPlace = (unread: ReadonlySet<string>, place: Place) => [...unread].some((key) => {
	const page = key.split("\0", 1)[0];
	return page === place || place === "plan" && page.startsWith("task:") || place === "work" && (page === "learn" || page === "route");
});

/** Requests waiting for the model while it works: each keeps its own home, and they run in turn. */
export type Waiting = { label: string; home: Home; task?: string; run: () => void };
export class Queue {
	readonly items: Waiting[] = [];
	push(item: Waiting) { this.items.push(item); }
	/** The next one, taken off the queue. */
	next() { return this.items.shift(); }
	for(key: string) { return this.items.filter((item) => item.home.key === key); }
	clear() { this.items.length = 0; }
	get length() { return this.items.length; }
}

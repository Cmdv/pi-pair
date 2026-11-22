/** Where a message goes, as PAIR-IN-PI.md's Agreed 30 sets it out: its home (fixed when it is sent, from where Pair is), what the
 * label above the prompt says, the queue of requests waiting for the model, and the places with a reply not yet seen. Pure. */
export type Place = "home" | "plan" | "task" | "work" | "learn" | "talk" | "options";
/** A message's home: where its reply shows. KEY is talk, plan, work, learn or task:<id>. */
export type Home = { key: string; label: string; place: Place; subject?: string; contextId?: string; /** A card whose conversation this is: a lesson card, or a card Work's requests left on the code. */ card?: string };
/** Presentation identity is independent of the session's mutable execution owner. */
export type Route = { kind: "plan"; planId: string; taskId?: string } | { kind: "work"; workId: string; contextId: string; panel: "conversation" | "learning" | "tasks" };
export const TALK: Home = { key: "talk", label: "Pi", place: "talk" };

/** Where Pair is: the page, the task on a task's page, what the session is on, and whether the place shows its list instead. */
export type At = { place: Place; task?: { id: string; name: string }; subject?: { id?: string; title: string; kind: "plan" | "work"; onPlan: boolean; open?: boolean; learning?: boolean }; contextId?: string; preview?: boolean; listing?: boolean; card?: { id: string; label: string } };

/** A task's page sends to the task; Work to the work (or the card open there); Learn to the lesson; the plan's page to the plan. Anywhere else
 * (Home, the lists, Options, Talk) it is Talk. */
export function homeOf(at: At): Home {
	if (at.preview || at.listing || at.subject?.kind === "plan" && at.subject.open === false) return TALK;
	const owner = { ...(at.subject?.id ? { subject: at.subject.id } : {}), ...(at.contextId ? { contextId: at.contextId } : {}) };
	if (at.place === "task" && at.task && at.subject?.kind === "plan") return { key: `task:${at.task.id}`, label: `Task ${at.task.id} · ${at.task.name}`, place: "task", ...owner };
	const subject = at.subject;
	if (!subject || at.listing) return TALK;
	const topic = at.task ? `Task ${at.task.id} · ${at.task.name}` : subject.title;
	if (at.place === "work" && subject.kind === "work") return { key: "work", label: at.card ? `Ask about ${at.card.label}` : `Work · ${topic}`, place: "work", ...owner, ...(at.card ? { card: at.card.id } : {}) };
	if (at.place === "learn" && subject.kind === "work" && subject.learning) return { key: "learn", label: at.card ? `Ask about ${at.card.label}` : `Learning · ${topic}`, place: "learn", ...owner, ...(at.card ? { card: at.card.id } : {}) };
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
export const pageKey = (place: Place, task?: string) => place === "task" ? `task:${task}` : place;
/** A reply is seen only in its own subject, context and card, not any page with the same name. */
export const unreadKey = (home: Pick<Home, "key" | "subject" | "contextId" | "card">) => [home.key, home.subject ?? "", home.contextId ?? "", home.card ?? ""].join("\0");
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

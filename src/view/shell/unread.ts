/** Completion and acknowledgement use captured conversation identities, never the current execution owner. */
import type { Run } from "../../app/requests/run.ts";
import { unreadKey, type Home } from "../../app/requests/routing.ts";

export function replyHome({ home, scope }: Pick<Run, "home" | "scope">): Home {
	if (home.key === "talk") return home;
	return { ...home, key: home.key === "route" ? "work" : home.key, subject: scope.subject, contextId: scope.contextId, card: scope.card ?? scope.workCard };
}

/** Work and Learning render both channels in the same task/card conversation. */
export function acknowledgeReply(unread: Set<string>, home: Home, replyHomes?: Map<string, Home>) {
	const keys = [unreadKey(home)];
	if (home.key === "work" || home.key === "learn") keys.push(unreadKey({ ...home, key: home.key === "work" ? "learn" : "work" }));
	for (const key of keys) { unread.delete(key); replyHomes?.delete(key); }
}

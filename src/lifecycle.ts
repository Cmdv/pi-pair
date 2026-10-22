/** Request-owned authority. Terminal states never reopen; a new user action creates new authority. */
export type Phase = "active" | "blocked" | "handed-back" | "ended";
export type Authority = {
	phase: Phase;
	controller: AbortController;
	reason?: string;
	decisions: Map<string, "pending" | "allowed" | "declined" | "consumed">;
};

export const authority = (): Authority => ({ phase: "active", controller: new AbortController(), decisions: new Map() });
export const active = (owner: Authority) => owner.phase === "active" && !owner.controller.signal.aborted;
export function close(owner: Authority, phase: Exclude<Phase, "active">, reason?: string): boolean {
	if (!active(owner)) return false;
	owner.phase = phase;
	owner.reason = reason;
	owner.controller.abort();
	return true;
}

/** Code supplies the identity of the dependent operation, not the model's question wording. */
export function beginDecision(owner: Authority, action: string) {
	if (!active(owner)) throw new Error("This request is no longer active.");
	if (owner.decisions.has(action) && owner.decisions.get(action) !== "consumed") throw new Error("This action already has a decision; choose fresh work before asking again.");
	owner.decisions.set(action, "pending");
}
export function decide(owner: Authority, action: string, allowed: boolean) {
	if (!active(owner) || owner.decisions.get(action) !== "pending") throw new Error("This decision is no longer active.");
	owner.decisions.set(action, allowed ? "allowed" : "declined");
}
export function consume(owner: Authority, action: string) {
	if (!active(owner) || owner.decisions.get(action) !== "allowed") throw new Error("This action has no current authorization.");
	owner.decisions.set(action, "consumed");
}

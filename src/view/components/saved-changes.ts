/** Both check surfaces use the same named saved-byte comparison and copy. No editor query or assessment here. */
import { namedBaseline, savedChangeHint } from "../../core/learning/saved-changes.ts";
import type { Card } from "../../core/work/cards.ts";
import type { Snapshot } from "../../core/learning/precheck.ts";
import type { Ctx } from "../shell/state.ts";

export function savedChangesFor(c: Ctx, card: Card, attempts: readonly { state: string; guidance: string; snapshot: Snapshot }[] = [], target = "") {
	const work = c.shell.work(c.ctx.cwd), baseline = namedBaseline(card, attempts);
	const origin = work.origin!, path = work.lessonPath?.id ?? origin.record.contexts[origin.contextId].path?.id;
	const owner = JSON.stringify([origin.record.id, origin.contextId, path, target, card.id]);
	const status = c.shell.savedChangeStatus(c.ctx.cwd, owner, baseline);
	return { active: !status.pending && !status.error && status.changed.length > 0, hint: status.error ?? savedChangeHint(Object.keys(baseline), status.changed) };
}

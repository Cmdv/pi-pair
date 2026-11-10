/** Explicit user-wide data controls, separate from reviewed Work proposals and local history. */
import { LearningMemory, type MemorySnapshot, type Observation } from "../../../core/memory/memory.ts";
import type { Ctx, Nav } from "../../shell/state.ts";

type Action = [string, () => unknown];
const describe = (o: Observation) => `${o.concept} · ${o.context}\n${o.summary}\n${o.kind} · ${o.outcome} · ${o.assistance}\nObserved ${o.observedAt}${o.correctedAt ? `\nCorrected ${o.correctedAt}` : ""}${o.importedAt ? "\nImported evidence; not reverified" : ""}`;

export function showMemory(c: Ctx, nav: Nav, store = new LearningMemory()) {
	const generation = c.shell.generation, subject = c.shell.subject, session = c.ctx.sessionManager.getSessionId();
	const guard = () => c.shell.active && c.shell.on && c.shell.generation === generation && c.shell.subject === subject && c.ctx.sessionManager.getSessionId() === session && !!c.s.modal && (c.s.modal.kind === "options" || !!c.s.modal.returnOptions);
	const check = () => { if (!guard()) throw new Error("The memory action was cancelled; reopen Options."); };
	const read = async (label: string) => { check(); const value = await c.permissions.readInput(c.ctx, label); check(); return value; };
	const choice = (title: string, text: string, options: Action[]) => { check(); nav.modal({ kind: "choice", title, text, options }); };
	const refresh = () => showMemory(c, nav, store);
	const confirm = (title: string, text: string, action: () => unknown, back = refresh) => choice(title, text, [["Cancel", back], ["Confirm", action]]);
	const update = (action: () => unknown) => { action(); refresh(); };
	const snapshot = store.snapshot();

	async function location() {
		const path = await read("Learning memory · absolute directory (or ~/...); Escape cancels");
		if (!path?.trim()) return refresh();
		confirm("Change memory location", `${path.trim()}\nSwitching disables memory. Neither location's observations are moved, merged or deleted. Re-enable only after inspecting the selected record.`, () => update(() => store.setDirectory(snapshot, path, guard)));
	}
	async function backup() {
		const path = await read("Export learning memory · absolute NEW backup file path; Escape cancels");
		if (!path?.trim()) return refresh();
		confirm("Export learning memory", `${snapshot.observations.length} observations → ${path.trim()}\nThe private backup contains conceptual evidence and opaque provenance, not Work transcripts. Existing files are never overwritten. You control this additional copy.`, () => update(() => store.export(snapshot, path.trim(), guard)));
	}
	async function restore() {
		const path = await read("Import learning memory · absolute backup file path; Escape cancels");
		if (!path?.trim()) return refresh();
		if (!guard()) return;
		const observations = store.readImport(path.trim());
		confirm("Review memory import", `Review every observation for privacy and accuracy. Reject identifying details, code and secrets. Text validation cannot identify every sensitive detail.\nExisting observations are not overwritten; conflicts refuse the entire import. This does not enable memory or prove current understanding.\n\n${observations.length ? observations.map(describe).join("\n\n") : "No observations in this backup."}`, () => update(() => store.importReviewed(snapshot, observations, guard)));
	}
	function inspect(current: MemorySnapshot = store.snapshot()) {
		choice("Learning observations", "Historical evidence, not mastery. Source and assistance are retained; imported claims need rechecking.", [
			...current.observations.map((o): Action => [`${o.concept} · ${o.context} · ${o.observedAt.slice(0, 10)}`, () => detail(current, o)]),
			["Back", refresh],
		]);
	}
	function detail(current: MemorySnapshot, o: Observation) {
		const correct = async (field: "concept" | "context" | "summary") => {
			const value = await read(`Correct ${field} · conceptual text only; Escape cancels`);
			if (!value?.trim()) return detail(current, o);
			choice("Review correction", `${describe(o)}\n\nNew ${field}: ${value.trim()}\nThis marks an explicit correction; it does not add new evidence or change the original observation date.`, [["Cancel", () => detail(current, o)], ["Save correction", () => inspect(store.correct(current, o.id, { [field]: value.trim() }, guard))]]);
		};
		choice("Learning observation", `${describe(o)}\nRecorded ${o.recordedAt}\nObservation ${o.id}\nOpaque provenance\nWork/context ${o.source.lesson}\nEvidence ${o.source.evidence}`, [
			["Correct concept", () => correct("concept")], ["Correct context", () => correct("context")], ["Correct summary", () => correct("summary")],
			["Correct assistance", () => choice("Correct assistance", describe(o), [
				...(["independent", "assisted", "unknown"] as const).map((assistance): Action => [assistance, () => choice("Review assistance correction", `${o.concept}\n${o.assistance} → ${assistance}`, [["Cancel", () => detail(current, o)], ["Save correction", () => inspect(store.correct(current, o.id, { assistance }, guard))]])]),
				["Back", () => detail(current, o)],
			])],
			["Forget observation", () => confirm("Forget observation", `${describe(o)}\nRemoves this global observation, not its local Work or external backups. Pending saves from this record version will be refused.`, () => inspect(store.forgetObservation(current, o.id, guard)), () => detail(current, o))],
			["Back", () => inspect(current)],
		]);
	}
	function forgetTopic() {
		const topics = [...new Set(snapshot.observations.map((o) => o.concept))];
		choice("Forget learning topic", "Forget removes this topic across all conceptual contexts, not local Work or external backups.", [
			...topics.map((topic): Action => [topic, () => confirm("Forget learning topic", `${topic}\nAll matching global observations will be removed. Work history remains separate.`, () => update(() => store.forget(snapshot, topic, guard)))]),
			["Back", refresh],
		]);
	}
	choice("Learning memory", `${snapshot.enabled ? "Enabled" : "Disabled"} · ${snapshot.observations.length} reviewed observations\nLocation: ${snapshot.directory}${snapshot.custom ? " (custom)" : " (default)"}\n\nWork learning under either driver may propose compact observations for your review before saving, and explicitly recall matching concept/context evidence for current teaching. Memory is on by default; Learning On never overrides a saved Off preference without asking. Old observations are hypotheses requiring fresh application checks. Enabling never saves observations automatically.\n\nDetailed Work history stays local. Deleting Work or uninstalling Pair leaves global observations here. Use Forget to remove them; external backups remain your responsibility.\nObservations are hypotheses, not ability labels, instructions or permissions.`, [
		[snapshot.enabled ? "Disable memory" : "Enable memory", () => confirm(snapshot.enabled ? "Disable learning memory" : "Enable learning memory", snapshot.enabled ? "Stop future use and collection; existing observations remain inspectable and forgettable." : "Opt in to reviewed conceptual evidence across projects. No raw code or conversations belong here. Every proposed Work observation requires review before saving; assistance starts unknown. Work learning may explicitly recall matching dated evidence to calibrate probes, never to certify mastery or skip checks.", () => update(() => store.setEnabled(snapshot, !snapshot.enabled, guard)))],
		["Change location", location],
		...(snapshot.custom ? [["Use default location", () => confirm("Use default memory location", "Switching disables memory; neither record is moved, merged or deleted.", () => update(() => store.setDirectory(snapshot, "", guard)))] as Action] : []),
		["Inspect observations", () => inspect(snapshot)], ["Export memory", backup], ["Import memory", restore], ["Forget topic", forgetTopic],
		["Forget everything", () => confirm("Forget all learning memory", "Remove all observations in this selected record. An empty revision remains to refuse stale saves. Other locations, external backups and local Work are not deleted.", () => update(() => store.forget(snapshot, undefined, guard)))],
		["Back", () => {}],
	]);
}

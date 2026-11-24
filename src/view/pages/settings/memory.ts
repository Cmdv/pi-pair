/** Explicit user-wide data controls, separate from reviewed Work proposals and local history. */
import { LearningMemory, memoryExportObservations, type MemoryImportItem, type MemoryProject, type MemorySnapshot, type Observation } from "../../../core/memory/memory.ts";
import type { Ctx, Nav } from "../../shell/state.ts";

type Action = [string, () => unknown];
const projectLabel = (project: MemoryProject) => `${project.name} [${project.id}]`;
const describe = (o: Observation) => `${o.concept} · ${o.context}\nOriginal project: ${o.project ? projectLabel(o.project) : "Unspecified"}\n${o.summary}\n${o.kind} · ${o.outcome} · ${o.assistance}\nObserved ${o.observedAt}${o.correctedAt ? `\nCorrected ${o.correctedAt}` : ""}${o.importedAt ? `\nImported ${o.importedAt}; not reverified` : ""}`;
const identity = (o: Observation) => `Recorded ${o.recordedAt}\nObservation ${o.id}\nOpaque provenance\nWork/context ${o.source.lesson}\nEvidence ${o.source.evidence}`;

export function showMemory(c: Ctx, nav: Nav, store = new LearningMemory()) {
	const generation = c.shell.generation, subject = c.shell.subject, session = c.ctx.sessionManager.getSessionId(), cwd = c.ctx.cwd;
	const guard = () => c.ctx.cwd === cwd && c.shell.active && c.shell.on && c.shell.generation === generation && c.shell.subject === subject && c.ctx.sessionManager.getSessionId() === session && !!c.s.modal && (c.s.modal.kind === "options" || !!c.s.modal.returnOptions);
	const check = () => { if (!guard()) throw new Error("The memory action was cancelled; reopen Options."); };
	const read = async (label: string) => { check(); const value = await c.permissions.readInput(c.ctx, label); check(); return value; };
	const choice = (title: string, text: string, options: Action[]) => { check(); nav.modal({ kind: "choice", title, text, options }); };
	const refresh = () => showMemory(c, nav, store);
	const confirm = (verb: string, title: string, text: string, action: () => unknown, back = refresh) => choice(title, text, [[verb, action], ["Cancel", back]]);
	const update = async (action: () => unknown) => { await action(); refresh(); };
	const snapshot = store.snapshot();

	function exportScope() {
		const project = store.project(cwd), count = memoryExportObservations(snapshot, project).length;
		choice("Export learning memory", `Choose a memory-only JSON export, not a copy of the shared database.\nCurrent project: ${projectLabel(project)}\nCurrent-project exports include original and explicitly linked observations. Unspecified origins are included only in All memory. Local links and preferences never travel in the file.`, [
			["Cancel", refresh], ["All memory", () => backup()], [`Current project (${count} observations)`, () => backup(project)],
		]);
	}
	async function backup(project?: MemoryProject) {
		const path = await read("Export learning memory · absolute NEW backup file path; Escape cancels");
		if (!path?.trim()) return refresh();
		const count = memoryExportObservations(snapshot, project).length;
		confirm("Export", "Export learning memory", `${project ? `Current project: ${projectLabel(project)}` : "All learning memory"}\n${count} observations → ${path.trim()}\nThe private JSON file contains original project names/identities and opaque evidence provenance, not Work transcripts, project paths, local links or preferences. Existing files are never overwritten. You control this additional copy.`, () => update(() => store.export(snapshot, path.trim(), guard, project)));
	}
	function chooseLink(origin: MemoryProject, linked: MemoryProject | null, choose: (project: MemoryProject | null) => void, back: () => void) {
		const current = store.project(cwd), projects = store.localProjects(cwd);
		choice("Choose local project link", `Original: ${projectLabel(origin)}\nLocal link: ${linked ? projectLabel(linked) : "None"}\nChoose by identity, not name. This association applies to all observations with this original project ID; origin and evidence remain unchanged. Links are local, direct (not transitive), and never exported.`, [
			["Back", back], ["Keep original only (no local link)", () => choose(null)],
			...projects.filter((project) => project.id !== origin.id).map((project): Action => [`${project.id === current.id ? "Current · " : ""}${projectLabel(project)}`, () => choose(project)]),
		]);
	}
	async function restore() {
		const path = await read("Import learning memory · absolute backup file path; Escape cancels");
		if (!path?.trim()) return refresh();
		check();
		const observations = store.readImport(path.trim());
		const origins = [...new Map(observations.flatMap((o) => o.project ? [[o.project.id, o.project] as const] : [])).values()];
		// These choices are only a draft. Cancel never writes either links or observations.
		const choices = new Map<string, MemoryProject | null>();
		const linked = (origin: MemoryProject) => choices.has(origin.id) ? choices.get(origin.id)! : snapshot.projectLinks.find((link) => link.originId === origin.id)?.project ?? null;
		const reviewLinks = () => choice("Import project links", "No projects are matched by name. Existing local links are retained unless you explicitly change them. Origins without a link remain cross-project evidence (or match their original ID). Observations without a project cannot be linked.", [
			["Back", preview], ...origins.map((origin): Action => [`${projectLabel(origin)} → ${linked(origin) ? projectLabel(linked(origin)!) : "Original only"}`, () => chooseLink(origin, linked(origin), (project) => { choices.set(origin.id, project); preview(); }, reviewLinks)]),
		]);
		const reviewItem = (item: MemoryImportItem, back: () => void) => choice(`Import observation · ${item.status}`, `Incoming\n${describe(item.observation)}\n${identity(item.observation)}${item.existing.map((o) => `\n\nExisting (kept unchanged)\n${describe(o)}\n${identity(o)}`).join("")}`, [["Back", back]]);
		function preview() {
			const report = store.previewImport(snapshot, observations, guard);
			const reviewItems = () => choice("Review imported observations", "Review privacy, accuracy and assistance. Conflicts show incoming and existing evidence side by side; no observation will be overwritten.", [
				["Back", preview], ...report.items.map((item, i): Action => [`${i + 1}. ${item.status} · ${item.observation.concept} · ${item.observation.context} · ${item.observation.project?.name ?? "Unspecified project"}`, () => reviewItem(item, reviewItems)]),
			]);
			const changes = [...choices].map(([originId, project]) => ({ originId, project }));
			const linkSummary = changes.length ? changes.map(({ originId, project }) => {
				const origin = origins.find((p) => p.id === originId)!, previous = snapshot.projectLinks.find((link) => link.originId === originId)?.project;
				return `${projectLabel(origin)}\n${previous ? projectLabel(previous) : "Original only"} → ${project ? projectLabel(project) : "Original only"}\nAlso affects ${snapshot.observations.filter((o) => o.project?.id === originId).length} existing observations.`;
			}).join("\n\n") : "No project link changes. Existing links are retained.";
			choice("Review memory import", `${report.newCount} new · ${report.duplicateCount} duplicate · ${report.conflictCount} conflict\nDuplicates are skipped. Conflicts block the entire import; existing observations are never overwritten.${!observations.length ? "\nNo observations in this file." : ""}${report.issues.length ? `\nCannot import: ${report.issues.join("\n")}` : ""}\n\nProject links\n${linkSummary}\n\nUse Review observations to check every item for accuracy and privacy before confirming. Reject identifying details, code and secrets; validation cannot detect all sensitive text. Confirmation saves observations and link choices together, does not enable memory and does not reverify evidence.`, [
				...(!report.conflictCount && !report.issues.length && (report.newCount || changes.length) ? [["Import", () => update(() => store.importReviewed(snapshot, observations, guard, { links: changes, cwd }))] as Action] : []),
				["Review observations", reviewItems], ...(origins.length ? [["Project links", reviewLinks] as Action] : []), ["Cancel", refresh],
			]);
		}
		preview();
	}
	function inspect(current: MemorySnapshot = store.snapshot()) {
		choice("Learning observations", "Historical evidence, not mastery. Source and assistance are retained; imported claims need rechecking.", [
			...current.observations.map((o): Action => [`${o.concept} · ${o.context} · ${o.project?.name ?? "Unspecified project"} · ${o.observedAt.slice(0, 10)}`, () => detail(current, o)]),
			["Back", refresh],
		]);
	}
	function detail(current: MemorySnapshot, o: Observation) {
		const correct = async (field: "concept" | "context" | "summary") => {
			const value = await read(`Correct ${field} · conceptual text only; Escape cancels`);
			if (!value?.trim()) return detail(current, o);
			choice("Review correction", `${describe(o)}\n\nNew ${field}: ${value.trim()}\nThis marks an explicit correction; it does not add new evidence or change the original observation date.`, [["Cancel", () => detail(current, o)], ["Save correction", async () => inspect(await store.correct(current, o.id, { [field]: value.trim() }, guard))]]);
		};
		const linked = current.projectLinks.find((link) => link.originId === o.project?.id)?.project ?? null;
		const editLink = () => chooseLink(o.project!, linked, (project) => confirm("Save link", "Review local project link", `${projectLabel(o.project!)}\n${linked ? projectLabel(linked) : "Original only"} → ${project ? projectLabel(project) : "Original only"}\nAffects all ${current.observations.filter((item) => item.project?.id === o.project!.id).length} observations with this origin. Original provenance stays unchanged.`, async () => inspect(await store.linkProject(current, { originId: o.project!.id, project }, cwd, guard)), () => detail(current, o)), () => detail(current, o));
		choice("Learning observation", `${describe(o)}\nLocal link: ${linked ? projectLabel(linked) : "None"}\n${identity(o)}`, [
			["Correct concept", () => correct("concept")], ["Correct context", () => correct("context")], ["Correct summary", () => correct("summary")],
			["Correct assistance", () => choice("Correct assistance", describe(o), [
				...(["independent", "assisted", "unknown"] as const).map((assistance): Action => [assistance, () => choice("Review assistance correction", `${o.concept}\n${o.assistance} → ${assistance}`, [["Cancel", () => detail(current, o)], ["Save correction", async () => inspect(await store.correct(current, o.id, { assistance }, guard))]])]),
				["Back", () => detail(current, o)],
			])],
			...(o.project ? [["Change local project link", editLink] as Action] : []),
			["Forget observation", () => confirm("Forget", "Forget observation", `${describe(o)}\nRemoves this observation everywhere, not its local Work or external backups. Pending saves from this record version will be refused.`, async () => inspect(await store.forgetObservation(current, o.id, guard)), () => detail(current, o))],
			["Back", () => inspect(current)],
		]);
	}
	function forgetTopic() {
		const topics = [...new Set(snapshot.observations.map((o) => o.concept))];
		choice("Forget learning topic", "Forget removes this topic across all projects and conceptual contexts, not local Work or external backups.", [
			...topics.map((topic): Action => [topic, () => confirm("Forget", "Forget learning topic", `${topic}\nAll matching observations will be removed everywhere. Work history remains separate.`, () => update(() => store.forget(snapshot, topic, guard)))]),
			["Back", refresh],
		]);
	}
	choice("Learning memory", `${snapshot.enabled ? "Enabled" : "Disabled"} · ${snapshot.observations.length} reviewed observations\nEverywhere · Original project names are saved with observations; recall prefers the current project and explicitly linked origins.\n\nWork learning under either driver may propose compact observations for your review before saving, and explicitly recall matching concept/context evidence for current teaching. Memory is on by default; Learning On never overrides a saved Off preference without asking. Old observations are hypotheses requiring fresh application checks. Enabling never saves observations automatically.\n\nDetailed Work history stays separate in the same database. Deleting Work or uninstalling Pair leaves observations available everywhere. Use Forget to remove them; external backups remain your responsibility.\nObservations are hypotheses, not ability labels, instructions or permissions.`, [
		[snapshot.enabled ? "Disable memory" : "Enable memory", () => confirm(snapshot.enabled ? "Disable" : "Enable", snapshot.enabled ? "Disable learning memory" : "Enable learning memory", snapshot.enabled ? "Stop future use and collection; existing observations remain inspectable and forgettable." : "Opt in to reviewed conceptual evidence across projects. No raw code or conversations belong here. Every proposed Work observation requires review before saving; assistance starts unknown. Work learning may explicitly recall matching dated evidence to calibrate probes, never to certify mastery or skip checks.", () => update(() => store.setEnabled(snapshot, !snapshot.enabled, guard)))],
		["Show files", () => choice("Learning memory files", `Database: ${snapshot.database}`, [["Close", refresh]])],
		["Inspect observations", () => inspect(snapshot)], ["Export memory", exportScope], ["Import memory", restore], ["Forget topic", forgetTopic],
		["Forget everything", () => confirm("Forget", "Forget all learning memory", "Remove all observations and local project links across projects in the shared database. An empty revision remains to refuse stale saves. External backups and Work are not deleted.", () => update(() => store.forget(snapshot, undefined, guard)))],
		["Back", () => {}],
	]);
}

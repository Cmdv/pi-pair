/** Help articles are plain reading material. Providers receive presentation data, never actions or request authority. */
import type { Place } from "../../app/requests/routing.ts";
import { activeProject, entries, globalProjects, projectEntries, projectPresentation, snapshot } from "../../app/workspace/queries.ts";
import { approved, initialOutlineReady, workable } from "../../core/plans/plan.ts";
import type { Profile } from "../../core/work/profile.ts";
import { showsItem, subjectOf, type Ctx } from "../shell/state.ts";
import { homePlanHelp } from "./home-plans.ts";
import { workFacts, type WorkFacts } from "./work-context.ts";
import { workLearnHelp } from "./work-learn.ts";
import type { WorkSetup } from "../pages/work/setup.ts";
import { homeCount, homeGroups, HOME_VIEWS } from "../components/library.ts";
import { dialogContext, type DialogFacts } from "./dialog-context.ts";
import { dialogHelp } from "./dialogs.ts";
import { helpExamples, type HelpExample } from "./examples.ts";

export type HelpTopic = "general" | `page:${Place}` | `dialog:${string}`;
export type HelpContext = {
	readonly topic: HelpTopic;
	readonly page: Place;
	readonly label: string;
	readonly project: { readonly id?: string; readonly root: string };
	readonly item?: { readonly id: string; readonly kind: "plan" | "work"; readonly title: string };
	readonly profile?: Readonly<Profile>;
	readonly preview: boolean;
	readonly foreignProject?: boolean;
	readonly projectsTab?: "choose" | "manage";
	readonly briefTab?: 0 | 1;
	readonly work?: Readonly<WorkFacts>;
	readonly setup?: Readonly<Pick<WorkSetup, "step" | "editing" | "mode"> & { hasPlan?: boolean; hasGoal?: boolean; plansAvailable?: boolean }>;
	readonly dialog?: Readonly<DialogFacts>;
	/** Only facts about Home's current list; no selected Work's workflow is implied. */
	readonly home?: {
		readonly total: number; readonly shown: number; readonly filter: string; readonly views: readonly string[];
		readonly plans: boolean; readonly works: boolean; readonly linked: boolean; readonly current: boolean; readonly chooseProject: boolean; readonly otherProjects: boolean;
	};
	/** Detached reading cues for the displayed Plan, never the current request's Plan. */
	readonly plan?: {
		readonly taskCount: number; readonly acceptedCount: number; readonly ready: boolean; readonly drafting: boolean; readonly closed: boolean; readonly linkedWorks: number;
		readonly task?: { readonly id: string; readonly name: string; readonly accepted: boolean; readonly drafted: boolean; readonly brief: boolean; readonly questions: number; readonly unanswered: number; readonly unsent: number };
	};
};
/** Short prose with optional inert illustrations, inserted after a paragraph (or -1 before the prose). */
export type HelpSection = { readonly id: string; readonly topic: HelpTopic; readonly title: string; readonly paragraphs: readonly string[]; readonly examples?: readonly HelpExample[] };
export type HelpProvider = (context: HelpContext) => readonly HelpSection[];

const pageLabels: Record<Place, string> = { home: "Home", plan: "Plan", task: "Task", work: "Work", tasks: "Tasks", learn: "Learn", talk: "Pi chat", settings: "Settings" };
const dialogLabels: Record<string, string> = { settings: "Settings", "work-setup": "Work setup", "plan-brief": "Task brief", ask: "Questions", grade: "Question", review: "Changes", "action-panel": "Actions", list: "Choose an item", rules: "Permission rules", projects: "Projects", form: "Details" };
/** Choice dialogs need an explicit topic: their titles are user-facing text, not context identifiers. */
export function helpContext(c: Pick<Ctx, "s" | "ctx" | "shell"> & Partial<Pick<Ctx, "permissions">>): HelpContext {
	const { s } = c, modal = s.modal;
	const parent = modal?.kind === "choice" && modal.anchor ? modal.returnSetup?.draft ?? modal.returnSettings : undefined;
	const dialog = parent ?? modal;
	const inlineQuestions = (s.place === "plan" || s.place === "task") && (s.sel[s.place]?.startsWith("plan-q:") || s.sel[s.place] === "plan-questions" || s.planQuestions?.ask.input);
	const topic: HelpTopic = s.error ? "general" : modal?.helpTopic ?? (dialog?.kind === "form" ? dialog.purpose === "task" ? "dialog:new-task" : "dialog:new-plan"
		: dialog?.kind === "ask" && dialog.saved || !dialog && inlineQuestions ? "dialog:plan-questions"
		: dialog && dialog.kind !== "choice" ? `dialog:${dialog.kind}` : dialog ? "general" : `page:${s.place}`);
	const viewed = subjectOf(c), item = showsItem(c) ? viewed : undefined, active = activeProject(c.ctx.cwd);
	const scope = !item && !modal?.returnSettings && dialog?.kind !== "settings" && s.projectScope && s.projectScope !== "all" ? globalProjects(c.ctx.cwd).find(project => project.id === s.projectScope) : undefined;
	const project = s.previewProject ? viewed?.project : item?.project ?? scope;
	const data = item && dialog?.kind !== "work-setup" ? s.previewProject ? projectPresentation(c.ctx.cwd, s.previewProject.projectId) : snapshot(c.ctx.cwd) : undefined;
	const record = item?.kind === "work" ? data?.works[item.id] : undefined;
	const plan = item?.kind === "plan" ? data?.plans[item.id] : undefined, taskId = dialog?.kind === "plan-brief" ? dialog.taskId : s.previewProject ? s.previewProject.taskId : s.task;
	const task = plan?.tasks.find(task => task.id === taskId);
	const profile = dialog?.kind === "work-setup" ? dialog.profile : dialog?.kind !== "settings" && item?.kind === "work" ? item.profile : undefined;
	const homeItems = s.place === "home" ? s.projectScope ? projectEntries(c.ctx.cwd, s.projectScope) : entries(c.ctx.cwd) : undefined;
	const filter = s.filters?.home?.query ?? "", groups = homeItems && homeGroups(homeItems, filter, s.homeView);
	const rows = groups && Object.values(groups).flat(), listed = rows?.flatMap(group => [group.item, ...group.children]);
	return { topic, page: s.place, label: s.error ? "Message" : dialog?.kind === "form" ? dialog.purpose === "task" ? "New task" : "New plan" : dialog ? dialogLabels[dialog.kind] ?? "This dialog" : pageLabels[s.place],
		project: { id: project?.id ?? s.previewProject?.projectId ?? active?.projectId, root: project?.root ?? active?.project.root ?? c.ctx.cwd },
		...(item ? { item: { id: item.id, kind: item.kind, title: item.title } } : {}),
		...(profile ? { profile: structuredClone(profile) } : {}), preview: !!s.previewProject || !!item && item.id !== c.shell.entry(c.ctx.cwd)?.id,
		foreignProject: !!s.previewProject || !!scope && scope.id !== active?.projectId,
		...(record ? { work: workFacts(s, record, record.planId ? data?.plans[record.planId] : undefined) } : {}),
		...dialogContext(c, dialog),
		...(dialog?.kind === "projects" ? { projectsTab: dialog.tab } : {}),
		...(dialog?.kind === "plan-brief" ? { briefTab: dialog.tab } : {}),
		...(homeItems && groups ? { home: { total: homeItems.length, shown: homeCount(groups), filter, views: HOME_VIEWS.filter(name => s.homeView?.[name] !== false),
			plans: listed!.some(item => item.kind === "plan"), works: listed!.some(item => item.kind === "work"), linked: rows!.some(group => group.children.length > 0),
			current: listed!.some(item => item.id === c.shell.entry(c.ctx.cwd)?.id && (!item.project || item.project.id === active?.projectId)),
			chooseProject: globalProjects(c.ctx.cwd).some(project => project.root !== (active?.project.root ?? c.ctx.cwd)), otherProjects: s.projectScope === "all" || !!scope && scope.id !== active?.projectId } } : {}),
		...(plan ? { plan: { taskCount: plan.tasks.length, acceptedCount: plan.tasks.filter(approved).length, ready: workable({ ...plan, version: 1, closed: plan.closed ? true : undefined }), drafting: !initialOutlineReady(plan), closed: !!plan.closed,
			linkedWorks: Object.values(data!.works).filter(work => work.planId === item!.id).length,
			...(task ? { task: { id: task.id, name: task.name, accepted: approved(task), drafted: !!task.text.trim(), brief: !!task.brief?.trim(), questions: task.questions.length,
				unanswered: task.questions.filter(q => q.answer === undefined).length, unsent: Object.keys(task.pendingAnswers ?? {}).length } } : {}) } } : {}) };
}

// Articles belong in imported providers, not in the reader or event routing.
const providers: readonly HelpProvider[] = [homePlanHelp, workLearnHelp, dialogHelp];
export function helpSections(context: HelpContext, content: readonly HelpProvider[] = providers): readonly HelpSection[] {
	const articles = content.flatMap(provider => provider(context)).map(article => ({ ...article, examples: article.examples ?? helpExamples(context, article.id) }));
	const specific = articles.some(article => article.topic === context.topic);
	return [
		...(!specific ? [{ id: "general", topic: "general" as const, title: context.label, paragraphs: [
			"There is no Help section for this page or dialog yet. Choose Close to return without changing anything.",
		] }] : []),
		...articles,
	];
}

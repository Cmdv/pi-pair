/** Named, non-overlapping sections shared by the local runner and CI. */
export const suites = {
	storage: [
		"global-workspace-connection", "global-workspace-location", "global-workspace-schema", "global-workspace-sessions", "global-workspace-store",
		"history", "history-lifecycle", "maintenance-lease", "project-root", "saved-history",
		"workspace-append", "workspace-concurrency", "workspace-evidence", "workspace-store", "workspace-targeted-save",
	],
	plans: [
		"append-tasks", "ask", "plan", "plan-brief", "plan-preview", "plan-question-cue", "plan-recovery", "plan-reorder",
		"plan-task-guidance", "plan-task-navigation", "question-steps", "task-drafting",
	],
	work: [
		"acceptance", "card-code", "card-preview", "cards", "feedback", "guided-walkthrough", "item-delete", "new-task-form",
		"project-drive", "projects-manage", "task-conversation", "work-intervals", "work-navigation", "work-next", "work-preview-regressions", "work-setup", "work-ui",
	],
	learning: [
		"learning-focus", "learning-route", "learning-task-overview", "lesson", "lesson-code", "lesson-code-lifecycle", "lesson-flow",
		"lesson-grade", "lesson-grade-lifecycle", "lesson-memory", "lesson-memory-lifecycle", "lesson-model", "lesson-owners",
		"lesson-path", "lesson-path-lifecycle", "lesson-reader", "lesson-setup", "memory", "memory-recall", "memory-recall-lifecycle",
		"memory-ui", "saved-changes-ui", "saved-lessons",
	],
	ui: [
		"changed", "controls", "cursor-focus", "dropdown", "help-dialogs", "help-examples", "help-home-plans", "help-layout", "help-ui",
		"help-work-learn", "home-list", "keys-help", "library-navigation", "library-rows", "paint", "panel-layout", "repaint-memory", "task-layout", "test-suites", "text-dialog",
	],
	sessions: [
		"adapter", "chat-keys", "conversation-activity", "conversation-fold", "conversation-restore", "conversation-selection", "conversation-view",
		"effects", "lifecycle", "live-activity", "native-chat", "pi-chat-details", "previous-session", "prompt-activity", "prompt-keys", "prompt-render",
		"reply-return", "routing", "run", "runtime-lifecycle", "scoped-chat", "session-choice", "shell", "tool-batch", "unread-destination", "view",
	],
	permissions: ["permissions", "permissions-gate", "permissions-ui"],
	editors: [
		"bridge", "clipboard", "editor-copy", "emacs", "pi-session-files", "read-lines", "rpc", "status", "variation-gallery", "vscode",
		"vscode-bridge", "vscode-diff", "vscode-documents", "vscode-executable", "vscode-layout", "vscode-presentation", "vscode-reply-input",
	],
} as const;

export type SuiteName = keyof typeof suites;

/** Fail closed when a test is added, removed or assigned twice; never silently lose coverage. */
export function selectSuites(files: readonly string[], names: readonly string[] = Object.keys(suites)): { name: SuiteName; files: string[] }[] {
	const listed = Object.values(suites).flatMap(names => names.map(name => `${name}.test.ts`));
	const duplicates = listed.filter((file, i) => listed.indexOf(file) !== i);
	const missing = listed.filter(file => !files.includes(file));
	const unassigned = files.filter(file => !listed.includes(file));
	if (duplicates.length) throw new Error(`Duplicate test assignments: ${duplicates.join(", ")}`);
	if (missing.length) throw new Error(`Missing test files: ${missing.join(", ")}`);
	if (unassigned.length) throw new Error(`Unassigned test files: ${unassigned.join(", ")}`);
	return names.map(name => {
		if (!Object.hasOwn(suites, name)) throw new Error(`Unknown test suite: ${name}. Choose ${Object.keys(suites).join(", ")}.`);
		const key = name as SuiteName;
		return { name: key, files: suites[key].map(file => `${file}.test.ts`) };
	});
}

/** Presentation names; saved actions and their guards keep their existing identity. */
export const NEW_PLAN_CAPTION = "new Plan", NEW_WORK_CAPTION = "new Work";
const names: Record<string, string> = {
	"Start task": "Begin task",
	"Write this step": "Teach step",
	"Open step": "Show step",
	"Review changes": "See changes",
	"View changes": "See changes",
	"View task plan": "Consult task Plan",
	"Reopen work": "Continue Work",
	"Complete task": "Mark task completed",
	"Reopen": "Continue writing",
	"Mark done": "Done writing",
};
export function actionLabel(label: string): string {
	return names[label] ?? label;
}

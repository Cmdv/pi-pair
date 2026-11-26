/** Presentation names; saved actions and their guards keep their existing identity. */
const names: Record<string, string> = {
	"Choose task": "Tasks",
	"Write this step": "Teach step",
	"Open step": "Show step",
	"Review changes": "See changes",
	"View changes": "See changes",
	"View plan": "Display Plan", "View task plan": "Consult task Plan",
	"Reopen work": "Continue Work",
	"Reopen task": "Continue task",
	"Reopen": "Continue writing",
	"Mark done": "Done writing",
	"Skip setup": "Not now",
	"Try again": "Continue setup",
};
export function actionLabel(label: string, workTask = false): string {
	return workTask && label === "Check my changes" ? "Verify code" : names[label] ?? label;
}

/** Saved source supplied to learning requests and rechecked before assessment publication. */
import { readFileSync, realpathSync } from "node:fs";
import { changedSince } from "../../core/files/changed.ts";
import { sha256 } from "../../core/files/hash.ts";
import { projectFiles } from "../../core/files/project-files.ts";
import { codeGuidance, guidanceVersion } from "../../core/learning/code.ts";
import { journeyFor, type Journey } from "../../core/learning/lesson.ts";
import { checkFeedback, warning, type Snapshot } from "../../core/learning/precheck.ts";
import { relevantFiles, type Card } from "../../core/work/cards.ts";
import type { Work } from "../../core/work/work.ts";
import type { Editor } from "../../integrations/editor/connection.ts";
import { landing } from "../../permissions/path/target.ts";
import type { Code } from "../requests/prompt.ts";
import type { Run } from "../requests/run.ts";
import { within } from "../source-effects.ts";

/** At most this many files, each under this size, go with a step request. */
const STEP_FILES = 3, STEP_FILE_BYTES = 24_000;
/** Files for the model: the card's own file and changed ones in full, the rest by name. */
export const codeSources = (card: Card, snapshot: Snapshot): Code[] => Object.entries(snapshot).map(([path, source]) => path === card.path || card.baselines?.[path] !== source.digest ? { path, text: source.text } : { path });

type SourceHost = {
	readonly editor: Editor;
	work(cwd: string, subject: string, contextId?: string): Work;
};

/** Reads live host state on every call. Source checks do not grant request or storage authority. */
export function createLearningSources(host: SourceHost) {
	/** Supply the current step's references and earlier code, newest first. Each supplied file counts as a read in this request. */
	async function supplyFiles(cwd: string, run: Run) {
		if (!run.scope.write || run.files || !run.scope.workId) return;
		const work = host.work(cwd, run.scope.workId, run.scope.contextId), journey = journeyFor(work, run.scope.task); if (!journey) return;
		const paths = [...new Set(journey.steps.slice(0, journey.position + 1).reverse().flatMap((step) => [...(step.cards ?? []).flatMap((card) => card.at ? [card.at.path] : []), ...(step.code && work.cards[step.code.card] ? relevantFiles(work.cards[step.code.card]) : [])]))];
		const files: NonNullable<Run["files"]> = [];
		for (const path of paths) {
			if (files.length === STEP_FILES) break;
			const target = landing(cwd, path), bytes = await projectFiles(cwd).read(path).catch(() => undefined);
			if (!target || bytes === undefined) continue;
			if (bytes === null) { files.push({ path, text: null }); continue; }
			if (bytes.length > STEP_FILE_BYTES || bytes.includes(0)) continue; // Too large to hand over whole: the model reads the lines it needs.
			const text = bytes.toString("utf8"), digest = sha256(bytes);
			run.reads.set(target, digest); run.saw(target, digest, 1, text.split("\n").length);
			files.push({ path, text });
		}
		run.files = files;
	}
	/** Judge guidance files plus files changed since the step was written. `since` requires a change since the last check. */
	async function codeVerdict(cwd: string, step: Journey["steps"][number], card: Card, since = true) {
		await host.editor.require("buffer_state");
		const previous = step.code!.attempts.at(-1), start = step.code!.start, files = [...new Set([...relevantFiles(card), ...(start ? await changedSince(cwd, start) : [])])];
		const baselines = !since ? {} : previous && ["failed", "passed"].includes(previous.state) && previous.guidance === guidanceVersion(card) ? Object.fromEntries(Object.entries(previous.snapshot).map(([path, source]) => [path, source.digest])) : card.baselines!;
		return checkFeedback(files, baselines, { read: projectFiles(cwd).read, modified: (paths) => host.editor.modified(paths) });
	}
	/** A message on a code card carries saved source rather than sending the user back to a check button. */
	async function capture(cwd: string, work: Work, task: string | undefined, step: Journey["steps"][number]): Promise<Run["capture"]> {
		const last = step.code!.attempts.at(-1);
		if (last?.state === "passed") return { why: "this step's code already passed." };
		try {
			const card = codeGuidance(work, task, step.code!.card), verdict = await codeVerdict(cwd, step, card, false);
			return verdict.ok ? { card, snapshot: verdict.snapshot, connection: host.editor.connection } : { why: warning(verdict) };
		} catch (error) { return { why: error instanceof Error ? error.message : String(error) }; }
	}
	async function verifyLessonSource(cwd: string, snapshot: Snapshot, connection = host.editor.connection) {
		await host.editor.require("buffer_state");
		const verdict = await checkFeedback(Object.keys(snapshot), {}, { read: projectFiles(cwd).read, modified: (paths) => host.editor.modified(paths) }); if (!verdict.ok) throw new Error(warning(verdict));
		const connected = await connection;
		if (connection !== host.editor.connection || connected?.signal.aborted || Object.keys(snapshot).some((path) => verdict.snapshot[path]?.digest !== snapshot[path].digest)) throw new Error("Saved source or editor connection changed; check the code again.");
		const root = realpathSync(cwd), captured = structuredClone(snapshot);
		// No asynchronous editor/file waits in the storage queue. Recheck saved bytes and connection
		// synchronously at admission and publication after the awaited unsaved-buffer verification.
		return () => {
			if (connection !== host.editor.connection || connected?.signal.aborted) throw new Error("The editor connection changed before assessment publication.");
			for (const [path, source] of Object.entries(captured)) {
				const target = landing(root, path); if (!target || !within(root, target)) throw new Error("The assessed source location changed.");
				let bytes: Buffer | null;
				try { bytes = readFileSync(target); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; bytes = null; }
				if ((bytes ? sha256(bytes) : null) !== source.digest) throw new Error("The assessed source changed before publication; make a fresh check.");
			}
		};
	}
	return { supplyFiles, codeVerdict, capture, verifyLessonSource };
}

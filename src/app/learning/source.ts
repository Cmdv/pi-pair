/** Saved source supplied to learning requests and rechecked before assessment publication. */
import { readFileSync, realpathSync } from "node:fs";
import { changedSince } from "../../core/files/changed.ts";
import { sha256 } from "../../core/files/hash.ts";
import { projectFiles } from "../../core/files/project-files.ts";
import { codeGuidance } from "../../core/learning/code.ts";
import { assessedBaseline, retryWithOutput } from "../../core/learning/saved-changes.ts";
import type { SourceCheck as TryCheck } from "../../core/learning/source-check.ts";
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

/** Runtime-only receipt for one press. Only the source service that issued it can verify it. */
export type SourceCheck = Readonly<{ snapshot: Snapshot; connection: Editor["connection"] }>;
export type ConfirmSavedFiles = (paths: readonly string[], signal: AbortSignal, reported?: string) => Promise<boolean>;
export type ReportedOutput = Readonly<{ text: string; snapshot: Snapshot }>;

type SourceHost = {
	readonly editor: Editor;
	work(cwd: string, subject: string, contextId?: string): Work;
};

/** Reads live host state on every call. Source checks do not grant request or storage authority. */
export function createLearningSources(host: SourceHost) {
	const checks = new WeakMap<SourceCheck, { root: string; snapshot: Snapshot; savedOnly: boolean; expected: boolean }>();
	/** The absent-editor path is available only here, after explicit consent for these captured bytes. */
	async function pressCheck(cwd: string, files: string[], baselines: Record<string, string | null>, confirm: ConfirmSavedFiles | undefined, signal: AbortSignal, validate?: (snapshot: Snapshot) => void): Promise<SourceCheck | undefined> {
		const root = realpathSync(cwd), connection = host.editor.connection, expected = host.editor.expected, connected = await connection;
		signal.throwIfAborted();
		const savedOnly = !expected && !connected;
		if (!savedOnly) await host.editor.require("buffer_state");
		const verdict = await checkFeedback(files, baselines, { read: projectFiles(cwd).read,
			modified: savedOnly ? async (paths) => Object.fromEntries(paths.map((path) => [path, false])) : (paths) => host.editor.modified(paths) });
		if (!verdict.ok) throw new Error(warning(verdict));
		validate?.(verdict.snapshot);
		if (savedOnly && (!confirm || !await confirm(Object.keys(verdict.snapshot), signal))) return;
		signal.throwIfAborted();
		if (connection !== host.editor.connection || expected !== host.editor.expected || connected?.signal.aborted) throw new Error("The editor connection changed during this check; try again.");
		const source: SourceCheck = Object.freeze({ snapshot: structuredClone(verdict.snapshot), connection });
		checks.set(source, { root, snapshot: structuredClone(verdict.snapshot), savedOnly, expected });
		await verifyLessonSource(cwd, source.snapshot, connection, source);
		return source;
	}
	/** Capture output's saved-file revision, not consent to assess it or permission to run a command. */
	async function outputSource(cwd: string, card: Card): Promise<Snapshot> {
		const connection = host.editor.connection, expected = host.editor.expected, connected = await connection;
		if (expected || connected) await host.editor.require("buffer_state");
		const verdict = await checkFeedback([card.path], {}, { read: projectFiles(cwd).read,
			modified: expected || connected ? paths => host.editor.modified(paths) : async paths => Object.fromEntries(paths.map(path => [path, false])) });
		if (!verdict.ok) throw new Error(warning(verdict));
		if (connection !== host.editor.connection || expected !== host.editor.expected || connected?.signal.aborted) throw new Error("The editor connection changed; attach the output again.");
		return verdict.snapshot;
	}
	/** Native Tries never union reference files or working-tree changes into their assessment. */
	async function pressTryCheck(cwd: string, check: TryCheck, card: Card, output: ReportedOutput | undefined, confirm: ConfirmSavedFiles | undefined, signal: AbortSignal) {
		const baseline = assessedBaseline(card, check.attempts);
		return pressCheck(cwd, [card.path], {}, confirm && ((paths, signal) => confirm(paths, signal, output?.text)), signal, snapshot => {
			const source = snapshot[card.path];
			if (output && (Object.keys(output.snapshot).length !== 1 || output.snapshot[card.path]?.digest !== source.digest)) throw new Error("The target changed after you attached output. Attach output for its current saved revision again.");
			if (!Object.hasOwn(card.baselines ?? {}, card.path) || source.digest === card.baselines![card.path]) throw new Error(`Save a real change to ${card.path} first. Output alone cannot pass an Exercise.`);
			if (source.digest === baseline[card.path] && !retryWithOutput(card, check.attempts, output?.text, snapshot)) throw new Error("Save a target change or attach new output to retry this failed check.");
		});
	}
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
	/** Named guidance files plus the bounded changed-since set; both chat and button checks assess every path. */
	async function codeInputs(cwd: string, step: Pick<Journey["steps"][number], "code">, card: Card, since = true) {
		const start = step.code!.start, files = [...new Set([...relevantFiles(card), ...(start ? await changedSince(cwd, start, step.code!.startTree) : [])])];
		const baselines = since ? assessedBaseline(card, step.code!.attempts) : {};
		return { files, baselines };
	}
	async function codeVerdict(cwd: string, step: Journey["steps"][number], card: Card, since = true) {
		await host.editor.require("buffer_state");
		const { files, baselines } = await codeInputs(cwd, step, card, since);
		return checkFeedback(files, baselines, { read: projectFiles(cwd).read, modified: (paths) => host.editor.modified(paths) });
	}
	async function pressCodeCheck(cwd: string, step: Pick<Journey["steps"][number], "code">, card: Card, confirm: ConfirmSavedFiles | undefined, signal: AbortSignal) {
		const { files, baselines } = await codeInputs(cwd, step, card);
		return pressCheck(cwd, files, baselines, confirm, signal);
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
	async function verifyLessonSource(cwd: string, snapshot: Snapshot, connection = host.editor.connection, source?: SourceCheck) {
		const receipt = source && checks.get(source), root = realpathSync(cwd);
		if (source && (!receipt || receipt.root !== root || source.connection !== connection || Object.keys(receipt.snapshot).length !== Object.keys(snapshot).length || Object.entries(receipt.snapshot).some(([path, bytes]) => snapshot[path]?.digest !== bytes.digest || snapshot[path]?.text !== bytes.text))) throw new Error("This saved-files check does not belong to the captured source.");
		const expected = receipt?.expected ?? host.editor.expected, savedOnly = receipt?.savedOnly ?? false;
		if (connection !== host.editor.connection || expected !== host.editor.expected) throw new Error("The editor connection changed; make a fresh check.");
		if (!savedOnly) await host.editor.require("buffer_state");
		const verdict = await checkFeedback(Object.keys(snapshot), {}, { read: projectFiles(cwd).read,
			modified: savedOnly ? async (paths) => Object.fromEntries(paths.map((path) => [path, false])) : (paths) => host.editor.modified(paths) }); if (!verdict.ok) throw new Error(warning(verdict));
		const connected = await connection;
		if (connection !== host.editor.connection || expected !== host.editor.expected || connected?.signal.aborted || savedOnly && (host.editor.expected || connected) || Object.keys(snapshot).some((path) => verdict.snapshot[path]?.digest !== snapshot[path].digest)) throw new Error("Saved source or editor connection changed; check the code again.");
		const captured = structuredClone(snapshot);
		// No asynchronous editor/file waits in the storage queue. Recheck saved bytes and connection
		// synchronously at admission and publication after the awaited unsaved-buffer verification.
		return () => {
			if (connection !== host.editor.connection || expected !== host.editor.expected || connected?.signal.aborted) throw new Error("The editor connection changed before assessment publication.");
			for (const [path, source] of Object.entries(captured)) {
				const target = landing(root, path); if (!target || !within(root, target)) throw new Error("The assessed source location changed.");
				let bytes: Buffer | null;
				try { bytes = readFileSync(target); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; bytes = null; }
				if ((bytes ? sha256(bytes) : null) !== source.digest) throw new Error("The assessed source changed before publication; make a fresh check.");
			}
		};
	}
	return { supplyFiles, codeVerdict, capture, pressCheck, pressCodeCheck, pressTryCheck, outputSource, verifyLessonSource };
}

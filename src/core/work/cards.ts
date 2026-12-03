/** Cards on code: guidance (asks the user to change code; Check my changes compares against it), explanations, and the model's changes.
 * A card's id is its identity: updates keep it, other cards and the comparison baselines.
 * Cards locate context; their lines are not authoritative current positions. */
import { randomUUID } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { Type, type Static } from "typebox";
import { sha256 } from "../files/hash.ts";
import { isProjectPath } from "../../../protocol/paths.ts";
import type { Snapshot } from "../learning/precheck.ts";

export const chunkSchema = Type.Object({
	path: Type.String(),
	start_line: Type.Integer({ minimum: 1 }),
	end_line: Type.Integer({ minimum: 1 }),
	text: Type.Optional(Type.String({ maxLength: 65536 })),
	unavailable: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
}, { additionalProperties: false });
export type Chunk = Static<typeof chunkSchema>;

const revisionSchema = Type.Object({
	text: Type.String(), path: Type.String(), start_line: Type.Integer({ minimum: 1 }), end_line: Type.Integer({ minimum: 1 }),
	time: Type.Number({ minimum: 0 }), code: chunkSchema,
}, { additionalProperties: false });
export const cardSchema = Type.Object({
	id: Type.String({ minLength: 1, maxLength: 256 }),
	kind: Type.Union([Type.Literal("guidance"), Type.Literal("explain"), Type.Literal("change")]),
	task: Type.Optional(Type.String({ pattern: "^[0-9]+$" })),
	/** The request that left the card: its place in the order of requests, and what the user asked. Absent on cards saved before groups. */
	group: Type.Optional(Type.Integer({ minimum: 1 })),
	prompt: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
	/** The user has dealt with it. Done cards stay listed and out of the default Check. */
	done: Type.Optional(Type.Literal(true)),
	path: Type.String(),
	start_line: Type.Integer({ minimum: 1 }),
	end_line: Type.Integer({ minimum: 1 }),
	text: Type.String(),
	/** The original saved code, never replaced by later replies or file changes. */
	code: chunkSchema,
	/** Explanations and evidence as they were saved; never overwrite the original code. */
	revisions: Type.Optional(Type.Array(revisionSchema, { minItems: 1 })),
	files: Type.Optional(Type.Array(Type.String(), { uniqueItems: true })),
	/** Guidance only: the digest of each relevant file as last given to the model (null: the file did not exist). */
	baselines: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Null()]))),
}, { additionalProperties: false });
export type Card = Static<typeof cardSchema>;
export type Cards = Record<string, Card>;

export function checkCard(card: Card, key = card.id): Card {
	if (key !== card.id) throw new Error(`Card ${key} is stored under another id.`);
	if (!isProjectPath(card.path) || card.end_line < card.start_line) throw new Error("A card needs a project path and positive inclusive lines.");
	if (!card.text.trim()) throw new Error("A card needs text.");
	if (card.kind !== "guidance" && card.baselines) throw new Error("Only guidance cards carry comparison baselines.");
	if (card.files && !card.files.every(isProjectPath)) throw new Error("Guidance files must use project paths.");
	if (card.baselines && !Object.keys(card.baselines).every((path) => isProjectPath(path))) throw new Error("Baselines must use project paths.");
	checkChunk(card.code);
	for (const revision of card.revisions ?? []) {
		if (!isProjectPath(revision.path) || revision.end_line < revision.start_line || !revision.text.trim()) throw new Error("Invalid card revision.");
		checkChunk(revision.code);
	}
	return card;
}

export function addCard(cards: Cards, input: Omit<Card, "id"> & { id?: string }): { cards: Cards; card: Card } {
	const card = checkCard({ ...input, id: input.id ?? randomUUID() });
	if (cards[card.id]) throw new Error(`Card ${card.id} already exists; update it instead.`);
	return { cards: { ...cards, [card.id]: card }, card };
}
/** Revise what the model says and where; identity, kind, task and baselines stay. */
export function updateCard(cards: Cards, id: string, changes: Partial<Pick<Card, "text" | "path" | "start_line" | "end_line">>, evidence?: Chunk): Cards {
	const card = cards[id];
	if (!card) throw new Error(`There is no card ${id}.`);
	const next = checkCard({ ...card, ...changes });
	const revision = (value: Card, code: Chunk) => ({ text: value.text, path: value.path, start_line: value.start_line, end_line: value.end_line, code, time: Date.now() });
	const previous = card.revisions ?? [revision(card, card.code)], latest = previous.at(-1)!;
	const saved = revision(next, evidence ?? latest.code);
	const same = latest.text === saved.text && latest.path === saved.path && latest.start_line === saved.start_line && latest.end_line === saved.end_line && JSON.stringify(latest.code) === JSON.stringify(saved.code);
	return { ...cards, [id]: checkCard({ ...next, revisions: same ? previous : [...previous, saved] }) };
}
export function setDone(cards: Cards, id: string, done: boolean): Cards {
	const card = cards[id];
	if (!card) throw new Error(`There is no card ${id}.`);
	const { done: _done, ...rest } = card;
	return { ...cards, [id]: done ? { ...rest, done: true } : rest };
}
export function checkChunk(chunk: Chunk): Chunk {
	if (!isProjectPath(chunk.path) || chunk.start_line < 1 || chunk.end_line < chunk.start_line || (chunk.text === undefined) === (chunk.unavailable === undefined)) throw new Error("A code chunk needs a project path, inclusive lines and either saved text or an unavailable reason.");
	return chunk;
}
/** Capture only bytes the model already read or wrote, never newer or unapproved source. */
export function codeChunk({ path, start_line, end_line }: Pick<Card, "path" | "start_line" | "end_line">, bytes: Buffer | null, known?: string): Chunk {
	const at = { path, start_line, end_line };
	const unavailable = !known ? "This code was not read or written in this request." : !bytes ? "The file is unavailable." : sha256(bytes) !== known ? "The file changed since the model read or wrote it." : !isUtf8(bytes) || bytes.includes(0) ? "This is not a UTF-8 source text file." : undefined;
	if (unavailable) return { ...at, unavailable };
	const lines = bytes!.toString("utf8").split("\n");
	if (at.end_line > lines.length) return { ...at, unavailable: "The highlighted lines are outside the saved file." };
	const text = lines.slice(at.start_line - 1, at.end_line).join("\n");
	return Buffer.byteLength(text, "utf8") > 65536 ? { ...at, unavailable: "This code chunk exceeds 64 KiB." } : { ...at, text };
}
/** What a request is called in the cards list: the start of its first line. */
export function promptLabel(text: string, max = 80) {
	const line = text.trim().split("\n")[0].replace(/\s+/g, " ") || "Request";
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
export const nextGroup = (cards: Cards) => Math.max(0, ...Object.values(cards).map((card) => card.group ?? 0)) + 1;
/** Guidance a Check covers: not done, in GROUP, or by default in the latest request that left any. */
export function openGuidance(cards: Card[], group?: number): Card[] {
	const open = cards.filter((card) => card.kind === "guidance" && !card.done);
	const chosen = group ?? Math.max(0, ...open.map((card) => card.group ?? 0));
	return open.filter((card) => (card.group ?? 0) === chosen);
}
export function removeCard(cards: Cards, id: string): Cards {
	const { [id]: _removed, ...rest } = cards;
	return rest;
}
/** Files whose saved state matters to a Check on this card: its own and any others recorded for the guidance. */
export const relevantFiles = (card: Card) => [...new Set([card.path, ...(card.files ?? []), ...Object.keys(card.baselines ?? {})])];
/** After a completed assessment: each assessed file's baseline becomes the version assessed, not anything newer. */
export function advanceBaselines(cards: Cards, id: string, snapshot: Snapshot): Cards {
	const card = cards[id];
	if (!card || card.kind !== "guidance") throw new Error(`There is no guidance card ${id}.`);
	const baselines = { ...card.baselines, ...Object.fromEntries(Object.entries(snapshot).map(([path, file]) => [path, file.digest])) };
	return { ...cards, [id]: { ...card, baselines } };
}

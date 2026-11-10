/** Exact message geometry, windowed paint. No saved history or execution authority lives here. */
import type { Rect } from "../shell/state.ts";

export type BlockRows = { lines: string[]; copy: string[] };
export type ConversationBlock = {
	id: string; version: readonly unknown[]; draw(): BlockRows;
	message?: boolean; gap?: boolean; act?: () => unknown; expand?: () => unknown;
};
type Entry = { block: ConversationBlock; height: number; top: number };
type Position = { id: string; top: number; height: number };
const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((value, i) => value === b[i]);
const MAX_BLOCKS = 48, MAX_ROWS = 8000;

/** First layout/new content is measured once, so scrollbar and native selection coordinates
 * are exact. Subsequent scroll frames neither flatten history nor build its copy-row map.
 * ANSI paint is bounded; evicted blocks are formatted again only when read or copied. */
export class ConversationWindow {
	private entries: Entry[] = [];
	private byId = new Map<string, Entry>();
	private paint = new Map<string, BlockRows>();
	private paintedRows = 0;
	private width = 0;
	private style: readonly unknown[] = [];
	private copied?: string[];
	private previous?: Position[];
	length = 0;
	rects: Rect[] = [];

	invalidate() { this.paint.clear(); this.paintedRows = 0; }

	update(blocks: ConversationBlock[], width: number, style: readonly unknown[]) {
		const reflow = width !== this.width;
		if (reflow || !same(style, this.style)) this.invalidate();
		this.width = width; this.style = style;
		const old = this.byId, next = new Map<string, Entry>(), entries: Entry[] = [];
		let top = 0, changed = blocks.length !== this.entries.length;
		for (const [index, block] of blocks.entries()) {
			const prior = old.get(block.id), reusable = !reflow && prior && same(prior.block.version, block.version);
			const entry: Entry = { block, top, height: reusable ? prior.height : 0 };
			if (!reusable) {
				this.evict(block.id);
				entry.height = this.rows(entry).lines.length;
				changed = true;
			}
			if (this.entries[index]?.block.id !== block.id) changed = true;
			entries.push(entry); next.set(block.id, entry); top += entry.height;
		}
		if (changed || reflow) {
			// Keep the old coordinate system until the lane rebases its reading position.
			this.previous ??= this.entries.map(({ block, top, height }) => ({ id: block.id, top, height }));
			this.copied = undefined;
		}
		for (const id of this.paint.keys()) if (!next.has(id)) this.evict(id);
		this.entries = entries; this.byId = next; this.length = top;
		this.rects = entries.filter(({ block }) => block.message).map(({ block, top, height }) => ({
			id: block.id, x: 0, y: top, w: 999, h: height - (block.gap ? 1 : 0), region: "page",
			mouseOnly: true, message: true, act: block.act, expand: block.expand,
		}));
	}

	/** Preserve message + row offset after a resize, expansion or update above the reader.
	 * The lane handles follow-end separately; explicit wheel/page deltas use the old rows. */
	align(top: number, following: boolean): number {
		const previous = this.previous; this.previous = undefined;
		if (following || !previous?.length) return top;
		const index = this.find(previous, top), anchor = previous[index], entry = anchor && this.byId.get(anchor.id);
		return entry ? entry.top + Math.min(Math.max(0, top - anchor.top), Math.max(0, entry.height - 1)) : top;
	}

	/** Warm one viewport on either side, but return only the requested rows. */
	warm(top: number, rows: number) {
		const end = Math.min(this.length, top + 2 * rows);
		for (let i = this.find(this.entries, Math.max(0, top - rows)); i < this.entries.length && this.entries[i].top < end; i++) this.rows(this.entries[i]);
	}

	slice(start = 0, end = this.length): string[] {
		start = Math.max(0, start); end = Math.min(this.length, end);
		const lines: string[] = [];
		for (let i = this.find(this.entries, start); i < this.entries.length && this.entries[i].top < end; i++) {
			const entry = this.entries[i], rows = this.rows(entry).lines;
			for (let row = Math.max(0, start - entry.top); row < Math.min(rows.length, end - entry.top); row++) lines.push(rows[row]);
		}
		return lines;
	}

	/** Pi asks for the full copy source only when selection needs it. Reuse it across
	 * drag/edge-scroll frames; never truncate offscreen text or include painted controls. */
	copyLines(): string[] {
		if (!this.copied) {
			this.copied = [];
			for (const entry of this.entries) for (const line of this.rows(entry).copy) this.copied.push(line);
		}
		return this.copied;
	}

	private rows(entry: Entry): BlockRows {
		const { block } = entry;
		let rows = this.paint.get(block.id);
		if (rows) this.paint.delete(block.id);
		else { rows = block.draw(); this.paintedRows += rows.lines.length; }
		this.paint.set(block.id, rows);
		while (this.paint.size > MAX_BLOCKS || this.paint.size > 1 && this.paintedRows > MAX_ROWS) this.evict(this.paint.keys().next().value!);
		return rows;
	}
	private evict(id: string) {
		const rows = this.paint.get(id);
		if (rows) { this.paintedRows -= rows.lines.length; this.paint.delete(id); }
	}
	private find(entries: readonly { top: number }[], row: number): number {
		let lo = 0, hi = entries.length;
		while (lo < hi) { const mid = (lo + hi) >>> 1; if (entries[mid].top <= row) lo = mid + 1; else hi = mid; }
		return Math.max(0, lo - 1);
	}
}

/** Native-file lookup is read-only and never mistakes a displayed Work label for ownership. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { CURRENT_SESSION_VERSION, SessionManager } from "@earendil-works/pi-coding-agent";
import { sessionAvailable } from "../src/integrations/pi/sessions.ts";

function fixture(t: TestContext) {
	const cwd = realpathSync(mkdtempSync(join(tmpdir(), "pair-session-files-")));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const manager = SessionManager.create(cwd, join(cwd, "sessions")), ctx = { cwd, sessionManager: manager };
	const native = (id: string, data: object[], timestamp = "2026-11-13T14:00:00.000Z") => {
		// Pi 1.8 creates the directory on first save; this fixture writes that file itself.
		mkdirSync(manager.getSessionDir(), { recursive: true });
		const file = join(manager.getSessionDir(), `${id}.jsonl`);
		writeFileSync(file, [JSON.stringify({ type: "session", version: CURRENT_SESSION_VERSION, id, cwd, timestamp }), ...data.map((entry) => JSON.stringify({ id: randomUUID(), parentId: null, type: "custom", timestamp, ...entry }))].join("\n") + "\n");
		return { id, file, usedAt: timestamp };
	};
	return { cwd, ctx, native };
}

test("native session validation rejects unavailable, mismatched, linked and future files without writing", async (t) => {
	const { cwd, native } = fixture(t), saved = native("valid", []), before = readFileSync(saved.file);
	assert.equal(await sessionAvailable(cwd, saved), true); assert.deepEqual(readFileSync(saved.file), before);
	assert.equal(await sessionAvailable(cwd, { ...saved, id: "wrong" }), false);
	assert.equal(await sessionAvailable(cwd, { ...saved, file: join(cwd, "missing.jsonl") }), false);
	assert.equal(await sessionAvailable(cwd, { ...saved, file: cwd }), false);
	assert.equal(await sessionAvailable(cwd, { ...saved, file: "relative.jsonl" }), false);
	const link = join(cwd, "linked.jsonl"); symlinkSync(saved.file, link);
	assert.equal(await sessionAvailable(cwd, { ...saved, file: link }), false);
	for (const header of [
		{ type: "session", id: saved.id, cwd: tmpdir(), version: CURRENT_SESSION_VERSION },
		{ type: "session", id: saved.id, cwd, version: CURRENT_SESSION_VERSION + 1 },
		{ type: "session", id: saved.id, cwd, version: 0 },
		{ type: "message", id: saved.id, cwd },
	]) {
		writeFileSync(saved.file, JSON.stringify(header) + "\n"); const bytes = readFileSync(saved.file);
		assert.equal(await sessionAvailable(cwd, saved), false); assert.deepEqual(readFileSync(saved.file), bytes);
	}
	writeFileSync(saved.file, "invalid json\n"); assert.equal(await sessionAvailable(cwd, saved), false);
	writeFileSync(saved.file, before.subarray(0, before.length - 1)); assert.equal(await sessionAvailable(cwd, saved), false);
});

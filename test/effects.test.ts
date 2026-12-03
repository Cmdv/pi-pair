import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { changedSpan, changedSpans, changes, reviewChanges, checkWrite, openSlice, recordWrite } from "../src/app/source-effects.ts";

import { landing } from "../src/permissions/path/target.ts";

function project(t: { after: (fn: () => void) => void }) {
	const root = mkdtempSync(join(tmpdir(), "pair-effects-"));
	const outside = mkdtempSync(join(tmpdir(), "pair-outside-"));
	t.after(() => { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); });
	mkdirSync(join(root, "src"));
	mkdirSync(join(root, ".pi/pi-pair/plans/flow"), { recursive: true });
	writeFileSync(join(root, "src/client.ts"), "let retries = 0;\n");
	writeFileSync(join(root, "src/other.ts"), "other\n");
	writeFileSync(join(outside, "secret.txt"), "secret\n");
	symlinkSync(join(root, "src/other.ts"), join(root, "src/alias.ts"));
	symlinkSync(outside, join(root, "src/escape"));
	symlinkSync(join(outside, "secret.txt"), join(root, "src/leak.ts"));
	symlinkSync(join(outside, "missing.txt"), join(root, "src/dangling.ts"));
	symlinkSync(join(root, ".pi/pi-pair"), join(root, "docs"));
	return { root, real: realpathSync.native(root), outside };
}

test("file locations resolve without an old project/Pair-file permission policy", (t) => {
	const { root, real, outside } = project(t);
	symlinkSync("loop", join(root, "src/loop"));
	assert.equal(landing(root, "src/client.ts"), join(real, "src/client.ts"));
	assert.equal(landing(root, join(root, "src/client.ts")), join(real, "src/client.ts")); // An absolute path inside is the same file.
	assert.equal(landing(root, "src/../src/new/deep.ts"), join(real, "src/new/deep.ts")); // New files and parents resolve too.
	assert.equal(landing(root, "src/alias.ts"), join(real, "src/other.ts")); // An alias is the file it points at.
	const external = realpathSync.native(outside);
	for (const [path, target] of [["src/escape/secret.txt", join(external, "secret.txt")], ["src/escape/new.ts", join(external, "new.ts")],
		["src/leak.ts", join(external, "secret.txt")], ["src/dangling.ts", join(external, "missing.txt")],
		[".pi/pi-pair/plans/flow/plan.json", join(real, ".pi/pi-pair/plans/flow/plan.json")],
		["docs/plans/flow/plan.json", join(real, ".pi/pi-pair/plans/flow/plan.json")], [".", real]]) {
		assert.equal(landing(root, path), target, path);
		assert.equal(landing(root, join(root, path)), target, path);
	}
	assert.equal(landing(root, "src/loop/x.ts"), undefined);
});

test("a slice writes only its tracked files at their expected versions", (t) => {
	const { root, real } = project(t);
	assert.throws(() => openSlice(root, ["src"]), /src is not a file/);
	assert.equal(openSlice(root, ["src/escape/x.ts"]).targets.size, 1);
	const slice = openSlice(root, ["src/client.ts", "src/new.ts"]);
	const client = join(real, "src/client.ts");
	const fresh = join(real, "src/new.ts");
	assert.equal(checkWrite(slice, join(root, "src/client.ts")), client);
	// Untracked, by name or through an alias.
	for (const path of ["src/other.ts", "src/alias.ts", "../x.ts"]) assert.throws(() => checkWrite(slice, join(root, path)), /was not checked for this edit/);
	assert.equal(checkWrite(slice, join(root, "src/new.ts")), fresh);
	writeFileSync(fresh, "export {};\n");
	recordWrite(slice, fresh, "export {};\n");
	assert.equal(checkWrite(slice, join(root, "src/new.ts")), fresh);
	// The model's own edit moves the expected version on; the developer's does not.
	writeFileSync(client, "let retries = 3;\n");
	assert.throws(() => checkWrite(slice, client), /client\.ts changed while the model was working/);
	recordWrite(slice, client, "let retries = 3;\n");
	assert.equal(checkWrite(slice, client), client);
	// A file that appears where a new one was tracked is someone else's.
	const late = openSlice(root, ["src/late.ts"]);
	writeFileSync(join(real, "src/late.ts"), "the developer's\n");
	assert.throws(() => checkWrite(late, join(root, "src/late.ts")), /late\.ts changed while the model was working/);
	// Evidence: what the model wrote, against the baseline; a later change by the developer is flagged, never attributed.
	writeFileSync(client, "let retries = 4; // mine\n");
	assert.deepEqual(changes(slice), [
		{ path: "src/new.ts", before: null, after: "export {};\n", span: { start_line: 1, end_line: 1 }, changedSince: false },
		{ path: "src/client.ts", before: "let retries = 0;\n", after: "let retries = 3;\n", span: { start_line: 1, end_line: 1 }, changedSince: true }]);
	assert.deepEqual([...changedSpans(slice).values()].map((span) => span.path), ["src/new.ts", "src/client.ts"]);
	// The developer's own change to a tracked file the model never wrote is not the model's.
	const theirs = openSlice(root, ["src/other.ts"]);
	writeFileSync(join(real, "src/other.ts"), "theirs\n");
	assert.deepEqual(changes(theirs), []);
});

test("whole-file replacements retain original baselines through repeated and empty writes", (t) => {
	const { root, real } = project(t);
	const slice = openSlice(root, ["src/client.ts", "src/new.ts"]);
	for (const [name, before] of [["src/client.ts", "let retries = 0;\n"], ["src/new.ts", null]] as const) {
		for (const after of ["Replacement\r\n", "", "Final version.\n"]) {
			const target = checkWrite(slice, join(root, name));
			writeFileSync(target, after);
			recordWrite(slice, target, after);
			assert.equal(readFileSync(target, "utf8"), after);
			assert.equal(checkWrite(slice, target), join(real, name));
			const change = changes(slice).find((file) => file.path === name)!;
			assert.deepEqual([change.before, change.after, change.changedSince], [before, after, false]);
			if (!after) assert.equal(change.span, null);
		}
	}
});

test("external changes cannot be rebased by rereading, but a fresh slice uses the latest saved bytes", (t) => {
	const { root, real } = project(t);
	const target = join(real, "src/client.ts");
	for (const external of ["let retries = 0;\r\n", "let retries = 0;\n// User's unrelated change.\n"]) {
		writeFileSync(target, "let retries = 0;\n");
		const slice = openSlice(root, ["src/client.ts"]);
		writeFileSync(target, external);
		assert.equal(readFileSync(target, "utf8"), external);
		openSlice(root, ["src/client.ts"], slice);
		assert.throws(() => checkWrite(slice, target), {
			message: "src/client.ts changed while the model was working. This edit was not saved, to protect the newer changes. The user can check the file and send a new request to continue.",
		});
		assert.equal(readFileSync(target, "utf8"), external);
		const fresh = openSlice(root, ["src/client.ts"]);
		assert.equal(fresh.before.get(target), external);
		assert.equal(checkWrite(fresh, target), target);
	}
});

test("external and Pair-owned locations are not authorization decisions in the effects tracker", (t) => {
	const { root, real, outside } = project(t);
	const realOutside = realpathSync.native(outside);
	mkdirSync(join(outside, "lib"));
	writeFileSync(join(outside, "lib/mod.ts"), "export {};\n");
	symlinkSync(join(outside, "lib/mod.ts"), join(outside, "alias.ts"));
	assert.equal(landing(root, join(outside, "lib/mod.ts")), join(realOutside, "lib/mod.ts"));
	assert.equal(landing(root, join(outside, "alias.ts")), join(realOutside, "lib/mod.ts"));
	assert.equal(landing(root, "../elsewhere.ts"), join(real, "../elsewhere.ts"));
	assert.equal(landing(root, root), real);
	assert.equal(landing(root, "src/escape/secret.txt"), join(realOutside, "secret.txt"));
	assert.equal(landing(root, ".pi/pi-pair/plans/x/plan.json"), join(real, ".pi/pi-pair/plans/x/plan.json"));
	const slice = openSlice(root, [join(outside, "lib/mod.ts")]);
	assert.equal(checkWrite(slice, join(outside, "lib/mod.ts")), join(realOutside, "lib/mod.ts"));
	assert.throws(() => checkWrite(slice, join(outside, "secret.txt")), /was not checked for this edit/);
	mkdirSync(join(outside, ".pi/pi-pair/plans/theirs"), { recursive: true });
	writeFileSync(join(outside, ".pi/pi-pair/plans/theirs/plan.md"), "# Theirs\n");
	assert.equal(landing(root, join(outside, ".pi/pi-pair/plans/theirs/plan.md")), join(realOutside, ".pi/pi-pair/plans/theirs/plan.md"));
	assert.equal(landing(root, join(outside, ".pi/pi-pair/new.md")), join(realOutside, ".pi/pi-pair/new.md"));
	// More files join a slice with their own baseline; one already in it keeps the one it had.
	writeFileSync(join(outside, "lib/mod.ts"), "export const changed = 1;\n");
	openSlice(root, [join(outside, "lib/mod.ts"), join(outside, "lib/more.ts")], slice);
	assert.deepEqual([...slice.before.values()], ["export {};\n", null]);
});

test("task review merges only contiguous model versions, preserving intervening developer edits and request ownership", (t) => {
	const { root, real } = project(t);
	const path = join(real, "src/client.ts");
	const write = (text: string, request: number, name = "src/client.ts", reviewed = true) => {
		const slice = openSlice(root, [name]);
		writeFileSync(path, text);
		recordWrite(slice, path, text, reviewed);
		return { request, slice };
	};
	const first = write("let retries = 1;\n", 1);
	symlinkSync(path, join(root, "src/client-alias.ts"));
	const second = write("let retries = 2;\n", 2, "src/client-alias.ts");
	let files = reviewChanges([first, second]);
	assert.equal(files.length, 1);
	assert.deepEqual(files[0].requests, [1, 2]);
	assert.equal(files[0].before, "let retries = 0;\n");
	assert.equal(files[0].after, "let retries = 2;\n");
	assert.equal(files[0].changedSince, false); assert.equal(files[0].reviewed, true);
	const noop = openSlice(root, ["src/client.ts"]); recordWrite(noop, path, "let retries = 2;\n");
	assert.equal(reviewChanges([first, second, { request: 20, slice: noop }])[0].reviewed, true, "no-op calls do not erase review");
	const mixed = openSlice(root, ["src/client.ts"]); recordWrite(mixed, path, "let retries = 2;\n"); recordWrite(mixed, path, "approved\n", true);
	assert.equal(reviewChanges([{ request: 21, slice: mixed }])[0].reviewed, true, "a no-op before the first effective write needs no review");
	recordWrite(mixed, path, "unreviewed\n"); recordWrite(mixed, path, "approved again\n", true);
	assert.equal(reviewChanges([{ request: 21, slice: mixed }])[0].reviewed, false, "every effective write must be covered");
	writeFileSync(path, "let retries = 3; // developer\n");
	const third = write("let retries = 4; // developer\n", 3, "src/client.ts", false);
	files = reviewChanges([first, second, third]);
	assert.equal(files.length, 2); assert.deepEqual(files.map((file) => file.reviewed), [true, false]);
	assert.deepEqual(files.map((file) => [file.before, file.after, file.requests, file.changedSince]), [
		["let retries = 0;\n", "let retries = 2;\n", [1, 2], true],
		["let retries = 3; // developer\n", "let retries = 4; // developer\n", [3], false],
	]);
	// Reverting contiguous model changes leaves no effective review; aliases retain the same real target.
	const revert = write("let retries = 3; // developer\n", 4);
	assert.deepEqual(reviewChanges([third, revert]), []);
	assert.equal(third.slice.before.get(path), "let retries = 3; // developer\n");
});

test("a changed span encloses every changed line of the model's version, and is honest about removals and emptied files", () => {
	const lines = (...items: string[]) => items.map((item) => `${item}\n`).join("");
	assert.equal(changedSpan(lines("a", "b"), lines("a", "b")), undefined);
	assert.deepEqual(changedSpan(lines("a", "b", "c", "d"), lines("a", "B", "c", "D")), { start_line: 2, end_line: 4 }); // One span, unchanged c inside.
	assert.deepEqual(changedSpan(lines("a", "c"), lines("a", "b", "c")), { start_line: 2, end_line: 2 }); // Inserted.
	assert.deepEqual(changedSpan(lines("a", "b", "c"), lines("a", "c")), { start_line: 2, end_line: 2 }); // Removed: points where it was.
	assert.deepEqual(changedSpan(lines("a", "b"), lines("a")), { start_line: 1, end_line: 1 }); // Removed at the end.
	assert.deepEqual(changedSpan(null, lines("x", "y")), { start_line: 1, end_line: 2 }); // New.
	assert.equal(changedSpan(lines("a"), ""), undefined); // Emptied: nothing left to point at.
});

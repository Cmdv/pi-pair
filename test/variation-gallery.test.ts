import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildGallery } from "../scripts/gallery/catalog.ts";
import { installGallery } from "../scripts/gallery/install.ts";
import { approved } from "../src/core/plans/plan.ts";
import { referenceIds } from "../src/core/learning/subjects.ts";
import { globalWorkspaceLocation } from "../src/core/storage/global/location.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";

const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const sources = ["src/core/plans/plan.ts", "src/core/work/profile.ts", "test/status.test.ts"];
test("gallery covers each primary pairing mode with its own cards on real source", () => {
	const gallery = buildGallery(root), works = Object.values(gallery.works), modes = new Set<string>();
	assert.ok([...Object.values(gallery.plans), ...works].every(record => !record.title.startsWith("Gallery")));
	const work = (key: string) => works.find(w => w.title.startsWith(`${key} ·`))!;
	for (const w of works.filter(w => /^[1-4][A-D] ·/.test(w.title))) {
		const { driver, learning } = w.profile;
		modes.add([!!w.planId, driver, learning.enabled ? learning.approach : "off"].join(":"));
		const context = w.contexts[w.selectedContextId];
		assert.ok(learning.enabled ? context.path?.steps.some(s => s.cards?.some(c => c.at)) : Object.keys(w.cards).length > 0, w.title);
	}
	assert.equal(modes.size, 12);
	for (const w of works) {
		const annotated = Object.values(w.contexts).flatMap(c => c.path?.steps.flatMap(s => s.cards?.flatMap(c => c.at ? [c.at] : []) ?? []) ?? []);
		for (const pin of [...Object.values(w.cards), ...annotated]) {
			assert.ok(sources.includes(pin.path));
			const lines = readFileSync(join(root, pin.path), "utf8").split("\n");
			assert.ok(pin.start_line >= 1 && pin.end_line >= pin.start_line && pin.end_line <= lines.length);
			if ("code" in pin) assert.equal((pin as typeof w.cards[string]).code.text, lines.slice(pin.start_line - 1, pin.end_line).join("\n"));
		}
	}
	const a = work("2A"), c = work("2C"), step = a.contexts[a.selectedContextId].path!.steps[0];
	assert.equal(a.planId, c.planId); assert.notEqual(a.selectedContextId, c.selectedContextId);
	assert.ok(approved(gallery.plans[a.planId!].tasks[0])); assert.deepEqual(c.completedTasks, ["1"]); assert.equal(a.completedTasks, undefined);
	assert.ok(step.cards!.some(card => card.edited)); assert.ok(step.cards!.some(card => card.from));
	assert.equal(referenceIds(a, a.selectedContextId, step.id).length, 1);
	const practice = work("4B"), practicePath = practice.contexts[practice.selectedContextId].path!;
	assert.deepEqual(practicePath.steps.at(-1)!.code!.attempts.map(attempt => attempt.state), ["failed", "passed"]);
	assert.equal(practicePath.steps[0].check!.attempt!.correct, true);
	const failed = work("5E"); assert.equal(failed.contexts[failed.selectedContextId].path!.steps.at(-1)!.code!.attempts.at(-1)!.state, "failed");
	const retry = work("4D"), retryPath = retry.contexts[retry.selectedContextId].path!;
	assert.equal(retryPath.steps[0].check!.attempt!.correct, false); assert.equal(retryPath.position, 1);
	const diff = gallery.reviews![work("1B").id][0].files[0];
	assert.equal(diff.after, readFileSync(join(root, diff.path), "utf8")); assert.notEqual(diff.before, diff.after);
});

for (const populated of [false, true]) test(`install into ${populated ? "existing" : "empty"} project is additive and preserves edited examples on rerun`, async t => {
	const tmp = realpathSync(mkdtempSync(join(tmpdir(), "pair-gallery-"))); t.after(() => rmSync(tmp, { recursive: true, force: true }));
	const project = join(tmp, "project"), agent = join(tmp, "agent"); mkdirSync(agent);
	for (const path of sources) { mkdirSync(dirname(join(project, path)), { recursive: true }); copyFileSync(join(root, path), join(project, path)); }
	const store = new WorkspaceStore(project, { global: globalWorkspaceLocation(project, agent) }); store.acquire();
	try {
		if (populated) { await store.createPlan({ title: "My plan", goal: "Keep me" }); await store.createWork({ title: "My work" }); }
		const before = store.inspect();
		assert.match((await installGallery(project, agent)).message, /Added 5 gallery Plans/);
		const after = store.inspect()!;
		assert.equal(Object.keys(after.plans).length, 5 + Number(populated)); assert.equal(Object.keys(after.works).length, 17 + Number(populated));
		if (before) {
			assert.equal(after.id, before.id); assert.deepEqual(after.defaults, before.defaults);
			for (const p of Object.values(before.plans)) assert.deepEqual(after.plans[p.id], p);
			for (const w of Object.values(before.works)) assert.deepEqual(after.works[w.id], w);
		}
		const w = Object.values(after.works).find(w => w.title.startsWith("3A ·"))!;
		await store.updateWork({ workId: w.id, revision: w.revision }, { title: "My edited example" });
		const edited = store.inspect()!;
		assert.match((await installGallery(project, agent)).message, /no records changed/); assert.deepEqual(store.inspect(), edited);
		await store.deleteWork({ workId: w.id, revision: edited.works[w.id].revision });
		const partial = store.inspect(); await assert.rejects(installGallery(project, agent), /partial gallery/); assert.deepEqual(store.inspect(), partial);
		for (const path of sources) assert.deepEqual(readFileSync(join(project, path)), readFileSync(join(root, path)));
	} finally { await store.release(); }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { sizeTerminalSplit } from "../editors/vscode/src/layout.ts";

test("terminal sizing changes only adjacent source/Pi columns and refuses unrelated or vertical groups atomically", () => {
	const layout = { orientation: 1, groups: [{ size: 500, groups: [{ size: 70 }, { size: 430 }, { size: 100 }] }, { size: 600 }] };
	assert.equal(sizeTerminalSplit(layout, 1, 2), layout);
	assert.deepEqual(layout.groups, [{ size: 500, groups: [{ size: 325 }, { size: 175 }, { size: 100 }] }, { size: 600 }]);
	for (const [source, terminal] of [[1, 3], [1, 4], [0, 1], [2, 2], [4, 5]]) {
		const before = structuredClone(layout);
		assert.throws(() => sizeTerminalSplit(layout, source, terminal), /without changing unrelated groups/);
		assert.deepEqual(layout, before);
	}
	const vertical = { orientation: 1, groups: [{ size: 600 }, { size: 400 }] };
	assert.throws(() => sizeTerminalSplit(vertical, 1, 2), /without changing unrelated groups/);
	assert.deepEqual(vertical.groups, [{ size: 600 }, { size: 400 }]);
	const split = { orientation: 0, groups: [{ size: 600 }, { size: 400 }] };
	sizeTerminalSplit(split, 1, 2);
	assert.deepEqual(split.groups, [{ size: 650 }, { size: 350 }]);
});

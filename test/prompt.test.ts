import assert from "node:assert/strict";
import { test } from "node:test";
import { contract } from "../src/prompt.ts";
import { Runs } from "../src/run.ts";
import { defaultSettings } from "../src/core/settings.ts";

test("a note is written to the user as you and I, in every request that can leave one; other output still names user and model", () => {
	const settings = defaultSettings(), runs = new Runs();
	const text = (purpose: Parameters<Runs["create"]>[0], scope = {}) => contract(runs.create(purpose, "x", scope, settings), settings);
	for (const purpose of ["work", "guide", "feedback"] as const) {
		assert.match(text(purpose), /A note is the exception: write it to the user, with "you" for the user and "I" for yourself/, purpose);
	}
	assert.match(text("work", { note: "n1" }), /A note is the exception/); // A reply to a note.
	for (const purpose of ["plan", "ordinary", "progress"] as const) assert.doesNotMatch(text(purpose), /A note is the exception/, purpose);
	assert.match(text("plan"), /Name actors as user and model\./);
});

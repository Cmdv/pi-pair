import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { emptyWorkspace, nextRevision } from "../../../src/core/storage/model.ts";
import { WorkspaceStore } from "../../../src/core/storage/workspace-store.ts";
import { prepareGlobalWorkspace } from "../../../src/core/storage/global/location.ts";
import { assertGlobalProject } from "../../../src/core/storage/global/project.ts";
import { openGlobalWorkspaceWriter } from "../../../src/core/storage/global/connection.ts";
import { publishGlobalWorkspace } from "../../../src/core/storage/global/publish.ts";
import { readSqliteWorkspace } from "../../../src/core/storage/sqlite/snapshot.ts";
import { buildGallery } from "./catalog.ts";

/** Atomic, additive install into this checkout's Pair project. Never publish a saved copy of the user's workspace. */
export async function installGallery(root: string, directory?: string) {
	root = realpathSync(root);
	const gallery = buildGallery(root);
	const { location, pin, warnings } = await prepareGlobalWorkspace(root, directory);
	if (pin.root !== root) throw new Error("The example source must be the root of the selected Pair project.");
	const { project, projectId, agentDirectory } = location;
	const store = new WorkspaceStore(root, { global: location, directory: pin });
	store.acquire();
	try {
		const writer = openGlobalWorkspaceWriter(agentDirectory, () => pin.verify());
		try {
			const receipt = writer.write(db => {
				assertGlobalProject(db, projectId, project, true);
				const before = readSqliteWorkspace(db, { projectId });
				const plans = Object.keys(gallery.plans), works = Object.keys(gallery.works);
				const present = plans.filter(id => before?.plans[id]).length + works.filter(id => before?.works[id]).length;
				if (present === plans.length + works.length) return "Gallery already installed; no records changed.";
				if (present) throw new Error("A partial gallery already exists. Leaving all examples and user edits alone.");
				const state = before ?? emptyWorkspace();
				publishGlobalWorkspace(db, projectId, project, before, { ...state, revision: nextRevision(state.revision),
					plans: { ...state.plans, ...gallery.plans }, works: { ...state.works, ...gallery.works }, reviews: { ...state.reviews, ...gallery.reviews } });
				return `Added ${plans.length} gallery Plans and ${works.length} gallery Works to ${root}.`;
			});
			return { message: receipt.value, warnings: [...warnings, ...receipt.warnings] };
		} finally { writer.close(); }
	} finally { await store.release(); }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const { message, warnings } = await installGallery(fileURLToPath(new URL("../../../", import.meta.url)));
	console.log(message); for (const warning of warnings) console.warn(warning);
}

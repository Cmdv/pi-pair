/** Global layout, with atomic upgrades from PPGW v1 and the previous PPAI v2 layout. */
import type { DatabaseSync } from "node:sqlite";

// Distinct from the project-local PPAI layout, which also uses version 1.
const APPLICATION_ID = 0x50504757; // PPGW (Pair global workspace)
const VERSION = 2;
const LEGACY_APPLICATION_ID = 0x50504149; // PPAI v2 was global; PPAI v1 is project-local.
const LEGACY_VERSION = 2;

// Shared by initialization and migration so both install exactly the same memory layout.
const LEARNING_MEMORY_SCHEMA = `
	-- User-wide memory outlives project/Work deletion. Project fields are provenance, not ownership.
	CREATE TABLE learning_memory_settings (
		id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
		preferences_revision TEXT NOT NULL, data_revision TEXT NOT NULL,
		revision INTEGER NOT NULL CHECK (revision >= 0)
	) STRICT;
	CREATE TABLE learning_observations (
		id TEXT PRIMARY KEY, evidence_key TEXT NOT NULL UNIQUE,
		project_id TEXT, project_name TEXT,
		concept TEXT NOT NULL, context TEXT NOT NULL, summary TEXT NOT NULL,
		kind TEXT NOT NULL CHECK (kind IN ('self-report', 'reasoning', 'question', 'code')),
		outcome TEXT NOT NULL CHECK (outcome IN ('reported', 'demonstrated', 'difficulty')),
		assistance TEXT NOT NULL CHECK (assistance IN ('independent', 'assisted', 'unknown')),
		observed_at TEXT NOT NULL, recorded_at TEXT NOT NULL, corrected_at TEXT, imported_at TEXT,
		source_lesson TEXT NOT NULL, source_evidence TEXT NOT NULL,
		CHECK ((project_id IS NULL) = (project_name IS NULL))
	) STRICT;
	CREATE INDEX learning_by_project ON learning_observations(project_id, observed_at DESC);
	-- Explicit, machine-local associations; original observation provenance never changes.
	CREATE TABLE learning_project_links (
		origin_project_id TEXT PRIMARY KEY, local_project_id TEXT NOT NULL, local_project_name TEXT NOT NULL,
		CHECK (origin_project_id != local_project_id)
	) STRICT;
`;

/** Native session pointers are local metadata, not Work/Plan execution authority. */
function installSessionSchema(db: DatabaseSync): void {
	for (const kind of ["work", "plan"] as const) db.exec(`
		CREATE TABLE ${kind}_sessions (
			project_id TEXT NOT NULL, ${kind}_id TEXT NOT NULL,
			session_id TEXT NOT NULL, session_file TEXT NOT NULL, used_at TEXT NOT NULL,
			PRIMARY KEY(project_id, ${kind}_id),
			FOREIGN KEY(project_id, ${kind}_id) REFERENCES ${kind}s(project_id, id) ON DELETE CASCADE
		) STRICT;
	`);
}

export class GlobalWorkspaceMigrationRequired extends Error {
	constructor() { super("This Pair global workspace database needs migration; start Pair to upgrade it."); this.name = "GlobalWorkspaceMigrationRequired"; }
}

/** Read-only checks never migrate, including when called outside explicit Pair startup. */
export function assertGlobalWorkspaceSchema(db: DatabaseSync): void {
	const application = db.prepare("PRAGMA application_id").get()?.application_id;
	const version = db.prepare("PRAGMA user_version").get()?.user_version;
	if (application === APPLICATION_ID && version === 1 || application === LEGACY_APPLICATION_ID && version === LEGACY_VERSION) throw new GlobalWorkspaceMigrationRequired();
	if (application !== APPLICATION_ID || version !== VERSION) throw new Error("Not a supported Pair global workspace database.");
}

/** Reject incomplete/mistagged layouts before changing the old global database's identity. */
function assertLegacyGlobalWorkspace(db: DatabaseSync): void {
	const columns = {
		projects: "id, root, kind", workspace: "project_id, id, revision, defaults_revision, defaults_json",
		collection_sections: "project_id, kind", collection_owners: "project_id, kind, owner_id",
		plans: "project_id, id, revision, data_json", works: "project_id, id, revision, authority_epoch, plan_id, selected_context_id, data_json",
		contexts: "project_id, work_id, id, data_json", history: "project_id, work_id, context_id, id, ordinal, channel, data_json",
		cards: "project_id, work_id, context_id, id, data_json", evidence: "project_id, work_id, context_id, id, history_id, data_json",
		reviews: "project_id, work_id, context_id, id, ordinal, data_json", plan_talk: "project_id, plan_id, id, task_id, ordinal, data_json",
		read_cards: "project_id, work_id, card_id, ordinal",
	};
	for (const [table, fields] of Object.entries(columns)) {
		if (db.prepare("SELECT type FROM sqlite_schema WHERE name = ?").get(table)?.type !== "table") throw new Error(`Missing legacy Pair global table: ${table}`);
		db.prepare(`SELECT ${fields} FROM ${table} LIMIT 0`).all();
	}
	if (db.prepare("PRAGMA foreign_key_check").get()) throw new Error("Cannot migrate a Pair global workspace with foreign key violations.");
}

/** Caller owns the file, lease and transaction guard. Initializes or upgrades in place; never replaces data. */
export function initializeGlobalWorkspaceSchema(db: DatabaseSync, beforeCommit: () => void = () => {}): void {
	if (db.isTransaction) throw new Error("Initialize the workspace schema outside a transaction.");
	db.exec("PRAGMA foreign_keys = ON");
	if (db.prepare("PRAGMA foreign_keys").get()?.foreign_keys !== 1) throw new Error("SQLite foreign key enforcement is unavailable.");
	db.exec("BEGIN IMMEDIATE");
	try {
		const application = db.prepare("PRAGMA application_id").get()?.application_id;
		const version = db.prepare("PRAGMA user_version").get()?.user_version;
		if (application === APPLICATION_ID && version === VERSION) { beforeCommit(); db.exec("COMMIT"); return; }
		if (application === APPLICATION_ID && version === 1) {
			assertLegacyGlobalWorkspace(db);
		} else if (application === LEGACY_APPLICATION_ID && version === LEGACY_VERSION) {
			assertLegacyGlobalWorkspace(db);
			db.exec(LEARNING_MEMORY_SCHEMA);
		} else {
			if (application !== 0 || version !== 0 || db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) throw new Error("Not an empty or supported Pair global workspace database.");
			db.exec(`
			CREATE TABLE projects (
				id TEXT PRIMARY KEY, root TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('git', 'directory'))
			) STRICT;
			${LEARNING_MEMORY_SCHEMA}
			CREATE TABLE workspace (
				project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, id TEXT NOT NULL,
				revision INTEGER NOT NULL CHECK (revision >= 0), defaults_revision INTEGER NOT NULL CHECK (defaults_revision >= 0),
				defaults_json TEXT NOT NULL CHECK (json_valid(defaults_json)), UNIQUE(project_id, id)
			) STRICT;
			CREATE TABLE collection_sections (
				project_id TEXT NOT NULL REFERENCES workspace(project_id) ON DELETE CASCADE,
				kind TEXT NOT NULL CHECK (kind IN ('talk', 'read', 'reviews')), PRIMARY KEY(project_id, kind)
			) STRICT;
			CREATE TABLE collection_owners (
				project_id TEXT NOT NULL, kind TEXT NOT NULL, owner_id TEXT NOT NULL, PRIMARY KEY(project_id, kind, owner_id),
				FOREIGN KEY(project_id, kind) REFERENCES collection_sections(project_id, kind) ON DELETE CASCADE
			) STRICT;
			CREATE TABLE plans (
				project_id TEXT NOT NULL REFERENCES workspace(project_id) ON DELETE CASCADE, id TEXT NOT NULL,
				revision INTEGER NOT NULL CHECK (revision >= 0), data_json TEXT NOT NULL CHECK (json_valid(data_json)), PRIMARY KEY(project_id, id)
			) STRICT;
			CREATE TABLE works (
				project_id TEXT NOT NULL REFERENCES workspace(project_id) ON DELETE CASCADE, id TEXT NOT NULL,
				revision INTEGER NOT NULL CHECK (revision >= 0), authority_epoch INTEGER NOT NULL CHECK (authority_epoch >= 0),
				plan_id TEXT, selected_context_id TEXT NOT NULL, data_json TEXT NOT NULL CHECK (json_valid(data_json)), PRIMARY KEY(project_id, id),
				FOREIGN KEY(project_id, plan_id) REFERENCES plans(project_id, id),
				FOREIGN KEY(project_id, id, selected_context_id) REFERENCES contexts(project_id, work_id, id) DEFERRABLE INITIALLY DEFERRED
			) STRICT;
			CREATE INDEX works_by_plan ON works(project_id, plan_id);
			CREATE TABLE contexts (
				project_id TEXT NOT NULL, work_id TEXT NOT NULL, id TEXT NOT NULL, data_json TEXT NOT NULL CHECK (json_valid(data_json)),
				PRIMARY KEY(project_id, work_id, id), FOREIGN KEY(project_id, work_id) REFERENCES works(project_id, id) ON DELETE CASCADE
			) STRICT;
			CREATE INDEX contexts_by_id ON contexts(project_id, id);
			CREATE INDEX contexts_by_path ON contexts(project_id, json_extract(data_json, '$.path.id'));
			CREATE TABLE history (
				project_id TEXT NOT NULL, work_id TEXT NOT NULL, context_id TEXT NOT NULL, id TEXT NOT NULL,
				ordinal INTEGER NOT NULL CHECK (ordinal >= 0), channel TEXT NOT NULL, data_json TEXT NOT NULL CHECK (json_valid(data_json)),
				PRIMARY KEY(project_id, work_id, id), UNIQUE(project_id, work_id, context_id, id), UNIQUE(project_id, work_id, ordinal),
				FOREIGN KEY(project_id, work_id, context_id) REFERENCES contexts(project_id, work_id, id) ON DELETE CASCADE
			) STRICT;
			CREATE INDEX history_by_context ON history(project_id, work_id, context_id, channel, ordinal);
			CREATE INDEX history_by_path ON history(project_id, work_id, context_id, json_extract(data_json, '$.pathId'), ordinal);
			CREATE TABLE cards (
				project_id TEXT NOT NULL, work_id TEXT NOT NULL, context_id TEXT NOT NULL, id TEXT NOT NULL, data_json TEXT NOT NULL CHECK (json_valid(data_json)),
				PRIMARY KEY(project_id, work_id, id), FOREIGN KEY(project_id, work_id, context_id) REFERENCES contexts(project_id, work_id, id) ON DELETE CASCADE
			) STRICT;
			CREATE INDEX cards_by_id ON cards(project_id, id);
			CREATE TABLE evidence (
				project_id TEXT NOT NULL, work_id TEXT NOT NULL, context_id TEXT NOT NULL, id TEXT NOT NULL, history_id TEXT NOT NULL,
				data_json TEXT NOT NULL CHECK (json_valid(data_json)), PRIMARY KEY(project_id, work_id, id),
				FOREIGN KEY(project_id, work_id, context_id) REFERENCES contexts(project_id, work_id, id) ON DELETE CASCADE,
				FOREIGN KEY(project_id, work_id, context_id, history_id) REFERENCES history(project_id, work_id, context_id, id) DEFERRABLE INITIALLY DEFERRED
			) STRICT;
			CREATE INDEX evidence_by_id ON evidence(project_id, id);
			CREATE TABLE reviews (
				project_id TEXT NOT NULL, work_id TEXT NOT NULL, context_id TEXT NOT NULL, id TEXT NOT NULL,
				ordinal INTEGER NOT NULL CHECK (ordinal >= 0), data_json TEXT NOT NULL CHECK (json_valid(data_json)),
				PRIMARY KEY(project_id, work_id, id), UNIQUE(project_id, work_id, ordinal),
				FOREIGN KEY(project_id, work_id, context_id) REFERENCES contexts(project_id, work_id, id) ON DELETE CASCADE
			) STRICT;
			CREATE INDEX reviews_by_context ON reviews(project_id, work_id, context_id, ordinal);
			CREATE TABLE plan_talk (
				project_id TEXT NOT NULL, plan_id TEXT NOT NULL, id TEXT NOT NULL, task_id TEXT, ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
				data_json TEXT NOT NULL CHECK (json_valid(data_json)), PRIMARY KEY(project_id, plan_id, id), UNIQUE(project_id, plan_id, ordinal),
				FOREIGN KEY(project_id, plan_id) REFERENCES plans(project_id, id) ON DELETE CASCADE
			) STRICT;
			CREATE INDEX plan_talk_by_task ON plan_talk(project_id, plan_id, task_id, ordinal);
			CREATE TABLE read_cards (
				project_id TEXT NOT NULL, work_id TEXT NOT NULL, card_id TEXT NOT NULL, ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
				PRIMARY KEY(project_id, work_id, card_id), UNIQUE(project_id, work_id, ordinal),
				FOREIGN KEY(project_id, work_id) REFERENCES works(project_id, id) ON DELETE CASCADE
			) STRICT;
			`);
		}
		installSessionSchema(db);
		db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${VERSION};`);
		beforeCommit(); db.exec("COMMIT");
	} catch (error) {
		if (db.isTransaction) db.exec("ROLLBACK");
		throw error;
	}
}

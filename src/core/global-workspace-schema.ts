/** Schema for a single global database containing independently owned projects. */
import type { DatabaseSync } from "node:sqlite";

const APPLICATION_ID = 0x50504149; // PPAI
const VERSION = 2;

export function assertGlobalWorkspaceSchema(db: DatabaseSync): void {
	if (db.prepare("PRAGMA application_id").get()?.application_id !== APPLICATION_ID || db.prepare("PRAGMA user_version").get()?.user_version !== VERSION) {
		throw new Error("Not a supported Pair global workspace database.");
	}
}

/** Caller owns the file, lease and transaction guard. Never imports or replaces an existing database. */
export function initializeGlobalWorkspaceSchema(db: DatabaseSync, beforeCommit: () => void = () => {}): void {
	if (db.isTransaction) throw new Error("Initialize the workspace schema outside a transaction.");
	db.exec("PRAGMA foreign_keys = ON");
	if (db.prepare("PRAGMA foreign_keys").get()?.foreign_keys !== 1) throw new Error("SQLite foreign key enforcement is unavailable.");
	db.exec("BEGIN IMMEDIATE");
	try {
		const application = db.prepare("PRAGMA application_id").get()?.application_id;
		const version = db.prepare("PRAGMA user_version").get()?.user_version;
		if (application === APPLICATION_ID && version === VERSION) { beforeCommit(); db.exec("COMMIT"); return; }
		if (application !== 0 || version !== 0 || db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) throw new Error("Not an empty or supported Pair global workspace database.");
		db.exec(`
			CREATE TABLE projects (
				id TEXT PRIMARY KEY, root TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('git', 'directory'))
			) STRICT;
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
			PRAGMA application_id = ${APPLICATION_ID};
			PRAGMA user_version = ${VERSION};
		`);
		beforeCommit(); db.exec("COMMIT");
	} catch (error) {
		if (db.isTransaction) db.exec("ROLLBACK");
		throw error;
	}
}

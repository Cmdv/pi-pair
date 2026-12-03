/** Fresh SQLite workspace schema. This does not open a file or grant a writer lease. */
import type { DatabaseSync } from "node:sqlite";

const APPLICATION_ID = 0x50504149; // PPAI
const VERSION = 1;

/** Check within a snapshot: a new file may be visible before its first schema commits. */
export function isEmptyWorkspaceDatabase(db: DatabaseSync): boolean {
	return db.prepare("PRAGMA application_id").get()?.application_id === 0
		&& db.prepare("PRAGMA user_version").get()?.user_version === 0
		&& !db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1").get();
}

/** Check an existing database without initializing or modifying it. */
export function assertWorkspaceSchema(db: DatabaseSync): void {
	const application = db.prepare("PRAGMA application_id").get()?.application_id;
	const version = db.prepare("PRAGMA user_version").get()?.user_version;
	if (application !== APPLICATION_ID || version !== VERSION) throw new Error("Not a supported Pair workspace database.");
}

/**
 * Install the initial schema into an empty database, or recognize one already
 * initialized by Pair. The caller owns the connection, file checks and lease.
 * No JSON state is read or converted. The schema and version commit together.
 */
export function initializeWorkspaceSchema(db: DatabaseSync, beforeCommit: () => void = () => {}): void {
	if (db.isTransaction) throw new Error("Initialize the workspace schema outside a transaction.");
	db.exec("PRAGMA foreign_keys = ON");
	if (db.prepare("PRAGMA foreign_keys").get()?.foreign_keys !== 1) throw new Error("SQLite foreign key enforcement is unavailable.");
	db.exec("BEGIN IMMEDIATE");
	try {
		const application = db.prepare("PRAGMA application_id").get()?.application_id;
		const version = db.prepare("PRAGMA user_version").get()?.user_version;
		if (application === APPLICATION_ID && version === VERSION) { beforeCommit(); db.exec("COMMIT"); return; }
		if (application !== 0 || version !== 0 || db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) {
			throw new Error("Not an empty or supported Pair workspace database.");
		}
		db.exec(`
			CREATE TABLE workspace (
				singleton INTEGER PRIMARY KEY CHECK (singleton = 1), id TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL CHECK (revision >= 0),
				defaults_revision INTEGER NOT NULL CHECK (defaults_revision >= 0), defaults_json TEXT NOT NULL CHECK (json_valid(defaults_json))
			) STRICT;
			-- Explicit markers preserve the difference between an absent collection,
			-- an empty collection and an empty owner-specific array.
			CREATE TABLE collection_sections (
				kind TEXT PRIMARY KEY CHECK (kind IN ('talk', 'read', 'reviews'))
			) STRICT;
			CREATE TABLE collection_owners (
				kind TEXT NOT NULL REFERENCES collection_sections(kind) ON DELETE CASCADE,
				owner_id TEXT NOT NULL, PRIMARY KEY (kind, owner_id)
			) STRICT;
			CREATE TABLE plans (
				id TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK (revision >= 0),
				data_json TEXT NOT NULL CHECK (json_valid(data_json))
			) STRICT;
			CREATE TABLE works (
				id TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK (revision >= 0),
				authority_epoch INTEGER NOT NULL CHECK (authority_epoch >= 0),
				plan_id TEXT REFERENCES plans(id), selected_context_id TEXT NOT NULL,
				data_json TEXT NOT NULL CHECK (json_valid(data_json)),
				FOREIGN KEY (id, selected_context_id) REFERENCES contexts(work_id, id) DEFERRABLE INITIALLY DEFERRED
			) STRICT;
			CREATE INDEX works_by_plan ON works(plan_id);
			CREATE TABLE contexts (
				work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE, id TEXT NOT NULL,
				data_json TEXT NOT NULL CHECK (json_valid(data_json)), PRIMARY KEY (work_id, id)
			) STRICT;
			CREATE INDEX contexts_by_id ON contexts(id);
			CREATE INDEX contexts_by_path ON contexts(json_extract(data_json, '$.path.id'));
			CREATE TABLE history (
				work_id TEXT NOT NULL, context_id TEXT NOT NULL, id TEXT NOT NULL,
				ordinal INTEGER NOT NULL CHECK (ordinal >= 0), channel TEXT NOT NULL,
				data_json TEXT NOT NULL CHECK (json_valid(data_json)),
				PRIMARY KEY (work_id, id), UNIQUE (work_id, context_id, id), UNIQUE (work_id, ordinal),
				FOREIGN KEY (work_id, context_id) REFERENCES contexts(work_id, id) ON DELETE CASCADE
			) STRICT;
			CREATE INDEX history_by_context ON history(work_id, context_id, channel, ordinal);
			CREATE INDEX history_by_path ON history(work_id, context_id, json_extract(data_json, '$.pathId'), ordinal);
			CREATE TABLE cards (
				work_id TEXT NOT NULL, context_id TEXT NOT NULL, id TEXT NOT NULL,
				data_json TEXT NOT NULL CHECK (json_valid(data_json)), PRIMARY KEY (work_id, id),
				FOREIGN KEY (work_id, context_id) REFERENCES contexts(work_id, id) ON DELETE CASCADE
			) STRICT;
			CREATE INDEX cards_by_id ON cards(id);
			CREATE TABLE evidence (
				work_id TEXT NOT NULL, context_id TEXT NOT NULL, id TEXT NOT NULL, history_id TEXT NOT NULL,
				data_json TEXT NOT NULL CHECK (json_valid(data_json)), PRIMARY KEY (work_id, id),
				FOREIGN KEY (work_id, context_id) REFERENCES contexts(work_id, id) ON DELETE CASCADE,
				FOREIGN KEY (work_id, context_id, history_id) REFERENCES history(work_id, context_id, id) DEFERRABLE INITIALLY DEFERRED
			) STRICT;
			CREATE INDEX evidence_by_id ON evidence(id);
			CREATE TABLE reviews (
				work_id TEXT NOT NULL, context_id TEXT NOT NULL, id TEXT NOT NULL,
				ordinal INTEGER NOT NULL CHECK (ordinal >= 0), data_json TEXT NOT NULL CHECK (json_valid(data_json)),
				PRIMARY KEY (work_id, id), UNIQUE (work_id, ordinal),
				FOREIGN KEY (work_id, context_id) REFERENCES contexts(work_id, id) ON DELETE CASCADE
			) STRICT;
			CREATE INDEX reviews_by_context ON reviews(work_id, context_id, ordinal);
			CREATE TABLE plan_talk (
				plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE, id TEXT NOT NULL,
				task_id TEXT, ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
				data_json TEXT NOT NULL CHECK (json_valid(data_json)),
				PRIMARY KEY (plan_id, id), UNIQUE (plan_id, ordinal)
			) STRICT;
			CREATE INDEX plan_talk_by_task ON plan_talk(plan_id, task_id, ordinal);
			CREATE TABLE read_cards (
				work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE, card_id TEXT NOT NULL,
				ordinal INTEGER NOT NULL CHECK (ordinal >= 0), PRIMARY KEY (work_id, card_id), UNIQUE (work_id, ordinal)
			) STRICT;
			PRAGMA application_id = ${APPLICATION_ID};
			PRAGMA user_version = ${VERSION};
		`);
		beforeCommit();
		db.exec("COMMIT");
	} catch (error) {
		if (db.isTransaction) db.exec("ROLLBACK");
		throw error;
	}
}

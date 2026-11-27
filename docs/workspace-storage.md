# Workspace storage

Pair stores projects, independent Plan/Work records and reviewed learning memory
in one user-wide SQLite database.
Saved profiles, participation flags, history and session references are data, not
live permissions. Runtime requests still use captured ownership and fresh guards;
see [Work runtime](work-runtime.md) and [shared append](shared-append.md).

## Files and setup

Paths are relative to Pi's agent directory (normally `~/.pi/agent`, overridden
by `PI_CODING_AGENT_DIR`):

- `pi-pair/workspace.sqlite` is authoritative. Its SQLite application ID is
  `0x50504757` (`PPGW`), distinct from the project-local layout, and its schema
  version is **1**. Foreign keys and application validation enforce ownership.
  SQLite may use journal sidecars beside the database.
- `pi-pair/writer.lock` is a short-lived global maintenance/memory lease, never a
  session or project runtime lock. Dead local PID locks can be recovered;
  active, foreign-host and ambiguous maintenance locks are refused.
- `pi-pair/exports/projects/<project-id>/plans/<plan-uuid>.md` is generated, non-authoritative
  Markdown. Dirty exports are left alone with a committed warning.

Pair uses Node's built-in `node:sqlite`; no SQLite server, command-line program or
native addon installation is needed. Local focused runtime and shell tests passed
on Node 22.19.0 and 26.5.1 on macOS arm64; Node 22 prints the experimental SQLite
warning. This is not a complete platform or live-editor acceptance. Merely
loading Pair or inspecting an absent workspace creates no database or directories.
The database is initialized on the first write. Pair does not import, convert,
dual-write or delete development `state.json` or learning memory JSON files.

The complete current global layout is **`PPGW` version 1**, including learning
memory and native-session pointer tables from its first initialization. There are
no schema upgrade paths or version negotiation. Both readers and writers reject
other application IDs, unsupported versions and incomplete layouts; a version 1
header alone does not make a database valid. Initialization and both schema
headers commit in one SQLite transaction after final ownership/file checks.
Read-only inspection never initializes or repairs storage.

Incompatible development databases require explicit recovery after stopping all
Pair instances; they are never automatically upgraded, deleted or relabeled. The
sole supported global layout is defined in `src/core/storage/global/schema.ts`.
Back up anything needed before manual recovery: the shared database includes
Plans, Work history, session references and learning memory. Do not simply edit
its version header to bypass validation.
An existing current-format project-local SQLite workspace can be copied into the
global database on explicit Pair start; project identity scopes its owned rows.
This relocation does not convert historical schema versions.
Unknown, malformed or inconsistent data must not be treated as an empty workspace.

## Ownership and reads

`src/core/storage/model.ts` validates record shapes and cross-record semantics;
`src/core/storage/workspace-store.ts` exposes guarded operations and committed receipts.
`Work.planId` is the only live Plan/Work link. Plans own definitions, approvals,
acceptance and closure; Works own profiles, contexts, evidence, history and
provenance. Work is open or finished; saved paused status maps to open at every
Work metadata load, without restoring execution or rewriting storage on read.
There are no detached-task bindings or legacy detached-record recovery. Work
deletion removes all its owned contexts, history, paths, cards, evidence, reviews,
read marks and session pointer, not its Plan or other Works. Plan deletion refuses
any remaining link, including finished Work, and names the linked Works.

Standalone learning can instead own an optional `Work.outline`: numeric task IDs,
names, concrete outcomes and local completion, with `work-task` context bindings.
It is accepted through the same route review and uses the same context-owned
history, paths, cards and evidence as Plan tasks. A proposal alone creates no
task contexts, participation or source authority. Definitions remain fixed once
accepted; a later route can change only unstarted learning choices, not replace
task identity/progress. A Work cannot have both an outline and a live Plan link.
These are validated JSON metadata/context fields in the existing SQLite tables;
no SQL migration, new Plan record or second journey store is required. Fresh
bindings include the exact local task fingerprint as well as Work epoch/path.

Learning memory has independent settings/content revisions. Its observation rows
capture original project identity/name, and separate local link rows add relevance
without rewriting that provenance. Neither has project ownership foreign keys:
deleting a project or Work leaves learning memory intact. These local links are
part of the global layout. JSON is only a portable reviewed memory format (all memory or
current project), excluding local links, preferences and workspace history; see
[Learning memory](learning-memory.md). Deleting/backing up the shared database
affects both workspace records and learning memory.

`work_sessions` and `plan_sessions` store one last-used native session ID, absolute
file path and use timestamp per project/item. They are machine-local resume hints,
not conversation payloads, Work/Plan revisions or executable authority. Ordinary
record updates retain them; deleting the owner cascades only its pointer. Native
session files remain managed by Pi, and browsing never writes these associations.

The schema stores histories, cards, evidence and review snapshots in separate
owner-scoped rows. Work/Plan indexes and discussion/read-mark helpers use bounded
pages; ordinary message appends and review saves update targeted rows. Presentation
snapshots omit review contents and are cached only while the database identity,
revision and file/sidecar versions match. They are not authority. Reviews are
loaded for the selected Work/context and validated on read; all saved batches in
that context are currently restored together. The full `inspect()` path remains
available for complete validation and loads all review contents. Some control and
local operations still reconstruct and validate all non-review state before
publishing a transactional row diff, so growing history can still block the UI.

Review snapshots are exact, read-only before/after evidence. Each saved review is
one Build interval of a Work's goal or task: besides its file snapshots it lists, by
ID in creation order, the new Work cards made while it was open, saved as each card
is made. Reviews saved before that list existed omit it; their cards are never
matched by time, path or order and stay with their task or Work. A handback has an
8 MiB snapshot-text budget; sealed handbacks cannot be replaced. `saveReview()`
checks the captured fingerprint, owner/context and report relation. Approved
hashes bind reviewed writes to exact saved comparisons. Restoring a review or
history never restores executable slices, read proofs or permissions.

A learning path's steps keep their cards; a step's `lessons` list (title, optional
prose, member card IDs in reading order, and the IDs that arrived later in reply) is
saved only once a step needs it: prose, a second lesson or an arrival. A step taught
before then reads as one lesson with the step's own ID and all its cards in their
original order, identically on every load; reading never rewrites it. Saves keep
lesson IDs and order, and only append cards and arrivals. A history entry's `lesson`
names the lesson whose own conversation it belongs to (a card's conversation uses
`card`). Read marks are per project, Work and card ID, outside the Work's revision:
repeating one adds nothing, and they never change progress or a reply cue.

## Writes, effects and failures

Multiple Pair instances can browse and work in the **same project**, including
on different Works or the same Work. There is no exclusive Work owner or
session-long project lease. Each session tracks only its own requests and effects.
Users coordinate overlapping source changes; Pair adds no cross-instance source
lock. Existing source/version and permission checks still apply, but are not an
atomic guarantee against simultaneous file edits or arbitrary shell commands.

SQLite serializes short writes with `BEGIN IMMEDIATE` and a five-second busy
timeout. General mutations read/apply/publish inside that transaction, so unrelated
updates do not overwrite each other or spuriously stale a captured record token.
Captured Plan/Work revisions, Work epochs, selected context, path and card
fingerprints are rechecked as applicable. Conflicting updates are refused, never
silently recaptured or retried with refreshed authority or consent.

A session's source effects register on its own queue and execute outside it.
Affected control changes **in that session** wait for drainage or refuse;
cancellation alone is not drainage. Other instances can change shared records
without stopping an already-running command. Its next guarded action or save
checks the changed authority. Stop/cancellation is local to the instance, not a
cross-instance kill switch. No SQL transaction is held while waiting for an
editor, permission prompt, model or shell command.

A transaction is the commit boundary. A pre-commit error rolls back; after a
successful commit, notification, projection or close failures produce a committed
receipt with warnings, not a retry signal. If SQLite cannot establish the outcome
of a failed commit, the outcome is explicitly unknown: inspect before deciding
what to do, rather than automatically replaying it.

If the project drive disconnects, Pair shows **Project drive unavailable** instead
of opening a new workspace at the same path. It stops active requests, drops
queued input and blocks writes, even if its global database is still reachable.
Reconnect the original directory. Once Pair verifies its identity, it returns to
Home; inspect any changes already made before starting a fresh request. Interrupted
writes and permission decisions are not replayed.

Directories, the database and journal sidecars are checked for replacement,
symlinks and unsafe file identities on the supported cooperative filesystem.
New database files use private POSIX permissions. Node's SQLite constructor takes
a path, not a verified file descriptor, so these checks are **not** a sandbox
against an arbitrary hostile filesystem writer racing the open. This does not
claim network-filesystem locking, cross-platform ACL validation or power-loss
and fsync durability. Keep `.pi/` data and backups private. If backing up a live
database, use a SQLite-consistent backup procedure rather than copying only the
main file while a transaction or journal is active.

The [performance notes](workspace-performance.md) distinguish measured behavior
from remaining work and do not establish live editor or platform-matrix acceptance.

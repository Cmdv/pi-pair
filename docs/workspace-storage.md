# Workspace storage

Pair stores independent Plan and Work records in a project-local SQLite database.
Saved profiles, participation flags, history and session references are data, not
live permissions. Runtime requests still use captured ownership and fresh guards;
see [Work runtime](work-runtime.md) and [shared append](shared-append.md).

## Files and setup

Paths are relative to the canonical project root:

- `.pi/pi-pair/workspace.sqlite` is authoritative. Its SQLite application ID and
  schema version identify the database; foreign keys and application validation
  enforce ownership. SQLite may use journal sidecars beside the database.
- `.pi/pi-pair/writer.lock` identifies the one process allowed to change the
  workspace. A dead process's lock can be taken over only when its host and PID
  can be checked; an active or foreign-host lock is refused.
- `.pi/pi-pair/exports/plans/<plan-uuid>.md` is generated, non-authoritative
  Markdown. Dirty exports are left alone with a committed warning.

Pair uses Node's built-in `node:sqlite`; no SQLite server, command-line program or
native addon installation is needed. Local focused runtime and shell tests passed
on Node 22.19.0 and 26.5.1 on macOS arm64; Node 22 prints the experimental SQLite
warning. This is not a complete platform or live-editor acceptance. Merely
loading Pair or inspecting an absent workspace creates no database or directories.
The database is initialized on the first write. This is a greenfield format: Pair
does not import, convert, dual-write or delete development `state.json` files.
Unknown, malformed or inconsistent data must not be treated as an empty workspace.

## Ownership and reads

`src/core/workspace-model.ts` validates record shapes and cross-record semantics;
`src/core/workspace-store.ts` exposes guarded operations and committed receipts.
`Work.planId` is the only live Plan/Work link. Plans own definitions, approvals,
acceptance and closure; Works own profiles, contexts, evidence, history and
provenance. Detach retains historical task contexts without reviving them on a
later link. Work deletion removes its owned data, not its Plan or siblings.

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

Review snapshots are exact, read-only before/after evidence. A handback has an
8 MiB snapshot-text budget; sealed handbacks cannot be replaced. `saveReview()`
checks the captured fingerprint, owner/context and report relation. Approved
hashes bind reviewed writes to exact saved comparisons. Restoring a review or
history never restores executable slices, read proofs or permissions.

## Writes, effects and failures

A caller acquires the writer lease **before admitting a mutable request or source
effect**, not only before saving. Same-process stores share a queue; another
process may inspect but cannot acquire while the writer is live. Captured Plan
and Work revisions, Work epochs, selected context, path and card fingerprints
are rechecked as applicable. A stale operation is refused, not silently recaptured.
SQLite transactions do not replace the lease, session checks or effect ownership.
Source effects are registered on the queue, execute outside it, and must actually
drain before an affected revocation; cancellation alone is not drainage. No SQL
transaction is held while waiting for an editor, permission prompt or model.

A transaction is the commit boundary. A pre-commit error rolls back; after a
successful commit, notification, projection or close failures produce a committed
receipt with warnings, not a retry signal. If SQLite cannot establish the outcome
of a failed commit, the outcome is explicitly unknown: inspect before deciding
what to do, rather than automatically replaying it.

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

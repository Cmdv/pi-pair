# Fresh workspace storage (Task 2)

This is the storage API introduced in Task 2. Task 3 now connects the live UI and
tools through [captured runtime ownership](work-runtime.md), without reading or
converting old records. Task 7 adds [guarded shared append](shared-append.md).
A saved profile, participation flag, history entry or session reference grants no live
permission.

## Files and ownership

`src/core/workspace-model.ts` defines and validates the strict version-1 envelope.
`src/core/workspace-store.ts` applies narrow operations to the latest validated
state. There is no old-record loader, conversion, mutable relationship index or
whole-snapshot save API.

All paths are relative to the canonical project root:

- `.pi/pi-pair/state.json`: the sole authoritative envelope.
- `.pi/pi-pair/writer.lock`: process-owned nonce, never automatically stolen.
- `.pi/pi-pair/exports/plans/<plan-uuid>.md`: generated, non-authoritative.

This is the project's first, unreleased format. Its version is recorded as
`"version": 1` inside the JSON, not in a directory name. Only this format is
accepted; older stores and nested version directories are not loaded or migrated.

The application does not move existing development data. To relocate a current
version-1 workspace manually, first exit all Pi processes and back up the data,
then move `state.json` and `exports/` up to `.pi/pi-pair/` without overwriting any
existing destination. Keep the JSON version unchanged. Do not move a live
`writer.lock`; handle any leftover lock using the explicit recovery procedure
below.

`Work.planId` is the only link. Plans own definitions, approval hashes and explicit
acceptance/closure; Works own their profile, lifecycle, contexts, evidence and
provenance. Reading absent state returns `undefined` without creating anything.
Malformed, unknown-version or inconsistent state throws `InvalidWorkspace`;
callers must not turn that error into an empty workspace.

## Calling the API

Construct `new WorkspaceStore(projectRoot)`, then use `inspect()` for read-only
snapshots. Call `acquire()` **before admitting a mutable request or source effect**,
not just before its eventual save. Same-process stores share a lease and commit
queue; another process may inspect but cannot acquire. A caller must cancel and
drain its external work before `release()`; the storage queue only drains saves.
Stop all Pair processes and verify ownership before explicitly removing a stale
lock. PID and age are diagnostics, not authority or automatic recovery.

Creation returns distinct UUID-owned records and a committed receipt. Creating a
Plan never creates a Work. Linking/creating a linked Work commits the first-use
latch and link together. Definition replacement remains draft-only after first
use. The separate `appendPlan` delta accepts only a finalized batch bound to the
captured Plan revision, payload digest and exact linked Work UUIDs. It uses the
durable task cursor and preserves all existing tasks and Work records. Live
consent/editor/request validation belongs to the common append coordinator, not
this storage primitive. Approval hashing and generated research/brief headings
reuse the pure task helpers, not an old storage loader.

Control operations take captured Plan or Work revisions. `saveLocal()` instead
takes a Work epoch, selected context, and relevant Plan/path tokens. It appends
history/evidence and applies note updates with expected fingerprints to the latest
record, so unrelated history does not overwrite data or stale its own request.
Path revisions preserve already taught content and settled attempts. No stale
operation is retried with freshly captured authority. Titles are display data,
not paths or foreign keys. Workspace revisions order commits, rather than serving
as a blanket concurrency token for unrelated record operations.

Scoped history/notes/evidence carry `workId` and `contextId`; step/check references
also carry `pathId`. A path saves its originating `approach` so a later profile
change does not reinterpret or rewrite a checked path as Explain. Evidence refers
to actual owning history and preserves question/code outcomes separately from
authorship and assistance. Unknown provenance remains unknown; model artifacts
are not independent learner achievement. Session provenance is just opaque
`sessionId`/optional `entryId` plus owning `contextId`; global memory and native
sessions are not embedded in the envelope.

Detach converts live task contexts into historical title/hash snapshots, clears
their participation and retains their local data. Relinking never revives those
contexts. Plan deletion refuses remaining links, including closed Work; deleting
a Work never deletes a Plan or sibling. These are the reviewed contract policies,
not directory-layout side effects. Work completion, task acceptance and Plan
closure are separate deltas; none cascades to the others.

## Publication and limits

Each commit validates the candidate envelope, writes an exclusive private temp
file beside `state.json`, rechecks ownership/target/caller guard and atomically
renames it. The rename is the commit point. Before it, an error means no commit;
after it, notification/export failures produce `committed: true` with warnings,
never a replayable failure. Changed records increment once; unrelated records
remain value-identical. The optional synchronous guard supports captured
cancellation/editor checks; it does not replace the runtime coordinator. Source
effects register atomically on the same lease queue, execute outside it, and
remain registered until actual settlement. Affected revocations refuse while an
effect executes; cancellation alone is not drainage.

Markdown is never imported. Dirty exports are left unchanged with a committed
warning. Missing exports can be regenerated by a subsequent Plan save; removing a
stale disposable export is safe because JSON owns the data. Projection paths and
publication paths reject symlink escapes and are rechecked before replacement.

This promises process-crash atomic publication on a cooperating local filesystem,
not fsync/power-loss durability, network-filesystem locking or a sandbox against
an arbitrary hostile filesystem writer. Source mutations are outside the storage
queue. The [acceptance ledger](acceptance.md) records which Node/Pi versions
actually ran the full suite; a passing storage fixture does not establish live
Pi/editor acceptance or filesystem behavior on other operating systems.

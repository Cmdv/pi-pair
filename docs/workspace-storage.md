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
- `.pi/pi-pair/writer.lock`: `{ nonce, pid, host }` of the one process allowed to
  change the workspace. The owning process removes it when it shuts down, and also
  when it exits without shutting down (Pi exits at once when its terminal
  disappears). A killed process (`SIGKILL`, as Ghostel does to its terminals when
  Emacs quits) or a crash of Node itself leaves it behind; the next Pair that needs
  to write takes it over, see below.
- `.pi/pi-pair/exports/plans/<plan-uuid>.md`: generated, non-authoritative.

This is the project's first, unreleased format. Its version is recorded as
`"version": 1` inside the JSON, not in a directory name. Only this format is
accepted; older stores and nested version directories are not loaded or migrated.

The application does not move existing development data. To relocate a current
version-1 workspace manually, first exit all Pi processes and back up the data,
then move `state.json` and `exports/` up to `.pi/pi-pair/` without overwriting any
existing destination. Keep the JSON version unchanged. Do not move a live
`writer.lock`.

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
When `acquire()` finds a lock, it takes it over only when it was written on this
machine (`host`) by a process that is no longer running (`pid`); a running writer,
another machine's lock (a shared folder) or a lock still being written is refused
with "Another Pair (process N) is changing this workspace. Close it, then try
again." The file is unlinked only if it is still the one that was read.

Default `inspect()` always reads/parses fresh bytes. Only synchronous UI passes
use `inspect({ presentation: true })`: one deeply frozen workspace is reused while
the opened regular file's device/inode, size and nanosecond modification/change
times match. Directory, no-follow and file-identity checks still run. This avoids
reparsing saved diff payloads on each scroll/key/dock repaint. It is presentation
only: live capture/validation, effect admission, queued mutations and publication
checks keep default fresh inspection. Never use a display snapshot as write
permission or replace error/missing-state handling with a cached value.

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
history/evidence and applies card updates with expected fingerprints to the latest
record, so unrelated history does not overwrite data or stale its own request.
Path revisions preserve already taught content and settled attempts. No stale
operation is retried with freshly captured authority. Titles are display data,
not paths or foreign keys. Workspace revisions order commits, rather than serving
as a blanket concurrency token for unrelated record operations.

Scoped history/cards/evidence carry `workId` and `contextId`; step/check references
also carry `pathId`. A path saves its originating `approach` so a later profile
change does not reinterpret or rewrite a checked path as Explain. Evidence refers
to actual owning history and preserves question/code outcomes separately from
authorship and assistance. Unknown provenance remains unknown; model artifacts
are not independent learner achievement. Session provenance is just opaque
`sessionId`/optional `entryId` plus owning `contextId`; global memory and native
sessions are not embedded in the envelope.

Optional `reviews` entries store exact, read-only before/after snapshots by Work
and context, separate from semantic history. `saveReview()` uses the captured
snapshot fingerprint; sealed handbacks cannot be replaced. Saving review evidence
does not revise the Work or grant authority. The runtime validates the settling
request's owner before publication. Each handback has an 8 MiB snapshot-text budget;
per-file bridge limits still apply, and unavailable rows explain omitted content.
Optional `approved` hashes bind successful, explicitly reviewed writes to the exact
saved comparisons (path, requests, before and after). Validation rejects hashes
without an available matching snapshot; omitted/changed comparisons receive no
credit. All effective constituents must be reviewed before a merged comparison
inherits it. This provenance survives reload; manual sidebar marks remain
session-local. Reload restores only presentation evidence, never executable
slices, read proofs or permissions. Deleting a Work also removes its review snapshots.

Detach converts live task contexts into historical title/hash snapshots, clears
their participation and retains their local data. Relinking never revives those
contexts. Plan deletion refuses remaining links, including finished Work; deleting
a Work never deletes a Plan or sibling. These are the reviewed contract policies,
not directory-layout side effects. Work completion, task acceptance and Plan
closure are separate deltas; none cascades to the others. Work statuses are
`open`, `paused` and `finished`. Reading v1 records normalizes the former Work
`closed` status to `finished`; the next save persists it. Plan `closed` is unchanged.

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
Pi/editor acceptance or filesystem behavior on other operating systems. The
[performance notes](workspace-performance.md) contain an opt-in synthetic growth
benchmark and a longer-term SQLite assessment; the authoritative format remains
JSON.

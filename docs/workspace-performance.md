# Prompt display and workspace growth

## Immediate display

Typed input gets a local **Pending delivery** row before request preparation,
preflight or durable history writes. The view paints that frame immediately.
The echo has its own display identity, then adopts the request's stable history
identity. Native delivery updates that row; saved history supersedes it by ID,
not by matching text. Repeated identical prompts remain separate requests.

The echo does not create execution authority, persist a message or enter model
context. Actual request admission still reads fresh authoritative state. Work,
context, task and card ownership remain scoped; queued input stays queued until
it is dispatched. Known admission failures show **Not sent**. Settling or stopping
marks undelivered echoes as not sent, and restoring a session drops local echoes.

Pi does not expose an extension event for every failure before a run starts
(for example, authentication can fail before `before_agent_start`). A local
pending row is therefore not a delivery guarantee; such a failure can leave it
pending until stop/restore. Pair does not patch Pi's lifecycle or automatically
retry requests.

## Prompt, reply and tool latency

Pi awaits extension handlers for `message_start` and `message_end` before it
calls the model or runs tools. Pair therefore does not save inside them: delivery
bookkeeping (session pointer, progress, session provenance) and captured messages
run behind Pi on one ordered chain (`Shell.behind`), each bound to the request it
belongs to. Settling, stopping and serving the next request wait for that chain
(`Shell.caughtUp`), so they read what it wrote. A failed save is reported in
Activity; the message itself is already in the live conversation.

Request authority is checked with indexed SQL over the captured Work, context,
Plan and task rows (`captureSqliteBinding`/`checkSqliteBinding`, scoped by project
in the global database), once inside each write transaction, not by reading and
validating the whole workspace. Request outcomes that touch only their own
Work/context (unscoped messages and file changes, plain reasoning/self-report/
delivery evidence, progress, tracked files, session provenance) are inserted and
revised in one targeted transaction (`saveSqliteLocal`). Learning paths, cards and
control changes still use the full write.

After Pair's own commits, the cached presentation is advanced from the committed
rows instead of re-read; another writer's change is still detected by file
version and workspace revision. A full write reuses that cached state as its
starting point when the database is unchanged, and validates the new state once.
Saved JSON rows are parsed directly when they are canonical (no duplicate keys
are possible); TypeBox schemas are compiled once.

Measured on a copy of a real 58 MB global database (largest Work: about 840
history rows, 13 contexts, 38 MB of reviews), Node v26.5.1, darwin/arm64, warm
cache:

| Operation | Before ms | After ms |
| --- | ---: | ---: |
| Capture request authority | 470 | 7 |
| Check request authority | 235 | 3 |
| Save a request message | 2900 | 5 |
| Save session provenance / progress | 2800 | 5 |
| Source effect guard (no-op command) | 1800 | 6 |
| Presentation read after own save | 250 | 0.6 |
| Full Work write (control change) | 315 | 115 |
| Full read without reviews | 250 | 110 |
| Full read with reviews | 920 | 650 |

The database stays in rollback-journal mode. WAL would let readers overlap a
writer, but hot writes now hold the lock for a few milliseconds, so readers rarely
wait. WAL also leaves `-wal` and `-shm` files beside the database (they persist
when a read-only connection closes last), which the file-identity, private
permission and backup guidance would then have to cover for every existing
database. That is a separate storage change, not needed for this latency.

## Reproducible SQLite growth check

Run the opt-in benchmark separately from tests:

```sh
node --expose-gc test/bench-workspace.ts
# Or choose whole MiB sizes (1–200):
node --expose-gc test/bench-workspace.ts 1 10
```

It creates and removes synthetic temporary workspaces; it does not inspect or
change your workspace. The workload is one Work with roughly 1 MiB of exact
before/after review snapshots per batch and two comparisons per batch. Each timed
review adds another batch. It measures public SQLite-backed `WorkspaceStore`
operations under the actual lease and guard path, not raw SQL or file writes.

A small run on Node **v26.5.1**, **darwin/arm64**, three samples per median:

| Initial database MiB | First full inspect ms | Warm full inspect ms | Warm presentation ms | Review append median ms | Work update median ms | Work update max ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.16 | 7.43 | 12.24 | 0.69 | 6.62 | 5.43 | 5.65 |
| 10.18 | 61.51 | 57.85 | 0.77 | 6.70 | 5.37 | 5.51 |

The operating-system cache is warm; “first” is not a cold-disk measurement. The
presentation measurement can reuse a cached immutable snapshot. Review inserts
increase the database before the Work update is timed. Full inspection loads and
validates all review snapshots; the presentation view omits them and small Work
updates preserve them without rehashing unrelated batches. Request outcomes,
review saves, Plan talk, session pointers and read marks use targeted writes.
Control, card and path writes still validate **all non-review state** and publish
a row diff; history growth can therefore still block the UI during those. All batches in the selected
Work/context are currently restored together. `node:sqlite` is synchronous.

These three-sample results are not end-to-end submission latency, a p95, a
platform comparison or a power-loss durability guarantee. Other history/card/Plan
shapes and filesystems may behave differently. Node 22.19 passed focused runtime
and shell tests but its performance and live editor performance were not measured.
No retention or deletion policy was introduced.

## Historical JSON measurement

Before the SQLite switch, the same project used whole-envelope JSON; an earlier
synthetic experiment on the same local Node/platform measured small-commit medians
of **16.18, 110.92, 531.71 and 1093.96 ms** at approximately **1, 10, 50 and
100 MiB**, respectively. That older benchmark included whole-file parsing,
validation, serialization and replacement. The SQLite workload and timing phases
are not identical, so the tables are not a controlled speedup comparison. An
earlier real-workspace sample was about 9 MB, approximately 97% saved review
snapshots; removing reviews **in memory only** left about 0.29 MB.

See [Storage](workspace-storage.md) for SQLite ownership, connection, failure
and filesystem limits. Native Pi sessions remain separate files. Reviewed learning
memory now shares the global workspace database, with independent revisions and
retention from project-owned records; the measurements above predate that change.

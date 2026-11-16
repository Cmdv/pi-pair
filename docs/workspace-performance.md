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
updates preserve them without rehashing unrelated batches. Ordinary messages,
review saves, Plan talk and read marks use targeted writes. Some other writes
still reconstruct and validate **all non-review state** and publish a row diff;
history growth can therefore still block the UI. All batches in the selected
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

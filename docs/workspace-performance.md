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
pending until stop/restore. This change does not patch Pi's lifecycle or retry
requests automatically.

## Reproducible growth check

Run the opt-in benchmark separately from the tests:

```sh
node --expose-gc test/bench-workspace.ts
# Or choose whole MiB sizes (1–200):
node --expose-gc test/bench-workspace.ts 1 10 50 100
```

It creates and removes synthetic temporary workspaces, never reading or writing
your saved workspace. The workload is one Work with roughly 1 MiB of exact
before/after review snapshots per batch, two comparisons per batch. Every batch
stays below the existing 8 MiB budget. The write measurement changes a small Work
intent through the real `WorkspaceStore` lease, validation and atomic publication
path, not a bare `writeFile` approximation.

Measured on Node **v26.5.1**, **darwin/arm64**, three samples per median:

| Saved MiB | First inspect ms | Warm inspect ms | Validate ms | Serialize ms | Small commit median ms | Commit max ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.00 | 11.12 | 1.21 | 2.15 | 0.82 | 16.18 | 16.87 |
| 10.01 | 65.14 | 9.99 | 17.22 | 8.53 | 110.92 | 111.73 |
| 50.03 | 337.56 | 51.89 | 87.50 | 41.62 | 531.71 | 547.71 |
| 100.05 | 611.20 | 104.66 | 182.61 | 82.78 | 1093.96 | 1097.59 |

“First” means this generated file has not passed the parser's validation cache;
it is **not** a cold-disk measurement. Warm inspect still reads and parses the
whole JSON file. Commit timings include fresh inspection, cloning, candidate
validation, serialization, publication reinspection and rename; they exclude
request preparation and editor/model/network waits. Component timings are
separate measurements, not additive parts of a profiled commit. The filesystem
cache is warm, and the store does not promise fsync/power-loss durability.

This is a scaling experiment, not an end-to-end send-latency result or a p95
service guarantee. Row counts, escaped source contents, history, card and Plan
complexity can change costs. Other Node versions, machines and filesystems were
not measured. An earlier real-workspace sample was about 9 MB, approximately 97%
saved review snapshots; removing reviews **in memory only** left about 0.29 MB.
That makes review-heavy growth worth measuring, but does not make this synthetic
workload identical to a user's workspace.

### What it means

Full-envelope reads and writes scale with **all saved data**, even for a tiny
progress or provenance change. A submission can perform several of them. Local
echo removes the blank waiting period; it does not remove CPU blocking, later
input stalls or storage work. The UI's immutable presentation cache helps warm
repaints, but a changed large file still needs loading. Per-batch review limits do
not bound total workspace growth. No retention/deletion policy was introduced.

## Is SQLite a good long-term solution?

**Yes.** It fits local structured ownership and transactional updates, but only
if the storage model becomes granular. Storing the same entire envelope in one
SQLite JSON column would retain most of the parsing/validation problem.

A useful design would:

- Store Plans, Works, contexts, history, cards, evidence and reviews separately;
  index history by owner/context/channel/time and fetch it in pages.
- Load review snapshots only when needed. Validate/hash exact comparisons on
  insertion and readback rather than rehash unrelated snapshots on every save.
  Preserve immutable sealed handbacks and explicit missing/corrupt-data errors.
- Keep ownership links and task/revision constraints inside transactions, with
  foreign keys where applicable and conditional updates against captured epochs
  and revisions. A failed comparison remains a refusal, never a recapture/retry.
- Retain process/session/generation checks, source-effect drainage and request
  permissions. Database transactions do not replace these. Never hold a database
  transaction open while waiting for an editor, permission prompt or model.
- Choose journal/durability settings and connection ownership deliberately; test
  concurrent sessions, crashes, backups, filesystem replacement and busy handling.
- Provide a one-time, validated JSON import with backup, clear failure behavior
  and no revival of sessions, queues, read proofs or permissions. Verify the
  SQLite driver/package against the supported Node baseline before choosing it.

An intermediate option is separating immutable review payloads from the small
JSON envelope with content hashes and lazy loading. That needs an atomic
publication/recovery design too. SQLite is the stronger general direction if
history and record counts will keep growing; extracting reviews is the narrower
first optimization if preserving JSON is a priority. Neither storage change nor
a driver dependency is part of the prompt-display fix.

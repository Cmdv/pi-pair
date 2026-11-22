# Work, learning and shared Plans — state and authority contract

**Status:** proposed implementation contract from Task 1. This document is the
output of the design task, not a claim that the redesigned runtime exists.
Tasks 2–8 implement and validate it. No development records are converted,
reset or deleted by this task. **Storage update:** the whole-envelope JSON and
atomic-rename design in sections 3.1 and 3.5 is historical and superseded by
[Workspace storage](workspace-storage.md); current Pair uses SQLite transactions.
**Concurrency update:** the project-wide writer lease, exclusive live Work owner
and cross-session effect-drain/transfer requirements below are also historical.
Current Pair permits independent instances in one project, uses short SQLite
transactions with stale-record checks, and tracks cancellation/effects per session.
Users coordinate overlapping code changes; no new cross-instance source lock is
provided. See [Work runtime](work-runtime.md) for the current boundary.
This document is not evidence that the SQLite implementation passed acceptance.

## 1. Scope and decision precedence

The product direction is [WORK-AND-LEARNING.md](../WORK-AND-LEARNING.md): Work is
the collaboration; learning is optional; Driving and Learning are independent;
a canonical Plan can serve several independently owned Work items. Learning-only,
non-code and no-plan work are first-class, without an activity classification.

The subsequent **greenfield** clarification supersedes that handoff's migration
and compatibility sections. No old-record loader, migration, old-profile mapping,
route aliases or old-behaviour regression freeze is required. Reuse sound journey,
evidence, permission and editor mechanisms, not their exclusive-Lesson assumptions.
Do not rebuild the journey engine merely to integrate it with Work.

Plan deletion remains blocked until every linked Work item is explicitly detached.
The later Plan-closure decision supersedes the original closed-Plan implementation
restriction: closing Plan guidance leaves already linked, otherwise eligible Work
able to continue. Reopening the Plan changes guidance only, not Work status or
request authority.

There are no remaining essential product questions for this contract. The storage,
revision and routing choices below are design recommendations, not historical
product promises. Target Pi 1.5.0 and Node.js 22.19+; keep the existing frontend,
permission/editor boundaries and dependencies. Preserve unrelated checkout changes.

## 2. Invariants, ownership and failures

Decision IDs link this table to the acceptance matrix in section 10.

| ID | Invariant | Authoritative record | Allowed action | Invalidation / failure |
| --- | --- | --- | --- | --- |
| D01 | Plan and Work identities are independent and stable. One Work has zero or one Plan; a Plan has many Work items. | Workspace's Plan and Work maps; `Work.planId` is the sole live relationship. | Explicitly create a Plan or Work, link an eligible unlinked Work, or detach. | Reject duplicate IDs, missing live references and stale link operations. Never infer identity or authority from a title, prefix, directory or entry kind. |
| D02 | Task definitions, sequence, questions/answers, research, briefs, approvals and user acceptance are canonical. | `Plan.tasks`, approval hashes and durable `usedAt` latch. | Draft and accept tasks before use; revise an open shared Plan with disclosed impact, reorder its exact task IDs in a separate Plan-level operation, or narrowly add unaccepted drafts at a chosen position. | Existing task IDs, recorded answers, completed tasks and prior acceptance survive pure moves; changed accepted definitions need Accept again. Detaching/deleting the last Work does not remove shared-edit guards. |
| D03 | Selection, participation, progress and evidence are Work-local. | Work contexts, selection, history, cards, paths and evidence. | Select a context passively; explicitly begin implementation or learning. | Sharing a task never shares a path, answer, source proof, grant or local completion. New tasks are available, not assigned. |
| D04 | Creation, browsing and restoration are passive. | Saved display provenance; ephemeral activation and request registry. | Save setup, view details, activate Pair, then explicitly begin/continue the requested activity. | No unsolicited model turn, automatic task start, restored queue or restored execution grant. Activation alone grants no implementation rights. |
| D05 | One commit has one authoritative publication point within a single writer. | Versioned workspace envelope; process-owned writer lease and in-process queue. | Acquire the lease before mutable authority, then apply a validated operation delta and atomically replace the envelope. | Stale/invalid operations publish nothing. Corruption, unknown versions, unsafe paths or an occupied writer lease fail clearly; no silent reset or last-write-wins overwrite. |
| D06 | A grant belongs to the delivered request, operation, Work/context and optional canonical task, not the visible page. | Ephemeral grant, queue capture and tool-call ownership. | Deliver a newly authorized request and permit only its purpose-specific tools. | Recheck after waits and before effects. Never recapture current selection, rebase a stale request or promote teaching/assessment into implementation. |
| D07 | Canonical acceptance, local handback/finish, learning progress and Plan closure are different transitions. | `Task.done`, Work/context progress, path/evidence, `Plan.closed`. | Explicit user acceptance; explicit local finish; authentic learning actions; explicit Plan close/reopen. | Reports, tests, answers and all-done totals cannot accept tasks or close Plans. Skip/cancel of a close offer leaves the Plan unchanged. |
| D08 | Plan closure is independent of linked Work status and implementation; deletion still requires detachment. | `Plan.closed`, current link set and live operation registry. | Explicitly close/reopen Plan guidance; optionally finish individually selected linked Works; detach each Work before Plan deletion. | Closure invalidates stale revision-bound requests but does not block fresh eligible Work. Reopening cannot revive old grants; deletion never detaches or cascades into Work. |
| D09 | Driver and Learning are independent choices for each Work. | Current Work profile/goals; legacy defaults retained only for compatibility. | Options inspects/edits this Work; new setup always asks for its own profile. Change approaches without losing hidden choices or evidence. | Profile, goals, selection and relationship changes invalidate obsolete local grants. Learning On never enables global memory. |
| D10 | Learning evidence records actual user activity, not model delivery or completion claims. | Work-local semantic history, path, submitted answers and settled assessments. | Probe reasoning, submit once, inspect feedback, explicitly continue; assess genuine contributions. | Model-authored code, explanation, skipped steps or stale/provisional results cannot demonstrate learner implementation or understanding. No mastery score. |
| D11 | Source checks remain source-bound and settle before publishing a pass. | Immutable local source/guidance evidence plus an ephemeral owning assessment. | Check current saved source with valid editor state, then separately choose Next. | Stop, changed source/guidance/owner, dirty/unknown expected editor state or late settlement cannot publish a pass or revive a dismissed card. |
| D12 | Global learning memory is separate, optional and reviewed. | User-wide settings and observation tables in the shared SQLite database; captured consent/content snapshot and project identity/name. | Relevant bounded recall preferring the current project; review and explicitly save an eligible observation. | Off/mid-request enablement grants nothing; Forget/correction/import/content changes invalidate affected requests/proposals. Local deletion does not erase global memory. |
| D13 | Shared additions save unaccepted drafts with frozen placement and disclosed impact. | Canonical Plan plus exact current set of linked Work IDs. | Explicit addition request; Cancel-first confirmation for any linked or closed Plan, including one Work or none on a closed Plan. | Changed payload, placement, Plan revision, owner or link set refuses the old attempt. No fallback retry, scope expansion, Work reopening or automatic start. |
| D14 | Presentation and history cannot become execution authority. | Derived lists/routes; Work-local history and opaque Pi-session provenance. | Browse, filter, read history and deliberately open another Work/session. | A late response stays with its captured owner. Neither browsing nor restored evidence grants current read, write, task-acceptance or memory permissions. |

## 3. Fresh persistence and publication

### 3.1 File ownership and the deliberate trade-off

Use one new authoritative envelope rather than splitting live relationships over
several mutable files:

```text
<canonical-project>/.pi/pi-pair/
  state.json                    authoritative workspace envelope
  writer.lock                   exclusive live-process lease; never a grant
  exports/plans/<plan-uuid>.md   generated, nonauthoritative projection
```

The envelope contains **independent records**, not one combined Plan/Work identity.
This deliberately trades whole-file rewrite cost for one publication point: create
Work + set the Plan's first-use latch, or detach + freeze historical references,
cannot publish only half a relationship. Lists, counts and backlinks are derived
from the envelope, so there is no second authoritative index to repair. Do not
introduce a database, multi-file transaction claim or immutable-manifest/garbage-
collection subsystem for this redesign. Large-workspace performance is an explicit
limitation to measure before changing this boundary, not a scaling promise.

The format version lives inside `state.json`, not in a directory name. Unrelated
files and nested version directories are not loaded, changed or removed. An absent
envelope is not created by reading/browsing. Its first explicit creation operation writes a
complete valid envelope. An invalid or unsupported existing envelope is an error,
not permission to initialize another empty one.

Canonicalize the project root; refuse symlink substitution/escape in the managed
storage subtree and validate paths again before publication. Use private file and
directory creation on POSIX; do not claim cross-platform ACL validation from a
POSIX implementation. Generated Markdown is not an input or a substitute authority.

### 3.2 Record shapes

These are proposed strict serialized shapes, not code added by Task 1. Use UUIDs
for workspace, Plan, Work, context, goal and evidence identities. Decimal task IDs
are local to a Plan; `(planId, taskId)` identifies a canonical task. Titles are
mutable display text and never filenames or identifiers. Timestamps are UTC ISO
strings, revisions/epochs are nonnegative integers, and IDs are never reused.

```ts
type Profile = {
  driver: "user" | "model";
  learning: { enabled: boolean; approach: "explain" | "checked" };
  help: "hints" | "examples" | "solution";
  pauses: "small" | "task";
  create: "asked" | "with" | "tdd";
  run: "asked" | "handback" | "each";
};

type Workspace = {
  version: 1;
  id: UUID;
  revision: number;
  defaults: { revision: number; profile: Profile };
  plans: Record<UUID, PlanRecord>;
  works: Record<UUID, WorkRecord>;
};

type PlanRecord = {
  id: UUID;
  revision: number;
  title: string;
  goal: string;
  created: ISODate;
  closed: boolean;
  usedAt?: ISODate;             // set on first link; never cleared
  nextTaskId: number;            // cursor > every allocated task ID
  tasks: TaskDefinition[];
};

type TaskDefinition = {
  id: string; name: string; text: string;
  questions: { id: string; q: string; options: string[]; answer?: string }[];
  research?: string; brief?: string; approved?: string; done?: true;
  fresh?: number[];              // paragraph-highlighting metadata, not authority
};

type WorkRecord = {
  id: UUID;
  revision: number;
  authorityEpoch: number;
  title: string;
  intent?: string;               // explicit intent if supplied; no mandatory form
  created: ISODate;
  status: "open" | "paused" | "finished";
  planId?: UUID;
  profile: Profile;
  learningGoals: Goal[];
  selectedContextId: UUID;
  contexts: Record<UUID, LocalContext>;
  history: ScopedHistoryEntry[];
  cards: Record<UUID, ScopedCard>;
  evidence: Record<UUID, ScopedEvidence>;
  tracked: Record<ProjectRelativePath, SavedFileFact>;
  sessionProvenance: SessionReference[];
};

type ContextBinding =
  | { kind: "work" }
  | { kind: "plan-task"; planId: UUID; taskId: string }
  | { kind: "historical-task"; formerPlanId: UUID; taskId: string;
      planTitle: string; taskTitle: string; taskHash: string };

type LocalContext = {
  id: UUID;
  binding: ContextBinding;
  participates: boolean;         // explicit implementation participation only
  progress: "idle" | "active" | "handed-back" | "finished";
  targets: string[];             // local learning targets, not Plan task edits
  path?: ScopedJourney;
};

type Goal = {
  id: UUID; text: string; origin: "explicit" | "suggested";
  status: "active" | "finished"; evidenceIds: UUID[];
};
```

`ScopedHistoryEntry`, `ScopedCard`, `ScopedEvidence` and `ScopedJourney` reuse the
existing semantic payloads and integrity principles, with Work/context IDs in
place of the old combined subject/task key. Evidence additionally records actual
artifact authorship (`user`, `model`, `mixed`, `unknown`), assistance (`independent`,
`assisted`, `unknown`) and the genuine evidence kind/outcome. Unknown is the default,
not inferred independence. Source baselines/digests may be saved as assessment
history, but live read grants, tools, queues and authorization objects are never
serialized. Scoped payloads explicitly carry their owning `workId` and `contextId`;
validators compare these with the containing Work/context. A journey has a stable
`id`, `revision`, its existing steps/current position and actual evidence references.
Step IDs need only be unique within their path; request `stepId` below is that local
string, not a task ID or permission. Cards/history/checks refer to that path/step
and the Work's evidence IDs. Keep the existing payload bounds and authentic
answer/feedback constraints rather than inventing another assessment format.
A goal marked finished records an explicit endpoint, not a mastery claim; display
its actual evidence and unresolved gaps.

A fresh default profile is Model driving, Learning Off with the hidden approach
Explain, Hints, small-change pauses, tests when asked and run before handback.
Retain the selected hidden approach/help/pause/run choices. TDD makes the *effective*
run policy `each`; leaving TDD restores the saved run choice, not a rewritten one.
Use the current 40-character creation limit for Work titles; IDs, not titles,
anchor routing. Plan records do not carry a collaboration profile.

Validators must reject unknown fields/versions, invalid IDs, duplicate record or
history IDs, mismatched map keys, bad revisions/cursors, missing selected contexts,
and orphaned card/step/check/evidence references. Task IDs start at 1; cursor and
revision arithmetic must stay within safe integer bounds or refuse the mutation.
Every linked Plan has its used latch. A live task context must resolve through that
Work's current `planId`; historical bindings cannot participate in implementation
and must not be treated as live links. Retain `checkWork`'s exact question → real
user answer → feedback → Continue consistency checks and source/card integrity,
adapted to context scope. Plan/task/revision occurrences in saved history are
provenance, not additional live relationships: deleting the former Plan must not
invalidate correctly detached local history. Live resolution is required only for
`Work.planId` and `plan-task` context bindings, never for historical snapshots.
Global memory and native Pi conversations are not embedded in this envelope.

### 3.3 Single writer, commit ordering and recovery

Acquire a process-owned exclusive workspace lease (`writer.lock`, exclusive
creation with a random nonce) **before delivering any request or action that can
mutate managed state or execute a guarded source effect**. Do not defer this until
the first JSON save: two processes must not both edit source before either saves
history. Recheck the lease at effect admission and publication. All sessions in
that process use the same per-workspace mutation queue. A second process can
inspect saved state but cannot obtain mutable Work/tool authority while another
writer owns the workspace. Inspection needs no lease; acquiring a lease does not
initialize an absent envelope. This is a **single-writer boundary**, not
collaborative multi-process editing. Do not hold the mutation queue across
model/editor/UI waits or the execution of external effects.

For every operation:

1. Capture identity, operation and relevant revision/epoch preconditions before
   waiting. Perform required user/editor interaction outside the mutation queue.
2. Enter the queue; verify the lease nonce, active request, cancellation, canonical
   storage target and applicable saved-buffer/editor guards again.
3. Read and strictly validate the latest envelope. Check the affected Plan/Work
   revisions, semantic epochs and relationship preconditions; apply an operation
   delta, never serialize a stale whole-workspace snapshot. An unrelated Work's
   history append need not invalidate this request.
4. Build and validate the entire candidate. Increment the workspace revision and
   each changed record's revision once. Unchanged records, task hashes and sibling
   state stay value-identical. Use an exclusive temporary file beside `state.json`
   and atomic replacement: that replacement is the single commit point.
5. Return a committed result before attempting generated Markdown or presentation
   refresh. Projection failure is **committed with a warning**, not a failed append
   that is safe to retry. Do not overwrite dirty generated Markdown; leave a warning
   and regenerate later from authoritative state when safe.

Choose preconditions by operation, not one blanket workspace revision check:

- Canonical Plan writes compare the captured Plan revision; Work-originated writes
  also validate their Work epoch/context. A Plan request that waited in the queue
  takes the Plan's revision when it starts, since the requests ahead of it moved
  it; it is refused only if its own task changed while it waited. Shared append additionally checks exact
  linked IDs under section 6, since later links need not change Plan content.
- User control/metadata operations (rename, profile, selection, lifecycle or link
  edits) compare the captured affected record revisions and relationship facts.
  A stale draft refuses instead of overwriting a newer choice or snapshot.
- Request-owned history, cards, progress, paths and evidence use the captured Work
  epoch and applicable path/card/source preconditions, then apply a narrow delta
  to the latest Work. A history append does not by itself stale the request.
  History IDs must be unique; replay is not another valid append.
- Workspace revision orders publications; it is not a blanket authority token.
  Changes in an unrelated Work do not permit or require recapturing this request.

Before replacement, failure leaves the old envelope authoritative and temporary
files disposable. After replacement, the new envelope is authoritative even if
projection/notification fails. On an uncertain response, reread the authoritative
state and report uncertainty/receipt; do not replay the operation. Do not promise
power-loss durability/fsync guarantees from the existing `writeAtomic` helper.

Stop/shutdown releases the lease only after requests are cancelled and mutations
have drained; unlink only the lock carrying this process's nonce. A lock left by a
killed or crashed process is taken over by the next writer, but only when it was
written on this machine by a process that is no longer running; never by age, and
never a running or another machine's writer. Read/validate the one envelope on restart; restoration remains
inactive. Corrupt/unknown data is left intact for diagnosis, not automatically reset.
Task 2 must inject failures before/at/after publication rather than claiming the
current single-file helper already coordinates writers or multiple files.

## 4. Relationships, participation and lifecycle transitions

### Creation, linking and selection

- Creating a Plan creates no default Work. Creating linked Work creates a new Work
  UUID and atomically sets `Plan.usedAt` if absent. Creating a second linked Work
  does not convert, rename, copy or consume the Plan or the first Work.
- A new link requires an open Plan with nonempty, fully approved/done tasks. An
  all-done open Plan can support learning. A closed Plan can be inspected; reopen
  it explicitly before creating a new link. Existing links can learn while closed.
- Every Work has a general local context, including linked Work. A task context
  is created only when explicitly selected for local use, not for every available
  Plan task. Selecting one does not begin a model turn or mark participation.
- Explicit **Begin work** sets local implementation participation in the selected
  context (labelled **Begin work on this task** when task-bound).
  Explicit **Begin learning** may use the same context without participation or
  implementation rights. At most one **live** context per canonical task per Work
  prevents accidental duplicate local progress; historical contexts are separate,
  and another Work has its own context.
- Starting unlinked/general work requires explicit intent, not a mandatory task or
  code/non-code classification. An unambiguous user request in the captured context
  can be the explicit Begin/Continue; an extra button or questionnaire is not required.
  Ambiguous intent prompts a specific clarification, not an inferred edit grant.
  A Work can later link explicitly while retaining its general context. Switching
  an existing live link requires detach, then link; historical contexts do not
  silently rebind even to the same former Plan.

`usedAt` keeps the Plan shared after its first link. Existing task definitions
and the goal can be revised while the Plan is open, with affected Works disclosed;
changing a different task requires an explicit impact decision. Existing task IDs,
completed tasks, recorded answers and Work-local paths/delivery stay unchanged.
An order-only delta must permute the exact existing IDs; it preserves task objects,
acceptance hashes and started learning contexts while every linked Work sees the
new sequence. A model needs an explicit Plan-level reorder request for a shared
Plan; task discussion cannot move tasks. New drafts can be inserted before a
captured existing ID, with no renumbering. A revised definition is immediately
visible to linked Works, but it invalidates only the changed task's acceptance hash. Running or queued Work
requests bound to the old revision stop; a later revision cannot restore their
authority. Renaming a Plan is a display operation. Approval hashing keeps the
current content basis: task name, normalized paragraphs, question IDs/text/answers,
brief and optional research. Work/profile/relationship metadata, IDs, acceptance
and closure are not added to that hash. Appending must not recompute or replace
old tasks' recorded approvals. Task acceptance requires a current valid approval
and an explicit user action; it does not reopen implementation or undo earlier
delivery. A closed Plan must be reopened before further definition edits or Accept;
reopening a completed task also requires the Plan open. Approval requires a
complete brief and no unanswered questions. Only actual user actions supply
recorded answers; the model may refine open questions but cannot overwrite an
answered question/answer.

### Independent transitions

| Explicit transition | Changes | Does not imply |
| --- | --- | --- |
| Model handback / `pair_report` | Local semantic outcome and handback progress. | Canonical task acceptance, path success, Work finish or Plan close. |
| User accepts a canonical task | That task's `done` and Plan revision. | Any Work/context/path completion or Plan closure, including when all tasks are done. |
| User reopens a task | Removes that task's `done`; Plan must already be open. | Reopening Work, resuming a request or granting implementation. |
| Finish Work | This Work becomes `finished`; local delivery stays finished. | Completing canonical tasks, learning goals or siblings. Learning may still explicitly continue. |
| Finish a learning path/goal | Local endpoint with actual outcomes/gaps preserved. | Understanding without evidence, task acceptance, Work finish or Plan closure. |
| Pause Work | Blocks new implementation and teaching until explicit Resume. | Turning Learning Off, deleting evidence or changing the Plan. |
| Close/reopen Plan | Only Plan lifecycle and revision. | Changing task acceptance, Work status or learning results. Reopen never restores a stale grant. |

Implementation eligibility is: active Pair + current delivered implementation
request + Work `open` + current selected/participating context + appropriate driver
and permissions + current approved, unaccepted task if task-bound + linked Plan
open. The closed-Plan gate applies to all implementation in linked Work, including
its general context; changing panels is not a bypass. Unlinked Work has no Plan
gate. You driving authorizes guidance/checks, not model implementation writes.

Teaching/assessment eligibility is separate: Learning On + explicit appropriate
request + valid Work/context/evidence. Work `open` or `finished` can learn; paused
Work needs Resume. Former saved `closed` Work normalizes to `finished`; Plan closure
is unchanged. Canonical task acceptance and
Plan closure are **not** learning blockers. A historical detached task can support
local learning but cannot authorize canonical task edits or implementation of that
former task. General-context implementation requires its own fresh explicit request.

At explicit Work/path finish, offer the linked Plan's separate close choice if it
is open. Default/skip/cancel leaves it open; show unfinished tasks and other open
linked Work before an affirmative close. Never show “all done” as automatic closure.
Plan close is refused while linked implementation is live, queued or an effect is
still settling: explicitly stop/cancel and drain those operations first, then make
a fresh close request. This avoids pretending closure can undo an already running
external effect. Recheck this gate at commit; do not stop unrelated teaching.
Apply the same no-race rule to every authority-revoking transition: Work
pause/finish/close, profile/intent/goals or active-context changes, owner transfer,
and Plan mutations (including append) that stale captured requests. A pending
model/editor/permission wait may be cancelled and invalidated; an already executing
guarded source effect belonging to an affected Work/Plan must first stop and drain.
Refuse the transition while that effect is registered, without partially saving
the control change; unrelated Work-only changes remain eligible. Stopping is not
proof that an external effect has finished, nor a promise to undo its changes.
After draining, require a fresh control action; no automatic transition retry.

Reuse the existing permission/effect coordination mechanisms, extending them to
the workspace boundary. Effect admission must atomically validate the request and
register the executing effect under the same coordinator used by control/Plan
commits; completion removes that registration only once the effect has settled.
Serialize guarded source mutations across the workspace: if one is already
executing, another mutation admission refuses as busy rather than running in
parallel. Read-only inspection and unrelated semantic history writes need not
occupy that source-mutation slot. Do not hold the mutation queue while an external
effect runs. Thus either the
control transition commits first and admission refuses, or the effect registers
first and the transition refuses. A UI-only idle snapshot is insufficient.
Stale queued work is rejected before delivery, not silently redirected. This
cannot lock out manual user edits or arbitrary external commands; current-source/
editor checks remain necessary. Merely browsing another route is not an active-
context change and does not revoke or move the captured owner.

### Detach, delete and broken references

Detach is explicit and requires the affected Work idle, with no live/queued effects;
stop/drain first if necessary. In one commit remove `Work.planId`, convert all its
live task bindings to `historical-task` with former IDs/title/hash, and clear their
implementation participation. Keep selection, progress, paths, real evidence,
cards, history and session provenance. These snapshots are minimal historical
context, not copied editable task definitions or a new canonical Plan. A fresh
explicit request is required for any next action. Linking the same Plan again
never converts these historical contexts back into live ones: a newly selected
canonical task gets a fresh live context, while historical evidence remains
available only as history, not a current pass or grant.

Delete Plan only with **zero** live links, rechecked after confirmation and under
the writer queue. Never offer detach-and-delete as a shortcut. Delete Work only
when that Work is idle and explicitly confirmed; remove its local record/link but
not the Plan, its tasks, siblings, project source, native Pi sessions or global
memory. Deleting the last Work never clears the Plan's used latch. Neither delete
operation recursively removes a combined Plan/Work directory.

A missing live Plan/task reference is corruption, not implicit detach or authority
to recreate a Plan. Block normal mutation and show a precise diagnostic. If the
envelope is structurally readable, permit diagnostic inspection/export, not normal
execution or automatic repairs; otherwise leave raw data intact for recovery.
Historical bindings after an intentional detach are valid without the former Plan.

## 5. Delivered requests, queues and stale authority

Use explicit ephemeral bindings, separate from display routes and durable history:

```ts
type RequestBinding = {
  workspaceId: UUID; canonicalRoot: string;
  sessionId: string; generation: number; requestId: UUID;
  owner: { kind: "plan"; planId: UUID } | { kind: "work"; workId: UUID };
  contextId?: UUID;
  workEpoch?: number;
  planSnapshot?: { planId: UUID; revision: number; taskId?: string; taskHash?: string };
  operation: "plan-draft" | "plan-approve" | "append" | "implement"
    | "teach" | "assess" | "feedback" | "progress";
  pathSnapshot?: { pathId: UUID; revision: number; stepId: string };
  memorySnapshot?: MemoryConsentAndContentToken;
};
```

The runtime additionally owns delivery/tool-call IDs, allowed effects, actual read
proofs, source digests, cancellation and code-check settlement. This binding is
never persisted or reconstructed from history. UI lifecycle actions have their own
captured operation tokens; selecting a page does not mint one.

- `Work.revision` changes for every saved local mutation. `authorityEpoch` changes
  for intent/profile/goals, selection/participation, link or status changes. Ordinary
  semantic history appends do not invalidate the request that produced them.
  Paths have separate revisions. A permitted in-scope mutation may acknowledge its
  own exact commit receipt; it must not adopt unrelated newer state or broaden scope.
- Capture queue items at the explicit request, including owner/context/operation,
  semantic epochs, applicable Plan/path snapshots and immutable input. Validate
  before delivery, after each UI/editor/model wait, before each effect and at
  evidence settlement. Changed owner/link/selection/profile/generation or relevant
  snapshot means refuse/discard with an explanation and require a fresh action.
- All requests consuming or mutating canonical Plan data bind its revision. Every
  implementation request in linked Work captures its Plan, even for a general
  context, because Plan closure is an implementation gate. Append invalidates older
  Plan-bound grants, including its originator's grant after the append.
  Do not update a running implementation grant to the new revision. Keep
  saved evidence as history; revalidate any proposed current pass/path use in a
  fresh request. Unrelated Work-only requests need not capture a Plan snapshot.
- Task-bound teaching whose Plan snapshot becomes stale stops safely, but its path
  and learning availability survive; explicitly continue with current context.
  Plan closure does not finish/cancel unrelated Work-only learning.
- At most one live owning session controls mutable requests for a particular Work.
  Deliberately moving that ownership cancels/drains the previous owner's requests
  and queue before a fresh delivery; browsing alone never moves it. A request's
  replies, cards and outcomes stay with its captured Work/context even if browsing
  elsewhere. Sharing `(planId, taskId)` never substitutes another Work's evidence.
- Purpose limits remain in the permission layer and after waits. A model-driven
  teaching/assessment request is not an implementation request. No tool-name
  prefix exemption, generic “Learning On” grant or editor-free fallback is added.
- Session restore/reload restores only display provenance. Clear live requests,
  queues, read grants and provisional checks; Pair starts inactive. `/pair:start`
  activates the collaboration runtime; Begin/Continue supplies the new request.

## 6. One append protocol for every entry point

Plan actions, explicit Work-chat additions and `pair_add_tasks` use the same
coordinator for both drivers. Until this coordinator exists, multi-linked append
must remain unavailable; hiding only a button is not protection.

1. Require a genuine explicit addition request for this Plan. Freeze a complete
   batch of names/text/briefs and optional research; validate it as a whole and bind
   its digest, owner, Plan revision and **sorted exact linked Work ID set**. Count
   finished linked Work too. IDs are allocated only on successful commit.
2. Present the frozen additions and effects. With zero/one link, an inline shared-
   visibility explanation suffices. With more than one link, require one explicit
   shared-impact confirmation for the batch, defaulting to Cancel. This is not a
   second task-approval cycle: the addition request approves the complete additions.
3. If the Plan is closed, disclose that adding reopens **that Plan only** before
   commitment. Shared confirmation includes this effect; otherwise use an explicit
   add/reopen action or request. No undisclosed reopen through the lower-level tool.
4. After confirmation/saved-buffer waits, apply section 3's commit procedure and
   recheck owner, operation, cancellation, Plan revision, frozen digest and exact
   relationship set, plus section 4's executing-effect gate. Equal count with
   different Work IDs is a material change. Any change or conflicting effect
   refuses the old attempt; do not refresh the dialog or automatically retry
   through another tool. A fresh explicit request can create a new attempt.
5. Append complete, immediately approved tasks at monotonically allocated IDs;
   preserve every existing task/answer/research/brief/hash/done value and Plan goal.
   Reopen only the Plan if disclosed. No Work record, selected context,
   participation, progress, path, evidence or status changes; nothing is queued and
   no implementation grant expands. Older Plan-bound grants become stale under
   section 5, rather than acquiring the additions. Derived availability and totals
   reflect the new canonical tasks.
6. End the append grant; return a committed receipt or clear refusal. A final
   result/handback is not further mutation authority. Cancel/deny publishes no
   additions; post-commit presentation failure is a warning, never a replay signal.

## 7. Integrated setup, learning and evidence

Task 4 owns setup/profile/goals; Task 5 adapts the **existing** journey mechanisms
to live Work and both drivers. Guided walkthrough uses explanation cards, code
examples and source highlights without knowledge probes, quizzes or required
exercises. Guided practice adds small checked steps, genuine predictions,
application, diagnosis, feedback and repair of missing foundations. A reading-only
walkthrough may have no evidence ids; assessed paths still need genuine saved
user reasoning. Focused Approach options preview their help sentence without
changing the saved selection. Understanding checks are not implementation tests;
either approach preserves the testing and editor policies.

Setup is a local draft: title, optional Plan, explicit intent, profile and a small
editable set of observable suggested goals. Use the explicit intent and already
available Plan/context to suggest capabilities; label inference as suggested.
Creation performs no hidden model request. More tailored model suggestions occur
only after an explicit Begin/request, not by silently sending the setup draft.
Editing a suggestion makes its origin explicit. Keep overall goals stable and
derive a few task targets; inferred prerequisites must stay relevant, not expand
into an unrelated curriculum. No Starting point, self-rating, repeated onboarding
questionnaire or separate goal approval workflow.

Show current-Work options and **Defaults for new work** as explicit separate
scopes. Defaults never rewrite saved Work. Hide irrelevant code controls rather
than inventing a required activity classification; the request can evolve between
conceptual, practice and implementation without converting the Work. If the actual
intent is unclear, ask only the needed work decision. A profile/goal change cancels
obsolete grants, not evidence. Off preserves paths/answers; On requires fresh
current-state validation, not restoration of earlier rights.

Reuse saved task research/briefs and relevant local evidence. Retain authentic
ungraded probes, stable shuffled options, hidden keys before submission, one real
attempt with feedback, and separate explicit Continue. Incorrect feedback leads
to repair, not a mastery claim or silent retry. Checked paths cannot advance merely
because reading was marked done; explanations may precede a question/application
checkpoint. Explain-mode reading is not checked understanding. Switching to Explain
must not auto-complete or rewrite an unfinished checked path; optional practice can
resume explicitly. Preserve visited steps and real outcomes instead of resetting
answers to manufacture another first attempt.

With You driving, assess actual user changes without granting model writes. With
Model driving, predictions/review/application supply user evidence separately from
model implementation. An artifact can pass tests while containing only model code;
that is delivery evidence, not learner implementation. Mixed work requires an actual
identified learner contribution before making any learner-code claim, with assistance
shown. A genuine user explanation of model code is reasoning evidence, not authorship.
Unknown provenance never becomes independent achievement. Conceptual work creates
no fake source cards, code checks or canonical task completion.

For code assessment, bind exact Work/context/path/step, guidance revision, canonical
project-relative files, current saved source and editor state. Passing is provisional
until the owning request settles with the same valid source/guidance/owner. Only then
publish a pass; Next remains a separate action. Source edits or stale/dismissed guidance
require a new check. A configured but missing/disconnected editor is a block, not a
reason to skip saved-buffer safety. With no editor expected, source checks use the
existing saved-file boundary. Pure conceptual work needs no editor or fabricated file.

Global memory remains under [its existing consent/privacy contract](learning-memory.md),
not in the workspace envelope. Default Off; Learning On does not enable it. Broaden
eligible teaching requests to both drivers only with genuine local learner evidence.
Never propose model delivery or a provisional/cancelled code result as learner success.
Preserve explicit full review (Reject first), actual evidence kind/outcome, assistance
initially unknown, and separate Save. Recall is once per request, exact normalized
**concept AND context**, at most six dated observations; no broad fallback/eager
injection. Historical success is a hypothesis for current probes, not mastery.
Keep the existing 1,000-observation / 1 MiB bounds and no-code/transcript/permission
boundary. Changes to consent/location/content invalidate consumed snapshots and
pending proposals; reviewed save cannot refresh an older request's recall authority.
Reusable material remains distinct from personal evidence; local deletion never
forgets the independent global record or native Pi history.

## 8. Navigation and code-free sketches

Use the existing Sheet, semantic painter, wrapping, keyboard/mouse and session
infrastructure. Do not replace the frontend or make display routes permissions.
Routes identify `Plan(planId)` or `Work(workId, contextId?, panel)`; task routes need
their Plan or Work owner, never just `task:<number>`. Learning is a panel within Work,
not an exclusive Learn collection. Stable IDs anchor rows/focus through rename,
filter and refresh. Missing/filtered selections fall back to a visible row/detail
without starting anything or moving the conversation owner.

```text
Work                 [All | Learning on | Learning off]
Shimmer study                 Learning
  Plan: Shimmer plugin
Delay review                  Learning paused
  Plan: Shimmer plugin
Sound-design discussion
  No plan

Work: Sound-design discussion
Plan: No plan
Driving: Model     Learning: On
Guided practice
Goals: Predict feedback behaviour [Edit]
[Begin learning] [Options] [History]
```

Both On approaches show the same **Learning** badge. Off + a saved path shows
**Learning paused**; ordinary Off is unbadged. Learning-off filter includes paused
learning; Work paused status is separate. A saved path does not move/rename an item.
Plans list canonical task/accepted totals and derived linked-Work counts. Plan
detail offers existing linked Work and **Start another work**; one linked Work is
the simple default, with no mandatory grouping/role configuration. Relationship
text is `Plan: <title>` or `No plan`, never `plan · kind`.

For a small terminal, stack controls/sections rather than require side-by-side panes:

```text
Work: Shimmer study
Plan: Shimmer plugin
Task: Delay line       [Choose task]
Learning               [Options]
[Conversation] [Learning] [Cards]
Prediction: When does an impulse return?
[Answer]                  (one attempt)
... feedback ...
[Continue]                (explicit)
```

Selection/creation → **Begin** → teaching/implementation/assessment → handback or
feedback → **Next/Continue**. Scroll/Tab/mouse/Enter may navigate or expand content;
they must not accidentally activate Begin. Keep actions distinguishable, wrapping
within widths 38/42/64/80/130 and short heights, with reachable footer/back controls.
No-code work omits source/check controls unless the actual request needs them.
Research and Implementation brief remain separate expandable Plan/task sections.
Browsing Plan or sibling Work while a request runs must preserve the captured reply
home; deliberately switching the working owner requires the session/stop boundary.

## 9. Counterexample review

| Trace | Surviving data / visible result | Rejected action | Explicit next action |
| --- | --- | --- | --- |
| A and B link the same Plan/task; A submits a correct answer or passes source. | One canonical task; A's answer/path/cards/pass stay in A. B keeps its own state. | B cannot use A's check, reasoning, read proof or tool grant. | Begin/answer/check in B against B's current context. |
| An implementation request waits in A; its link, selection, profile or captured Plan revision changes. | Saved history and new relationship survive; stale queue item is identified. | No delivery/write using the old token; reopening/reselecting is not a retry grant. | Send a fresh explicit request after inspecting current state. |
| A profile/active-context/status change competes with a guarded source effect. | If the effect registered first, the control change saves nothing; if the control committed first, the old request cannot start the effect. Existing source/history remain truthful. | No revocation halfway through a running effect, fake rollback, stale effect admission or automatic retry. | Stop and drain an executing effect, inspect its outcome, then make a fresh control action; otherwise send a fresh eligible request. |
| Append is awaiting shared confirmation; another append or equal-count link replacement commits. | The independently committed state survives; the frozen old payload/impact is no longer valid. | Old confirmation cannot append, refresh itself or expand an implementation grant. | Inspect current Plan/links and explicitly request a new batch. |
| A detaches; Plan deletion is attempted while B remains linked, then B detaches. | A/B retain scoped history, minimal historical task bindings and genuine evidence. First deletion is blocked; after explicit second detach Plan can be deleted. | No detach-and-delete, lost local data, canonical writes from historical references or recursive sibling deletion. | Explicitly detach each Work; separately confirm deletion. Fresh local learning may begin afterward. |
| User accepts a task while A's path is unfinished. | Canonical acceptance changes; A's path/incorrect answers/gaps and B's progress stay intact. | Acceptance cannot finish learning or close the Plan. A stale captured Plan-bound assessment cannot settle a new pass. | Explicitly continue learning with current evidence; no delivery reopen needed. |
| Work/path finishes; close offer is skipped, then Plan is explicitly closed when implementation is drained. | Skip leaves open; affirmative close changes only Plan state. Paths/history remain available. | No automatic close, sibling finish, queued implementation replay or further linked implementation while closed. | Explicit Plan reopen + fresh implementation request; learning only needs its own eligible Begin/Continue. |
| Session restores conversation/path/pass history after reload. | Display context, real historical evidence and provenance can be read. | No live request, queue, read proof, tool authority or provisional pass resumes. | Activate Pair, then explicitly Begin/Continue and revalidate current state/source. |
| Model implements passing code, then teaching asks what it does. | Delivery result and genuine user response are separately labelled. | Model code alone cannot become learner authorship, understanding or a memory observation of independent implementation. | Ask a genuine reasoning/application task or assess an actual learner contribution. |
| Envelope replacement succeeds; Markdown refresh or notification fails. | Canonical additions and approvals are committed; projection warning is visible. | Reporting an uncommitted failure or silently replaying the batch. | Inspect authoritative result; regenerate presentation safely, not append again. |

## 10. Downstream acceptance matrix

This is the design's required proof matrix, **not itself a record of passed
checks**. Data/UI observations and authority assertions are distinct. The current
[acceptance ledger](acceptance.md) records actual automated and separately
observed live evidence, including unavailable checks and blockers.

| Check | Decisions | Expected data / UI outcome | Authority assertion | Proving task(s) |
| --- | --- | --- | --- | --- |
| C01 Fresh identity | D01, D03 | Plan alone, two linked Work records and standalone Work; independent titles/profiles/contexts. One canonical task collection. | Same task ID in siblings transfers no authority/evidence; invalid cross-references refused. | 2, 3 |
| C02 Atomic publication | D05 | Inject failure before/at/after replacement on create/link/detach/append; old or complete new envelope, no half-link/index. Projection warning after commit. History-only updates do not stale a valid owning request. | Lease precedes source effects, not just JSON saves; record/epoch preconditions prevent stale overwrite without unrelated-work conflicts. Corrupt/unknown/symlink targets fail closed; no auto reset/lock theft. | 2, 3 |
| C03 Used Plan | D02 | First link keeps the Plan shared after detaches/deletes; existing IDs, answers, completed tasks, approvals and Work history survive a bounded revision or pure sequence move. | Open shared edits disclose affected Works; cross-task edits need a decision; exact-ID order changes require a Plan-level request; stale Work requests stop, and only changed accepted definitions need Accept again. Additions use their separate guarded flow with optional placement. | 2, 3 |
| C04 Passive restore/start | D04, D14 | Setup/selection/view/reload preserves display/history; no generated turn. | Empty live registry/queue/read grants after restore; activation still needs explicit Begin. | 3, 4, 6 |
| C05 Participation | D03, D06 | Selecting task/learning does not assign implementation; append creates availability only. | Begin binds one Work/context/operation; no automatic pickup/queue/scope expansion. | 3, 7 |
| C06 Stale delivery/waits | D05, D06 | Hold delivery/editor/dialog while owner/link/profile/selection/Plan changes; useful saved state remains. Race control transitions against effect admission in both orders, and two sibling source-mutation admissions. | Refuse old grants before effects and settlement; executing effects block revocation until drained, with no partial control save. No rebase or sibling write; reopen cannot revive. | 3, 4, 5, 7 |
| C07 Independent endpoints | D07 | Handback, acceptance, local finish, incorrect-feedback Continue and path finish tested independently. All-done Plan stays open. | Model report/test/answer cannot accept tasks or fabricate learning. | 3, 5 |
| C08 Closure | D07, D08 | Plan close discloses every linked Work and its status; Work finish optionally closes Plan and individually selected active/paused siblings, without completing canonical tasks or touching others. Skip/cancel leaves other records unchanged. | Closed Plan permits fresh eligible linked implementation; stale requests stop on Plan revision and executing source effects drain before closure. Reopen changes only Plan guidance; deletion names every linked blocker. | 3 |
| C09 Detach/delete | D01, D03, D08 | Delete blocked with two links, then one; explicit detaches retain historical bindings/evidence, including after Plan deletion. Relinking the same Plan creates fresh live contexts without replacing history. Work deletion leaves Plan/siblings/source/native/global data. | Recheck link set/idle after waits; historical/broken references grant nothing; no cascade or historical-pass promotion. | 2, 3 |
| C10 Setup/profile | D09 | Both drivers × Off/Explain/Checked; no-plan/non-code, edited suggestions, cancel, hidden help/pause/run and TDD restoration. Current/default scope is explicit. | No hidden model call/classification/goal approval; profile change stales grants; no memory opt-in. | 4 |
| C11 Journey integration | D03, D10 | Existing path/probe/question/feedback reused for both drivers; authentic one attempt, stable shuffle, explicit Continue, repair and pause/resume. | Hidden keys, no fabricated retry/mastery, no unchecked checked advancement or model-authorship substitution. | 5 |
| C12 Source settlement | D06, D11 | Hold check across source/guidance/link/profile/owner change, dismissal, stop and editor disconnect; no stale pass. Pure conceptual path needs no source. | Only owning request settlement can publish a source-bound pass; Next separate; no editor-free fallback when expected. | 5 |
| C13 Memory | D10, D12 | Default Off, reviewed eligible evidence, Reject first, assistance unknown; exact concept+context recall ≤6, once/request, bounded store. | Both-driver teaching never promotes model code; consent/content/location invalidation and mid-request enablement refusal; local delete keeps global data. | 5 |
| C14 Lists/routes | D14 | Canonical totals/link counts; both Learning badges, paused under Off, readable Plan link, Start another work. Stable focus after rename/filter/refresh/delete. | Browsing/late replies cannot change owner or start work; routes include owning IDs. | 6 |
| C15 Append surface parity | D02, D13 | Plan action, Work chat and tool; both drivers; zero/one/many links; one unaccepted draft batch at the end or before an existing task ID; closed-Plan reopen disclosed. Finished siblings unchanged. | One Cancel-first impact confirmation for any linked or closed Plan; freeze placement, digest and exact link set, preserve old hashes/done/goal, end addition grant. Each draft needs separate Accept. | 7 |
| C16 Append races/refusal | D05, D06, D13 | Hold confirmation/editor wait; append, detach, equal-count replacement, dirty/disconnect/cancel/deny; malformed batch and projection failure. Compete with an executing source effect. | Stale/denied/conflicting batch saves nothing, no fallback retry; committed warning is not replayable failure. | 2, 3, 7 |
| C17 Real interaction | D04, D09, D14 | Actual Pi keyboard/mouse, small/large terminal, conceptual and code paths, saved/dirty configured-editor flows; no unreachable actions. | UI and underlying tools enforce the same operation/owner gates; no view-only protection. | 8, using 3–7 |
| C18 Evidence ledger | All | Trace every row to actual revision/dirty changes, Node/Pi/model/editor/terminal metadata, expected/observed outcome and artifact. Docs describe implemented behaviour. | No automated/headless result presented as live/model acceptance; no unrun minimum-version claim or dev/global reset. | 8 |

### Historical implementation handoff and seams

- **Task 2:** strict fresh envelope/record APIs, relationships, permanent used latch,
  scoped evidence validation, revisions/lease/publication, derived projections and
  failure injection. Do not expose shared writes before their guards exist.
- **Task 3:** use that storage API for eligibility, explicit Begin, owner/queue and
  lifecycle gates, detach/delete and inactive restoration. Do not independently
  choose another closed-Plan/deletion policy.
- **Task 4:** unified setup/profile/goals and explicit current/default scopes; no
  hidden model turn or destructive preference reset.
- **Task 5:** adapt the existing journey engine, evidence and reviewed memory to
  both drivers/Work; keep delivery, learner authorship and assessment distinct.
- **Task 6:** derive collections/details/learning panels and stable owner-aware
  routes from the same records, not a competing Learn kind or mutable index.
- **Task 7:** one frozen-batch append coordinator across all surfaces; exact links,
  post-wait checks, truthful commit receipt and no new implementation authority.
- **Task 8:** trace C01–C18, focused automated checks and separately observed live
  journeys; update user documentation only to match what actually exists.

At the Task 1 design baseline, these source anchors explained why the proposal
required implementation rather than relabeling (they are not current-code claims):
the now-removed combined-record store joined attached identity and storage;
`src/core/atomic.ts` replaces one file, not a transaction/coordination system;
`src/core/plan.ts` owns approval hashing and currently auto-closes all-done Plans;
`src/core/work.ts` cross-validates evidence; `src/run.ts`, `src/shell.ts` and
`src/tools.ts` currently capture combined subjects and user-only teaching gates.
`src/permissions/authority.ts` separates implementation/guide/feedback tools.
`src/view/view.ts` starts unstarted tasks on opening them; `src/view/state.ts`,
`src/view/routing.ts`, `src/view/library.ts`, `src/view/profile.ts` and
`src/view/options.ts` encode the old kind/driver/navigation assumptions.
`src/core/lesson.ts`, `src/core/lesson-code.ts`, `src/core/lesson-memory.ts` and
`src/lesson-memory.ts` supply reusable step, settlement and consent mechanisms.
`src/index.ts` already separates inactive restore from activation. These findings
are design inputs, not permission to bypass existing safety while replacing them.

Relevant fixtures are in `test/workspace-store.test.ts`, `test/plan.test.ts`,
`test/item-delete.test.ts`, `test/lifecycle.test.ts`, `test/routing.test.ts`,
`test/conversation-restore.test.ts`, `test/work-setup.test.ts`,
`test/work-navigation.test.ts`, `test/library-navigation.test.ts`,
`test/lesson-path-lifecycle.test.ts`, `test/lesson-grade-lifecycle.test.ts`,
`test/lesson-code-lifecycle.test.ts`, `test/lesson-memory-lifecycle.test.ts`,
`test/memory-recall-lifecycle.test.ts`, `test/append-tasks.test.ts` and
`test/task-drafting.test.ts`. Old behaviour is not a compatibility gate. Retain
required new-behaviour safety assertions and distinguish tests from live acceptance.

## 11. Design validation boundary

Task 1 validation is document consistency: the ownership/transition rules above,
section 9's rejected-action traces, and C01–C18's expected outcomes, authority checks
and downstream owners. No runtime implementation, migration, live walkthrough or
minimum-Node verification was performed for this design task. The earlier 588-test
pass on Node v26.5.1 concerned the separate section-label change; it is not acceptance
of this contract. Later tasks must record their actual checks and any blockers.

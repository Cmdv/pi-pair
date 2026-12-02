# Linked Work runtime (Task 3)

The live UI and workflow tools now use the fresh v1 workspace. There is no old
record loader or migration. See [storage](workspace-storage.md) and the reviewed
[contract](work-and-learning-contract.md). Task 4 adds the unified
[Work setup and profile settings](work-setup.md). Task 5 connects
[teaching, practice and reviewed memory](work-learning.md) to the same Work.
Task 6 adds independent [collections and identity-scoped navigation](work-navigation.md).
Task 7 adds [guarded shared Plan additions](shared-append.md) without widening Work scope.
This is not a live-editor acceptance record.

## Identity and explicit actions

A Plan keeps its UUID and canonical tasks. Starting linked Work creates a
**different Work UUID**, including when another Work already uses that Plan.
Profiles, selection, participation, dialogue, cards, local progress and evidence
belong to the Work and its context. Canonical task acceptance is shared; local
learner results and source-read proof are not.

Without a Plan, accepting a learning route saves a lightweight `Work.outline`
and `work-task` contexts. These reuse the same participation, paths, cards,
checks, evidence, editor and memory infrastructure as `plan-task` contexts.
The outline is not a canonical Plan or an implementation grant. Its task IDs
are Work-local; accepted definitions and existing progress cannot be replaced
by another route proposal. A Work with this task source cannot also link a Plan.

Creating a Plan creates no Work; it opens the Plan and sends its outline request,
since the form already says what to work on. Creating Work, opening a task,
browsing a Plan or restoring history sends no model turn. A new explicit prompt or Begin task
captures fresh eligibility. An open used Plan can revise existing task definitions;
the new revision is immediately shared, and older bound Work requests fail their
next guard rather than acquiring authority from the update. Adding tasks uses a separate frozen-batch
coordinator across Plan actions, explicit Work requests and the underlying tool.
It never refreshes an older implementation grant.

`src/core/work/presentation.ts` projects only one owned context into the existing
pure card/journey algorithms. These values are never persisted as whole Work
snapshots. Updates become narrow owned deltas over the latest envelope. Task
identity stays scoped to its owning Work and task source.

## Live ownership and effects

`src/core/work/lifecycle.ts` provides the common eligibility/binding policy used
by request admission, queued delivery, workflow writes and Work action controls.
`src/app/workspace-runtime.ts` captures canonical root, workspace/session/generation/request,
explicit Plan or Work owner, Work epoch/context, relevant Plan revision/task
hash or Work-local task fingerprint, path revision/step and guidance fingerprints. Queues retain this captured
request; delivery never upgrades it to a newer Plan or profile. Only an exact
own path/card commit receipt can acknowledge that local token.

Sessions are independent: multiple instances can work on different Works, or
capture requests against the same Work. There is no exclusive Work ownership or
transfer step. Each result stays bound to its captured owner/context; conflicting
record changes fail fresh guards. Stopping/restoring clears only that session's
requests, queues and read/write proof. Saved session identifiers and dialogue are
provenance, not a way to recover authority. Restoration leaves Pair stopped until
explicitly activated again.

Source writes and shell execution register one **session-local** source-effect
slot on the session's queue, shared with its own control commits. Execution
happens **outside** the queue. Pi normally runs a model message's tool calls
together; Pair's Bash, edit and write run one at a time instead, including calls
made from another tool, so a sibling call waits its turn rather than finding the
slot busy. Abort is not drainage: the registration remains
until execution settles. Affected Plan/epoch/path/guidance changes in that session
refuse while it executes; stop/drain and make a fresh action. Unrelated changes
and compatible history can continue. Native Chat uses the same local slot without
gaining a Work owner. Unsupported extension effects are refused while Pair is
active; stopped Pair retains ordinary Pi behavior.

No cross-instance source lock or cancellation is provided. Users coordinate
concurrent edits and commands, as with ordinary Pi instances. Another instance
can finish/change Work or a Plan without stopping commands already running here;
subsequent guarded actions/saves reject stale authority. Finishing a Work or closing
a Plan is not a cross-instance kill switch.

Existing permission, source-read/version, target-path and editor-buffer checks
remain required. After waits, captured identity and eligibility are rechecked.
Native edit/write tools still require implementation authority, including when
the saved driver is Model. Permission-checked research commands can use the same
effect slot during planning or guidance without granting native source edits;
saved-snapshot lesson checks remain shell-free. Provisional assessment results
settle only into the owning context; saved source/connection guards run again
immediately before publication. A cancelled or stale result cannot become a passing result or Next.

## What the model is told

Pair's standing rules (`RULES` in `src/app/requests/prompt.ts`) are one section of Pi's
system prompt, the same text for every request, so the provider caches it once
per session. Each request's own data — its job, the Work's profile, testing
policy, Plan goal and task, lesson position — is a **brief** (`brief()`): a
hidden custom message Pi saves right after the request's message when the
request starts. It is written once and stays in context on later model calls of
the same request, rather than appending another copy; tool results confirm what
the model saved instead. Only the latest brief is in force.

**Ask when unsure is always on**, not a profile option. Inspect available context
for facts first. If requirements, scope or a consequential choice remain unclear,
ask with `pair_ask` and wait before dependent work; do not silently guess or treat
silence, skip or cancel as agreement. Do not re-ask settled decisions, ask what
reading the code can answer, or seek confirmation for routine implementation
choices within the agreed scope. Tool/diff permissions remain the permission
system's job, not another question. Technical uncertainty the model can resolve
within scope calls for investigation and continued work, not a handback. Asking a
question or waiting for its answer is not a blocked report. A `blocked`
`pair_report` is for a concrete obstacle that prevents further safe progress and
cannot be resolved within the request's authority; it should say what is needed
next. An unfinished task or interim pause alone is not a blocker.

The same short decision rule appears in every fresh brief (including lean code
checks), the standing rules and the question tool's description. It is refreshed
per request, not appended after each tool call. If the request cannot use
`pair_ask`, state the blocked decision and wait without widening its tools or
authority. This keeps the rule recent during long conversations and compaction;
recognising an ambiguous decision still depends on the model's judgement.

Pair keeps every conversation on file: Work and Learning conversations per task
in the Work, and Plan discussion (whole Plan and per task) beside the Plan in
`talk`, so talking never changes a Plan's revision. A new Pi session therefore
picks up where the last one left off. The first time a session talks about a
conversation (a Work's mode and task, or a Plan's or task's discussion), its brief
carries only the latest few messages, numbered, and says how many older ones are
on file (`recent()` in `src/core/saved.ts`; `heard()` in `src/shell.ts` decides
"first time"). Afterwards the session already holds the conversation. Work briefs
also list the task's cards by id. The model reads the rest only when it needs it,
with the read-only `pair_read` tool: older messages (paged, also another task's
or the other mode's), a whole lesson step (cards, question with the user's
answer, code card with its answer key and checks, and what was said on its cards),
or a whole card with its pinned code and last revision. Results are capped.
If Pi compacts the brief away mid-request, the same text goes back after the
request's message or the compaction summary for the rest of that request.
Check my changes is the exception: one call that sees only its own lean brief and
keeps its usual tools except context tools (`compress`, `acp_status`): its few
messages have nothing to fold. They stay available in every other request. A request that writes a lesson step brings the files it
builds on in its brief (read by Pair and counted as read in that request), and
ends once the step's question, code card or reading cards are saved.

Tool lists still change with each request's purpose. Pi records those changes
in the session as additions and removals, so they don't invalidate the cached
prefix on providers that support it (OpenAI Codex/Responses, Anthropic).

## Independent lifecycles

- A completed model report is a handback, **not task acceptance**.
- **Accept** records approval of a Plan task's definition. Plan tasks are drafting,
  ready or accepted, and Plan progress counts accepted definitions only.
- **Complete task** and **Reopen task** change only the current Work's
  `completedTasks`, for linked and standalone Work alike. They never revise the
  Plan, change another Work or cancel its requests. Own stale bindings stay stale;
  reopening never revives them. A finished Plan does not block Reopen task.
  Neither action finishes Work, advances a path, fabricates evidence or closes a Plan.
- Revised Plan definitions keep each Work's completion unchanged. Incomplete tasks
  see the new definition and need Accept again. Saved Plan task done flags are
  dropped on load without copying them into any Work.
- Finishing Work is local. Learning can continue in open or finished Work when
  enabled, for either driver, after task acceptance and while the Plan is closed.
  Finished delivery needs reopen before implementation. Saved paused Works load as
  open without restoring requests. Leave Work returns Home and keeps saved state.
- Finishing a Work first changes only that Work. Its separate close offer shows
  every linked Work's current status and permits an explicit, reviewed choice to
  close Plan guidance and any selected unfinished linked Works. Skipping/cancelling
  changes none of the others; unselected siblings and canonical tasks stay as they
  were. Selected Work revisions, the Plan revision and link impact are rechecked
  atomically before closure.
- Closing Plan guidance warns about linked Works but does not block otherwise
  eligible existing Work from continuing. The Plan revision stops old requests;
  fresh requests are required. Reopening changes only Plan guidance and never
  revives queued, cancelled or stale requests or starts implementation.
- Plan deletion refuses **every** remaining link, including finished Work, and
  names the linked Works. Delete those Works separately first; there is no Detach.
- Deleting Work removes all its Pair-owned conversations, task progress, paths,
  cards, evidence, review snapshots and session pointer. Source, native Pi
  conversations, global memory, the Plan and other Works remain intact.
- Follow-ups use the native prompt, not generic Continue/More actions. A blocked
  report adds an inline chat warning until the next native prompt. Clearing the
  warning never rewrites the report or claims its obstacle was resolved.

## Validation and remaining boundaries

Deterministic real-Pi fixtures hold model responses and editor checks across
close/reopen, Work deletion, acceptance and cancellation. Focused tests cover
passive starts, sibling isolation, stale queued/waited writes, stopped restore,
local source-effect draining, independent instances, separate closure choices, all-links
Plan deletion, paused-to-open loading and provisional assessment settlement.
Storage tests also cover simultaneous processes, stale-record conflicts,
corruption, maintenance lease/transaction faults and guards.

These automated fixtures are not a manual Pi/editor walkthrough. The current
[acceptance ledger](acceptance.md) records fresh full-suite runtime versions and
separately pending live checks. Task 5's focused learning validation and broader
failure classification are recorded in [Work learning](work-learning.md).
[Task 6 navigation](work-navigation.md) records the focused collection, routing and
layout checks. [Task 7 shared append](shared-append.md) records its focused route,
publication and scope checks. Task 8's ledger maps complete journeys to actual
automated results without promoting fixtures to live acceptance.
Scoped card dismissal currently refuses rather than orphaning saved
learning evidence; marking a card done remains available.

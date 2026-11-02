# Linked Work runtime (Task 3)

The live UI and workflow tools now use the fresh v1 workspace. There is no old
record loader or migration. See [storage](workspace-storage.md) and the reviewed
[contract](work-and-learning-contract.md). Task 4 adds the unified
[Work setup and profile options](work-setup.md). Task 5 connects
[teaching, practice and reviewed memory](work-learning.md) to the same Work.
Task 6 adds independent [collections and identity-scoped navigation](work-navigation.md).
Task 7 adds [guarded shared Plan additions](shared-append.md) without widening Work scope.
This is not a live-editor acceptance record.

## Identity and explicit actions

A Plan keeps its UUID and canonical tasks. Starting linked Work creates a
**different Work UUID**, including when another Work already uses that Plan.
Profiles, selection, participation, dialogue, notes, local progress and evidence
belong to the Work and its context. Canonical task acceptance is shared; local
learner results and source-read proof are not.

Creating a Plan creates no Work. Creating Work, opening a task, browsing a Plan
or restoring history sends no model turn. A new explicit prompt/start/continue
captures fresh eligibility. Used Plan definitions are read-only even though the
record remains a Plan. The narrow shared-append exception uses one frozen-batch
coordinator across Plan actions, explicit Work requests and the underlying tool.
It never refreshes an older implementation grant.

`src/core/runtime-store.ts` projects only one owned context into the existing
pure note/journey algorithms. These values are never persisted as whole Work
snapshots. Updates become narrow owned deltas over the latest envelope. A
historical task context cannot alias a newly linked task with the same number.

## Live ownership and effects

`src/core/lifecycle.ts` provides the common eligibility/binding policy used by
request admission, queued delivery, workflow writes and Work action controls.
`src/runtime.ts` captures canonical root, workspace/session/generation/request,
explicit Plan or Work owner, Work epoch/context, relevant Plan revision/task
hash, path revision/step and guidance fingerprints. Queues retain this captured
request; delivery never upgrades it to a newer Plan or profile. Only an exact
own path/note commit receipt can acknowledge that local token.

There is one live mutable owner per Work. Another session is refused; explicit
transfer cancels the former owner's requests and refuses an executing effect.
Stopping/restoring clears live requests, queues and read/write proof. Saved
session identifiers and dialogue are provenance, not a way to recover authority.
Restoration leaves Pair stopped until explicitly activated again.

Source writes and shell execution register one workspace-wide source-effect
slot atomically on the same writer lease queue as control commits. Execution
happens **outside** the queue. Abort is not drainage: the registration remains
until the actual execution promise settles. Affected Plan/epoch/path/guidance
changes refuse while it executes, with no saved control change; stop/drain and
make a fresh action. Unrelated sibling changes and compatible history can
continue. Active native Chat effects use the same slot without gaining a Work
owner. Unsupported extension effects are refused while Pair is active; stopped
Pair retains ordinary Pi behavior.

Existing permission, source-read/version, target-path and editor-buffer checks
remain required. After waits, captured identity and eligibility are rechecked.
Teaching and assessment cannot acquire implementation effects, including when
the saved driver is Model. Provisional assessment results settle only into the
owning context; saved source/connection guards run again immediately before
publication. A cancelled or stale result cannot become a passing result or Next.

## Independent lifecycles

- A completed model report is a handback, **not task acceptance**.
- Explicit task acceptance changes the canonical task only. It does not finish
  either Work, advance a path, fabricate evidence or close the Plan.
- Finishing/closing/pausing Work is local. Learning can continue in open or
  finished Work when enabled, for either driver, after canonical task acceptance
  and while the Plan is closed. Paused/closed Work needs explicit resume/reopen.
- A finished Work or path offers a separate close-Plan choice, with **Keep Plan
  open first**, unfinished tasks and open siblings disclosed. Skip/Escape does
  not close it; accepting does not close or delete siblings. Linked impact and
  Plan revision are rechecked after confirmation.
- A closed Plan needs explicit reopening before further linked implementation.
  Reopening never revives a queued, cancelled or stale request. Learning and
  historical inspection do not reopen delivery.
- Plan deletion refuses **every** remaining link, including closed Work. Each
  Work must first be explicitly detached. Detach preserves owned history/path/
  notes/evidence with historical title/hash bindings and clears live task
  participation. Historical learning remains local after Plan deletion.
- Deleting Work removes only that Work. Source, native Pi conversations, global
  memory, the Plan and siblings retain their separate deletion boundaries.

## Validation and remaining boundaries

Deterministic real-Pi fixtures hold model responses and editor checks across
close/reopen, detach/relink, acceptance and cancellation. Focused tests cover
passive starts, sibling isolation, stale queued/waited writes, stopped restore,
source-effect draining/ownership transfer, separate closure choices, all-links
Plan deletion, historical continuation and provisional assessment settlement.
Storage tests also cover corruption, lease/atomic-publication faults and guards.

These automated fixtures are not a manual Pi/editor walkthrough. The current
[acceptance ledger](acceptance.md) records fresh full-suite runtime versions and
separately pending live checks. Task 5's focused learning validation and broader
failure classification are recorded in [Work learning](work-learning.md).
[Task 6 navigation](work-navigation.md) records the focused collection, routing and
layout checks. [Task 7 shared append](shared-append.md) records its focused route,
publication and scope checks. Task 8's ledger maps complete journeys to actual
automated results without promoting fixtures to live acceptance.
Scoped note dismissal currently refuses rather than orphaning saved
learning evidence; marking a note done remains available.

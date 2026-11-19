# Guarded Plan draft additions

Used Plans can revise existing task definitions through Plan drafting, subject to
shared impact, acceptance and stale-request guards. On unused or used Plans,
adding tasks is a separate guarded operation that saves **unaccepted drafts**.
Questions, text and briefs can be prepared with the batch or refined afterward;
the user later **Accepts** each complete task. It uses the current v1 workspace,
not the old combined Plan/Work store or a title/prefix-based identity.

## Entry points and approval

All three entry points reach `src/app/plans/append.ts:appendBatch` through `pair_add_tasks`:

- **Plan → Add task**, including a browsed used or closed Plan. The action captures
  the target Plan revision, actual session owner and chosen position (at end or
  before an existing task ID) before the preparation prompt.
- An **explicit Work-conversation addition request**, under either driver. Native
  admission deliberately recognizes narrow imperative forms such as “Add new
  tasks” or “Please append two tasks”; quotation, hypothetical discussion, ordinary
  implementation and the separate Chat page do not confer append authority.
- The **underlying tool**, only in an already captured explicit append operation.
  Calling the tool from an ordinary request is not permission to append.

Ordinary Plan-writing requests cannot acquire this separate Add task operation
merely by calling the tool. Saving an addition never grants approval: answers,
outline and brief are reviewed on the Plan before the user's separate **Accept**.
Until all tasks are accepted, **Create new work** is unavailable.

Before any linked Plan or closed Plan is changed, **one Cancel-first confirmation**
names every affected linked Work (including finished records), says drafts become
visible immediately and, if closed, that **only the Plan reopens**. This applies
even with one linked Work or with no linked Work on a closed Plan. An open, unused
Plan needs no shared-impact confirmation. Saving or accepting a new task never
reopens a Work, selects an implementation task or grants implementation rights.

Draft typing and rendering do not create confirmations. Consent belongs to one
operation and one frozen payload/impact, never a persistent flag or a reusable
“Yes” answer.

## Frozen operation and commit boundary

`src/core/plans/append.ts` validates 1–20 drafts with nonblank names and optional
text, brief, research and unresolved questions with nonblank wording/options.
Unknown fields and malformed questions are rejected; incomplete drafts are
allowed, but cannot be **Accepted** until their text, brief and required answers
are ready.
It freezes the task payload, chosen insertion point, payload digest, target Plan
revision/closed state and **exact sorted set of linked Work UUIDs** before presenting
shared impact. The confirmation names the position, including on a closed Plan. Equal
link counts are not equivalent relationship sets.

The coordinator checks the captured root/workspace/session/generation, live
append operation and controller, actual originating owner, target binding, Work
context/epoch/path facts where relevant, tool-input receipt, payload and links.
When a Plan preview belongs to another session owner, a separate read-only origin
binding prevents borrowing a changed origin Work while targeting that Plan.
Preparation, confirmation and editor waits cannot substitute a newer owner.

After each wait it rechecks those facts. Expected editor support must remain
connected; missing saved-buffer capability, dirty authoritative JSON or generated
Plan Markdown refuses publication. It does not fall back to an editor-free write.
Both Pi's tool cancellation signal and the Run controller cancel the confirmation.

No storage queue is held across UI or editor waits. The existing shared lease and
queue admit a narrow `WorkspaceStore.appendPlan` delta. The guards run again at
queue admission and immediately before atomic envelope replacement. A relevant
executing source effect blocks the mutation even if its controller was aborted;
it must actually drain before a new explicit append request can proceed.

Changed Plan/owner/payload/links, cancellation, denial or malformed input ends the
attempt. There is no automatic rebase, revision refresh, replacement-tool route
or retry. The real Pi tool lifecycle also ends malformed tool attempts that fail
SDK validation before the implementation is entered. A genuinely new explicit
request is a different operation.

## What changes and what stays the same

A successful append changes only the target Plan and workspace bookkeeping:

- Unaccepted draft additions receive IDs from the durable `Plan.nextTaskId`
  cursor, never a reused maximum of currently visible IDs. The whole batch is
  placed at the end or immediately before the chosen existing ID, without
  renumbering or rewriting any task. Later refinement uses ordinary Plan task
  writing, question answering and **Accept**.
- All old task objects stay equal: IDs, text, questions/answers, research, briefs,
  approval hashes, acceptance and the goal are preserved.
- A closed target Plan reopens as disclosed. Existing tasks are not reopened.
- Every Work remains value-identical: profile/status, selected context,
  participation, progress, learning path, cards, evidence, history, tracked files
  and native-session provenance. Finished Work remains finished.

New tasks become discoverable, not assigned or queued for implementation. Task
placement can be chosen in the captured addition operation; later pure moves use
**Reorder tasks** on the Plan. The append grant ends. Older Plan-bound request controllers are cancelled, but their
bindings, captured task scope and queued actions are not refreshed or widened to
include additions. Fresh explicit selection/start and current eligibility are
still required. Unrelated learning can settle only in its own still-valid
context; append neither transfers nor erases that evidence.

Atomic envelope replacement is the commit point. Earlier failure means no batch
was committed. Export, view-refresh or revocation-notification failure after it
returns **committed with warning**, not a safe-to-retry refusal. The result says
not to retry; a post-commit warning cannot authorize duplicate additions.

## Earlier focused validation and limits

The original guarded append checks (before draft additions) used Node **26.5.1**, targeting Pi **1.4.0** and Node **22.19+**:

- `npm run check` passed.
- The focused command covered `test/append-tasks.test.ts`,
  `test/workspace-append.test.ts`, `test/task-drafting.test.ts`,
  `test/permissions.test.ts`, `test/lifecycle.test.ts` and
  `test/runtime-lifecycle.test.ts`: 105/106 passed initially; the sole failure was
  cleanup of an injected revocation-error stub, not append publication. Restoring
  that stub fixed the fixture; the affected workspace file then passed 18/18.
  Thus all 106 distinct focused cases passed across targeted runs, not one
  all-green combined run.
- Coverage includes the 24 route × driver × single/shared × open/closed cases,
  zero links, finished-Work impact, every Work's before/after snapshot,
  confirmation/editor/owner/link/payload races, malformed SDK calls, cancellation
  without fallback, durable IDs, pre/post-publication faults, actual delivered
  and queued scopes, unrelated learning and executing-effect drainage.

No full historical suite, live Pi/editor walkthrough or minimum Node 22.19 run
was performed for the earlier append work. Those earlier results are not new
draft-addition validation. No new dependency, schema migration or legacy-record
loader was added.

For draft additions, `npm run check`, `git diff --check` and the relevant Plan,
append, Work runtime, permissions, preview and setup suites passed (174/174).
These include open unused/used and closed Plans, zero/one/multiple links,
Cancel-first disclosure, unanswered drafts, separate Accept, new-Work gating,
unchanged Work scope/history, and stale concurrent batches. The complete
historical project suite and live editor walkthrough were not run.

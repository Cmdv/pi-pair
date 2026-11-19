# Guarded shared Plan additions (Task 7)

Used Plans can revise existing task definitions through Plan drafting, subject to
shared impact, acceptance and stale-request guards. Adding new tasks is a separate
guarded operation for a finalized batch of complete tasks. It uses the current v1
workspace, not the old combined Plan/Work store or a title/prefix-based identity.

## Entry points and approval

All three entry points reach `src/append.ts:appendBatch` through `pair_add_tasks`:

- **Plan → Add task**, including a browsed used or closed Plan. The action captures
  the target Plan revision and actual session owner before the preparation prompt.
- An **explicit Work-conversation addition request**, under either driver. Native
  admission deliberately recognizes narrow imperative forms such as “Add new
  tasks” or “Please append two tasks”; quotation, hypothetical discussion, ordinary
  implementation and the separate Chat page do not confer append authority.
- The **underlying tool**, only in an already captured explicit append operation.
  Calling the tool from an ordinary request is not permission to append.

Unused Plans retain normal drafting, discussion and user approval. Their ordinary
Plan-writing request cannot acquire the append exception merely by calling it.

The explicit addition request approves the complete additions. More than one
linked Work requires **one shared-impact confirmation for the finalized batch**,
with **Cancel additions first**. This is not another task-approval cycle. The
impact includes every linked Work, including finished records. With
zero or one linked Work, the same explanation is inline instead of a second
confirmation. Reopening a closed Plan is disclosed explicitly; it never reopens
any Work or grants implementation rights.

Draft typing and rendering do not create confirmations. Consent belongs to one
operation and one frozen payload/impact, never a persistent flag or a reusable
“Yes” answer.

## Frozen operation and commit boundary

`src/core/append.ts` validates 1–20 additions with nonblank name, text and a complete
implementation brief containing Done when, Start from and Checks. Research is
optional. Unknown fields, open questions and incomplete batches are rejected.
It freezes the task payload, payload digest, target Plan revision/closed state and
**exact sorted set of linked Work UUIDs** before presenting shared impact. Equal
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

- Complete approved additions receive IDs from the durable `Plan.nextTaskId`
  cursor, never a reused maximum of currently visible IDs.
- All old task objects stay equal: IDs, text, questions/answers, research, briefs,
  approval hashes, acceptance and the goal are preserved.
- A closed target Plan reopens as disclosed. Existing tasks are not reopened.
- Every Work remains value-identical: profile/status, selected context,
  participation, progress, learning path, cards, evidence, history, tracked files
  and native-session provenance. Finished Work remains finished.

New tasks become discoverable, not assigned or queued for implementation. The
append grant ends. Older Plan-bound request controllers are cancelled, but their
bindings, captured task scope and queued actions are not refreshed or widened to
include additions. Fresh explicit selection/start and current eligibility are
still required. Unrelated learning can settle only in its own still-valid
context; append neither transfers nor erases that evidence.

Atomic envelope replacement is the commit point. Earlier failure means no batch
was committed. Export, view-refresh or revocation-notification failure after it
returns **committed with warning**, not a safe-to-retry refusal. The result says
not to retry; a post-commit warning cannot authorize duplicate additions.

## Focused validation and limits

Local checks used Node **26.5.1**, targeting Pi **1.4.0** and Node **22.19+**:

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
was performed for Task 7. Earlier reported baseline results are not new append
validation. Complete-journey acceptance remains Task 8; no new frontend,
dependency, schema migration or legacy-record loader was added.

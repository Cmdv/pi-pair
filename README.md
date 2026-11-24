# pi-pair

Work with Pi in its terminal UI. Keep independent **Work** items, reuse canonical
**Plans**, and optionally learn while either you or the model drives. Editor
companions provide source locations, saved-buffer checks and read-only diffs—not
another chat, learning or permission frontend.

## Install

This checkout targets **Pi 1.5.0** and **Node.js 22.19+**. SDK dependencies are pinned
to 1.5.0. See the [acceptance record](docs/acceptance.md) for actual runtimes and
results; automated tests do not establish live terminal/model/editor acceptance.

```sh
npm install -g @earendil-works/pi-coding-agent@1.5.0
pi
# Configure your provider in Pi, for example with /login.
```

### From a checkout

```sh
npm ci
pi install "$PWD"
```

Pi loads a local package **in place**. Keep that directory and its dependencies
available. For one session, use
`pi --extension /absolute/path/to/pi-pair/src/index.ts`. Do not install and
explicitly load the same extension twice.

### From a backend artifact

Given an actual built `pi-pair-0.1.0.tgz`, choose a permanent installation folder:

```sh
npm install --prefix /absolute/path/to/pair-install \
  --omit=dev --legacy-peer-deps /absolute/path/to/pi-pair-0.1.0.tgz
pi install /absolute/path/to/pair-install/node_modules/pi-pair
```

The runtime dependencies still install; `--legacy-peer-deps` leaves the host SDK
and TUI to the installed Pi runtime. All four Emacs libraries and public guides
are included. VS Code is a separate VSIX. Restart Pi after updates; `pi list`
shows configured packages. Match companion/backend revisions. No publication to
npm, the Marketplace or a Git tag is implied.

## Explicit start, navigation and stop

Pair is **off by default**, including its permission policy and editor connection.
Loading the extension or restoring a Pi session does not enable it.

- **`/pair:start`** activates Pair and opens Home.
- **`pi --pair`** is explicit terminal-startup opt-in; companion launchers use it.
- **`/pair:stop`** cancels live/queued requests and questions, disconnects its
  editor, and restores native Pi tools/UI. Saved records remain.
- **Ctrl+Alt+/** hides/shows an active view; hiding does **not** stop its policy.

These are the two registered slash commands; no bare `/pair` alias exists.
Pair needs Pi's interactive terminal mode, not an RPC frontend. Other extensions
retain their own lifecycle and policies.

Use **i** for the native prompt and **Esc / Shift+Esc** to return to navigation
without losing the draft. Navigation Escape goes back, not abort. **Ctrl+C** stops
active work without clearing the draft or exiting Pair; dialogs and selected
text keep their own handling. Stopped/hidden Pair leaves native keys alone.

## Work and Plans

Home has independent **Plans** and **Work** collections. Learning is a panel of
Work, not a separate item type or creation door.

A **Plan** owns its goal, canonical tasks, research, implementation briefs,
approval hashes, explicit definition acceptance and open/closed state. Plan tasks
are drafting, ready or accepted—never done. Plan progress counts accepted tasks,
independently of every Work. Creating a Plan
opens it and has Pair outline its tasks; it does not create Work. Task outlines and
implementation briefs are drafted together and reviewed before **Accept**.
Answers, research and draft text alone are not approval. A used open Plan can be
revised for all its linked Works: recorded answers, task IDs, completed tasks
and Work-local history remain intact. A separate **Reorder tasks** action changes
only the shared sequence, not task identity or acceptance; **Place new task…**
inserts unaccepted drafts before a chosen task. Changed accepted definitions need
**Accept** again; stale Work requests stop and require a fresh request. Closing
Plan guidance warns about linked Works but does not close or prevent them from
continuing when otherwise eligible; reopening the Plan does not start Work.
Finishing a Work can separately close the Plan and selected linked Works after
showing their statuses. Unselected Works and each Work's task completion remain
unchanged. A Plan cannot be deleted while it has linked Works; delete those Works separately first.

A **Work** item owns its title, intent, profile, learning goals, lifecycle,
contexts, dialogue, cards, evidence and session provenance. It can be standalone
or link an open, fully approved Plan. Standalone learning can clarify your goal
and propose a small Work-local task outline, then use the same route, task,
card, practice and check infrastructure—without creating a hidden Plan. Several Works can share the same canonical
tasks without sharing local progress, learning results or tool authority.
**Complete task** and **Reopen task** change only that Work, never the Plan or
another Work's requests. Reopen task works even with a finished Plan. Revisions
keep completed tasks done in their Work; incomplete tasks see the revised definition
and need its new **Accept**. Saved Plan task done flags are dropped on load, not
copied into any Work. A
Work's title need not match its Plan's title. **Plan: <title>** / **No plan** makes
the relationship visible; open, fully accepted Plans offer **Start work**.

Setup asks for a name and Plan choice, then the same dropdown profile as Options.
Without an accepted Plan, **Without a plan** is selected and **With a plan** shows
why it is unavailable. Only the first linked Work is prefilled with its Plan's
name; later Works need a name not already used by another Work from that Plan.
Without a Plan, the optional **Goal** is multi-line: Enter advances; Shift+Enter,
Alt+Enter or Ctrl+J adds a line. **Start work** sends that Goal automatically.
With Learning On, the request is read-only learning setup; you accept its proposal
before starting a task. With Learning Off, linked Work begins the first eligible
task; standalone Work without a Goal simply focuses the native prompt. A failed
start keeps the saved Work and offers **Reopen Work**, without making a duplicate.
Cancelling setup before saving saves nothing. Opening a task, viewing a Plan or browsing
another item starts nothing and keeps Pi's conversation and draft, even while busy.

Starting silently uses the current conversation when it is free or already belongs
to that item. Only a conflicting start shows **Which Pi session?**, naming both
items and explaining what happens to the open one. Its shared dialog offers
**Keep current session**, **Start new session**, and **Resume previous session**
only when the item's previous conversation can be restored. Continuing the current
item never asks; a later conflicting start asks again so you can choose afresh.
Previous restores the recorded conversation, then sends held text and images once
to the captured item/task. Cancel sends nothing and restores held text only if it
would not overwrite a newer draft. New Plans are not saved until this choice is
confirmed; a free conversation needs no confirmation. "Pi session" appears only
in this chooser, not on other Pair screens.
When you begin typing or choose an action that changes Work in another project,
Pair asks to stop and restart there. After switching, type the prompt or repeat the action;
nothing is carried across the restart. Plan editing and outlining use the same
conflict-only chooser. Keeping the current conversation retains Pi's
message thread but releases the old item's authority. Changing the active item
waits until requests and checks finish. Pair saves Plan and Work conversations,
so a new session can pick up their saved context. Late replies stay with their
captured owner.
Typed messages appear locally as **Pending delivery** before preparation, then
reconcile with delivered/saved history without duplicates. This is display only,
not permission or a delivery guarantee; queued messages still show as queued.

### Profile and learning

Choose these independently:

- **Driving:** Model drives / You drive. Teaching never grants implementation.
- **Learning:** Off / On. On offers **Guided walkthrough** or **Guided practice**,
  under either driver. Moving dropdown focus does not change the selection.
  Off preserves saved paths, answers and evidence.
- **Help:** Hints / Examples / Solution; **Model pauses:** small change / task.
- **Test style:** Only when asked / With changes / Tests first (TDD).
- **Run tests:** Only when asked / Before task hand-back / After each change.
  TDD effectively runs each change while retaining your prior choice.

Fresh defaults are Model, Learning Off, saved Guided walkthrough approach, hints, small
pauses, tests only when asked, and running before handback. The **Options** chip
or `o` names the viewed Work and edits **This Work**, without adopting it. Every
profile row remains visible; inapplicable choices are retained;
default changes do not alter existing Works or requests. Changing an affected
Work profile invalidates old grants rather than refreshing them.

Work collections offer Options-style **All / Open / Finished** filters with
counts, plus an optional **Learning: Any / On / Off** filter. Up/Down moves between
filter rows and results, Left/Right chooses, and Enter applies. Work is either open
or finished; saved paused Works load as open without restarting a request. Both On approaches use the same **Learning** badge. Off with a saved path
shows **Learning paused** and belongs to Off; ordinary Off Work has no learning
badge. **Current** is highlighted in bold accent colour. Work collection rows
fit on one line, without repeated Open/Finished labels or profile details; inspect
or change the profile in the Work's Options.

### Existing learning journeys, now inside Work

Guided walkthrough uses small explanation cards, code examples and source
highlights without knowledge probes, quizzes or required exercises. The task
conversation can create its path/cards directly; no Learn-mode detour is needed.
Now's expandable step list opens current or visited steps without advancing them.
Guided practice uses the same
presentation plus actual reasoning, questions, exercises and feedback. Conceptual
and non-code work needs no source card, editor or tests. Existing paths keep their
originating approach; changing preference never removes saved checks.

- Discussion/help does not advance a step. Walkthrough reading needs explicit
  **Next** and can start without reasoning evidence; assessed steps still require
  actual user reasoning. Reading never counts as demonstrated understanding.
- Choices are shuffled once with no recommended answer. **Submit answer** records
  one attempt. Feedback and a separate **Continue** follow either outcome;
  incorrect answers call for diagnosis/repair, not a retry or mastery claim.
- Code practice links real guidance to saved source. **Check my changes** captures
  source/editor state; results are provisional until settlement. A pass waits for
  separate **Next**, which rechecks source, guidance and editor ownership.
- Learning Off preserves readability. Model delivery is not learner authorship or
  achievement. Teaching/assessment cannot implement, including under Model driving.

See [Work learning](docs/work-learning.md) and [Work UI](docs/work-ui.md).

### Independent completion and shared additions

A model report/test pass, task acceptance, Work finish, learning-path position
and finishing a Plan are different states. The chat handback shows the model's
assessment, a Review summary, a Changes pointer, reported checks and a one-line
commit subject; it creates no commit and marks no task done. Task chat has no
Next block: short guidance stays in the chat, and **Complete task** (`c`) stays
on the page bar after follow-ups. It asks only if steps remain unread.

After the last outlined or linked task is complete, **Finish Work** (`f`) appears
on the page bar. Taskless Work uses Finish Work as its only acceptance. Neither
is automatic. Finish saves this Work first, then optionally offers to finish the
Plan and other named Works. Cancelling those later choices keeps this Work finished.
Reopening Work keeps its completed tasks done. A finished Plan does not block
otherwise eligible delivery or local task reopening; fresh requests still need
current approval and source guards.

On any Plan, **Add task** uses a guarded request to save unaccepted drafts with
optional questions, outlines and briefs. Linked Works can also request additions
explicitly through their Work conversation. Each draft can be clarified, refined
and separately **Accepted**; **Create new work** waits for every Plan task to be
accepted. A linked or closed Plan requires a **Cancel-first impact decision**
before saving, listing all affected Works (including finished ones) and whether
only the Plan reopens. Existing tasks/goal and every Work remain unchanged; no
added task starts, is selected or expands an old implementation grant.
Stale/cancelled/conflicting batches cannot retry themselves. See
[Shared additions](docs/shared-append.md).

**Manage Work → Leave** takes you Home and keeps the Work saved and open.
Follow-ups go through Pi's native prompt, not a generic Continue button. A blocked
report shows a short chat warning; your next prompt clears the active warning,
not the saved report or a claim that the obstacle was resolved.

Plan deletion is blocked by **any** linked Work, including finished Work, and names
those Works. Delete them separately first. Work deletion removes all its Pair-owned
conversation history, task progress, paths, cards, learning evidence and review snapshots, never its
Plan, other Works, source, native Pi sessions or global memory. Busy operations must
stop/drain before controls that would revoke their authority can commit.

## Optional global learning memory

**Options → Learning memory → Manage memory** is on by default unless you have
explicitly switched it off. New learning Work asks whether to enable it when it
is off; keeping it off still allows local learning. Either-driver teaching can propose a
compact observation from actual local reasoning, a submitted question or an
eligible settled learner-code result. Reject is first; only your reviewed
**Save observation** writes globally. Checked code stays unknown-authored, so a
code check alone never becomes learner-code evidence.
Model code/reports cannot become independent learner achievement.

Memory lives in the shared global `workspace.sqlite`, with a project ID and display
name attached to reviewed observations. Recall prefers the current project's
matching evidence: one grounded exact concept/context query per request, at most
six dated observations—not eager transcript injection or mastery. JSON remains
available for explicit import/export only. Consent and content changes invalidate
stale consumed memory. Work deletion keeps global
observations; Forget is separate and does not erase local history, Pi transcript
copies or backups. See [Learning memory](docs/learning-memory.md).

## Permissions, editors and file safety

Pair owns its permission gate. First explicit start creates a missing global
config with `{"permission":{"*":"ask"}}`; it never replaces an existing file.
Global `~/.pi/agent/extensions/pi-pair/config.json`, trusted-project
`.pi/extensions/pi-pair/config.json` and session rules compose; missing rules ask.
`PI_CODING_AGENT_DIR` changes the global base. Exact workflow tools bypass policy
prompts **only after operation/owner checks**; arbitrary extensions do not.
A denial cannot be retried through another tool. See [Permissions](docs/permissions.md).

Guarded writes require current request/scope, canonical target, saved bytes and
editor checks, revalidated before saving. No configured editor means saved-file
protection only. An expected editor with dirty/uncheckable buffers, lost
capability, disconnection, timeout or cancellation **blocks** writes—never falls
back to editor-free mode. Previews are read-only and cannot apply/approve changes.
There is no automatic save/sync, rollback, reconnection or bypass retry. A known
focus-sensitive permission-preview limitation remains unresolved; see the
[acceptance ledger](docs/acceptance.md#known-limitations).

| Surface | Boundary |
| --- | --- |
| Plain Pi terminal | Work/Plans, learning, cards and guarded saved-file tools; no unsaved-buffer visibility. |
| [Emacs / Doom + Ghostel](editors/emacs/README.md) | Four-library add-on; Emacs 29.1+, Ghostel 0.59.0+. Launch with `M-x pi-pair`; source/buffer/diff bridge, no pi.el frontend. |
| [VS Code preview](editors/vscode/README.md) | Local trusted desktop VS Code 1.140+; separate VSIX, **Pi Pair: Start**. No webview/comments/reply frontend. |
| [Zed](editors/zed/README.md) | No implemented companion; an ordinary terminal has plain-terminal limitations. |

Launch-owned credentials are not discovery files or global terminal settings.
An unrelated terminal cannot acquire an editor by process ancestry. Reload the
companion/Lisp and deliberately launch a fresh terminal after updates. Artifact,
headless and one-editor results never establish all-platform live acceptance.

## Saved records and privacy

The authoritative database is **`~/.pi/agent/pi-pair/workspace.sqlite`** (relative
to `PI_CODING_AGENT_DIR` when set). Plan and Work UUIDs are independent;
`Work.planId` is the only relationship. Generated
`pi-pair/exports/projects/<project-id>/plans/<plan-uuid>.md` is never imported;
dirty exports are not overwritten.

Multiple Pair instances can work in the same project, on different Works or the
same Work. There is no session-long project lock or exclusive Work ownership.
**You coordinate overlapping code changes**, as with ordinary Pi. Cancellation
only stops that instance's requests; another instance's running commands are not
stopped by pausing Work. Short SQLite transactions and stale-record checks protect
Pair's saved records from conflicting updates. Only brief maintenance/memory
operations retain a lock.

Pair uses Node's built-in `node:sqlite` and needs no SQLite server or CLI. Restart
all older Pair instances after upgrading. See [Storage](docs/workspace-storage.md)
for concurrency and filesystem limits. Invalid records are not silently reset, and development JSON stores are
not imported. See [Workspace performance](docs/workspace-performance.md) for
growth measurements and current limitations.

Owned dialogue, cards, reports and authentic learning evidence survive without
the originating native Pi file. Restoring display provenance never restores live
requests, queues, read proof, execution grants or provisional passes. Keep local
`.pi/` records, snapshots, logs, transcripts and backups private and out of Git;
package removal is not data erasure.

## Development and evidence

```sh
npm ci
npm run check
npm test
npm --prefix editors/vscode ci
npm --prefix editors/vscode run check
npm --prefix editors/vscode run package
```

`npm pack --pack-destination /absolute/output/dir` builds a backend artifact;
inspect the actual tarball and fresh VSIX before distributing. Companion build
scaffolding, tests, local investigations, sessions and backups are not backend
package content. No release is published automatically.

[Acceptance](docs/acceptance.md) records fresh automated results, the C01–C18
trace, runtime versions and separately pending live walkthroughs. Passing tests
is not terminal/model/editor acceptance or measured learning improvement.

## Development tests

This is a greenfield project. Tests protect the current feature contracts and
safety guarantees, not historical formats, retired UI designs or old test counts.
Remove obsolete compatibility and retired-design cases; keep tests for current
behavior, including those originally added for bugs. Do not add migration or
round-trip coverage for retired stored fields.

Run `npm run check` for TypeScript and `npm test` for the current test suite.

## Licence

GPL-3.0-or-later; see [LICENSE](LICENSE).

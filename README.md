# pi-pair

Pair with Pi without losing touch with your code: agree a spec, choose who
drives, and review the model's changes.

## Install

1. Pi, which needs Node.js 22.19 or newer.  Then run `pi` and `/login` once:

   ```sh
   npm install -g --ignore-scripts @earendil-works/pi-coding-agent
   # or, on macOS and Linux: curl -fsSL https://pi.dev/install.sh | sh
   ```

2. [pi-permission-system](https://www.npmjs.com/package/@gotgenes/pi-permission-system).
   Use it for tool and shell approvals; Pair does not replace your permission policy:

   ```sh
   pi install npm:@gotgenes/pi-permission-system
   ```

3. pi-pair, pinned to a release:

   ```sh
   pi install git:github.com/Cmdv/pi-pair@v0.1.0
   ```

4. Optionally, an editor; see [Editors](#editors).

For web research, install `pi-web-access` with `pi install npm:pi-web-access`.
Pair supports its default tool names; your web-provider configuration and
permission policy still apply.

Restart Pi after installing; `pi list` shows what is installed.  To skip the
permission prompts in front of pi-pair's own tools, add these to `permission`
in `~/.pi/agent/extensions/pi-permission-system/config.json`.  `pair_ask`,
and `pair_profile` each open their own dialog, so a permission
prompt in front of them only asks you twice:

```json
"pair_ask": "allow",
"pair_write": "allow",
"pair_show_code": "allow",
"pair_profile": "allow"
```

From a checkout, use `pi install ./pi-pair` or, for one session,
`pi --extension ./pi-pair/src/index.ts`, instead of step 3, not as well as it.

## Pair

- `/pair` turns Pair on immediately and opens its menu. Before you choose any
  work, its home status is **Pair**, with **Options** (Home, Profile and Exit Pair).
  Task list appears in Options only when a spec is selected.
  Home needs no profile and leaves ordinary Pi's tools, prompts and writes
  unchanged, adding code presentation when a capable editor is connected.
  Esc leaves you at home; opening and dismissing the menu while already
  working keeps that activity.
- The home menu has **Pair**, **Specs** and **Learn**. Pair and Learn share
  **With a spec** (approved, open specs only) and **Without a spec** (choose a
  profile first; cancelling keeps the previous activity). Entering Pair sets
  learning Off; Learn sets it On and starts user-driving. Existing specs keep
  their assistance/checkpoint settings; a first profile dialog starts with
  these entry defaults and lets you change them. Specs offers **New spec**,
  **Edit spec** and **Completed specs**. Browsing alone changes neither the
  profile, approval nor active spec; work-entry actions apply the preset.
- Every menu has a breadcrumb such as `Pair › Spec › flow`. `← Back` goes up
  one level; Esc closes the whole stack. Actions return to their menu,
  including Show spec file and cancelled text inputs. Model requests leave
  for the prompt and return to their originating menu when the turn settles.
  A `─`-only row separates tasks from actions; choosing it in a plain terminal
  select does nothing.
- Spec lists are newest first by full creation time, then name, with a
  `dd/mm/yy` prefix. **Edit spec** marks each row **approved** or **draft**;
  unreadable specs remain listed as drafts for repair or deletion. Only
  Markdown with a `.state.json` companion is listed.
- **Mark spec as done** is in each populated spec's menu. It moves that spec to
  **Completed specs**, preserving its agreement, task completion and profile.
  If tasks are still open, it shows their count and asks whether to mark the
  spec done anyway. Confirming is allowed; those tasks stay unfinished.
  Back or cancellation changes nothing. A completed spec offers **Restore**, **Delete spec** and **Show spec file**.
  **Delete spec** is available on every spec, including empty and broken ones;
  it asks for confirmation, checks both editor buffers, then removes the
  Markdown and companion state. Deletion is not recoverable through Pair.
  Completing or deleting the active spec leaves Pair at home. Both actions
  return to the originating list, which no longer shows that spec. If the list
  is empty, it returns to the parent menu instead of showing only Back.
- `/pair <name>` opens or creates that spec directly, keeping its saved profile.
  Tasks opens the current spec's menu, with Back leading to its spec list.
  Task navigation, resume and next-session handoff keep the saved learning choice.
- Profile changes who drives, how much assistance and when Pair checks
  in; see [Pairing](#pairing).
- Exit Pair leaves Pair and returns to ordinary Pi.

**Pair** is the mode and its home; **Pairing** is working through tasks, with or
without a spec; **Spec** is writing the plan. The status reads `Pair` at home,
`Spec: <name>` while writing, and, for example,
`Pairing: <spec> · Task: 11 (2 of 4) · Driver: model · Pause: after this request · Learning: off`
while working. `11` is the task ID; `2 of 4` is its position in the plan, not a
completed-task count. Without a spec, task progress is omitted. When every task
is marked complete, **Tasks: all marked done** replaces the current task; this
neither closes the spec nor says its changes were reviewed.

Emacs compacts this into one row, with only the active activity and the menu entry:

```text
Learn · shimmer · Task 1 (1 of 6) · user drives | C-c C-o Options
```

The activity reads **Pair**, **Specs** or **Learn**; Learn is the same pairing
flow with learning enabled, not a separate session or spec copy. Profile details
stay in Profile and hover help. Narrow windows use at most two rows above the
unchanged metrics footer. Keys still use the full `C-c C-…` sequence.

Only `/pair` is registered in Pi, across all editors and the terminal. Shortcuts
use the shared [control route](protocol/README.md#pair-controls-and-presentation),
not additional slash commands or completion filters. The old `/pair:*` syntax is
retired and refused without making a model call. Update the backend and editor
add-on together.

The activity, selected spec and task are saved with the session; the profile
is saved with the spec. Resuming home opens no menu and grants nothing. Older
session entries retain their meaning: no spec means Pairing without one;
an unapproved spec means Spec; an approved spec means Pairing.

**With a spec** and **Without a spec** both pair under the same rules: either driver can inspect, search and
run non-destructive checks. When the model drives, `edit`/`write` are available
without a separate file proposal. File and shell approvals follow your permission policy.

Works in Pi's terminal UI and RPC frontends. Editor plugins add highlights
and notes; see [Editors](#editors).

## Specs

A new spec starts as `.pi/pi-pair/specs/<name>.md` with a title and empty Goal,
plus `<name>.state.json`. **New spec** asks for its name under
`Pair › Spec › New spec`, followed by `Saved as .pi/pi-pair/specs/<name>.md`;
there is no example or default name. Blank or cancelled input creates nothing.
A connected editor opens the new file once, then its empty-spec menu appears.
Choose **Set the goal…** to answer **What are you trying to solve?**; your text
is sent to the model to record the goal and propose tasks. **New task** asks
for the goal first if it is missing, then for the task name.

From there the spec is written as you talk:

1. Your answer goes to the model, which writes the Goal, the task titles in
   the order the work should be done, and every task's sections in one turn,
   reading the code once rather than once per task. The chat shows progress
   as it goes: **Found 3 tasks. Filling them in…**, then **Finished 1: …**
   for each.
2. **Show spec file**, immediately before Back, opens the saved Markdown and
   leaves the same menu open, without discarding editor changes. Without an
   editor it shows the path. Model turns and task navigation never reopen the
   file automatically.
3. Task rows use the spec's task numbers, not row positions. Below the gap are
   **New task**, **Make changes…**, **Approve spec** when eligible, **Mark spec
   as done**, **Delete spec**, and **Show spec file**. A list-level change is
   whole-spec scope; a task-summary change is scoped to that task.
4. A written task opens on its **Summary** without starting work or withdrawing
   approval. It offers **Answer open questions** when needed, **Agree** when
   not yet agreed, **Make changes…**, and **← Back**. In pi.el, `TAB` or clicking
   **[more]** expands the full task. An empty task instead starts a request to
   fill it in, then returns to its summary.
5. Questions and their options come from the spec, not another model turn.
   Code records the answers; answering them all agrees the task and returns to
   the task list. **Agree** (including the approval shortcut) also returns to that
   spec's refreshed task list when no questions remain open; open edge cases
   do not prevent the return. Partial answers and **Agree** with unresolved
   questions stay at the task's menu. You can agree with questions still open.
   Agreeing a task never approves the spec or starts work.
   Task headers count open questions and edge cases separately. If saving fails,
   the error stays visible above the task summary; save any unsaved editor changes
   before retrying. Received answers and menu errors are recorded in `.pi/pi-pair/logs/<session-id>.log`.
6. After one task is agreed, the Spec menu offers **Approve spec**. Approval
   opens the profile picker, prefilled with any saved profile. Submitting starts
   the first unfinished task and closes the menus to an empty chat prompt.
   Cancelling starts nothing and returns to the Spec menu; the spec stays approved.
   **Unapprove spec** replaces **Approve spec** and returns to planning without
   losing task agreements, completion or the saved profile. You can unapprove and
   approve again to restart this flow. If every task is done, approval stays at
   the menu without asking for a profile or starting work.

Messages from the core are badged **Spec** while a spec is being written,
**Learn** while pairing with learning enabled, and **Pair** otherwise.

Pair writes through its own `pair_write` tool: code validates the content and
saves it immediately, so the open file *is* the preview—there is no pending
proposal to accept or dismiss. Writing agrees nothing. The only two gates are
approving a task and approving the spec, and both are yours alone. The spec must
be saved in the editor before Pair writes again; unsaved changes block the write
rather than overwrite your edits.

A task that already has content can only be rewritten with the `baseHash` the
turn contract lists for it, so a stale rewrite cannot silently drop your edits.
Filling in an empty task needs no hash: there is no earlier version to lose.

**Testing is a profile choice, not a spec field.** A task has no testing section and
the profile never enters an agreement, so changing the method leaves agreed tasks
agreed and the next request uses the new one. The spec says what to verify: the
model is told to write **Done when** and each edge case's **Check** as observable
outcomes, naming the command that checks them where useful, and never to order a
test to be written. A Check may name a command to run or a test to add. Under
**Test first (TDD)** the model takes the first failing test from **Done when** and
the Checks, and asks you when they do not say what to assert. Under **Only when I
ask** or **Run existing tests**, an agreed task that needs a new test is a conflict:
the model says so in one line and waits for your answer rather than writing the
test or skipping it silently.

Pair decisions are appended to `.pi/pi-pair/logs/<session-id>.log`, one line
each: which task was selected, what was written, what was refused and why, and
what code did when a turn settled. `/session` shows the current session ID and
transcript path. Each log line includes that ID and path, so bug notes can point
to the exact run; custom session IDs are URI-encoded in filenames. Resuming a
session appends to its existing log; a new or forked session gets its own file.
Old shared `trace.log` files are left untouched.

The readable log is not a full conversation capture: use the linked Pi JSONL
transcript for prompts, replies and tool calls/results. Without session
persistence, the transcript path is `null`; the local Pair log still works.
Logs can contain private text/code, so review them before sharing. This repo
ignores `.pi/`; other projects should keep these files out of version control.

A spec is `# Title`, `## Goal`, `## Order` and the tasks. Task headings are
`## 1: Name`, numbered in the order to do them; `## Order` is the model's note
on why that sequence, written with the task list. Each task has `### Summary`,
`### Task`, `### Research`, `### Proposed solution`, `### Questions`,
`### Edge cases`, and `### Done when`. Summary is optional;
without it, the dialog uses the first paragraph of Task.
Question/edge markers are `- [ ] Q1:` and `- [ ] E1:` in their respective
sections; whatever shape the model writes the Questions section in, it is saved
as those markers, so code can always tell what is still open. An indented
`  - Options: a | b | c` supplies up to five answers, recommendation first;
without options the answer is typed. Checked questions need an Answer; checked edges need Expected and
Check, or either can record an explicit Out of scope reason. A task counts as
written once Task, Proposed solution and Done when are filled in.

JSON stores the agreement and completion hashes per task, plus whether the spec
itself is agreed. Names and task content stay in Markdown. Manual task edits
reopen that task's agreement; editing the Goal reopens the spec's; editing the
Order reopens nothing, as it is advice rather than content. Invalid
Markdown or state blocks advancement. Missing state means nothing has been
agreed.

**Talk naturally; there are no intent menus.** A change request from a task
summary is task-scoped; from the Spec list it is whole-spec scoped. Browsing
another menu does not change an active request's scope. Writing outside that
scope has to be asked for: Pair shows **Allow this write** or **← Back**, naming
what it would change, one write at a time.
Cancelled, or answered after you stopped Pair, nothing is written. The model
resolves "task 2" or "the retry one" from the contract; the Tasks control goes back
to the list.

Code binds a hidden contract to each request, leaving your chat text unchanged.
Read/search, installed web-research tools and the bounded Pair tools are allowed; shell, delegation, source
implementation and direct file edits are blocked, and so is reading anything
under `.pi/pi-pair`: the contract carries the spec's content, and the files
there are yours. The contract never outlives its request. Once the spec is
approved, [Pairing](#pairing)'s rules apply instead: shell inspection is available,
and model-driven `edit`/`write` approvals follow your permission policy.

With the optional [Emacs add-on](editors/emacs/README.md), pi.el keeps an
untinted prompt, coloured Pair border and a compact context/control strip below
the input and completion results, directly above Pi's metrics footer. The strip
uses one row when it fits, otherwise two; the native footer keeps session metrics.
Keys leave any chat draft untouched:

| Action | Emacs key | Meaning |
|---|---|---|
| Home | `C-c C-p` | Open the Home menu |
| Options | `C-c C-o` | While Pair is on, choose Home, Task list (with a selected spec), Profile (outside Spec) or Exit Pair |
| Approve | `C-c C-a` | Agree the task being reviewed, or the spec from the task list |
| Tasks | `C-c C-l` | Open the task list from anywhere |
| Profile | `C-c C-s` | Change who drives, assistance, checkpoint, learning and testing (at Home or while pairing, not in Spec) |
| Respond | Widget/tasks menu | Reopen the pending response chooser (user-driving with Learning on) |
| Exit Pair | `C-c C-x` | Abort active Pair work and restore ordinary Pi |

Approve is offered only when something can be approved: a written task, or the
spec once at least one task is agreed. Ordinary RET stays chat, and a
conversational "yes" never approves. Stopping preserves the spec and the
discussion. The Emacs add-on clears queued steering/follow-up messages first and retains
cancelled text without changing the draft.

**Tasks and Profile are available during work.** Opening, browsing or cancelling
starts no model call and does not change the active task or grant. Explicit work
or task/plan mutations wait in one visible pending-action slot until the run
settles; a second action is refused rather than replacing the first. The captured
spec, task, profile, request and session are rechecked before dispatch. Changing
that context or sending a newer request cancels the pending action. Exit Pair
cancels it immediately and aborts active work; it is never queued behind it.
In Emacs, busy Pair pickers use an owned split inside the chat column so existing
permission/questions and the draft remain intact. Whenever Pair is on,
**Ctrl+Alt+P** in the terminal opens Options: Home, Task list (when a spec is
selected), Profile (outside Spec) and Exit Pair. Idle menus, Profile, spec
questions and Pair inputs share the same framed bottom composer. Options
replaces its current page; Esc restores the selection, answers and unfinished
input. Profile returns to its originating menu on Submit or Cancel; choosing
Home or Task list abandons the old page. Normal task menus gain no extra rows.
**←** goes back. Busy controls remain independent overlays; model-owned questions
and write consent keep their own UI. The compact Pair context/Options strip sits
below the composer, wrapping to at most two rows above unchanged native metrics.
Inside Options it keeps context without repeating the Options hint. `/pair`
opens Home; `/pair --control menu` opens Options.

Spec's written questions use the same dialogs directly from code, without a
`pair_ask` tool call or a permission prompt. While pairing, Pi asks its own
questions with `pair_ask`: one to five at a time,
each with a few likely answers, the model's recommendation marked
`(recommended)`, and `Other…` to type your own. Each question
has a tab, then a Submit tab: ←/→ or Tab move between them, so you can go
back and change an answer, and submit with some skipped. Skipping or cancelling
approves nothing. The tabs need Pi's terminal UI or an editor with the `ask`
capability (the Emacs add-on supplies it); other frontends ask one question at a time. Allow it
in pi-permission-system (`"pair_ask": "allow"`), or each set of questions is
preceded by a permission prompt.

Pair session entries record what was written, answered, approved, selected,
blocked and stopped, alongside Pi's normal transcript. Inspect the JSONL path
with `/session`; records may contain private text/code.

Pairing works with or without a spec. **Approve spec** asks for a profile and
starts work when you submit it; **Pairing › With a spec** opens its task list
instead. In Pairing, the Spec machinery stands down: its contract and
`pair_write` go, and [Pairing](#pairing)'s rules apply instead. Approval agrees
the plan; the submitted profile determines who writes the code, and source
edits still follow your permission policy. The system
prompt carries the plan: the spec's path, goal, order and numbered tasks, with
the next one marked. The Emacs strip reads
`Pair · <spec> · Task 1 (2 of 3) · user drives`. The
task list is now `Pair › Pairing › <name> tasks`, the plan as progress,
apart from `Pair › Spec › <name>` used while writing. Picking a task offers **Implement task**, which
starts work on it in this session, **Implement task + prompt**, which first
asks for a note to send with it, and **Mark task as done**, which records it
against the version you see and also agrees it. Starting a task chooses the
work, not the driver: the profile decides who writes the code. Done tasks show in green, and
picking one offers **Reset task** for a mistaken mark. Marking and resetting
stay at the task menu; Back returns to the list. The next-session control
(`/pair --control next`) carries the spec
and its next unfinished task into a fresh session without starting a model
turn. Below the gap, **Make changes…** is offered here too, even when every
task is done: it asks what should change in the plan and reopens the same spec
in this session, whole-spec scope, Spec tools and no implementation grants, with
no exit, restart or Edit spec detour. Opening **Edit spec** preserves approval.
A submitted **New task** or **Make changes…** request, or opening an empty task
for the model to fill in, withdraws approval and starts Spec activity. Blank,
cancelled or stale inputs change nothing. Only you agree changed tasks and
approve the spec again. Hand edits still invalidate changed task agreements; once no
task is left agreed, Pairing falls back to Spec.

With a configured editor, writing requires a working connection and its
`buffer_state` capability. Unsaved spec/state buffers, failed negotiation and
failed/malformed/cancelled checks block guarded writes. Without an editor,
there is no view of unsaved Emacs text; saved files are still rechecked before
writing. Do not confuse absence with a failed advertised editor.

## Pairing

Pair keeps you connected to your own code: the model does only what you ask,
and you decide who writes it.

### The profile

One choice-only dialog, headed `Pair › Profile` at Home, or `Pair › Pairing › Profile` (or
`Pair › Pairing › <spec> › Profile`), using `Learn` instead of `Pairing` when
learning is on, with a tab for each choice:

- **Who's driving**: you, or the model.
- **Assistance**, while you drive. It covers investigating and debugging as well
  as code. **Hints**: where to look, and a question about your hypothesis, with
  no code that completes the step. **Examples**: one small next step, or how to
  find the problem; it asks before showing an example that would be the whole
  solution. **Solution**: the code for you to type, or the diagnosis, explained.
  When the model drives, assistance has no effect.
- **Checkpoint — When should the model pause?**: **After each small change**
  or **After completing this request**. A request is one message: **Implement
  task** asks for that task; a typed message may ask for less. Neither choice
  starts another task. While you drive, this bounds guidance; while the model
  drives, it bounds implementation. Each request still ends its edit access.
  Pausing is not a full review or task completion. When tests are created and
  run is the Testing choice below; Checkpoint only decides how often the model
  stops, so together they set how often tests run.
- **Learning**: **Off** or **On**, chosen apart from the three choices above —
  it is not a fourth assistance level. On asks the model to explain the concept
  the next step needs, tied to a concrete `path:line` or observed behaviour, and
  to leave the reasoning and code to you; it spans both your guidance and the
  model's hand-back, and it never changes the checkpoint or expands the request.
  Learning does **not** quiz you: knowledge questions stay opt-in (see
  [Response choices](#response-choices)). Off keeps the plain flow unchanged.
  A profile with no learning field loads as Off.
- **Testing — How should the model handle tests?**: when tests are created and
  when they are run. The last tab, and required: a saved profile without it is
  rejected. It starts on **Run existing tests**.
  - **Only when I ask**: creates and runs tests only when your message asks; the
    hand-back says what was not run.
  - **Run existing tests**: runs the project's own tests that cover a change, and
    adds none.
  - **Add tests with changes**: adds or updates tests for the behaviour it
    changes, and runs them.
  - **Test first (TDD)**: a failing test, a run that shows it fails, the smallest
    change that passes, then a run that shows it passes.

  How often the tests run comes from this choice together with Checkpoint:
  after each small change the model stops after every change, after completing
  this request it stops once. The contract tells the model what each method
  means; it is wording the model follows, not something code enforces.

With a spec, the profile is saved in `<spec>.state.json` and the latest choice
wins. Explicit Pair/Learn entry updates its learning preference (Learn also
selects user-driving); `/pair <name>` keeps it. The profile dialog opens only
when the spec has none, so a task picked up later, or with next-session handoff in a
fresh session, needs no choosing. **Approve spec** always
opens the dialog before starting unfinished work. **Without a spec** also always opens
the profile dialog; its last choice is kept for the session.
Cancelling saves nothing and returns to `Pair › Pairing` or `Pair › Learn`
without starting or changing an activity. The dialog opens on the saved values, marked
`(current)`, with no `Other…` row. New choices stay unsaved until **Submit**;
there is no “pending” setting. Submitted choices apply to your next message or
task request; switching to **User** stops model edits immediately. Older editors that ignore the closed-question
flag may still offer typing; those answers are ignored.

The Profile shortcut (`C-c C-s` in pi.el) or **Profile** in the Pairing tasks menu
changes it; cancelling or submitting there returns to that menu. The model can only propose a
change, with `pair_profile` and a one-line reason: the same dialog opens on its
proposal, marked `(proposed)`, with the reason above the first tab. Only Submit
changes anything. The submitted profile is saved for the **next request**, not
the next tool continuation or model call. Each request retains its captured
settings. Taking over as driver revokes active/pending edit access immediately;
switching back never revives that request. An increase requires a fresh explicit
work request. Cancel and failed saves change nothing. Saved/pending timing is
stated when submitting, and ordinary tool approvals remain unchanged.

### Response choices

When **you drive with Learning on**, code automatically opens the same five-choice
dialog after each guidance or review response settles. The model is **idle** while
you edit; no model tool or reminder is needed to bring the chooser back.

- **Continue** — move on from an explanation-only step to the next bounded
  guidance step within this task/request. No saved edit is required or claimed
  as reviewed; if the next step needs an edit, the model explains it and pauses.
- **I’ve made the edit** — inspect the relevant saved changes. If correct, give
  the next bounded guidance step within this task/request. If incorrect, explain
  the finding within your assistance level and stay on the step, never auto-fix.
- **Explain that differently** — re-explain the latest guidance, annotation or
  finding using its code, without disclosing more of the solution.
- **Give me a hint** — a smaller actionable hint for the current issue, no edit.
- **I have a specific request** — open a **blank** input, leaving your composer
  draft alone. Only submitting nonblank text starts a request, under existing
  profile and permission checks.

The first four actions are guidance-only under either driver: `edit`, `write`,
spec writes and implementation reports cannot advance them. After each response,
the same chooser returns. None of the choices approves/completes a task or starts
another one. If no step remains, the model says so; completion is still yours.
Saved-edit review compares code read/presented in the guidance with its saved
version. Unsaved, unchanged, missing or uncheckable context asks for a save or
shared context rather than claiming success or moving on.

Esc/cancel, cancelled or blank specific input, and stale replies make no model
call. **Respond** (in the widget/tasks menu while pending) reopens the
same cancelled chooser; it cannot invent a new step. Task, session, profile or
activity changes and newer requests invalidate old choices. An already open
Tasks/Profile control keeps priority at settlement. Without interactive UI,
Pair stays idle and explains that limitation.

Learning is instructional guidance, not an enforceable guarantee about every
sentence: the `edit`/`write` gates above are enforced, while the model's prose
and its restraint from quizzing are instruction-following, and shell effects
stay governed by your permission policy. Optional answers are ordinary
transcript content; Pair keeps no learner score, ability label or private
knowledge record. No measured learning improvement is claimed.

The chooser uses ordinary `select`/`input` dialogs, not a quiz tool or response-style
classifier. Terminal/RPC regressions cover idle settlement and scripted review
loops; a live Emacs edit → review → next-step check remains explicit acceptance.

### What the model can do

Pair controls tool availability and guards `edit`/`write` at the write itself:

- Both drivers get Pi's built-in `read`, `grep`, `find` and `ls`, including
  discovery tools Pi leaves inactive by default. `bash` stays available if it
  was enabled in your ordinary Pi loadout: the model can inspect the project
  and run non-destructive commands while advising you or driving itself.
- Both drivers, and Spec mode, can use installed `pi-web-access` tools:
  `web_enable`, `web_search`, `source_check`, `fetch_content` and
  `get_search_content`. Lazy activation is preserved across turns and profile
  changes; Pair does not activate disabled web capabilities. Queries and URLs
  go to the configured web providers, so keep secrets and private code out of
  searches. Web calls remain subject to your permission policy.
- It asks with `pair_ask`, shows code with `pair_show_code` and proposes profile
  changes with `pair_profile`. Delegation, replacements for Pi's built-in tools
  and unrelated extension tools are refused.
- While you drive, `edit` and `write` are unavailable.
- While the model drives, its guarded `edit` and `write` tools are declared
  before the first model call, including after hand-back or resume. Visibility
  is not permission: execution still requires a live, unpaused request.
  There is no file list to confirm and no `pair_files` tool. Configure
  `pi-permission-system` to allow, ask about or deny those calls.
  Pair does not grant permissions on that extension's behalf.
- File approvals, inside or outside the project, follow your permission policy.
  Pair still protects `.pi/pi-pair` files in every project and refuses a path
  typed inside the project that resolves outside it through a symlink.
- Every `edit`/`write` is checked again just before it lands. The file
  must not have changed since the model's first edit/write call to it in this
  request or its last write, so subsequent saved edits win. With a connected editor it must have no unsaved changes;
  a check that fails or cannot be made blocks the write. `write` never replaces
  an existing file. Your ordinary permission prompts and other extensions'
  refusals still apply.
- Notes on the model's changes go only on lines it changed.
- Edit access ends when the turn ends, when you send another message, when
  you choose to drive and on Exit Pair. A message queued before Exit Pair
  reaches the model stale and cannot edit; a new one afterwards is ordinary Pi.

**Shell safety belongs to your permission policy.** Configure
`pi-permission-system` to allow inspection and ask or deny destructive commands.
Pair does not classify shell commands or enforce a read-only shell. Its stale-file
and unsaved-buffer checks guard `edit`/`write`, not shell effects;
without a restrictive permission policy, bash can bypass those checks.
Stale or paused Pair requests cannot run shell commands or web tools.

Reads and searches can name any path the Pi process can read, outside the
project included, subject to your permission policy.

`read` sees the saved file. When your editor holds unsaved changes to it, or
cannot say, Pair tells the model, which asks you to save or to share the part
that matters (in pi.el, select it and use `pi-add-context`). There is no
automatic syncing of unsaved buffers.

### What the model is asked to do

Each model call carries a short contract built from the profile: do only what
you asked, with no other changes or actions however helpful; mention anything
else worth doing in one line and ask; your words for this turn win over the
profile, so "don't edit yet" means no edit; assistance and checkpoints as above;
use shell only for non-destructive inspection and checks, never to edit files
or bypass a refusal. For changes or correctness claims, report actual checks
and material verification gaps, never implying that unrun checks passed. Ordinary
explanations should omit routine “No files edited or checks run” footers.
These are instructions, not gates. How well a model follows them is checked
in live conversations, not by the tests.

While you drive, a request to create or edit a file should get an explicit
“I can’t edit files in user-driving mode,” followed by guidance within your
assistance level—not a silent hand-off or an unsolicited driver change.
Code-adjacent guidance should use one `pair_show_code` **annotate** call with
all relevant ranges and their complete explanations, within the assistance
limits. Chat adds only context not already in the notes. **Show** remains for
deliberately note-free pointing, never a highlight-first prelude to an explanation.
Without `present` support, or if presentation fails, give the explanation with
`path:line` in text instead; do not claim the notes appeared.

Pair neither requires nor detects Ponytail or other response-style skills.
If another prompt requires a footer on every reply, this optional instruction
is recommended in your own guidance or as a customization of that prompt:

> For ordinary explanations, omit routine no-edits/no-checks footers. For changes
> or correctness claims, report actual checks and material verification gaps or
> risks. Never imply that unrun checks passed.

This is a prompt-level preference, not a guaranteed override of other instructions;
higher-priority requirements still apply. Pair does not modify installed skills.

### Hand-back and checks

Four independent events matter:

- **Pause/end request:** checkpoint controls how much of this request the model
  tackles before pausing. Settlement always expires edit access, even when full
  review is deferred. Nothing automatically continues the model or starts another task.
- **Present full review:** normally at **task hand-back**, with brief interim
  summaries. `pair_report` hands the task back as implemented, with the checks the testing method calls for, or blocked;
  it is not needed at every interim pause. An explicit full-review request can
  present earlier. Without a spec, the current request is the review boundary.
- **Testing:** writing/running tests follows the profile's Testing choice, your
  instructions and normal permissions, not the review banner. Pair does not
  certify checks. Runtime file/editor safety validation still runs independently.
- **Complete task:** only the developer marks it done; pausing, reporting and
  showing review never do that.

For trivial prose/documentation changes, prefer a concise summary without
unsolicited annotations or a full review banner. The model reports `review: false`
only when all work being handed back is trivial and full review was not requested;
this transient intent is not a saved preference or a filename classifier. Explicit review still works. Zero effective changes get no
full review. Failures, interruptions, later external changes and material
verification gaps stay visible immediately, even when review is deferred.

Within a task, session-local change records retain request IDs. Contiguous model
versions can share a diff; a developer's intervening edit is never folded into it.
Full review names the recorded versions/spans, new or emptied files and changes
since those versions. Notes go only on model-changed lines that still match its
version; use text for historical or externally changed code. Evidence grants no
write access, survives another request in the same task, and resets on changed
spec/task scope, completion or session restoration. It is not persisted.
At consequential full review, annotations explain what changed, why and how it
connects; without annotated presentation, use `path:line` plus the explanation.
The Learning saved-edit response gate remains independent and still returns
after each eligible guidance/review response.

Pair does not measure what you learn; passing tests and accepted changes are not
treated as understanding.

The profile group labels **Driver**, **Pause**, **Assistance** (only while you
drive) and **Learning**. These are saved settings, not permission grants or a
claim that a running request adopted new settings. **Changes awaiting review**
appears for an actual full review presentation, not merely because a request
attempted a write; the next request clears it without marking a task done.
At narrow widths, driver and pending review take priority over long names and
secondary settings. Controls wrap without mixing with metrics; full text remains
available through help text. Extremely narrow windows must still truncate text.

## Editors

Plugins live in `editors/<editor>/` and speak the protocol in
[`protocol/`](protocol/README.md).  Every feature also works without one:
Pi cites `path:line` in text instead of highlighting it.  A frontend running
Pi in RPC mode asks for the editor handshake by setting `PI_PAIR_EDITOR` (to
its name) in Pi's environment.

With a capable editor, `pair_show_code` is available whenever Pair is on,
including Home before choosing a profile, spec or task. Presentation grants
no edit access. Each editor has a setting to keep it available with Pair off;
in Emacs, `pi-show-code-when-off`.

| Editor  | Status                                                                                       |
|---------|----------------------------------------------------------------------------------------------|
| Emacs   | Optional [Emacs add-on](editors/emacs/README.md), requiring standalone [pi.el](https://github.com/Cmdv/pi.el) 0.2.0+ |
| VS Code | Planned: [`editors/vscode/`](editors/vscode/README.md)                                       |
| Zed     | Planned: [`editors/zed/`](editors/zed/README.md)                                             |

The Emacs frontend, Emacs add-on and Pi backend are three separate
installations. Installing this Pi/npm package ships `editors/emacs/`, but does
not configure Emacs's load-path or enable the add-on. Its documented plain
Emacs and Doom setup explicitly opts in before launching a child. Existing
children require a deliberate restart; Pair exit is not editor disconnection.
See [safe upgrades and editor safety](editors/emacs/README.md#safety-and-upgrades).

## Develop

```sh
npm install
npm test        # node --test
npm run check   # tsc
```

Tests focus on permissions, file safety, profile/request lifecycle, and usable
editor controls (drafts, focus, navigation), not emoji, exact colours or repeated
menu-layout snapshots.

`npm test` needs no model, network or editor: a deterministic local fixture
provider exercises actual Pi delivery and gates. `test/emacs.test.ts` also
replays the editor protocol with this repository's Emacs add-on and a native
pi.el checkout (`PI_PAIR_EMACS_DIR`, default `../pi.el`). `EMACS` overrides the
executable. It checks actual source origins and the four installation states,
then a real offline handshake/clear without a model. Missing Emacs/frontend
may skip; missing packaged add-on files fail. Native ERT is described in pi.el's
`AGENT.md`; [add-on ERT instructions](editors/emacs/README.md#development-checks)
load their owner-local fixtures explicitly.

`src/menu.ts` defines the shared menu conventions: breadcrumb titles joined by
` › `, a last-row `← Back` below the root, and `─`-only separator rows.
Undefined selection (Esc) closes the stack; Back goes up one level.
Menus with no selectable rows return to their parent (or close at the root).
Actions re-show their menu, including cancelled text inputs. Only a model
request returns `done`; that action records its originating menu for the
settled-turn return. Each caller supplies a revision guard and checks it again
after its own awaits. `parent` is reserved for an action that removed the
current menu's subject (Delete, Mark spec as done, Restore). The core's home,
section, spec-list, spec and task menus all use this helper; no old picker flow
runs alongside it. Tests cover the toy tree and the real menu paths.

## Licence

GPL-3.0-or-later; see [LICENSE](LICENSE).

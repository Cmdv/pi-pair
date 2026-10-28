# pi-pair

Pair with Pi: agree a plan, choose whether the user or model writes code, and
inspect the model's changes without another chat frontend or permission system.

## Install

1. Install Pi **1.3.0** (Node.js 22.19+), then run `pi` and `/login` once:

   ```sh
   npm install -g --ignore-scripts @earendil-works/pi-coding-agent
   # macOS/Linux alternative: curl -fsSL https://pi.dev/install.sh | sh
   ```

2. Install Pair from this checkout:

   ```sh
   pi install /absolute/path/to/pi-pair
   ```

   For one session instead, use `pi --extension /absolute/path/to/pi-pair/src/index.ts`.
   Do not install and explicitly load the same backend twice. A release-pinned
   install is `pi install git:github.com/Cmdv/pi-pair@v0.1.0`; this README describes
   the current checkout, not a claim that an older tag includes later changes.

3. Restart existing Pi processes after installation or updates. `pi list` shows
   installed packages. An [editor integration](#editors) is optional and installed
   separately; match the backend and editor revisions.

### Extension compatibility

Talk keeps ordinary Pi's tools and instructions, including extension tools.
Task-scoped requests still restrict unsupported tools to preserve their permission
boundary. Before an affected task request, a non-blocking warning names those
tools; details appear in Options while that request is active. Newly registered
unsupported tools trigger another warning. The warning neither enables blocked
tools nor changes another extension's permission rules.

ACP's `compress`, `decompress`, `search_context` and `acp_status` tools from
`npm:billion-context` are supported in task-scoped requests. They use the same
per-tool permission rules as pi-permission-system, not a separate ACP switch or
Options control. Merge entries into the existing `permission` object in either
`~/.pi/agent/extensions/pi-pair/config.json` (global) or
`<project>/.pi/extensions/pi-pair/config.json` (trusted project):

```json
{
  "permission": {
    "compress": "allow",
    "decompress": "allow",
    "search_context": "allow",
    "acp_status": "allow"
  }
}
```

Existing `allow`/`ask`/`deny`, Yolo and scope-override semantics still apply.
ACP delegation and unrelated unsupported tools remain blocked. Task requests
must omit `decompress.toFile`: arbitrary file export would bypass Pair's edit
and diff safeguards; restoring context itself is supported.

### Optional permission policy

Pair works **without a permission extension**. A user who wants additional tool
and shell approvals can optionally install and configure
[pi-permission-system](https://www.npmjs.com/package/@gotgenes/pi-permission-system):

```sh
pi install npm:@gotgenes/pi-permission-system@41.0.0
```

Pair neither installs it nor reads or changes its private configuration. The
user's runtime/permission policy decides whether a tool is allowed, prompted or
denied; package presence alone says nothing about that decision. There is no
assumed universal default. If the user's policy asks about Pair tools, allowing
individual tools is the user's choice, not a second Pair setup requirement.

- **Permission-system 41:** effects are unavailable while Pair or Spec is working,
  including allow/YOLO modes. Its decision events do not identify the originating
  tool call, so Pair cannot reliably revoke the right request after a refusal.
  Local read-only tools remain available, subject to the existing permission policy.
  Pair neither bypasses approvals nor guesses refusal categories from error text.
- **No permission extension:** Pair-owned guarded writes and workflow tools remain
  available within an active request. Unsupported effect tools stay unavailable.

A permission denial must not be retried through another tool or shell command.
An ordinary invalid tool input, such as unmatched edit text, can be corrected
within the same active work after inspection; it is not a permission denial.

Shell, model-run checks, web research and other external effect tools are currently
unavailable during Pair/Spec work: they lack supported request-bound execution
and refusal integrations. Ordinary Pi outside Pair keeps its original tool set.
A prompt is not a sandbox.

## Keyboard focus

Pair opens ready to type in Pi's prompt. In Pair navigation, **`i`** focuses
that prompt again. **Shift+Esc** returns to Pair without discarding the draft.
Sending or queueing a message keeps prompt focus, including when it opens Chat.
The inactive prompt keeps its size but mutes its text/borders and hides its
cursor highlight, so switching focus does not move the layout. Pair itself stays
fully coloured and readable while composing. Plain **Esc**
still stops a running model; use **`b`** to navigate back while it runs. Dialogs,
forms and filters retain their own input. `/` and Ctrl+/ no longer switch focus.
**Ctrl+Alt+/** still switches between Pair and native Pi chat.

Chat highlights user prompts and model replies with separate backgrounds and
labels Plan, Work and Learn context in each message header. Tool calls stay on
one unboxed line with status icons. Click the row, or select it and press Tab,
to expand/collapse its full input and output. Collapsed paths use non-link
breadcrumbs; expanding restores the original paths and their terminal links. Replies keep Markdown formatting. Its scrollbar appears while scrolling and hides after one second
of inactivity, matching Pi's auto mode. The Chat navigation shortcut is **`c`**.

Shift+Esc needs a terminal that reports modified Escape distinctly. The VS Code
companion supplies that sequence for its own terminals. In Emacs, Pair navigation
enables the configured host leader (Doom's leader, otherwise SPC); **leader π**
opens the launcher menu. See [Emacs setup](editors/emacs/README.md).

## Pair and Specs

`/pair` opens Home. Its two entries are **Pair** and **Specs**:

- **Pair:** work with an approved spec, or without a spec. It starts at once on the
  saved profile, or the starting one (**Coach**, **Light** testing), and asks no
  profile questions first. The first message names the mode.
- **Specs:** create, discuss and agree a plan before implementation.

**Learn** is a mode of the profile, not a separate entry: choose it under Profile.
Entering Pair never rewrites a saved profile.

Home requires no profile and leaves ordinary Pi tools and writes unchanged.
With a capable editor it also offers code presentation, which gives no edit
access. `/pair <name>` opens or creates a spec directly, preserving its saved
profile. Task navigation, resume and next-session handoff keep the saved choice.

**Options** contains Home, **Start work…** (while working), Task list (with a selected spec), Profile and Testing
style (outside Spec) and Exit Pair. In the terminal, **Ctrl+Alt+O** or **`/pair:options`**
opens Options whenever Pair is on. On macOS the terminal must send Option as
Meta for this and Pi's other Alt shortcuts: in VS Code set
`"terminal.integrated.macOptionIsMeta": true` (required for the integrated
terminal); kitty-protocol terminals work as-is; in iTerm2/Terminal.app enable
"Option as Meta/Esc+". **← Back** goes up a menu; **Esc** closes it. Idle menus and Profile share
the bottom composer, with previous selections/input restored on cancellation.
Busy controls stay independent of model questions and permission prompts.
Opening/browsing Tasks or Profile starts no model call. Explicit work or plan
changes wait until current work finishes, then their captured context is checked
again. A newer message, changed scope or Exit Pair cancels stale pending work.

Only `/pair` is registered. Editor shortcuts use `/pair --control <action>`;
old `/pair:*` commands are refused. Exit Pair cancels pending work, stops active
Pair editing and restores ordinary Pi; it does not disconnect the editor.

Status identifies the activity, task and saved profile, for example:

```text
Pairing: flow · Task: 11 (2 of 4) · Driver: model · Pause: after requested work · Learning: off
```

`11` is the task ID and `2 of 4` its position, not a completed count. **Tasks:
all marked done** neither closes the spec nor says changes were reviewed. The
terminal and Emacs compact this into an activity/context strip; narrow layouts
prioritize the driver, user review and task over long names. Metrics stay separate.

## Specs

Spec data, task stages and the profile live in
`.pi/pi-pair/specs/<name>.state.json`. The matching `<name>.md` is a **generated
view** for reading: make changes through discussions and menus, not by editing
either file. Hand edits to Markdown are not imported and may be overwritten.
**Show spec file** regenerates the view, including if it is missing. Lists show
newest first; archived specs stay under **Archived specs**.

1. Choose **Specs → New spec** and enter a name. Blank/cancelled input creates
   nothing. The editor opens the generated view once; task navigation does not
   reopen it automatically.
2. **Set the goal…** produces task titles, short summaries and open questions.
   Code rejects implementation detail and model-authored ordering at this stage.
   Spec plans; it cannot implement source changes, run shell commands or delegate.
   Local reading remains available; unsupported external research stays unavailable.
3. Open a task and choose **Discuss task…**. Iterate on its direction in chat;
   investigate only what the current decision needs. **Answer open questions**
   saves decisions locally, without a model call. Continue discussion explicitly
   if needed. Answers never approve a task, even when every question is answered.
4. Once its questions are settled, **Prepare task brief** compiles the discussion
   into one concise **Task** implementation brief: outcome, settled constraints,
   observable verification and useful pointers. There is no fresh source/web
   research in this step; saved task details remain available for dependency
   checks. If new questions arise, code saves only those outline/decision updates,
   leaving any existing brief untouched. After saving, compilation stops for user
   review. Its status is **ready for review**, not approved. **Approve task** accepts
   that brief; preparation is content generation, not a second approval.
5. Once **every task is approved**, **Approve spec & start pairing…** is available,
   even if an order has not been chosen. The model suggests an implementation
   order using saved task dependencies, without source/web research or task
   rewrites. The profile screen shows that order. **Submit** saves the profile,
   approves the spec and starts its first unfinished task; cancelling starts
   nothing and leaves the spec unapproved. **Change task order…** lets the user
   override the sequence and confirm **Save order**, without another model call.
   Task IDs stay stable. A retry reuses the saved order instead of asking the
   model again. **Reopen spec for editing** withdraws spec approval and returns
   to planning without discarding task approvals, completion or the profile.
6. **Reopen discussion…** revisits an approved task; **Make changes…** from the list
   discusses the plan. Focused planning and implementation receive the selected
   task plus other task summaries as an impact map, not every detailed plan.
   `pair_read` fetches another saved task only when its detail is needed; it grants
   no write access. Each related-task write still asks permission and shows the
   proposed change. Existing briefs can be patched directly, without another
   compilation. Edits need task approval again; unresolved questions leave a draft,
   while a complete brief with settled decisions is ready for review. Untouched
   tasks retain approval/completion. Goal changes reopen all tasks. Content
   changes also require ordering and spec approval again.
7. In Pairing, **Implement task** or **Implement task with instructions…** starts
   the chosen task under the profile. **Mark task as done** is a separate user
   action; **Reset task** corrects a mistaken mark. **Make changes…** reopens the
   same plan for Spec discussion, rather than implementing it automatically.

**Archive spec** moves the plan to **Archived specs**, keeping its records;
archiving does not complete its tasks. With unfinished tasks, confirmation makes
that distinction explicit. **Restore** reopens the archive. **Delete spec**
confirms deletion of both files after editor checks; Pair cannot undo it.
Archiving/deleting the active spec leaves Home.

In short: **prepare** writes a brief; **approve task** accepts its content;
**approve spec & start pairing** chooses a profile and starts implementation;
**mark task as done** records completed work; **archive spec** shelves the plan.

Questions use `- [ ] Q1:` and optional `  - Options: a | b | c`. New authoring
uses only Summary, Task and Questions, rather than duplicating requirements in
separate research/solution/checklist sections. Older saved sections remain
readable and are not automatically deleted or rewritten. Spec says **what to
verify**, not when tests must be written: that belongs to the testing style. Code owns task stages
(draft, ready for review, approved, done) and an internal revision for delayed-action
checks. There are no model-supplied content hashes. Invalid saved data blocks
advancement; editor buffer checks and revision checks prevent stale actions
from overwriting newer code-owned changes.

## Profile and user decisions

Ordinary Pair entry uses the saved/default profile. Approving a spec for its
first implementation always asks the user to select a profile before starting.
Change it later under **Options › Profile** (or `/pair --control profile`; Emacs
`C-c C-s`). The Profile dialog has three tabs:

| Tab | Choices and meaning |
| --- | --- |
| **Mode** | **Learn**: the user writes and the model explains concepts. **Coach**: the user writes and the model guides. **Delegate**: the model writes and the user reviews. |
| **Help level** | While the user writes (Learn, Coach): **Hints**, **Examples** or **Solution**. Covers code, investigation and debugging; Delegate ignores it. |
| **Model pauses** | **After each small change** or **After finishing the requested work**. Requested work is the latest user message or selected task; neither starts another task. |

Learn adds concept explanations, not unsolicited quizzes or broader edit scope. A
mode sets only who writes and whether concepts are explained; it leaves help,
pauses and testing as they were.

### Testing style

The testing style is chosen apart from the profile, on a page of ticks under **Options ›
Testing style** (or the task list's **Testing style** row):

```text
[x] Light · run existing tests once, when work is handed back
[ ] Hands-off · no tests unless asked
[ ] With changes · add tests with each change, run them when work is handed back
[ ] TDD · test first, run after every change
────────
[ ] Write new tests with each change
[ ] Write the test before the change
[x] Run existing tests
[ ] Run after every change (unticked: once, when work is handed back)
Save testing
```

Ticking a style sets the parts it names, so ticking **TDD** ticks all four. Any part
can still be changed; when no style matches, the profile reads `tests: custom`.
A part's dependencies follow it: **Write the test before the change** needs the
tests to be written and run, and **Run after every change** needs running, so
unticking what another part needs unticks that part too.

Every `[ ]` row ticks the same way everywhere: **Enter** or **Space** (terminal and VS
Code), **RET** or **SPC** (Emacs), and the cursor stays on the row. **Save testing**
keeps the result (Emacs `C-c C-c` does too); **← Back** or **Esc** keeps what was
saved. The saved choice is stored as two settings, new tests (only when asked, with
each change, or first) and running (never, once when work is handed back, or after
every change). Test first always runs tests at least once. The model runs tests when handing work back,
not at every pause, and does not re-run them without a change since; with User
driving it guides and the user writes the test files. These are model
instructions, not a test-command sandbox. Runtime file safety checks always run
independently of the testing choice. The model cannot propose testing changes.

Selections are unsaved until **Submit**; Cancel saves nothing. `(current)` marks
the saved value, `(proposed)` a model proposal. Submitted settings apply to the
**next user message or task start**, except leaving **Delegate**, which stops
model edits immediately. Switching back never revives old edit access. With a
spec, the profile is saved there; without one it is kept with the session and
survives a reload. Specs saved with the earlier testing names (`on_request`,
`run_existing`, `alongside`, `test_first`) read as Hands-off, Light, With changes
and TDD. `pair_profile` only proposes a mode, help level or pause choice with a
reason; it cannot submit for the user or change the permission policy.

Real model-authored decisions use an explicit **Pair question**, not a question
hidden at the end of a reply. `pair_ask` offers one to five questions with two to
five distinct options each, the recommendation first and marked, plus **Other…**
for a typed answer. Terminal/editor tabs support revisiting answers and Submit;
a single question submits when answered. Other supported frontends use sequential
dialogs. Without interactive UI, the model must explain that limitation and ask
one clearly labelled question in text, without claiming a dialog appeared.

The model inspects code instead of asking what code can answer. Required decisions
wait for an answer. Skip/cancel or blank typed input gives no authorization; the
model must not reopen that question in chat or another dialog. Essential missing
input leaves the specific action blocked until fresh user instructions; only a
low-risk assumption within existing authority may be stated and used. Late
answers cannot transfer to another request, session, task or profile. An answer
is not task approval, a tool permission, a profile switch or unrelated edit/test
authorization. Under a restrictive testing style, required new tests need explicit
user authorization through this same question UI; the answer does not change the
testing style. Prompt instructions guide this behaviour; Pair does not classify
assistant prose or mechanically force every possible question into a dialog.

### Learn's response chooser

With **User driving and Learning on**, code opens the existing chooser after a
guidance response finishes; Pi stays idle while the user edits:

- **Continue:** next bounded guidance step; no saved edit is required or claimed
  to have been checked.
- **Check user changes:** inspect the relevant saved user edit; explain a finding
  and stay on the step if incorrect, without fixing it automatically.
- **Explain that differently:** re-explain the latest guidance/finding.
- **Show a hint:** a smaller hint within Assistance, without editing.
- **Enter a request…:** blank local input, leaving the chat draft alone. Only
  nonblank submission starts work under the current profile and permission policy.

The first four remain guidance-only under either driver. Missing, unchanged,
unsaved or uncheckable user changes are not a successful check. Cancel/blank input
starts no model call; **Respond** reopens the same pending chooser. New work or
changed scope invalidates stale replies. The model must not duplicate this chooser
with `pair_ask`; legitimate unrelated decisions still use Pair questions. None of
these actions approves/completes a task or starts another one. Pair keeps no learner
score and claims no measured learning improvement.

## File safety and recovery

While Model drives an active, unpaused request, normal Pi **edit and write can
change existing source files**. `write` can replace all contents, empty a file,
create it, or rewrite the model's newly created file. There is no new-files-only
restriction, file-proposal tool or second Pair approval. The user's permission
policy still applies, inside or outside the project.

Before each guarded write, Pair checks the captured work, canonical target and
expected saved bytes, checks the editor, then rechecks authority and disk state
immediately before saving. Pair protects its own files and refuses paths typed
inside a project that escape through a symlink. A new user message, User-driver
switch, Exit Pair, or changed session/task scope cannot give a late operation
access to a later request.

- **No configured editor:** saved-file protection only. Pair cannot see unsaved
  buffers, including hidden ones; `read` sees saved content.
- **Configured editor:** a working `buffer_state` capability must report the
  target clean. Dirty buffers, missing capability, disconnected/failed negotiation,
  timeout, cancellation or malformed replies block the guarded operation. A failed
  expected editor never silently becomes editor-free operation.
- **Unexpected disk change:** the newer bytes win. The refused operation does
  not undo earlier saved model changes or silently refresh its baseline. Rereading
  alone cannot clear that conflict. Check the file and choose **Options › Start work…**
  with a fresh scope to continue after the normal checks.

The conflict says:

> `<path>` changed while the model was working. This edit was not saved, to protect
> the newer changes. The user can check the file and send a new request to continue.

Save relevant unsaved buffers before retrying; reconnect/update an unavailable
editor before requesting further writes. Reads of dirty/uncheckable buffers warn
that the model has only the saved file; explicitly share relevant unsaved context
if needed. No automatic buffer syncing, save, rollback or safety-bypass retry occurs.

**Lifecycle is enforced at execution, not only in prompts.** Reporting work closes
its authority immediately, including sibling calls and work waiting on editor
checks. Tool calls retain their originating request; they cannot adopt a newer one.
A safety refusal records a blocked outcome without a model report and revokes all
remaining effects, including questions, profile proposals and code presentation.
Local read-only inspection remains available. Ordinary discussion, rereading and
profile changes do not restart effects: choose **Options › Start work…** and enter
a fresh scope, or explicitly start a task. Current safety and permission checks
still apply. Refusal state survives session restoration.

A declined related-task write blocks that target for the request, not unrelated
already-authorized work. Approval covers only the proposed write and is consumed
once. Late answers cannot transfer to another request. Invalid inputs remain
recoverable; they are not guessed to be safety or permission refusals.

Shell/web tools stay unavailable until a supported execution boundary exists;
Pair does not claim to sandbox arbitrary commands. Human-run checks remain possible.

## User review, checks and diffs

Four events stay separate:

1. **Pause:** the model stops at the chosen time; finishing its response ends
   edit access. Nothing automatically starts another task.
2. **Present changes for user review:** at the work boundary, the model explains
   changes and actual checks once. `pair_report` records implemented or blocked
   task work, not every interim pause, and never starts an independent model
   self-review. The user inspects the changes and check results.
3. **Testing:** follows the testing style, explicit user authorization and normal
   permissions—not a review notice or a claim that code is correct.
4. **Complete:** only the user marks the task done. Reporting implementation,
   presenting changes, passing checks and approving a plan do not do that.

Ordinary responses stay quiet: no routine “request ended”, repeated file summary,
no-change or deferred-review banner. Tiny documentation edits need only a concise
model summary unless a full presentation is requested. Necessary questions,
problems, partial work, later file changes and material verification gaps remain
visible. Consequential work may show **Changes ready for user review**; blocked
work names the problem and next safe user action instead. Profile/save confirmations
stay where the user acted, rather than being repeated in chat.

Recorded before/after model versions and partial/changed-since flags remain
available even when no banner is shown. An intervening user edit is never folded
into the model's change. Notes explain changed lines only while they still match
the recorded model version; otherwise explanations use `path:line` in text. If
editor presentation fails, no notes are claimed to have appeared. Code guidance
uses one annotated call with complete notes, not bare highlights before explanation.

Permission-linked proposals are unavailable with the unsupported permission
integration; Pair registers no preview authorizer or substitute approval UI.
Recorded changes remain review evidence, never authorization. Supported editor
review presentation and user-invoked diff actions do not approve an edit or
complete a task. After refusal, the model cannot send further editor presentations.

## Editors and records

| Frontend | Current support |
| --- | --- |
| Pi terminal | Pair, Specs, questions and normal guarded source tools; no unsaved-buffer visibility without a configured editor. |
| [Emacs add-on](editors/emacs/README.md) | Separate add-on for [pi.el](https://github.com/Cmdv/pi.el) 0.2.0+, Emacs 29.1+; RPC questions, buffer safety, highlights and notes. |
| [VS Code companion preview](editors/vscode/README.md) | Pi terminal plus **Pi Pair: Start**; file opening, unsaved-buffer checks, native highlights and a lower pane listing the requests that left notes and each request's notes, wrapped explanations and note replies; each note is also a native comment, open only while you look at it. Dirty/uncheckable buffers block guarded writes. |
| [Zed](editors/zed/README.md) | Planned, not verified support. |

An ordinary integrated terminal does not discover its editor. RPC frontends
explicitly set `PI_PAIR_EDITOR`; VS Code uses a launch-owned authenticated bridge.
The companion installs separately from the backend. Its launcher probes the
external Pi executable, offers setup recovery and opens a right-hand editor
terminal; see the [companion setup guide](editors/vscode/README.md).
Pair Exit is not editor disconnection. Code display is available at Home when
the editor supports it; Emacs can optionally keep it
available with Pair off using `pi-show-code-when-off`, set before launch.

With the Emacs add-on: `C-c C-p` Home, `C-c C-o` Options, `C-c C-a` offered task/spec
approval, `C-c C-l` Tasks, `C-c C-s` Profile, `C-c C-x` Exit Pair. Controls preserve
the draft and pending permission/question answers; backend validation remains
necessary. See the add-on docs for installation, note navigation/replies, upgrades
and native UI limitations, and the [protocol](protocol/README.md) for wire contracts.

Saved session entries restore activity/spec/task, not old edit access or unsent
editor drafts. `.pi/pi-pair/logs/<session-id>.log` records decisions and failures;
`/session` identifies the full Pi transcript. Without persistence its path is
`null`. Logs/transcripts can contain private text/code: inspect them before
sharing and keep project-local `.pi/` files out of version control.

<a id="wording-and-workflow-verification"></a>

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and check commands.

## Licence

GPL-3.0-or-later; see [LICENSE](LICENSE).

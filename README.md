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

- **Prompted operation:** existing supported editor previews stay attached to
  actual permission prompts. The permission UI, not the preview, owns approval.
- **YOLO or allow-without-prompt:** no new Pair approval, diff toggle or automatic
  per-edit editor diff is added. Pair's file/request safeguards still apply.
- **No permission extension:** normal Pi tool behaviour remains subject to Pair's
  safeguards while working in Pair; arbitrary shell effects are not sandboxed.

A permission denial must not be retried through another tool or shell command.
An ordinary invalid tool input, such as unmatched edit text, can be corrected
within the same active work after inspection; it is not a permission denial.

Optional web research uses `pi install npm:pi-web-access`. Pair supports its
default tool names and lazy activation, without enabling disabled capabilities.
Web-provider configuration and permission policy still apply; never put secrets
or private code into external queries.

## Pair, Specs and Learn

`/pair` opens Home. Its three entries are **Pair**, **Specs** and **Learn**:

- **Pair:** work with an approved spec, or without a spec after choosing a profile.
- **Specs:** create, discuss and agree a plan before implementation.
- **Learn:** the same pairing flow with Learning on and User driving. It does not
  create another session or copy the spec.

Home requires no profile and leaves ordinary Pi tools and writes unchanged.
With a capable editor it also offers code presentation, which gives no edit
access. Cancelling a new work/profile choice keeps the previous activity.
`/pair <name>` opens or creates a spec directly, preserving its saved profile.
Pair/Learn entry applies its explicit learning preset; task navigation, resume
and next-session handoff keep the saved choice.

**Options** contains Home, Task list (with a selected spec), Profile (outside
Spec) and Exit Pair. In the terminal, **Ctrl+Alt+O** or **`/pair:options`**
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

A spec lives in `.pi/pi-pair/specs/<name>.md`, with agreement/completion/profile
state in `<name>.state.json`. Spec lists show newest first; completed specs stay
under **Completed specs**. Markdown without companion state is not listed.

1. Choose **Specs → New spec** and enter a name. Blank/cancelled input creates
   nothing. The editor opens the saved file once; **Show spec file** is the
   explicit later action. Task navigation does not reopen it automatically.
2. **Set the goal…** sends the user's goal to the model, which writes the goal,
   ordered task list and task sections. Spec plans; it cannot implement source
   changes, run shell commands or delegate. Reading and installed web research
   remain available. Routine save/progress confirmations do not add chat banners.
3. A written task opens on its **Summary**. **Answer open questions** uses the
   task's written questions directly from code, without another model call.
   Answers are saved in the task. Answering all questions agrees that task;
   partial answers stay at its menu. **Agree** can also agree a task with open
   questions. Agreement does not approve the whole spec or start work.
4. **Make changes…** from a task is task-scoped; from the list it is whole-spec
   scoped. Saving a changed plan does not approve it. Only the user agrees tasks
   and approves the spec. Source `edit`/`write` cannot change Pair's spec/state.
5. **Approve spec**, available after at least one task is agreed, opens Profile.
   Submit starts the first unfinished task; cancelling starts nothing and keeps
   the spec approved. **Unapprove spec** returns to planning without losing task
   agreements, completion or the saved profile. If all tasks are done, approval
   stays at the menu without starting work.
6. In Pairing, **Implement task** or **Implement task with instructions…** starts
   the chosen task under the profile. **Mark task as done** is a separate user
   action; **Reset task** corrects a mistaken mark. **Make changes…** reopens the
   same plan for Spec editing, rather than implementing it automatically.

**Mark spec as done** is separate again: it moves the spec to Completed specs,
keeping its records. With unfinished tasks, confirmation leaves those tasks
unfinished. **Restore** reopens the spec. **Delete spec** confirms deletion of
both files after editor checks; Pair cannot undo it. Completing/deleting the
active spec leaves Home.

A task contains Summary, Task, Research, Proposed solution, Questions, Edge cases
and Done when. Summary may fall back to the first Task paragraph. Questions use
`- [ ] Q1:` and optional `  - Options: a | b | c`; edge cases use `- [ ] E1:` with
Expected and Check outcomes. Spec says **what to verify**, not when tests must
be written: that belongs to the profile. Manual task edits reopen its agreement;
Goal edits reopen spec approval; Order is advice and reopens neither. Invalid
Markdown/state blocks advancement. Saved-version and unsaved-buffer checks also
protect spec updates; a stale rewrite cannot silently drop newer work.

## Profile and user decisions

The five Profile tabs are:

| Tab | Choices and meaning |
| --- | --- |
| **Who's driving** | **User** writes code, or **Model** edits for the active requested work. |
| **Assistance** | While User drives: **Hints**, **Examples**, or **Solution**. Covers code, investigation and debugging; does not affect Model driving. |
| **Model pauses** | **After each small change** or **After finishing the requested work**. Requested work is the latest user message or selected task; neither starts another task. |
| **Learning** | **Off** or **On**. Adds concept explanations, not unsolicited quizzes or broader edit scope. Older profiles without this field mean Off. |
| **Testing** | **Only when the user asks**, **Run existing tests**, **Add tests with changes**, or **Test first (TDD)**. Controls test creation/running, separately from pause timing. |

Run existing tests adds no tests. Add tests with changes adds/runs relevant tests;
Test first establishes a failing test before the smallest passing change. With
User driving, the user writes test files and the model guides within Assistance.
Testing defaults to Run existing tests; it is a required saved field. These are
model instructions, not a test-command sandbox. Runtime file safety checks always
run independently of the Testing choice.

Selections are unsaved until **Submit**; Cancel saves nothing. `(current)` marks
the saved value, `(proposed)` a model proposal. Submitted settings apply to the
**next user message or task start**, except switching to **User** stops model
edits immediately. Switching back never revives old edit access. With a spec,
the profile is saved there; without one it lasts for the session. `pair_profile`
only proposes a change and reason; it cannot submit for the user or change the
permission policy.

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
authorization. Under a restrictive Testing choice, required new tests need explicit
user authorization through this same question UI; the answer does not change the
Testing profile. Prompt instructions guide this behaviour; Pair does not classify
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
  alone cannot clear that conflict. Check the file and send a **fresh user request**
  to continue from its current saved contents after the normal checks.

The conflict says:

> `<path>` changed while the model was working. This edit was not saved, to protect
> the newer changes. The user can check the file and send a new request to continue.

Save relevant unsaved buffers before retrying; reconnect/update an unavailable
editor before requesting further writes. Reads of dirty/uncheckable buffers warn
that the model has only the saved file; explicitly share relevant unsaved context
if needed. No automatic buffer syncing, save, rollback or safety-bypass retry occurs.

**The shell is not sandboxed by these guards.** The model is instructed to use it
only for non-destructive inspection/checks, never for file edits or to bypass a
refusal. Pair does not classify arbitrary shell commands or enforce a read-only
shell. The user's runtime/permission policy still matters even when a permission
package is optional. Stale/paused Pair requests cannot run commands or web tools.

## User review, checks and diffs

Four events stay separate:

1. **Pause:** the model stops at the chosen time; finishing its response ends
   edit access. Nothing automatically starts another task.
2. **Present changes for user review:** at the work boundary, the model explains
   changes and actual checks once. `pair_report` records implemented or blocked
   task work, not every interim pause, and never starts an independent model
   self-review. The user inspects the changes and check results.
3. **Testing:** follows the Testing choice, explicit user authorization and normal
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

**Diff policy is unchanged.** Existing supported editor previews belong to actual
permission prompts. Pair adds no diff toggle, synthetic approval or automatic
per-edit editor diff for YOLO/no-prompt operation, and no automatic completed-change
diff workflow. Existing Pi tool output and user-invoked editor/diff actions remain
unchanged. Opening/closing a diff is only display—not approval, a model check or
task completion. [Emacs previews](editors/emacs/README.md#permission-linked-diffs)
are native frontend behaviour; Pair's v1 adapter has no diff method. VS Code
currently has no preview support.

## Editors and records

| Frontend | Current support |
| --- | --- |
| Pi terminal | Pair/Spec/Learn, questions and normal guarded source tools; no unsaved-buffer visibility without a configured editor. |
| [Emacs add-on](editors/emacs/README.md) | Separate add-on for [pi.el](https://github.com/Cmdv/pi.el) 0.2.0+, Emacs 29.1+; RPC questions, buffer safety, highlights and notes. |
| [VS Code companion preview](editors/vscode/README.md) | Pi terminal plus **Pi Pair: Start**; file opening, unsaved-buffer checks, native highlights and a lower pane with compact locations, wrapped explanations and note replies. No native Comments view is required. Dirty/uncheckable buffers block guarded writes. |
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

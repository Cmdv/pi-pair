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

## Start and stop

Pair is **off by default**, including its permission system and editor connection.
Installing or loading the extension does not enable pairing.

- **`/pair:start`** starts Pair and opens Home.
- **`/pair:stop`** stops Pair, cancels its active requests, questions, approvals and
  queued work, disconnects its editor bridge, and restores native Pi tools and UI.
  Pair tools and shortcuts stay unavailable until you explicitly start it again.

These are the only two Pair entries in Pi's slash-command menu. There is no
bare `/pair`, `/pair-stop`, or other alias. `/pair:start <name>` can open an
existing named plan. Stopping keeps saved plans, notes and progress.
Resuming a session does not implicitly enable Pair. `pi --pair` is an explicit
startup opt-in used by the editor launchers; ordinary `pi` leaves Pair off.

While Pair is running, **Ctrl+Alt+/** only hides/shows its view. It does **not**
stop its permission system or queued work; use **`/pair:stop`** to turn Pair off.
Other installed permission extensions remain under their own control.

### Extension compatibility

Registered extension tools, including newly registered tools, use Pair's normal
permission policy during active requests. There is no package/source allowlist:
**a missing rule asks**, an explicit allow runs, and a deny blocks. Pair's native
tool availability and request-lifecycle checks still apply.

ACP's tools from `billion-context` need ordinary tool rules, not an authorizer
integration or separate Options switch. For example, merge these entries into
the existing `permission` object in either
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

The same policy applies to other extension tools. Task requests must still omit
`decompress.toFile`: arbitrary file export would bypass Pair's native edit/diff
safeguards; restoring context itself is supported. Approval of an extension tool
is not a sandbox: Pair cannot enforce native file-safety guarantees inside
arbitrary extension implementations.

### Pair's permission policy

Pair includes its own permission gate; no separate permission extension is
required. It is active only after you start Pair, including while its view is
hidden. It handles tool rules, shell approvals and edit/write diff decisions.
Before start and after `/pair:stop`, Pair does not load or enforce its policy,
ask for approvals, check editor buffers, or restrict other extensions' tools.

Configure Pair in `~/.pi/agent/extensions/pi-pair/config.json` or the trusted
project's `.pi/extensions/pi-pair/config.json`. The first explicit Pair start
creates the global file if absent, with `{"permission":{"*":"ask"}}`; an
existing file is never replaced. `PI_CODING_AGENT_DIR` changes the global root.
Global, trusted project and session rules compose; Options shows the config
location and keeps its existing scope, diff-review and Yolo controls.

See **[Permission configuration](docs/permissions.md)** for the rule format,
shell/MCP/skill examples, dialog keys, timeouts, notifications, logs and defaults.
Pair adapts pi-permission-system's config conventions, not its third-party
authorizer or subagent-forwarding APIs.

If pi-permission-system is also installed, it runs independently and may still
ask when Pair is off. While Pair is running, it can offer to import that
extension's rules, never its Yolo or authorizer settings. This requires an
explicit user choice; installing Pair does not take over another extension.

A permission denial must not be retried through another tool or shell command.
An ordinary invalid tool input, such as unmatched edit text, can be corrected
within the same active work after inspection; it is not a permission denial.

Shell, web research and other extension tools reach the same policy gate during
active requests. Approval does not waive Pair's native request/driver, saved-buffer
or final write checks. Ordinary Pi outside Pair keeps its original tool set.
A prompt is not a sandbox.

## Keyboard focus

Pair starts in navigation with Pi's prompt collapsed to its two border lines.
**`i`** or clicking the prompt opens it; **Esc** returns to Pair without
discarding the draft. Opening unfolds upward and closing folds downward in a
brief row-by-row transition. The top border keeps status on the left and a
compact destination on the right: **Send to Work · i Write**, changing to
**Send to Work · Esc Back** while composing. The **i/Esc** key is red. Busy
requests show **Queue to** instead; commands and pending page inputs keep
their own labels. Work's idle status (such as **handed back**) stays fixed here,
while Pi's native working/retry/compaction indicator takes priority. The native
working loader remains here alongside the temporary conversation activity row.
Typing and held cursor keys use Pi's immediate editor render path; unchanged
Pair history is reused instead of repainted for each key.
A short orange double-line segment (`──════────`), two characters in
from the left of the bottom border, marks a retained draft.
Sending or queueing a message keeps prompt focus, including when it opens Chat.
Pair itself stays fully coloured and readable while composing. In navigation,
**Esc** goes back or closes the current view; at a root page it stays there.
It never aborts the model. **Ctrl+C** stops the running model from either Pair
or the prompt. From Pair navigation it also opens the prompt, even when idle,
without bypassing a modal. It never clears the draft or exits.
Selected text still takes priority for Ctrl+C copying. Autocomplete, dialogs,
forms and filters retain their own Escape handling. Hidden or stopped Pair
leaves native Pi keys alone. `/` and Ctrl+/ no longer switch focus.
**Ctrl+Alt+/** still switches between Pair and native Pi chat.

Buttons use a shared Graphite palette, independent of Pi's message colours.
Keyboard focus on buttons uses the lighter grey shade with bold text and a
slim marker. Boxed cards keep their normal background and use a vibrant cyan
border for focus instead of a filled surface. Boxed lists select their first item
directly and keep that cyan border while navigating their rows; the filter header
is not a separate keyboard stop (use **`f`** or click it to filter).
Shortcuts use a soft red. Mouse movement does not change selection; there is no hover handling.

Conversation headers distinguish **You** in green from **Model** in blue.
Bodies use very subdued matching tints and normal readable text. **Pi** warnings are yellow;
failures are red, while cancellation stays a warning. Note blocks stay grey;
completed notes stay green. Pair adapts these surfaces to light or dark themes.
Chat labels Plan, Work and Learn context in each message header. Work shows
messages, notes and file edits/writes only; reads, commands and helper tools stay
in native Pi chat. Work and Plan/task also show one transient activity spinner as
the **last line of the conversation**, alongside Pi's native prompt loader: **Reading a path…**, **Running a command…**,
**Updating plan…**, **Thinking…** or **Replying…**. It updates in place, is clipped to
one physical line, belongs to the active plan/task, and disappears on completion
or when leaving that view. The status adds no tool output, private
reasoning or completed activity rows to Pair history. Learn keeps the shared saved dialogue and notes.
File changes use one-line summaries with intact, terminal-linkable paths.
Click a change to expand/collapse its content or diff inline; Enter/Tab also toggle
the focused change. Messages and file changes each have a blank line below them.
Handbacks and blockers have distinct headings, Markdown summaries, checks and
changed-file sections. Each message keeps a coloured header and a
quietly tinted body. Mouse selection copies text without the painted rails or
controls, preserving real pipes and code indentation. Dragging beyond the
conversation's top/bottom edge scrolls it; selection stays above the footer and
prompt. Pi's word/line selection and copy-on-select preference are preserved.
**↑/↓** move message focus,
scrolling through a long block before moving beyond it. Cyan marks only the
focused message's left edge. **Page Up/Down** and the wheel/trackpad scroll
within long messages. Empty pane space stays unfilled;
the cyan marker disappears while typing in the prompt. Work and Chat focus the
conversation automatically. In Plan/task split views, click the conversation
or move right past the task controls to focus it; **←** returns to those controls.
Opening chat starts at the latest message. Returning from a note restores the
chat's previous focus and reading position, and scrolling up keeps your place
while new replies arrive. Lists, controls and expanded notes retain their own
keyboard navigation. The Chat shortcut is **`c`**.

Every Pair scrollbar—pages, chat panes, notes, dialogs, lists and permission
details—shows both its rail and thumb only during user scrolling, then hides
after one second of inactivity. Opening, resizing or following new messages
does not reveal it. Work and Chat use the full available width; Plan/task chat
panes reach their lane's right edge. Chat scrollbars overlay the final column,
like Pi's chat, so they reserve no gutter and never change the text wrapping.
Other views keep their fixed scrollbar gutter.
Chat has no Back button: use **Esc** to leave the prompt without stopping work,
then **Esc** again to go back. **Ctrl+C** stops the model and returns focus to
the prompt.

Work uses the full chat width. **View plan** keeps the attached plan and its tasks
available read-only, including task text, answers and model briefs. **Add task**
on the Plan screen, or an explicit request in Work chat, can append complete new
tasks without another approval cycle. Existing tasks and their approvals stay
unchanged, completed tasks cannot be edited, and additions do not start or switch
tasks. **View plan** is also in Library/item menus and is the first choice in Plans, separate from
**Open work**. Viewing the current plan preserves the active Work task; viewing
another item's plan opens it in its own new or last session without starting work.
Work footer
actions depend on the driver and task status: while the model is working, only
view/navigation actions appear; completion appears at handback, not a checkpoint
or blocker. See the [mode/status action table](docs/work-ui.md).

Fixed footer actions in Work and Notes are plain
text links with red shortcut letters on a full-width background matching the
header, not individual buttons or part of the scrolling conversation. They are
mouse/shortcut targets, not arrow-navigation stops, so scrolling never highlights
a remembered footer action. **Keys** and
**Options** are right-aligned beneath the page tabs; both open modals, so
Options is not a bracketed page tab. **`n`** opens the current work's open notes;
**`a`** opens this chat's notes in first-appearance order, including done notes.
Notes start as small boxes, with actions hidden until expanded. Click one, or press **Tab/Space**, to expand or
collapse it. One note opens at a time: **↑/↓** and the wheel scroll its content,
while its own action footer stays visible. Collapsing restores list navigation.
Expanded cards never exceed the available page height, and their scrollbar
appears only while scrolling, then hides after one second. **Tab** and **Back** stay
fixed in the footer strip immediately above the prompt border. **Enter** focuses
the real editor at the note's current source range; the saved code stays unchanged.
This requires the updated editor integration's `open_location` capability: rebuild/
reinstall the VS Code companion and start a new Pair terminal after updating it.
Breadcrumbs replace the page heading directly below the two-line logo, on the
normal page background—not in the coloured header. Home keeps its welcome greeting
instead of a breadcrumb. Breadcrumb names are shortened with `...`; the prompt
border names only the destination page, not the subject title. New work names are
limited to 40 characters; older saved names remain readable.

**Shift+Esc** remains an alias for leaving the prompt on terminals that report
modified Escape distinctly. The VS Code companion supplies that sequence for
its own terminals. In Emacs, Pair navigation
enables the configured host leader (Doom's leader, otherwise SPC); **leader π**
opens the launcher menu. See [Emacs setup](editors/emacs/README.md).

## Pair and Specs

`/pair:start` opens Home. Its two entries are **Pair** and **Specs**:

- **Pair:** work with an approved spec, or without a spec. It starts at once on the
  saved profile, or the starting one (**Coach**, **Light** testing), and asks no
  profile questions first. The first message names the mode.
- **Specs:** create, discuss and agree a plan before implementation.

**Learn** is a mode of the profile, not a separate entry: choose it under Profile.
Entering Pair never rewrites a saved profile.

Home requires no profile and leaves ordinary Pi tools and writes unchanged.
With a capable editor it also offers code presentation, which gives no edit
access. `/pair:start <name>` opens an existing plan directly, preserving its saved
profile. Task navigation, resume and next-session handoff keep the saved choice.

**Options** is a modal over the current page, opened with **`o`** in Pair
navigation or the Options control. It contains **Pairing**, **Tests**, and
**Permissions**; changes take effect immediately. Use arrows or **Tab** to move,
**Enter/Space** to select, and **1–3** to jump between sections. **Esc** or **Close**
returns to the same page and scroll position. Permission rule dialogs return to
Options when closed. Opening Options starts no model call.

Only `/pair:start` and `/pair:stop` are registered. Use them to enable Pair or
fully disable it. Stop cancels pending work and active Pair editing, disconnects
the editor bridge and restores ordinary Pi; hiding the view does not.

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
Change it later under **Options › Profile**. The Profile dialog has three tabs:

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

This policy applies when implementing or verifying code changes, or when you
explicitly ask for checks. Read-only requests, explanations and note-only actions
do not trigger tests or project checks just because they happen in Work or finish
a request. Only relevant checks should run; unchanged checks need not be repeated.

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

### Saved lessons

Create a standalone lesson or attach one to an available approved plan. In
**You write + Lesson/Deep**, **Start lesson** begins ungraded reasoning probes,
then saves a small path, its rationale and the current teaching. **Path** (`t`)
shows read/code/answer expectations; it is navigation, not a mastery score.
A taught Lesson reading step waits for **Next** (`e`, or click), which advances
once. A taught answer step can offer **Answer question** (`q`): choices are
shuffled once, no answer is recommended, and grading waits for explicit **Submit
answer**. One submission saves feedback; a separate **Continue** (`e`, or click)
follows either outcome. Incorrect answers request diagnosis/repair, not mastery
or a retry of that question. Code steps link to a real guidance note: write and
save your change, then choose **Check my changes** (`v`, or click). A result is
provisional until the check request finishes. A pass saves source/note evidence
and waits for **Next** (`e`, or click); Next rechecks saved source, editor state
and guidance before advancing once. Failed, interrupted or stale checks never
unlock Next. Deep does not offer unchecked reading. Off, Explain and model driving
preserve saved progress but pause lesson actions. Attached tasks have separate
paths and dialogue; question order, results and discussions resume from Pair
data without the original Pi file. Creation itself starts no model turn, and
lesson navigation never approves or completes a plan task.

### Discussing a lesson

Use **Discuss step** or the normal prompt to ask for a hint, explanation or
application without advancing. Source guidance and its replies remain in Notes
and the same saved conversation. Ordinary decisions still use `pair_ask`; they
are not graded checks or task approvals. Only the available Next/Continue action
changes the saved position; no automatic response chooser or typed "next" is
required. Pair keeps no learner score and claims no measured learning improvement.
Implementation checks and live model/editor acceptance are tracked separately.

### Cross-project learning memory (reviewed observations)

**Options → Learning memory → Manage memory** provides an optional, user-wide
record, **disabled by default**. You can choose a custom location, inspect and
correct observations, Forget a topic/everything, and review private backup imports
or export a new backup. Global observations survive lesson deletion and package
removal; Forget removes the selected global data, not local lesson histories or
external backups.

Enabled human-driven lessons can propose compact observations from real saved
reasoning, submitted questions or settled code checks. You review the local
evidence and exact global draft, edit its text/assistance or reject it, then
explicitly Save. No observation is saved automatically; self-report is not a
demonstration, and prior code/question outcomes cannot be relabelled.
An enabled lesson can explicitly recall up to six dated observations for one
concept/context grounded in its current request. Matching is conservative: both
conceptual labels must match after normalization, not a broad semantic search.
These are hypotheses for initial probes and connections—not mastery, local
reasoning or a reason to skip current application checks. Forget, disable,
correction or location changes invalidate a request that consumed old memory.
See
[Learning memory](docs/learning-memory.md) for platform paths, privacy, concurrency
and retention details.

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
- **Preview-only failure:** if opening the editor's visual diff fails or times
  out, the exact proposed diff remains reviewable in Pi's permission prompt.
  Preview cleanup is best-effort and cannot discard your decision. This does
  **not** bypass `buffer_state`, saved-byte or final execution checks.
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

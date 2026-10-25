# Pair for Emacs

An optional add-on to [pi.el](https://github.com/Cmdv/pi.el), not another chat
frontend. It uses the same session, single merged chat buffer and RPC process.
Native Pi, including its optional Doom layer, does not require this package.

## Three installations

1. **Native Emacs frontend:** Pi **0.2.0+**, with Emacs **29.1+**. Version 0.1.0's
   bundled adapter is not compatible with this extracted package.
2. **This Emacs add-on:** `pi-pair.el` and `pi-pair-show.el` from this directory.
   Its package metadata declares the frontend dependency; direct loading also
   rejects an older frontend. Both files must be available together.
3. **External Pi backend:** install this repository as a Pi package, separately:

   ```sh
   pi install /absolute/path/to/pi-pair
   ```

   Alternatively load its `src/index.ts` through Pi's `--extension` option.
   Do not install and explicitly load the same backend twice. Backend setup and
   permission-policy configuration are in the [root README](../../README.md).

Pi/npm installation may distribute these Lisp files, but it does **not** add
them to Emacs's `load-path`, enable editor integration, or install the frontend.
Use a revision of each checkout containing the versions above; installing an
older release tag does not provide this interface.

### Plain Emacs first

With both checkouts (or equivalent installed Lisp directories) available:

```elisp
(add-to-list 'load-path "/absolute/path/to/pi.el")
(add-to-list 'load-path "/absolute/path/to/pi-pair/editors/emacs")
(require 'pi)
(global-set-key (kbd "C-c c") pi-command-map)
(require 'pi-pair)
(pi-pair-setup)                 ; before M-x pi
```

No Doom, Evil, Company or test directory is needed. The paths are explicit
installation choices; runtime libraries do not search sibling/npm locations.
Then `M-x pi` launches an opted-in child. `C-c C-p` opens Pair's backend menu
when `/pair` is available, including before Pair activity starts.

Requiring the add-on alone does not opt in. `pi-pair-setup` is idempotent and
enables existing and future chats without launching or restarting any child.
For just one chat, use `M-x pi-pair-mode` in that chat instead of global setup.
An already-running child needs a **deliberate** `/reload` or native restart to
negotiate; merely enabling the mode does not renegotiate. Configure
`pi-show-code-when-off` before launch when you want code display outside Pair.

### Optional Doom

In `packages.el`:

```elisp
(package! pi :recipe (:host github :repo "Cmdv/pi.el"))
(package! pi-pair :recipe (:host github :repo "Cmdv/pi-pair"
                          :files ("editors/emacs/*.el")))
```

In `config.el`, after updating packages with `doom sync` and restarting Emacs:

```elisp
(require 'pi)
(pi-doom-setup)
(require 'pi-pair)
(pi-pair-setup)
;; Optional source/project command prefix; the native Pi menu stays native.
(map! :leader :prefix ("π P" . "Pair")
      :desc "Menu" "p" #'pi-pair-menu
      :desc "Clear highlights" "h" #'pi-clear-highlight)
```

`pi-pair-setup` also adds `l` to the Pi menu (`SPC π l`): it opens the notes list,
or closes it while it is open.

The setup functions may run in either order. Pair's chat-local keys need no
Doom bindings. Native Doom classification/workspace membership and view-aware
Backspace remain independent. The optional Escape contribution clears only
highlights for the current chat/source; otherwise Doom's normal Escape runs.

## Safety and upgrades

- **Normal source writes:** Model driving permits Pi's normal `edit` and `write`
  to change existing files, including full replacement or empty contents, during
  active requested work. No permission package, file-proposal dialog or second
  Pair approval is required; the user's permission policy still applies.
- **No configured editor:** backend Pair cannot see unsaved Emacs text. It
  still checks saved files; ordinary Pi remains usable.
- **Advertised editor:** hidden dirty buffers and failed/unavailable/malformed/
  cancelled safety checks revoke the request's effects. Unsupported permission
  integrations (currently permission-system 41, including YOLO) leave effects unavailable.
  Never fabricate an unmodified-buffer reply. Save the relevant buffers or
  reconnect/update the editor before requesting further writes.
- **Newer saved changes win:** a conflicting operation is refused without undoing
  earlier successful edits or silently resetting the model's baseline. Rereading
  does not clear the conflict. The user checks the latest file and chooses
  **Options › Start work…** with a fresh scope. Ordinary discussion does not resume
  effects. Shell and web effect tools stay unavailable until supported.
- **Editor mode, backend availability and Pair activity are separate.** With
  the add-on but no backend, ordinary chat works and Pair controls report that
  `/pair` is unavailable. Pair home says `Pair` and grants no task/edit access.
- Exit Pair ends backend Pair activity, not the editor connection. It leaves
  persistent notes and `showWhenOff` support intact. Disabling integration is
  refused while its advertised process is live; stop that process first.
- Save/copy unsent drafts and close chats with the old frontend before updating
  Lisp. Update/rebuild the complete native package and this add-on, then restart
  Emacs. Busy controls require native `pi--separate-dialog-window` support;
  older 0.2.0 installations without it are rejected before enabling the add-on. No live session-record migration, hot unload or automatic restart is
  provided. `/reload` reloads the external Pi process, not Emacs Lisp.
- Remove obsolete bundled `pi-pair.el`, `pi-show.el` and their `.elc` copies from
  the **old package installation**, after checking its path. Rebuild stale
  native bytecode too. Do not delete arbitrary files or rely on load-path order
  to choose between duplicate adapters. Verify `(symbol-file 'pi)` resolves to
  the new frontend, and `(symbol-file 'pi-pair-setup)` / `(symbol-file 'pi--annotate)`
  resolve to this add-on's installation. Resuming restores saved conversation,
  not unsent drafts.

## Controls and presentation

The `/pair` menu offers **Pair** and **Specs**. Pair starts at once, with or without a
spec, on the saved profile or the starting one (**Coach**, **Light** testing); it asks
no profile questions first. **Learn** is a mode chosen in Profile, not a menu entry, and
entering Pair never rewrites a saved profile. Specs manages plans. Direct
`/pair <name>`, Tasks, resume and next-session handoff keep the saved profile.

Only `/pair` is registered in Pi. Editor shortcuts send `/pair --control <action>`
through that single entry point; no completion filtering or editor-specific Pi
commands are needed. The old `/pair:*` commands are retired. Update the backend
and add-on together; old widget literals do not authorize new shortcut actions.

| Key | Action |
| --- | --- |
| `C-c C-p` | Home (`/pair`) |
| `C-c C-o` | Options (`/pair --control menu`) whenever Pair is on; otherwise native transcript focus |
| `C-c C-a` | Approve — only the offered task/spec approval |
| `C-c C-l` | Tasks in the prompt/Pair controls; native redraw in the transcript |
| `C-c C-s` | Profile — mode, help level, pauses (Testing style is a row of Options) |
| `C-c C-x` | Exit Pair safely without consuming the draft |

With **user-driving and Learning on**, core automatically opens a response chooser
once each guidance response finishes. Pi is idle while the user edits, and the
chooser opens inline in the prompt lines like the Pair menu; the source stays
editable. It moves to a separate window only if the session is busy or another
dialog is already open.

Its five choices are **Continue**, **Check user changes**, **Explain that differently**,
**Show a hint**, and **Enter a request…**. Continue advances an
explanation-only step within the current task/request, without requiring or claiming
a checked edit. Check user changes checks the user's saved changes, then gives the next
bounded step if correct or stays on the finding if
not, never auto-fixing. Unsaved/unchanged/uncheckable context needs a save or shared
context, not a success claim. Explanation and hint remain within assistance limits.
The first four are guidance-only under either driver. Specific request opens a
blank local typed row, never the composer draft; only nonblank Submit makes a
model request under normal permissions. Each response returns to the same five
choices, including errors and the final step. No choice approves, completes or
starts another task.

Esc/cancel and blank/cancelled specific input make no model call. The Respond
control (no default binding) reopens the same pending chooser after cancellation, not a
new response flow. New requests and task/spec/profile/session changes invalidate
stale choices. An already open Tasks/Profile dialog keeps priority when work finishes.

`pi-pair-command-map` is also available for an optional user-chosen prefix.
Controls preserve draft/cursor/selection/history; the backend validates their
availability. Tasks and Profile open immediately while the model works, without
steering it. Busy controls use a temporary, session-owned split inside the chat
column, preserving source-window space and pending model questions/permissions.
Closing the picker restores only its owned window. A hidden chat is not reopened
by incoming controls. Existing chat drafts and partially typed model answers are
not consumed by a separate input control.

Profile uses the normal tabbed chooser: **Mode** (**Learn**, **Coach** or **Delegate**),
**Help level**, **Model pauses**, then **Submit**. `(current)` marks the saved value;
selections remain unsaved until Submit. Cancel saves nothing.

**Testing style** (Options › Testing style) is a page of `[ ]` rows: the styles (**Light**,
**Hands-off**, **With changes**, **TDD**), then the parts each one sets. `RET` or `SPC`
ticks a row the same way, wherever a `[ ]` row appears; the page reopens on the same
row, `C-c C-c` or **Save testing** keeps the result, and **← Back** or `Esc` keeps what was
saved. With an older native Pi, `RET` still ticks but the page reopens on its first row; `SPC` keeps its place. Authorizing a
stated check through a Pair question does not change the testing choice.

**When should the model pause?** offers **After each small change** and **After
finishing the requested work**. Requested work means the latest user message or
selected task; neither option starts another task. Old saved keys keep their
meaning. Pausing, presenting changes for user review, testing and user-owned
completion are separate. At the work boundary, the model explains its changes
and actual checks once; **Changes ready for user review** asks the user to inspect
them, not to trust an independent model self-review. No such pass is started.

Ordinary successful responses stay quiet: no repeated changed-file/no-change/
request-ended banner. Tiny documentation work gets a concise summary unless a
full presentation is requested; no effective changes means no user-review banner.
Questions, blocked/partial work, external changes and verification gaps remain
visible. Hidden evidence records are retained without rendering another banner or
automatically opening diffs. Learn's explicit **Check user changes** stays distinct.

Explicit work or plan/task mutations wait in one visible backend pending slot.
A second submission is refused; a changed task/spec/profile/session or newer
request cancels stale work. Saved settings apply to your next message or task
request, not another model call within work already underway. Switching to **User**
stops model edits immediately; switching back requires a fresh work request. Exit clears pending work and aborts now, never
waits in that slot. Live busy-session/manual acceptance remains a separate check
from ERT or simulated backend replay.

Ordinary chat does not approve a task or spec. **Prepare task brief** writes
content; **Approve task** accepts it. Once all tasks are approved, **Approve spec
& start pairing…** obtains a model-suggested order and opens Profile before work
starts. Cancel starts nothing; **Change task order…** overrides the order.
**Archive spec** shelves a plan without marking its tasks complete. Plan approval
is not permission to edit source. Model-driven `edit`/`write` follow the
current permission policy and request/profile checks; there is no separate
file-proposal workflow or confirmed-file counter.

Home, **Spec** (writing a plan), and **Pairing** (working with/without a spec)
are distinct backend states. New specs open once on creation; **Show spec file**
is the explicit later action. Task navigation and model turns do not reopen
the file automatically. Modified visiting buffers are never reverted.

The Emacs layout uses a muted compact strip **below the input and completion
results, directly above Pi's metrics row** (the activity and badges are in the bottom row), without tinting the prompt:

```text
Pair | C-c C-o Options
Pair · shimmer · Task 1 (1 of 6) · model drives | C-c C-o Options
Learn · shimmer · Task 1 (1 of 6) · user drives | C-c C-o Options
```

Only the active activity appears: **Pair**, **Specs** or **Learn**, not three
permanent tabs. **Task 11 (2 of 4)** means task ID 11, second position in the plan,
not two completed tasks. **Tasks: all marked done** says nothing about spec
closure or review. **User review** names an actual presentation of model changes;
a new request clears that display state, not task completion.

Driver wording is **user drives** / **model drives**. Assistance, pause and
learning details remain in Profile and hover help; these are saved settings,
not a grant for work already running. **C-c C-o Options** appears whenever Pair
is on, including Home before starting any activity. Its chooser contains
**Home**, **Task list** (only with a selected spec), **Profile** and **Testing style** (outside
Spec), **Exit Pair**. Before selecting a spec it offers Home, Profile, Testing style and Exit Pair. These are not
extra rows in task menus. Inside Options, the footer retains context without
repeating its entry hint, and the wrapping menu hint shows **C-c C-x exit**.
Idle Options and Profile pages replace the current page in the same bottom
composer, growing or shrinking to fit. **Esc** restores the previous page,
selection and unfinished Profile answers, and refits its height. Choosing Home
or Task list replaces the old menu. Busy/model-owned prompts stay independent.
Breadcrumbs start with **Home**. Existing direct shortcuts remain available.

The strip stays on one row when it fits, otherwise at most two. The `|` divider
appears only in the single-row layout. Narrow windows
prioritize review, driver and task over long names. Full context remains in hover help. The native
composer counts both rows, including with an empty draft. The updated native
frontend is still required for sizing and placement below completion popups.
Outside menus the status/header retains activity, queues and other extension
badges. While browsing menus its rule stays visible without the Ready/badge
text; a disconnected Pi still shows its error. Metrics and other extensions'
footer contributions are unchanged.
Menus and protected input questions occupy the native pinned composer; their
hints sit above the rule. The Back row is hidden but its `← back` hint/action
remains available while searching. Closing a menu or deleting the final draft
character preserves border/hint visibility and the draft's selection.

Visible Pair custom messages retain their complete bodies and Spec/Pair/Learn badges;
hidden contracts and evidence-only messages never render, including history replay.
Typed `/pair --control exit` and the Exit shortcut both clear queues
first, retaining cancelled text in the transcript. Failed queue clearing never
sends exit. Backend status removal releases that owner's pending controls and
restores its draft; it does not clear persistent annotations.

### Pair questions

Model-authored decisions open a visibly titled **Pair question** with the actual
question, recommended options and **Other…** typed-answer path. Required answers
are awaited; skip/cancel or blank input authorizes nothing. The model must not
immediately reopen a skipped question in chat or another dialog. Essential missing
input leaves the action blocked until fresh user instructions; low-risk assumptions
must stay within existing authority. An answer neither approves a task nor grants
tool permissions, changes the profile or authorizes unrelated edits/tests.

Session/request/task/profile changes cancel or reject stale answers. Controls do
not consume an existing draft, another question's text or a permission answer.
Spec's written questions and Learn's response chooser stay code-owned; the model
must not duplicate them with `pair_ask`. The adapter rejects malformed replies,
unlisted choices and typed answers to choice-only profile questions. Without an
interactive surface, the model explains the limitation and asks one labelled text
question; it must not claim a dialog appeared. Instructions do not parse or enforce
the meaning of arbitrary model prose.

## Permission-linked diffs

A permission package is **optional**, not an Emacs add-on or Pair prerequisite.
During Pair/Spec work, permission-system 41 leaves model effects unavailable:
its decisions cannot be reliably correlated to originating tool calls. No Pair
preview authorizer or substitute approval is registered. Outside Pair, the
native frontend's existing edit/write preview belongs to an actual supported
permission prompt. It uses its existing `pi-dialog-auto-review` preference and
`v` preview action; these are not new Pair settings. A separate outside-directory
prompt does not automatically open the same tool preview twice. Opening/closing
a preview never answers a permission question, applies an edit or completes a task.

YOLO, allow-without-prompt and no-permission-extension edits gain no new automatic
per-edit editor diff, Pair diff toggle, synthetic approval or completed-change diff
workflow. Package presence is not a preview trigger. Pi's normal tool output and
user-invoked editor/diff actions are unchanged. Pair's v1 adapter has no diff method.
Its retained change evidence supports the user's inspection, not model self-review.
The [root safety boundary](../../README.md#file-safety-and-recovery) still applies:
Pair leaves shell/web effects unavailable rather than claiming to sandbox them.

## Code, notes and replies

Code presentation is available whenever Pair is on, including Home before
choosing a profile, spec or task. It grants no edit access. To keep it available
with Pair off, set `pi-show-code-when-off` before launching the Pi process.

`pair_show_code` in `show` mode highlights ranges and opens the first without
taking focus. The chat must be visible. The next show replaces that owner's
highlights; `M-x pi-clear-highlight` or idle chat Escape clears them.
`pi-code-highlight` controls the soft background. Paths/ranges, local readable
files and resolved project/symlink boundaries are validated before display.
Showing code neither saves nor synchronizes unsaved buffers.

Code guidance uses one `annotate` call with complete notes and ranges together,
not a highlight-only call followed by chat and later notes. Without annotated
presentation support, or if it fails, Pair is instructed to explain with
`path:line` in chat instead, without claiming notes appeared.

`annotate` mode uses `present`: it validates the entire batch before replacing
notes, then prepares the highlights, locations pane and first explanation before
allowing redisplay. A bad later range leaves existing notes intact. The first
location is selected and its note is shown immediately, including a fallback if
the pane cannot open. Pause over other notes outside Evil insert/replace state
to show their text. Optional `posframe` uses a child frame when the full note
fits; otherwise a source-local overlay box or the echo area is used. Inline
boxes have a two-character ◢◣/◥◤ pointer toward the highlight, tinted to match the box.
Source syntax colours and contents are preserved. A note may remain visible while
focus moves elsewhere; leaving its range or hiding its source closes the display.
`pi-note-highlight` and `pi-note-popup` control its faces.

The notes list keeps saved file locations independently of open source buffers.
Moving to another file opens that preview and closes the previous temporary one;
returning to its row reopens it with its notes. Only one temporary source preview
stays open. Newly visited files have private ` *pi preview: …*` buffer names and
do not accumulate in the source window’s navigation history. Validation may
briefly visit several files before the first presentation; unselected previews
are released when that first file is shown.

**Enter keeps the selected file open** with its ordinary buffer name. Files
already open before the presentation, files you edit, and previews adopted in
another window/session are also kept. Nothing is saved or reverted automatically.
Closing the panel restores only a source view it still owns (or the last file
kept with Enter), never an old whole-frame layout. Closed files retain their
last known line numbers and row text, not live markers; external edits can make
those locations stale. Reopening rechecks the path and range and reports errors
without discarding the list.

A note's box shows the note and nothing else; its keys are named once, in the footer
of the notes list below it (each key coloured, as the first letter of its word where it
is one). In a source note: `r` opens a reply composer, `c` checks your saved changes
against it, `x` marks it done (or not done), `d` dismisses the note, `l` opens
locations, and `C-g` toggles the note closed/open. Done notes stay listed but
lose their highlight, and no longer open as you move through the code. Escape also closes a note
when focused in its read-only pane; `q` keeps its normal buffer/window binding. While closed, only `C-g`
remains intercepted. Insert/replace state restores ordinary source keys.
Locations has two screens, like Pair's menus. The first lists the requests
that left notes, oldest first, each with its note and done counts; `RET` (or
`→`) opens one and `c` checks your changes against its open guidance. The second
lists that request's notes: `n`/`p` or arrows preview, ordinary cursor/mouse
selection follows the selected row, `RET` keeps/opens the file, `r` replies,
`c` checks that note, `C` checks the request's open guidance, `x` toggles done,
`d` dismisses one note, and `←` goes back to the requests. New notes open on
their request's notes, and a note revised from the chat on itself. **Esc clears/closes**: it dismisses all of this session’s local notes and
plain highlights across files, and closes its remaining temporary preview.
Kept/pre-existing/edited files and other sessions’ notes remain untouched.
`SPC π l` (`M-x pi-notes-toggle`) opens the list, or closes it while it is open: after
Escape it asks Pair to show the notes again, and without Pair it opens an empty list.
`M-x pi-note-list` opens the current owner’s remaining notes without asking. The core’s
annotation history is not deleted.

Reply replaces the Pi notes list in the same pane; sending or cancelling returns
to that list and selection. **Enter sends**, **Esc cancels**, and `C-j` inserts a
newline. `C-c C-c` / `C-c C-k` remain send/cancel aliases. Replies use native
source-context composition. Live markers recapture the note's current, possibly
unsaved range at send time; a closed source refuses sending and a failed send
retains text.
Ordinary `pi-add-context` instead snapshots a selected region on opening, or
attaches only a file reference with no selection; it works without Pair.

`/pair --control clear all` or `/pair --control clear <id>` clears only that connection's notes,
not plain show highlights or another owner's overlays. Transcript reset clears
transient highlights; backend Pair exit preserves notes; process/session teardown
cleans only its owner's notes, popups, source hooks and live reply markers.

## Development checks

Runtime code requires neither tests nor fixed checkout paths. To run add-on ERT,
supply the frontend and its **test fixtures** explicitly for tests only:

```sh
emacs -Q --batch --eval '(setq load-suffixes (list ".el"))' \
  -L "$FRONTEND" -L "$FRONTEND/test" -L editors/emacs -L editors/emacs/test \
  -l pi-pair-test -l pi-show-test -l pi-pair-ui-test -l pi-pair-integration-test \
  -l pi-pair-package-test \
  -f ert-run-tests-batch-and-exit
npm test
npm run check
```

The offline replay honors `PI_PAIR_EMACS_DIR` (native frontend) and `EMACS`;
it resolves this repository's adapter separately, asserts actual library
origins and exercises native-only, installed/inactive, enabled/no-backend and
enabled/backend combinations. Missing optional Emacs/frontend environments
skip honestly; missing packaged adapter files fail. Graphical/full-Doom checks
must be reported separately from batch skips. The native
[codebase guide](https://github.com/Cmdv/pi.el/blob/main/AGENT.md#development-checks)
describes the frontend's structure and development checks.

## Verification status

The [current wording/workflow record](../../README.md#wording-and-workflow-verification)
separates fresh baseline/results from live acceptance gaps. On 2026-10-18 the
source-loaded baseline and post-documentation runs use pi.el 0.2.0 / Emacs 29.4:
native ERT 148 passed, 16 skipped; add-on ERT 71 passed, 3 skipped; no failures. Node/TypeScript results
and commands are recorded there. Draft/selection/history, pending permission and
question title checks are scripted; they do not establish live graphical or
configured-Doom behaviour. No running editor was reloaded or restarted for these
checks, and no frontend source outside this repository was changed.

### Historical packaging results (not the current baseline)

Earlier extracted-source/compiled, four-state replay, TypeScript and package checks
passed. Earlier graphical plain/optional checks passed, but configured Doom exposed
composer-height and note-reply relative-path failures, and a workspace-selector
check skipped. That earlier backend run had menu/spec failures and a timeout.
Those are historical observations, not current failures or fresh acceptance.
Current frontend architecture and development commands are in its
[codebase guide](https://github.com/Cmdv/pi.el/blob/main/AGENT.md).

### Historical: busy controls (learning-bugs-1 task 4)

Checks on 2026-10-14, using source-loaded Emacs 29.4:

- 30 focused backend/runtime/profile/contract checks passed, including a held
  real-Pi permission request and queued-task dispatch without concurrent model calls.
- Native ERT: 140 passed, 16 optional/display skips, no failures.
- Add-on ERT: 68 passed, 4 skips, 1 failure in the untouched new-spec test's
  reference to undefined `pi--question-placeholder`.
- Four focused graphical busy-control checks passed in each of plain Emacs,
  optional-package Emacs and a separate configured Doom process. These use
  simulated activity, not a live model. Initial runner attempts failed to load
  the ERT file (`require` instead of `load`) and are not counted as UI passes.
- All nine native and both add-on libraries compiled with warnings treated as
  errors. `npm run check` and both repositories' `git diff --check` passed.
- The bounded full backend run is **not passing**: 123 passed, 17 failed,
  3 cancelled. It includes existing menu/spec assertions and RPC timeouts;
  the RPC timeouts were not established as pre-existing by this task.

Logs: `/tmp/pi-learning-4-{contracts,scope,native,addon,all-backend}.log` and
`/tmp/pi-learning-4-ui-{plain,optional,doom}.log`. The disposable UI runner is
`/tmp/pi-learning-4-ui.el`; ERT files are loaded, not required as features.

**Live acceptance still required:** during actual thinking and edit/write work,
use `C-c C-l` to browse another task and `C-c C-s` to submit a setting. Verify
no interruption, draft/cursor/selection loss or permission cancellation; queue
one explicit task action and confirm it starts only after settlement. Check
`C-c C-x` separately with pending work. No developer task completion or release
acceptance is implied by these scripted passes.

### Historical: automatic response gate (learning-bugs-1 task 5)

Focused backend fixtures cover eligibility, cancellation/reopen, stale replies,
latest-step scope and unsaved/unchanged/unavailable saved-edit context. A real-Pi
scripted loop checks idle settlement, one request per action, guidance tool gates
and return to the same chooser after good/bad/final edits, explanation and hint.
Add-on ERT replays an idle chooser with editable source and preserved draft,
cursor, selection and history, plus blank specific-input Submit/Cancel.

Checks on 2026-10-14: `npm run check`, 19 focused backend checks, the held-busy
real-Pi control regression, the offline Emacs installation/protocol matrix and
three focused add-on ERT checks passed. Full add-on ERT: 69 passed, 4 skipped,
1 failure in the previously recorded new-spec `pi--question-placeholder` test.
The bounded full backend attempt is not a pass: it hit the menu regression and
RPC timeouts before the 95-second limit. Logs: `/tmp/pi-learning-5-addon.log`
and `/tmp/pi-learning-5-backend.log`. No live-model UI check is included.

**Live acceptance still required:** in plain and configured Emacs, keep the
chooser open while editing, save, choose **I’ve made the edit**, inspect the
finding/next annotated step and repeat. Verify focus, source layout, composer and
completion remain usable. Scripted/batch checks do not establish this live loop.

### Historical: checkpoints and review (learning-bugs-1 task 7)

Checks on 2026-10-14: TypeScript and whitespace checks, 54 focused backend/runtime/
replay checks and three focused add-on ERT checks passed. These cover request
write-expiry despite deferred review, multi-request task hand-back, trivial and
no-op changes, explicit review, failures, attribution, scope/session reset and the
unchanged Learning gate. Profile replay uses the renamed pause choices without
changing saved checkpoint keys. The broader spec-suite attempt timed out after
35 seconds and is not a pass; its log is `/tmp/pi-learning-7-spec.log`.

**Live acceptance still required:** make a trivial documentation edit and verify
its brief hand-back opens no unsolicited annotations/full review UI. Then ask
for full review explicitly. Batch/replay passes do not establish live model
restraint. The testing style is separate from pausing and review.

### Historical: progress, profile, controls and metrics (learning-bugs-1 task 9)

Checks on 2026-10-14, source-loaded Emacs 29.4:

- Six focused backend status/lifecycle checks passed, including nonsequential
  task IDs, task position versus completion, pending review alongside all tasks
  marked complete, separate spec closure, home/Spec/no-spec modes and write expiry.
- Native ERT: 141 passed, 16 optional/display skips, no failures.
- Full add-on ERT: 72 passed, 4 skips, 1 previously recorded failure in the
  new-spec test's undefined `pi--question-placeholder` reference. New layout
  regressions cover narrow Unicode rows, whole control chords, separate metrics,
  streaming drafts/selections/history, menus and preserved source-window edges.
- Source-only TypeScript checking, warnings-as-errors compilation of the four
  changed Lisp libraries and both repositories' whitespace checks passed.
  Initial source-check/compilation runner invocations failed during setup and
  were rerun correctly; they are not counted as successful checks.
- Full `npm run check` still fails on task 8's removed `profileFrom` and
  `profileQuestions` imports in `test/profile.test.ts`, matching the pre-task-9
  baseline. Full backend/profile/RPC migration is not claimed or repaired here.

Logs: `/tmp/pi-pair-task9-{native,addon}.log`. **Live plain and configured Emacs
acceptance remains required:** resize with long names and actual streaming,
check driver/review visibility and separation of Pair keys from metrics, then
open/close menus with an empty draft and an active selection. Batch checks do
not establish graphical, Doom or live-model acceptance. Existing chats were not
reloaded or restarted.

License: GPL-3.0-or-later; see [LICENSE](../../LICENSE).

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
      :desc "Notes" "l" #'pi-note-list
      :desc "Clear highlights" "h" #'pi-clear-highlight)
```

The setup functions may run in either order. Pair's chat-local keys need no
Doom bindings. Native Doom classification/workspace membership and view-aware
Backspace remain independent. The optional Escape contribution clears only
highlights for the current chat/source; otherwise Doom's normal Escape runs.

## Safety and upgrades

- **No configured editor:** backend Pair cannot see unsaved Emacs text. It
  still checks saved files; ordinary Pi remains usable.
- **Advertised editor:** failed/unavailable/malformed/cancelled safety checks
  block guarded backend writes. Never fabricate an unmodified-buffer reply.
- **Editor mode, backend availability and Pair activity are separate.** With
  the add-on but no backend, ordinary chat works and Pair controls report that
  `/pair` is unavailable. Pair home says `Pair` and grants no task/edit access.
- `/pair:exit` ends backend Pair activity, not the editor connection. It leaves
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

| Key | Backend command |
| --- | --- |
| `C-c C-p` | `/pair` — menu, even before activity when available |
| `C-c C-a` | `/pair:approve` — only the offered task/spec approval |
| `C-c C-l` | `/pair:tasks` in the prompt/Pair controls; native redraw in the transcript |
| `C-c C-s` | `/pair:profile` — driver, assistance, checkpoint, learning |
| `C-c C-x` | `/pair:exit` — exit safely without consuming the draft |

With **user-driving and Learning on**, core automatically opens a response chooser
once each guidance/review response settles. Pi is idle while you edit, and the
chooser stays in a separate session-owned chat-column window even when idle.
The source and existing composer draft remain editable; closing controls restores
only their owned UI.

Its four choices are **I’ve made the edit**, **Explain that differently**,
**Give me a hint**, and **I have a specific request**. The first reviews saved
changes, then gives the next bounded step if correct or stays on the finding if
not, never auto-fixing. Unsaved/unchanged/uncheckable context needs a save or shared
context, not a success claim. Explanation and hint remain within assistance limits.
The first three are guidance-only under either driver. Specific request opens a
blank local typed row, never the composer draft; only nonblank Submit makes a
model request under normal permissions. Each response returns to the same four
choices, including errors and the final step. No choice approves, completes or
starts another task.

Esc/cancel and blank/cancelled specific input make no model call. `/pair:respond`
(no default binding) reopens the same pending chooser after cancellation, not a
new response flow. New requests and task/spec/profile/session changes invalidate
stale choices. Existing Tasks/Profile dialogs keep priority at settlement.

`pi-pair-command-map` is also available for an optional user-chosen prefix.
Controls preserve draft/cursor/selection/history; the backend validates their
availability. Tasks and Profile open immediately while the model works, without
steering it. Busy controls use a temporary, session-owned split inside the chat
column, preserving source-window space and pending model questions/permissions.
Closing the picker restores only its owned window. A hidden chat is not reopened
by incoming controls. Existing chat drafts and partially typed model answers are
not consumed by a separate input control.

Explicit work or plan/task mutations wait in one visible backend pending slot.
A second submission is refused; a changed task/spec/profile/session or newer
request cancels stale work. Settings are saved for the next request (not the next
model call); taking over revokes edit access immediately, and switching back
requires a fresh work request. Exit clears pending work and aborts now, never
waits in that slot. Live busy-session/manual acceptance remains a separate check
from ERT or simulated backend replay.

Ordinary chat does not approve a task or spec. Approval agrees a
plan, not permission to edit source. Model-driven `edit`/`write` follow the
current permission policy and request/profile checks; there is no separate
file-proposal workflow or confirmed-file counter.

Home, **Spec** (writing a plan), and **Pairing** (working with/without a spec)
are distinct backend states. New specs open once on creation; **Show spec file**
is the explicit later action. Task navigation and model turns do not reopen
the file automatically. Modified visiting buffers are never reverted.

The current Emacs layout keeps a muted `[Pair]` context row **below the bottom
rule**, without tinting the prompt. This preserves the developer-selected
layout. The status/header retains activity, queues and other extension badges;
Pair shortcuts appear as Emacs keys in the footer, including `C-c C-p Menu`.
Menus and protected input questions occupy the native pinned composer; their
hints sit above the rule. The Back row is hidden but its `← back` hint/action
remains available while searching. Closing a menu or deleting the final draft
character preserves border/hint visibility and the draft's selection.

Visible Pair custom messages retain their complete bodies and Spec/Pair badges;
hidden contracts never render. Typed and shortcut `/pair:exit` both clear queues
first, retaining cancelled text in the transcript. Failed queue clearing never
sends exit. Backend status removal releases that owner's pending controls and
restores its draft; it does not clear persistent annotations.

## Code, notes and replies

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
fits; otherwise a source-local overlay box or the echo area is used. Source
syntax colours and contents are preserved. A note may remain visible while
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

In a source note: `r` opens a reply composer, `d` dismisses the note, `l` opens
locations, and `C-g` toggles the note closed/open. While closed, only `C-g`
remains intercepted. Insert/replace state restores ordinary source keys.
In locations: `n`/`p` or arrows preview, ordinary cursor/mouse selection follows
the selected row, `RET` keeps/opens the file, `r` replies and `d` dismisses one
note. **q clears/closes**: it dismisses all of this session’s local notes and
plain highlights across files, and closes its remaining temporary preview.
Kept/pre-existing/edited files and other sessions’ notes remain untouched.
`M-x pi-note-list` opens the current owner’s remaining notes; after `q` there
are none to reopen. The core’s annotation history is not deleted.

Replies use native source-context composition. `C-c C-c` sends and `C-c C-k`
cancels. Live markers recapture the note's current, possibly unsaved range at
send time; a closed source refuses sending and a failed send retains text.
Ordinary `pi-add-context` instead snapshots a selected region on opening, or
attaches only a file reference with no selection; it works without Pair.

`/pair:clear all` or `/pair:clear <id>` clears only that connection's notes,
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
must be reported separately from batch skips. See the native `AGENT.md` for
recorded extraction checks and remaining manual acceptance.

## Verification status

The extracted source and isolated compiled suites, four-state offline replay,
TypeScript check and package-content check passed. Graphical plain/optional
Emacs checks passed, but release acceptance is **not complete**: configured
Doom exposed immediate composer-height and note-reply relative-path failures,
and its workspace-selector check skipped. The backend-wide test run also has
menu/spec failures and a timeout outside this packaging change. Exact results
and remaining manual/live-model checks are recorded in the frontend's
[AGENT.md](https://github.com/Cmdv/pi.el/blob/main/AGENT.md#task-3-packaging-and-verification--incomplete).

### Busy controls (learning-bugs-1 task 4)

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

### Automatic response gate (learning-bugs-1 task 5)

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

License: GPL-3.0-or-later; see [LICENSE](../../LICENSE).

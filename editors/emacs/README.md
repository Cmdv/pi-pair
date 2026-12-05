# Pair in Emacs / Doom

Pair runs in **Pi's terminal UI through Ghostel**. Emacs shows source, highlights,
read-only diffs and unsaved-buffer state. Questions and permission decisions stay
in Pi. Work has an optional **Learning** panel under either driver; Plans are
independent reusable records, not editor-side tasks or a separate Learn frontend.
Browsing or selecting a task does not start a model turn. Global learning memory
requires its own opt-in. This add-on does not use or require `pi.el`.

## Setup

Requires Emacs 29.1+ with dynamic module support, Ghostel 0.59.0+, and Pi with
the pi-pair extension installed. Pair arranges a missing native module on first
launch using Ghostel's setup. Keep your existing Ghostel/Evil configuration.
[vdiff](https://github.com/justbur/emacs-vdiff) and its Hydra/lv dependencies are
bundled with pi-pair: no separate installation or runtime download is needed.

Install the backend using the [root instructions](../../README.md#install):

```sh
pi install git:github.com/Cmdv/pi-pair
```

Install the Emacs companion directly from GitHub with your package manager;
there is no manual checkout, npm publication or MELPA registration required.
Choose **one** setup below, and keep your existing Ghostel installation.

### Doom Emacs

Add to `$DOOMDIR/packages.el`:

```elisp
(package! pi-pair-terminal
  :recipe (:host github :repo "Cmdv/pi-pair"
           :files ("editors/emacs/*.el" "editors/emacs/vendor")))
```

Add to `$DOOMDIR/config.el`:

```elisp
(use-package! pi-pair-terminal
  :commands (pi-pair pi-pair-switch pi-pair-toggle))
;; If GUI Emacs cannot find Pi on PATH:
;; (setq pi-pair-command "/absolute/path/to/pi")
```

Run `doom sync` in a shell, then restart Emacs. Installing from GitHub uses
Doom's [standard external-package recipes](https://github.com/doomemacs/doomemacs/blob/master/docs/getting_started.org#installing-packages-from-external-sources).

### Emacs with straight.el

With straight.el and its `use-package` integration already configured, add to
your init:

```elisp
(use-package pi-pair-terminal
  :straight (pi-pair-terminal :type git :host github :repo "Cmdv/pi-pair"
                              :files ("editors/emacs/*.el" "editors/emacs/vendor"))
  :commands (pi-pair pi-pair-switch pi-pair-toggle))
;; If GUI Emacs cannot find Pi on PATH:
;; (setq pi-pair-command "/absolute/path/to/pi")
```

Both recipes install all four Lisp libraries and the adjacent bundled `vendor/`
directory, not the Pi backend. They use the default branch unless you pin a
revision. For a reproducible release, use the same commit as the backend's
release tag: Doom supports `:pin "FULL-COMMIT-SHA"` on `package!`; plain
straight.el records commits in its [version lockfile](https://github.com/radian-software/straight.el#version-lockfiles),
not a `:tag` recipe key. Replace the placeholder with the actual release commit.

Update the companion through Doom/straight.el and the backend through Pi.
For a default-branch backend, run `pi update git:github.com/Cmdv/pi-pair`;
for a pinned backend, explicitly install the new tag with
`pi install git:github.com/Cmdv/pi-pair@vX.Y.Z` (substitute the new release tag).
Restart Emacs and launch a fresh Pair terminal after updating both. Updating
only Pi or running `/reload` does not update the Lisp libraries.

Load the configuration, then **`M-x pi-pair`** from your project. With a prefix
argument, choose a directory. The launcher passes **`--pair`** so Pair opens
immediately, without sending a prompt to the model. In an ordinary shell, use
`pi --pair` to opt in; plain `pi` stays unchanged.
The executable and optional `pi-pair-arguments` are separate argv entries, never
a shell command string. Loading the library alone starts nothing.

From Pair Home, **Switch project…** lists saved projects and filters by path.
Confirming closes the current idle Pi session and starts a fresh Pair session in
the selected directory after the old Ghostel process exits. Pending requests
and prompt drafts prevent the switch; it does not resume the old conversation.
If launch fails, Emacs shows the directory and offers a retry. Update both the
Pair backend and these Emacs libraries before using this action.

Remove the old `pi-pair-setup` / `pi-pair-mode` configuration. If that old pi.el
adapter is already loaded, restart Emacs; `/reload` reloads Pi, not Lisp.
Install all four libraries together: `pi-pair-terminal.el`, `pi-pair-bridge.el`,
`pi-pair-code.el`, `pi-review.el`, together with the adjacent `vendor/` directory.
Straight.el builds that symlink only the Lisp files also find the dependencies
beside the real source file in the checkout; no separate vdiff package is needed.
Including `vendor` in the recipe above keeps copied/distributed builds self-contained.
Bundled versions, upstream commits and licenses are recorded in
[vendor/README.md](vendor/README.md).

### First-launch native module

`M-x pi-pair` checks the local project and Pi executable before preparing Ghostel.
If its native module is missing, Pair invokes Ghostel 0.59.0's own setup path
before creating a Pair buffer, bridge listener or launch credentials. With
Ghostel's default `ghostel-module-auto-install` value of `ask`, choose download,
compile or skip in Ghostel's prompt. Successful setup continues into Pair; a
working module does not need this extra setup step.

Pair honours Ghostel's `download`, `compile` and nil settings too; it does not
change your configuration, choose binaries/URLs, or implement another downloader.
Downloads depend on Ghostel's available platform releases; compiling requires
Ghostel's build prerequisites, including Zig. Loading `pi-pair-terminal` alone
never starts setup, downloads anything or launches Pi.

If you skip, cancel or setup fails, no Pair terminal or listener is started.
Setup errors retain the underlying detail and recovery instructions; fix the
reported prerequisite and retry `M-x pi-pair`. Normal `C-g` cancellation is
preserved; retry the same command when you are ready.
For manual setup, use `M-x ghostel-download-module`, or
`M-x ghostel-module-compile` and wait for the build to finish, then retry.
Emacs without dynamic module support needs a module-enabled build. An older
Ghostel lacking the setup API needs updating. Follow Ghostel's restart advice
if you replace a native module already loaded into Emacs; Pair never restarts
Emacs or reinstalls the Ghostel package for you.

## Keys and the Emacs leader

**⌥⌘P** (`s-M-p`) toggles between Pair and its source editor by default after
`pi-pair-terminal` loads, using `pi-pair-toggle`. It uses the same shortcut as
VS Code on macOS; no extra Doom binding is needed. From an editor, it focuses the
only existing Pair terminal, or asks you to choose if several are open. From Pair,
it returns straight to that terminal's source buffer, including while composing
or answering a dialog, leaving Pi running and drafts untouched. Visible windows
keep their current sizes and positions, including a manually resized Pair split.
A hidden terminal opens using your configured placement; `M-x pi-pair-switch`
still reapplies those settings explicitly. The toggle never starts Pi. Start your
first terminal with `M-x pi-pair`.
This assumes Command maps to Super and Option to Meta. To change or remove the
shortcut, use your usual `map!`, `global-set-key` or `global-unset-key` after
loading the library. Remove any earlier personal binding to `pi-pair-switch` to
use the default toggle.

Pair opens in navigation. **`i`** enters the prompt;
**Esc / Shift+Esc** returns to navigation, keeping the unsent draft.
Sending keeps prompt focus. In navigation, Escape goes back without
aborting the model. **Ctrl+C** stops active work and returns to the prompt without
clearing its draft or exiting Pair; modal and text-selection controls keep their
own handling. Stopped/hidden Pair leaves native Pi keys alone.

In Pair navigation, Emacs intercepts its leader **before** Ghostel forwards input:
**SPC** by default, or Doom's configured `doom-leader-key`. This reuses Doom's
whole leader map without putting Ghostel into Evil normal state. While composing,
filtering or answering dialogs, the leader is disabled and spaces go to Pi.
Disconnecting/replacing a bridge also disables it; no prompt text is inspected.

**Leader π** opens a normal Emacs prefix menu (shown by which-key):

- **`s`**, shown as **pi-pair switch** (`pi-pair-switch`): switch straight to the
  only existing Pair terminal; with several, choose one. Never starts Pi.
- **`n`**, shown as **pi-pair new** (`pi-pair`): launch a new Pair terminal.
  These are display labels; the command names and keybindings are unchanged.
- **`e`** (`pi-pair-to-editor`): return to that terminal's source buffer, leaving Pi running.

Doom's source buffers get the same menu. Outside Doom, bind `pi-pair-menu-map`
in your usual leader map. Override the terminal leader in Lisp if needed:

```elisp
(setq pi-pair-leader-key "SPC") ; nil inherits Doom's leader, otherwise SPC
```

Only a terminal launched with the current add-on/backend can report its focus.
After updating, reload the Lisp and launch a fresh terminal; `/reload` alone does
not update Emacs. Shift+Esc must arrive as a distinct modified key, not plain Esc.

## Window placement

Pair opens on the **right**, using **45% of the frame width**. Configure its own
settings in Doom's `config.el` (or your Emacs init):

```elisp
(setq pi-pair-window-side 'right  ; left, right, top (above), bottom (below)
      pi-pair-window-size 0.45)
```

Size is width for left/right and height for top/bottom. A float between 0 and 1
is a frame fraction; a positive integer is columns or lines. For example, use
`'bottom` with `12` for a twelve-line terminal. Emacs minimum window sizes apply.
These options are also available through `M-x customize-group` →
`pi-pair-terminal`.

Both `M-x pi-pair` and `M-x pi-pair-switch` use these settings, overriding general
popup rules (including Doom's bottom-popup default). No `set-popup-rule!` is
needed. After changing sides, run `M-x pi-pair-switch` to move the existing Pair
side window without restarting its process.

## What to expect

- Pi owns the prompt, questions, permission approvals and refusals.
- Selecting a card highlights its source. A file you already have open
  is highlighted in your buffer; any other file is shown as a light read-only
  preview named `file · Pair`, with its mode's colours but none of its hooks,
  so no LSP server, linter or git gutter starts for every card you pass. Each
  highlight takes the previous preview's window, or reuses an available source
  pane instead of adding a split. The old preview closes; Pair keeps focus.
  When the highlight ends (leaving the card), a window Pair opened for the
  preview closes, and a window of yours goes back to what it showed before,
  never to a second copy of the Pair terminal.
  **Edit file** (or Enter on the open card) opens the real file in the
  preview's place, with everything your config runs for it, and leaves it open
  with the cursor at the start of the range; the highlight ends there.
  Unsaved source buffers are never reverted.
- Line numbers stay off in the Pair terminal: Pi draws for the window's full
  width, so a number column would push every row past the edge. If something
  turns them on, Pair turns them off again and says once in the echo area which
  function did it. The mode line's line and column are off there too: point only
  follows Pi's hidden cursor, which Pair keeps parked on the prompt's row while
  you move around Pair, so loading animations no longer make it jump.
- Proposed edits show the **complete before/after files side by side**, read-only,
  using **vdiff's two-file comparison with automatically refined hunks**, native
  syntax colouring, changed-line/word highlights and linked scrolling. Scroll
  locking is enabled locally in both panes, including mouse/trackpad scrolling
  while focus stays in Pi; no global vdiff setting is needed. Full-file snapshots
  stay intact (alignment is display-only); unchanged code is not folded.
  Previews use vdiff's theme faces, including `vdiff-refine-changed` and
  `vdiff-refine-added`, instead of Pair's former custom diff renderer/tints.
  Empty files and missing final newlines are labelled in the headers (vdiff itself
  normalizes trailing newlines when comparing).
  Use `TAB`/`Shift+TAB` or `] c`/`[ c` for hunks, `n`/`p` for files in multi-file
  reviews, and Escape to close both panes. Vdiff merge/apply keybindings are not
  exposed in these read-only snapshots; your normal vdiff configuration is unchanged.
  Decide in Pi; answering or cancelling closes that matching preview. Emacs never
  approves or applies it. Proposals say **PROPOSED**, recorded changes **REVIEW**.
  In model-driven Work, Right from the conversation enters Changes. Enter toggles
  its recorded comparison without moving terminal focus; changing the selection
  leaves an open comparison alone. `r` marks that open comparison Reviewed and
  closes it. The user-driven modal retains selection previews and Enter-to-focus.
  Closing the navigator closes its owned preview without accepting the work.
- Buffer checks recognise symlink aliases and external absolute targets. A
  disconnected/malformed bridge or a dirty buffer blocks the write, not safety.
- Opening clean source refreshes newer disk content. For clean buffers to refresh
  even without an open/show request, enable your usual `global-auto-revert-mode`.
- Each launch has its own loopback listener, random token and source views. Closing
  its terminal cleans those up; it does not clear another terminal's highlights.

Launch through `M-x pi-pair`: an unrelated, already-running Pi process cannot
acquire the connection by loading Lisp or running `/reload`. The token is scoped
to the launched terminal, not added to Emacs's global environment. Local projects
only; remote/TRAMP launches are not supported. Secure randomness currently uses
`/dev/urandom` (macOS/Linux).

## Checks

`node --test test/emacs.test.ts` runs real Emacs against the Node bridge client,
without a model or pi.el. It checks dependency loading through straight-style
Lisp-only symlinks, authentication/root scope, dirty aliases, snapshots,
cancellation/close identities, session replacement and launch cleanup.
The Ghostel setup/launch seams are stubbed in batch. Eight first-launch checks
cover an existing module, setup success, skip/policy preservation, failed or
cancelled setup followed by retry, unavailable APIs/prerequisites, library loading
without setup, and subsequent launches. They assert no Pair resources or source
changes on failure. Other batch checks cover navigation-only leader keymaps,
custom leaders, source return and session switching.

These checks do **not** establish real native-module installation, actual
Doom/graphical rendering or live editor acceptance. Verify those in your editor;
see the [release checklist](../../docs/releasing.md) for the live walkthrough.

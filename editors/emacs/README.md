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

Install the backend using the [root instructions](../../README.md#install).
All four Lisp libraries are also included in the backend npm artifact; a
checkout is not required when using that installed package. Put this in Doom's
`config.el` (adjust the path to your checkout or installed backend):

```elisp
(add-to-list 'load-path "/absolute/path/to/pi-pair/editors/emacs")
(require 'pi-pair-terminal)
;; Needed if GUI Emacs does not inherit the shell's Pi executable path:
(setq pi-pair-command (expand-file-name "~/.pi/agent/bin/pi"))
```

Alternatively, with straight.el and `use-package`, install the libraries from
this repository (pin a matching tag or commit for a reproducible installation):

```elisp
(use-package pi-pair-terminal
  :straight (pi-pair-terminal :type git :host github :repo "Cmdv/pi-pair"
                              :files ("editors/emacs/*.el"))
  :commands (pi-pair))
```

This recipe installs the Emacs companion, not the Pi backend. It requires the
repository to contain the matching version and is not a MELPA publication.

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
`pi-pair-code.el`, `pi-review.el`.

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
  highlight takes the previous preview's window and the old preview closes.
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
  with aligned lines, syntax colouring, changed-line highlights and linked scrolling.
  Syntax colouring is populated for visible rows, then extended on scroll or resize,
  rather than colouring both complete files before opening. The full snapshots stay
  available in read-only previews; private syntax buffers close with those previews.
  The standalone reviewer is adapted from `pi.el`, with no frontend dependency.
  Use `n`/`p` in a preview pane for multi-file reviews; Escape closes both panes.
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
without a model or pi.el. It checks authentication/root scope, dirty aliases,
snapshots, cancellation/close identities, session replacement and launch cleanup.
The Ghostel setup/launch seams are stubbed in batch. Eight first-launch checks
cover an existing module, setup success, skip/policy preservation, failed or
cancelled setup followed by retry, unavailable APIs/prerequisites, library loading
without setup, and subsequent launches. They assert no Pair resources or source
changes on failure. Other batch checks cover navigation-only leader keymaps,
custom leaders, source return and session switching.

These checks do **not** establish real native-module installation, actual
Doom/graphical rendering or live editor acceptance. See the
[acceptance record](../../docs/acceptance.md) for separately recorded results and
remaining walkthroughs.

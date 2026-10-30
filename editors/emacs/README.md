# Pair in Emacs / Doom

Pair runs in **Pi's terminal UI through Ghostel**. Emacs shows source, highlights,
read-only diffs and unsaved-buffer state. Questions and permission decisions stay
in Pi. This add-on does not use or require `pi.el`.

## Setup

Requires Emacs 29.1+, Ghostel 0.59.0+ with its working native module, and Pi with
the pi-pair extension installed. Keep your existing Ghostel/Evil configuration.

Put this in Doom's `config.el` (adjust the checkout path):

```elisp
(add-to-list 'load-path "/absolute/path/to/pi-pair/editors/emacs")
(require 'pi-pair-terminal)
;; Needed if GUI Emacs does not inherit the shell's Pi executable path:
(setq pi-pair-command (expand-file-name "~/.pi/agent/bin/pi"))
```

Load the configuration, then **`M-x pi-pair`** from your project. With a prefix
argument, choose a directory. The launcher passes **`--pair`** so Pair opens
immediately, without sending a prompt to the model. In an ordinary shell, use
`pi --pair` to opt in; plain `pi` stays unchanged.
The executable and optional `pi-pair-arguments` are separate argv entries, never
a shell command string. Loading the library alone starts nothing.

Remove the old `pi-pair-setup` / `pi-pair-mode` configuration. If that old pi.el
adapter is already loaded, restart Emacs; `/reload` reloads Pi, not Lisp.
Install all four libraries together: `pi-pair-terminal.el`, `pi-pair-bridge.el`,
`pi-pair-code.el`, `pi-review.el`.

## Keys and the Emacs leader

Pair terminals open in Pi's prompt, ready to type. **`i`** returns to that prompt
from navigation; **Shift+Esc** returns to Pair navigation, keeping the unsent draft. Sending keeps prompt focus until Shift+Esc. The prompt stays the same size,
but its text/borders are muted and its cursor highlight disappears while Pair
owns the keys. Pair stays fully coloured while composing. Plain Escape retains
Pi's stop/cancel behaviour.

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

## What to expect

- Pi owns the prompt, questions, permission approvals and refusals.
- Selecting a note highlights its source; opening it shows the file without
  taking focus away from Pi. Unsaved source buffers are never reverted.
- Proposed edits show the **complete before/after files side by side**, read-only,
  with aligned lines, syntax colouring, changed-line highlights and linked scrolling.
  The standalone reviewer is adapted from `pi.el`, with no frontend dependency.
  Use `n`/`p` in a preview pane for multi-file reviews; Escape closes both panes.
  Decide in Pi; answering or cancelling closes that matching preview. Emacs never
  approves or applies it. Proposals say **PROPOSED**, recorded changes **REVIEW**.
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
The Ghostel launch seam is stubbed in batch; these checks do **not** establish
actual Doom/graphical rendering or native-module startup. Batch checks cover
navigation-only leader keymaps, custom leaders, source return and session switching.

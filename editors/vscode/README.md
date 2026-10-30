# Pi Pair for VS Code — preview

Keep Pi's terminal UI beside the source editor. Chat, Pair menus, profiles,
questions, learning choices and permissions stay in Pi; the companion connects
that session to its VS Code window.

**This preview supports file opening, unsaved-buffer checks, highlights, a
lower notes pane and note replies.** Guarded source/spec writes require
the relevant editor buffers to be saved. An ordinary, unconnected Pi terminal
retains its existing saved-file-only behaviour.

## Requirements

- Local desktop VS Code **1.95+**. The release targets macOS, Linux and Windows;
  native Linux/Windows and minimum-version compatibility are not yet verified.
  SSH, WSL, dev containers, browser and virtual workspaces are not supported.
- A trusted workspace with a local folder.
- An external [Pi installation](https://pi.dev/docs/latest/quickstart) and the
  Pair backend installed/enabled separately. This checkout targets Pi **1.3.0**.
  When using permission-system, install **41.0.0**. Restart existing Pi processes
  after upgrading; the companion does not reload their dependencies.
- On macOS, `"terminal.integrated.macOptionIsMeta": true` so the integrated
  terminal sends Option as Meta; Pi's Alt shortcuts (including Pair's
  Ctrl+Alt+/ view toggle) do not work without it. Pi Pair: Start offers to enable
  it (Enable / Don't ask again); nothing is changed without consent.
  Options is available with `o` in Pair navigation.

The companion bundles no agent, credentials, permission package or installer.
A permission extension is optional; the user's existing policy still applies.

## Install

1. Install/enable the Pair backend in Pi. For this checkout:

   ```sh
   pi install /absolute/path/to/pi-pair
   ```

   Restart existing Pi processes after backend installation or updates.

2. Build the companion from the repository root:

   ```sh
   npm ci
   npm --prefix editors/vscode ci
   npm --prefix editors/vscode run package
   ```

3. In VS Code, open the Command Palette with **Cmd+Shift+P** (Windows/Linux:
   **Ctrl+Shift+P**). Choose **Extensions: Install from VSIX…** and select
   `editors/vscode/pi-pair-vscode-0.1.0.vsix`. Reload if prompted.

   Alternatively:

   ```sh
   code --install-extension editors/vscode/pi-pair-vscode-0.1.0.vsix
   ```

This is a locally installable preview, not a Marketplace release. Rebuild and
reinstall the VSIX after checkout changes; an existing package does not update
itself. Nothing is published automatically.

## Keyboard focus

Pair terminals open in Pi's prompt, ready to type. In navigation, **`i`** returns
to that prompt. **Shift+Esc** returns to Pair without losing the draft. Sending keeps prompt focus until Shift+Esc. The
inactive prompt keeps its size but mutes its colours and removes its cursor
highlight. Pair stays fully coloured while composing. Plain Escape keeps Pi's
stop/cancel behaviour. Shift+Esc is explicitly
forwarded as a modified key only for terminals launched by this companion;
other terminals and source-editor shortcuts are unchanged. Rebuild/reinstall
the companion after updating to obtain that keybinding.

## Start Pair

Open/trust the project, then choose **Pi Pair: Start** from the Command Palette.
Multi-root windows ask which folder Pi should use.

The command verifies that Pi can run, then opens it in a native editor terminal
to the right of the source editor—not in the bottom terminal panel. The terminal
title shows the resolved Pi version; it does not imply version compatibility.
No manual terminal setup or `/pair:start` input is needed.

The launcher passes `--pair` so the Pair view opens on terminal startup. This
is an extension flag, not a model prompt. Plain `pi` stays unchanged; `pi --pair`
opts in from an ordinary shell too. You can still open Pair manually with `/pair:start`. Use `/pair:stop` to turn Pair off completely;
these are the only two Pair entries in Pi's slash-command menu.
The companion never types into an existing draft, parses terminal output or
creates a second agent session.

### Pi is missing or cannot run

The launcher looks for Pi on VS Code's PATH and probes it with `--version` before
opening a session. If Pi is missing, its interpreter is unavailable, or the probe
fails, choose **Select executable…**, **Retry**, or **Installation guide**.
Selecting an executable applies to that launch; no installer or global setting
is written.

Probe and launch use the same explicit environment. Shell startup files and
`terminal.integrated.env.*` overrides are not used. Put Pi and its Node interpreter
on VS Code's PATH; reload VS Code after environment changes if needed.

### Pi starts but Pair does not connect

A separate warning appears after 15 seconds without a successful Pair handshake.
Check that the current Pair backend is installed and enabled in Pi. **Retry**
opens a fresh terminal after setup is repaired; it does not type into or close
the existing session. A missing backend never causes literal `/pair:start` text to be
sent to a model.

## Connection and safety

Each launch owns its terminal, authenticated connection and project root. Two
terminals or windows can use the same repository without sharing connection
state. Only the launched terminal receives the bridge environment; no global
terminal settings, discovery files or process scanning are used.

Passive file opening preserves unsaved text and terminal focus. **Enter** on a
Pair note explicitly focuses the source editor at that note's range instead.
This uses `open_location`; after updating, rebuild/reinstall the companion and
use **Pi Pair: Start** for a fresh connection. Buffer checks include
hidden tabs and aliases of the same file; they never open, save or revert a
buffer. Source presentation is restricted to the connected project, including
resolved symlinks/junctions. External files are checked only for existing buffers,
not opened through the companion.

A failed or disconnected configured editor never silently becomes an editor-free
session. Dirty or uncheckable buffers block guarded writes and spec approvals,
without discarding user work. Permission-system 41 leaves model effects
unavailable during Pair/Spec work, including YOLO, because its refusal events
cannot be correlated to tool calls. After a safety refusal, save the relevant
buffers or restore the connection, then use **Options › Start work…** with a
fresh scope. Ordinary discussion cannot restart effects.
Reads still use saved content, not unsaved editor text.

Opening or closing an editor view is never approval. Failed source presentation
is reported to Pi; explanations then fall back to `path:line` in text.

## Code highlights and explanations

`pair_show_code` works without changing its arguments:

- **show** points to ranges without notes and opens the first in the source pane,
  preserving terminal focus. The next show replaces that session's temporary
  highlights. In the source editor, use **Pi Pair: Dismiss Temporary Highlights**
  (Command Palette or editor context menu), or **Escape** when no selection,
  completion, find, hover, snippet or rename UI owns Escape. Terminal Escape/abort
  is untouched. If several sessions have highlights there, choose the owner.
- **annotate** validates the whole batch, then installs persistent highlights and
  opens the notes pane below the source. File-grouped locations each occupy one
  line; the selected explanation appears separately, wraps to the pane width,
  and is limited to 72 characters' width for readability. Narrow panes stack
  the list above the explanation. Notes are inert text, not Markdown/HTML.

A bad later file/range retains the previous presentation. The protocol's
single-note `annotate` upserts only that owner's matching ID without opening a
source view; batch `present` replaces its notes. The source, not a copied code
renderer, retains syntax colouring and native theme/accessibility controls.
Each note is also a native comment on its code, as plain text (never Markdown,
links or commands) and never added to language-tooling hovers. Only the note
you are looking at has its comment open; moving through the notes opens the
next one and closes the last. Comment title buttons reply, check your changes,
mark the note done (resolved) or not, and dismiss it. VS Code opens its
Comments panel the first time a file with comments opens in a session; set
`comments.openView` to `never` to keep it closed. Requires VS Code 1.140 or
later.

The lower pane has two screens, like Pair's menus. **← Requests** lists the
requests that left notes, oldest first, with their note and done counts:
**Enter** opens one and **Check request** checks your saved changes against its
open guidance. A request's notes open on their own list; a note revised from
the chat opens on itself. There, click a location or use **Previous/Next** (also
↑/↓ or n/p). **Enter** keeps the source tab open. **Check** (c) checks one note,
**Done** (x) marks it done, greyed and unhighlighted but still listed, and ←
goes back to the requests. **Dismiss** removes the selected note;
**Clear** clears that session's notes and temporary highlights and releases only
its clean, unpinned preview tabs. Clearing the last session closes the empty pane;
other sessions' notes, kept tabs and dirty files are preserved. Hiding the pane
instead retains its notes; use **Pi Pair: Open Locations** to return.

Dismiss backend notes through Notes while Pair is running. Local dismissal
in the companion does not delete backend history.
Closing a source tab retains its locations; reopening rechecks the project
boundary, range and captured context. Insertions before a range move its anchor;
replaced/deleted or uncheckable code is labelled stale/unavailable and loses its
verified highlight. Request a new explanation rather than trusting a stale note.
Missing locations remain visible in the locations list with a warning.

**Reply** opens a highlighted composer beside the selected explanation, not a
popup at the top of VS Code. **Send** (Ctrl/Cmd+Enter) submits; **Esc** cancels and
retains the local draft. Replies include the current referenced code, including
unsaved edits, without saving anything. Busy, disconnected, replaced or stale
contexts cannot redirect a reply; errors retain its text. Session/selection
switching is disabled while composing. A cleared or disconnected reply stays
visible for copying or cancellation. Drafts are in memory, not durable storage.

Notes never save, format, synchronize or modify source text.

**`/pair:stop`** disconnects Pair's editor bridge and disables its tools and
permission system until `/pair:start`. Closing the terminal or unloading the
companion also closes its connection. After reload, disconnect or upgrades, deliberately
use **Pi Pair: Start** again; automatic reconnection/replay is not supported.
The companion does not replace an existing terminal draft.

Do not copy bridge tokens between terminals or share them in logs. Local processes
that can read the terminal's environment are inside the connection's trust boundary.

For contributor build/check instructions, see
[CONTRIBUTING.md](https://github.com/Cmdv/pi-pair/blob/main/CONTRIBUTING.md#vs-code).

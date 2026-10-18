# Pi Pair for VS Code — installable preview

The agreed workflow is **Pi's terminal UI plus a small companion**, not another
chat frontend. Task 1 connects the backend to one trusted local VS Code window.
File opening/buffer checks, diffs, notes and locations/replies belong to subsequent
spec tasks and are **not implemented or advertised yet**.

## Scope and setup

- Target: local desktop macOS, Linux and Windows, VS Code **1.95+**.
- Remote SSH, WSL, dev containers, browser and virtual workspaces are refused.
- Backend runtime checks use Pi **0.87.1** and Pair **0.1.0** from this checkout.
  Other Pi versions have not been verified.
- Install Pi externally, with `pi` on the integrated shell's PATH. Install/enable
  this Pair backend separately (`pi install /absolute/path/to/pi-pair` for local
  development). A permission extension is optional; the user's runtime/permission
  policy still applies. The companion bundles no agent SDK, credentials,
  permissions package or installer, and never reads or changes private policy rules.
- This is a locally installable VSIX preview, not a Marketplace release. Full
  feature/release acceptance is still pending; no account or publishing token is needed.

## Install once, then start from the Command Palette

1. Install/enable the current Pair backend in your external Pi installation
   (for this checkout: `pi install /absolute/path/to/pi-pair`). Restart existing
   Pi processes after updating it; the backend also handles automatic menu opening.
2. In VS Code, press **Cmd+Shift+P** (Windows/Linux: **Ctrl+Shift+P**) and choose
   **Extensions: Install from VSIX…**. Select `pi-pair-vscode-0.1.0.vsix` from
   `editors/vscode/` in this checkout. Reload VS Code if prompted.
3. Open/trust your project. Press **Cmd+Shift+P**, type **pair**, and select
   **Pi Pair: Start**.

That command opens Pi in a native editor terminal beside your code, rather than
in the bottom terminal panel. After a successful bridge
handshake, the current backend opens its normal Pair home menu automatically.
There is no need to create a terminal, type `pi`, or type `/pair` yourself.
A restored Pair session or a newer user action is left alone; reload/session
replacement does not pop another menu. If the backend is missing, no `/pair`
text is sent to a model: ordinary Pi opens and a setup warning appears.

Multi-root windows prompt for a folder rather than choosing the active editor's
project. Every launch owns its terminal/listener/token and uses the external
Pi installation. The extension never reads terminal output or types into an
existing draft. Pair can still be opened manually with `/pair`.

The planned notes UI belongs to the source editor, not the Pi terminal: highlighted
code with native inline comment threads directly beneath the annotated range,
plus hover text. The first explanation will open expanded; persistent notes and
navigation follow tasks 4/5 after task 2's path/range and buffer-safety checks.
These notes are not implemented in this preview.

## Build a VSIX from this checkout

From the repository root:

```sh
npm ci
npm --prefix editors/vscode ci
npm --prefix editors/vscode run package
```

This produces `editors/vscode/pi-pair-vscode-0.1.0.vsix`, including the compiled
companion, shared transport, README and license only. It contains no Pi SDK,
credentials, backend checkout dependency or development dependencies. Alternatively
install it with `code --install-extension editors/vscode/pi-pair-vscode-0.1.0.vsix`.
Nothing is published automatically.

For extension development instead of installation:

```sh
npm --prefix editors/vscode run build
code --extensionDevelopmentPath="$PWD/editors/vscode" "$PWD"
```

Chat, Pair/spec menus, profile/questions, learning response choices and permission
prompts remain entirely in Pi's TUI. Real decisions use a titled **Pair question**
with options and a typed-answer path; skipping gives no authorization and stale
answers cannot transfer to later work. Ordinary replies do not need repeated Pair
completion/file-summary banners. User review means inspecting model changes and
actual checks, not a new automatic model self-review. Task completion is the user's
separate action. The bridge has no approval authority or model-facing write/command
API. Emacs's existing RPC transport is unchanged.

## Connection and safety

Only the new terminal receives `PI_PAIR_BRIDGE_ENDPOINT` and
`PI_PAIR_BRIDGE_TOKEN`; `PI_PAIR_EDITOR` is removed there. Nothing changes the
global terminal environment, writes discovery files or scans process trees.
Authentication binds a fresh Pi session/generation to its canonical project root
inside the selected workspace folder. A second terminal/window has independent
ownership even for the same repository. See the [bridge contract](https://github.com/Cmdv/pi-pair/blob/main/protocol/README.md#terminal-bridge-envelope-vs-code).

**Current capabilities: `[]`.** The connection handshake works, but existing
Pair guarded source/spec writes refuse a connected editor without `buffer_state`.
This is deliberate: task 1 must not enable model writes before task 2's unsaved
buffer safety. Source presentation still falls back to `path:line` in text.
There are no diff/note/navigation/reply shortcuts or editor diff previews yet.
This limitation applies in prompted, YOLO/allow-without-prompt and no-permission-
extension operation. None of those modes disables Pair's safety checks.

A partial, invalid or disconnected advertised bridge remains an expected editor,
not an editor-free session. Pending requests fail visibly; guarded writes stay
blocked. A setup warning after 15 seconds suggests checking PATH and the backend
installation. Ordinary Pi started in an unconnected terminal still has no editor
visibility and retains its previous saved-file-only behaviour.

Pair Exit leaves the connection alive. Pi session shutdown/replacement closes
its client and invalidates late replies; closing its terminal closes the launch
listener. Extension disposal closes listeners without explicitly killing Pi or
replacing its draft; VS Code controls terminal restoration across window reloads.
After reload, disconnect or upgrades, deliberately use **Pi Pair: Start**
again; reconnect/replay is not automatic. Don't copy tokens between terminals or
attach another Pi process to an already-owned launch. Tokens remain in the
terminal's inherited environment; local processes with access to that environment
are inside this trust boundary. Never log/share them.

## Diff policy before future work

The settled app-wide policy keeps existing supported editor previews attached to
**actual permission prompts**. Package presence is not a preview trigger. Pair adds
no diff toggle, synthetic approval, automatic per-edit editor diff in YOLO/no-prompt
operation, or automatic completed-change diff workflow. Existing Pi tool output and
user-invoked editor/diff actions are unchanged. A diff is display, not approval,
a model correctness check or task completion. This companion currently supports
no preview path; Emacs's existing native permission-linked path is unchanged.

**Reconcile the older plan before resuming implementation.** The local `vscode`
spec's task 3, **Display proposed-edit and completed-change diffs**, and its answered
Q1 still request pre-approval previews plus automatic completed review/forwarding.
Those requirements conflict with `wording-flows`. Use **Specs → Edit spec → vscode
→ task 3 → Make changes…** to revise that task's Summary, proposed capability/
forwarding work, Q1 and acceptance outcomes to the permission-linked-only boundary;
update the dependent goal/order and task 6 documentation/acceptance expectations as
needed through the same Spec workflow. Only the user agrees the revised tasks and
approves the plan. Do not silently follow both plans or resolve the conflict with
permission-mode detection or another setting.

This documentation identifies that prerequisite; it does not rewrite/approve the
other spec, complete or resume its separately unfinished connection task, implement
buffer safety, add a diff capability, change a permission package, or claim native
editor acceptance. Even a future permission-preview implementation needs its own
supported, explicitly reviewed integration; it is not authorized by this task.

## Checks

```sh
npm test                                  # Node transport, launcher and actual Pi runtime fixtures
npm run check                             # backend + imported fixture types
npm --prefix editors/vscode run check     # companion typecheck
npm --prefix editors/vscode run build     # native entry + dependency-free shared bridge
npm --prefix editors/vscode run package   # installable VSIX, no publishing
```

Native host smoke (uses an installed VS Code, no download/test framework):

```sh
VSCODE_EXECUTABLE='/Applications/Visual Studio Code.app/Contents/MacOS/Code' \
  npm --prefix editors/vscode run check:editor
```

To rebuild, install and load the VSIX in an isolated clean profile instead of
loading the checkout as a development extension, use the same environment variable
with `npm --prefix editors/vscode run check:vsix`.

Set `VSCODE_EXECUTABLE` to the **application executable**, not the `code` CLI wrapper
(on Linux usually `/usr/share/code/code`; on Windows the installation's `Code.exe`).
The runner creates a temporary profile/workspace, disables other user extensions
and workspace-trust prompts for that isolated trusted run, and requires an explicit
success record. Trust refusal is exercised separately by deterministic launcher
fixtures. The host smoke checks activation, two actual native terminals, synthetic
authenticated peers and isolated cleanup. It deliberately suppresses `pi` bootstrap,
so it never reads your Pi credentials and is **not** live terminal/permission parity.

### Current app-wide wording/workflow checks

The [root verification record](../../README.md#wording-and-workflow-verification)
contains the fresh commands, versions, results and gaps for `wording-flows`.
Existing Node bridge/launcher/TUI-mode fixtures cover the current empty-capability
and fail-closed boundaries with deterministic peers, not a complete live VS Code
conversation. No companion source/capability changed, native host smoke was not
rerun here, and existing historical VSIX results below are not current UI acceptance.

### Historical task-1 verification (not the current baseline)

Baseline: 200 tests passed; backend typecheck passed before implementation.
Task-1 connection implementation: 209 tests passed, backend/companion typechecks
and build passed. macOS arm64: VS Code 1.142.0 native host smoke passed (two
terminals/handshakes and owner-only cleanup). The backend runtime fixture uses Pi
0.87.1 with a deterministic local provider in TUI mode, no model credentials.
Failed auth, incomplete configuration, missing capability and disconnect during/
after a guarded write all remain blocked. Existing Emacs/RPC and ordinary
editor-free fixtures passed in the same suite. A Pi-package `npm pack --dry-run`
found nested companion dev dependencies; `.npmignore` now excludes them and
build/test-download artifacts. The recheck is about 0.6 MB, with no nested
dependency tree, local Pair state, VSIX or log files.

Installable-preview update: 210 tests and both typechecks passed. The real Pi TUI
runtime fixture confirms automatic Pair Home/menu opening with zero model calls;
lifecycle fixtures check that failed authentication, reload, restored state, busy
work and newer user choices do not trigger it. A generated VSIX was installed in
a temporary clean profile and its installed runtime passed the same two-terminal
smoke in VS Code 1.142.0 on macOS arm64. The host uses the installed package as the
test extension path, not source code from this checkout. Package inspection finds
only nine archive entries: manifest/metadata, README/license and compiled runtime,
with no dependencies, credentials, tests or machine-local runtime paths. Nothing
was installed in the user's normal profile or published to a Marketplace.

Not verified: Linux/Windows native host runs, VS Code 1.95 minimum-version runtime,
real external Pi TUI + companion in one live acceptance run, drafts/focus and actual
permission waiting in that connected workflow. These are gaps, not platform passes.
The release target remains all three local desktop platforms; it is not
release-qualified by this connection slice. The local VSIX is a connection preview,
not acceptance of the unfinished editor features.

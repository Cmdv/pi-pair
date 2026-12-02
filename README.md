<h1 align="center">
  <img src="docs/images/pair-logo.png" alt="pi-pair" width="312">
</h1>

Have you had enough of the "agentic" life, repeatedly just pressing ENTER then this is for you!!

The bassis of Pi-Pair is to make LLM's/models be a great tool to help the developer not the whole solution.
As a developer I fear my lack of understanding of the code that is being created by models.
Yes we have an answer/result but I have near zero clue how it got there, thus I have no domain knowledge. So often we're not learning anything new other than finessing prompts in the hopes of getting slightly better results.

So what is Pi-Pair, well you can plan, pair and learn all within pi-pair. It goes a lot more indepth than that and I will soon make a video to demo it's capabilities.

Here's some eye candy to get you slightly invested.

**Plan:** shared tasks, accepted briefs and a separate Plan conversation.

![Pair Plan showing accepted tasks, a task brief summary and Plan chat](docs/images/plan.png)

**Work:** task progress, a review report, recorded checks and changed-file snapshots.

![Pair Work showing task progress, a review report and the changed-files interval](docs/images/work.png)


[Install](#install) · [Editor setup](#editor-setup) · [Keys](#keys) · [Screenshots](#screenshots)

## Install

### 1. Install Pi

You need **Node.js 22.19+** and [Pi](https://pi.dev). This checkout targets **Pi 1.7.0**.

```sh
npm install -g @earendil-works/pi-coding-agent@latest
pi
```

In Pi, use `/login` to connect your model provider, then exit before continuing.

### 2. Recommended Pi packages

These are optional, installed separately from Pair:

- [pi-web-access](https://github.com/nicobailon/pi-web-access) — web search and page retrieval for research.
- [billion-context](https://github.com/ranxianglei/billion-context) — reversible context compression for long sessions.

```sh
pi install npm:pi-web-access
pi install npm:billion-context
```

Use only one billion-context integration; don't also enable its legacy
`billion-context-pi` extension. Pair includes its own tool-permission controls;
no extra permissions package is needed.

### 3. Install pi-pair

Install the backend directly from GitHub—no npm publisher account or manual
checkout is needed. **Do not use `npm:pi-pair`**: it is an unrelated package.

```sh
pi install git:github.com/Cmdv/pi-pair
```

Git must be on your PATH. Pi manages the checkout and installs its runtime
dependencies; no manual clone or `npm ci` is needed. Restart Pi afterwards.
Run `pi --pair` in your project, or use your editor's launcher below.

The unversioned source follows the default branch. To use a published release,
run `pi install git:github.com/Cmdv/pi-pair@vX.Y.Z`, replacing `vX.Y.Z` with its
actual tag from [GitHub Releases](https://github.com/Cmdv/pi-pair/releases).
Release entries are created after checks and Marketplace publication succeed.

Update an unpinned backend with `pi update git:github.com/Cmdv/pi-pair`.
For a pinned installation, explicitly install the new tag instead; an update
does not select a newer tag. Update your editor companion to match and start a
fresh Pair session. If migrating from a local installation, use `pi list` to
find and `pi remove /old/path/to/pi-pair` to remove its old package registration
before installing from GitHub; you do not need to delete your checkout.

## Editor setup

Pair also works in a standalone terminal. Editor companions add source highlights,
read-only diffs and unsaved-buffer checks; the prompt and Pair UI stay in Pi.
Install the backend above first, and keep the companion and backend versions matched.

### VS Code

Requires **local desktop VS Code 1.140+** and a trusted workspace.
SSH, WSL, dev containers and browser workspaces are not supported.

Install **Pi Pair** by **cmdv** from VS Code's Extensions view, or run:

```sh
code --install-extension cmdv.pi-pair-vscode
```

Reload VS Code if prompted. No local Pair checkout or build is required.
The companion does not install the Pi backend; install it separately above.
Update the companion through VS Code's Extensions view.

Open your project and run **Pi Pair: Start**. Use **Pi Pair: Focus Pair** to
return from source to Pair (**Cmd+Alt+P** on macOS, **Ctrl+Alt+P** elsewhere).
On macOS, the launcher offers to enable Option-as-Meta for Pi's Alt shortcuts.

[Full VS Code setup and limitations →](editors/vscode/README.md) ·
[Publishing accounts and checklist →](docs/releasing.md#vs-code-account-checklist)

### Emacs / Doom

Requires **Emacs 29.1+** with dynamic modules and **[Ghostel](https://github.com/dakra/ghostel) 0.59.0+**.
Install Ghostel separately, then install the companion from GitHub with your
Emacs package manager. No local Pair path or MELPA publication is needed.

For **Doom**, add to `$DOOMDIR/packages.el`:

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

Run `doom sync`, restart Emacs, then run **`M-x pi-pair`** from your project.
For vanilla Emacs, use the [straight.el recipe](editors/emacs/README.md#emacs-with-straightel).
Both recipes include all four Lisp libraries and their bundled dependencies.
If Ghostel's native module is missing, follow its first-launch download/build prompt.

In Doom, **`SPC π e`** returns from Pair navigation to your source editor;
**`SPC π s`** switches back to an existing Pair terminal. The leader is inactive
while you type in Pi. Refined two-file diffs use bundled vdiff; no separate
vdiff/Hydra or `pi.el` installation is needed.

[Full Emacs setup and configuration →](editors/emacs/README.md)

### Neovim

Requires **Neovim 0.10+ on macOS or Linux**. Add this plugin to your lazy.nvim spec:

```lua
{ "Cmdv/pi-pair", cmd = "Pair" }
```

Your plugin manager downloads the companion from GitHub; no local checkout is
needed. Install the Pi backend separately above, then run **`:Pair`** from your
project, or **`:Pair /path/to/project`**. For a published release, add
`tag = "vX.Y.Z"` to the spec using the same tag as the backend.
Update both installations together; see the guide below.

Use **`Ctrl-\ Ctrl-n`** to leave terminal mode, then normal **`Ctrl-w`** window
commands to return to source. Enter the Pair window and press **`i`** to send
keys to its terminal again; Pair's own prompt/navigation keys are below.

[Other plugin managers and Neovim configuration →](editors/neovim/README.md)

**Zed:** no companion yet. You can run `pi --pair` in its terminal, without
editor-buffer checks, source highlights or editor diffs.

## Keys

Pair opens in **navigation**. The essential loop is **`i` → type a prompt →
`Esc` → browse Pair**. Your unsent draft stays intact.

| Key | Action |
| --- | --- |
| **`i`** | Move from Pair navigation into Pi's prompt. |
| **Esc / Shift+Esc** | Return from the prompt to Pair navigation, keeping your draft. |
| **Ctrl+C** | Stop the running request and return to the prompt; don't clear the draft or exit Pair. |
| Esc in navigation | Go back, not stop the model. |
| `h` / `p` / `w` | Home / Plan / Work. A marked Plan or Work tab opens its waiting reply or question. |
| Alt+P / `π` | Open native Pi chat. |
| `r` | Open the destination named in a new-reply notice. |
| `s` | Settings. |
| Alt+H | Help for the current screen (F1 also works outside editors that intercept it). |
| Ctrl+Alt+/ | Hide/show Pair without stopping it or disabling its permissions. |

Red letters on actions are shortcuts **while navigating**, not while typing.
Arrows/Tab move between controls; Page Up/Down scroll. Dialogs and text selections
have their own Escape/Ctrl+C handling. If prompt completion is open, Escape closes
it first; press Escape again to return to navigation.

To stop Pair itself and restore ordinary Pi, enter **`/pair:stop`** in the prompt.
It stops this instance's running/queued requests and disconnects its editor bridge;
your saved Plans and Works remain. `/pair:start` enables Pair again.

## Screenshots

Fresh captures of Pair's terminal UI using this project's saved Plan and Work.


## More

- [Work and navigation](docs/work-ui.md) · [Learning](docs/work-learning.md)
- [Permissions and file safety](docs/permissions.md) · [Known limitations](docs/acceptance.md#known-limitations)
- [Saved data and privacy](docs/workspace-storage.md) · [Learning memory](docs/learning-memory.md)

## Development checks

```sh
npm run check
npm test
```

See [release preparation](docs/releasing.md) for editor checks and artifact builds.

## Releasing (maintainers)

Tag releases publish automatically, with no npm publishing account or stored PAT:

1. In [Marketplace publisher management](https://marketplace.visualstudio.com/manage),
   confirm the publisher ID matches `cmdv` in `editors/vscode/package.json`.
   Create the Trusted Publishing policy for owner **`Cmdv`**, repository
   **`pi-pair`** (not its URL), workflow **`publish.yml`**, and **no environment**.
2. The first release stays **`0.1.0`**. For later releases, update the backend/VS Code
   manifests, their lockfiles and the Emacs version header together.
3. Commit all intended source, bundled libraries/licenses and images, then
   push/merge to `main`. Wait for that commit's branch checks to pass.
4. Push the matching `vX.Y.Z` tag. For this first unpublished release only,
   replace the old `v0.1.0` tag using the
   [guarded first-release commands](docs/releasing.md#first-release-v010).
   Once published, never move release tags; use a new version for corrections.
5. Watch **Publish release** in GitHub Actions. It runs the shared checks and
   packaging, publishes the checked VSIX to Marketplace via OIDC, then creates
   a GitHub Release with release notes and the backend archive.
6. Verify the tagged backend install, Marketplace install and matching editor
   recipes in a clean setup. Marketplace validation may take a few minutes.

See the [full release checklist](docs/releasing.md) for account setup, tag
commands, retry guidance and the limits of automated checks.

## Licence

GPL-3.0-or-later; see [LICENSE](LICENSE).

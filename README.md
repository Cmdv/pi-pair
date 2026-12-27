<h1 align="center">
  <img src="https://raw.githubusercontent.com/Cmdv/pi-pair/main/docs/images/pair-logo.png" alt="pi-pair" width="312">
</h1>

<p align="center"> 
Have you had enough of the "agentic" life, repeatedly just pressing ENTER then this is for you!!
</p>
<p align="center">
The bassis of Pi-Pair is to make LLM's/models be a great tool to help the developer not the whole solution.
</p>
<p align="center">
As a developer I fear my lack of understanding of the code that is being created by models.
Yes we have an answer/result but I have near zero clue how it got there, thus I have no domain knowledge. So often we're not learning anything new other than finessing prompts in the hopes of getting slightly better results.
</p>
<p align="center">
So what is Pi-Pair, well you can plan, pair and learn all within pi-pair. It goes a lot more indepth than that and I will soon make a video to demo it's capabilities.
</p>


<table>
  <tr>
    <td width="50%">
      <a href="https://raw.githubusercontent.com/Cmdv/pi-pair/main/docs/images/home-pi-pair.png">
        <img src="https://raw.githubusercontent.com/Cmdv/pi-pair/main/docs/images/home-pi-pair.png" alt="Pi Pair home screen" width="100%">
      </a>
    </td>
    <td width="50%">
      <a href="https://raw.githubusercontent.com/Cmdv/pi-pair/main/docs/images/plan-pi-pair.png">
        <img src="https://raw.githubusercontent.com/Cmdv/pi-pair/main/docs/images/plan-pi-pair.png" alt="Pi Pair plan screen" width="100%">
      </a>
    </td>
  </tr>
</table>

[Install](#install) · [Editor setup](#editor-setup) · [Keys](#keys) · [User guide](docs/README.md)

## Install

### 1. Install Pi

You need **Node.js 22.19+** and [Pi](https://pi.dev). This release targets **Pi 1.12.0**.

```sh
curl -fsSL https://pi.dev/install.sh | sh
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

Install the published backend from npm:

```sh
pi install npm:@cmdv/pi-pair
```

Until the first npm release, use `pi install git:github.com/Cmdv/pi-pair`.
If switching from GitHub, run `pi remove git:github.com/Cmdv/pi-pair` first to avoid loading Pair twice.

**Do not use `npm:pi-pair`**: it is an unrelated package.

## Editor setup

Pair can work in a standalone terminal. But it's strongly recomended to use an editor, as it adds source highlights, read-only diffs and unsaved-buffer checks; the prompt and Pair UI stay in Pi.

The bridges for each editor are unlikely to change often as they are just a communication layer between pair and it.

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

[Full VS Code setup and limitations →](editors/vscode/README.md)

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
`Esc` → browse Pair**. (vim-esk key bindings). Your unsent draft stays intact.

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
| Alt+H | Help for the current screen. |
| Ctrl+Alt+/ | Hide/show Pair without stopping it or disabling its permissions. |

Red letters on actions are shortcuts **while navigating**, not while typing.
Arrows/Tab move between controls; Page Up/Down scroll. Dialogs and text selections
have their own Escape/Ctrl+C handling. If prompt completion is open, Escape closes
it first; press Escape again to return to navigation.

To stop Pair itself and restore ordinary Pi, enter **`/pair:stop`** in the prompt.
It stops this instance's running/queued requests and disconnects its editor bridge;
your saved Plans and Works remain. `/pair:start` enables Pair again.

## User guide

- [Plans and Work](docs/work-ui.md) · [Learning](docs/work-learning.md)
- [Permissions and file safety](docs/permissions.md)
- [Saved data and backups](docs/workspace-storage.md) · [Learning memory](docs/learning-memory.md)

See the [guide index](docs/README.md) for troubleshooting and editor-specific help.

## Development and releases

See [running tests](docs/testing.md) for independently runnable test sections
and lower-CPU test execution. Maintainers: see [release preparation](docs/releasing.md)
for packaging and automatic npm, Marketplace and GitHub publication.

## Licence

GPL-3.0-or-later; see [LICENSE](LICENSE).

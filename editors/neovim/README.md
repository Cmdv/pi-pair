# Pair in Neovim

Pair runs in **Pi's terminal UI** in a Neovim split. Neovim shows source,
temporary highlights and read-only diff snapshots, and checks open buffers for
unsaved changes. Questions and permission decisions stay in Pi. Loading the
plugin does not start Pi or send a model prompt.

## Install

Requires Neovim 0.10 or newer on macOS or Linux, Node.js 22.19 or newer, and Pi
with the [Pair backend installed](../../README.md#install). The plugin and
backend should be kept on matching versions. Windows is not supported by this
companion yet.

Install the backend directly from GitHub:

```sh
pi install git:github.com/Cmdv/pi-pair
```

Install the same repository through your Neovim plugin manager; no manual
checkout or local `runtimepath` is needed. With lazy.nvim:

```lua
{ 'Cmdv/pi-pair', cmd = 'Pair' }
```

Or, with Neovim 0.12's built-in package manager:

```lua
vim.pack.add({ 'https://github.com/Cmdv/pi-pair' })
```

The unpinned installs follow the default branch. To pin a published release,
install the backend with `pi install git:github.com/Cmdv/pi-pair@vX.Y.Z` and
use the same tag in lazy.nvim:

```lua
{ 'Cmdv/pi-pair', tag = 'vX.Y.Z', cmd = 'Pair' }
```

Replace `vX.Y.Z` with a tag listed in
[GitHub Releases](https://github.com/Cmdv/pi-pair/releases). Use an explicit tag
rather than `version = '*'` when matching a pinned backend.
Installing the Neovim plugin does not install or configure the Pi backend.

Update both installations: run `pi update git:github.com/Cmdv/pi-pair` for an
unpinned backend, and update the plugin through your package manager. For a
pinned release, explicitly change both to the new tag instead. Restart Neovim
and launch a fresh `:Pair` session afterwards; `/reload` does not update the
plugin or its running bridge.

From the project directory run `:Pair`, or pass a directory with
`:Pair /path/to/project`. The launcher starts `pi --pair` directly in a new
terminal split, with no shell interpolation. Each launch has its own local
listener and credentials. To use a specific executable or pass extra Pi
arguments, set these before running the command:

```lua
vim.g.pi_pair_command = '/absolute/path/to/pi' -- default: 'pi'
vim.g.pi_pair_node = '/absolute/path/to/node' -- default: 'node'
vim.g.pi_pair_args = {}                      -- separate argv entries
```

Use Neovim's normal terminal controls: `Ctrl-\\ Ctrl-n` leaves terminal mode,
`i` returns to it, and `Ctrl-w` commands move between windows in normal mode.
Closing the Pair terminal stops its bridge. If the bridge disconnects, start a
fresh `:Pair` session; it does not reconnect or replace your draft automatically.
Pair's project-switch handoff is not implemented by this companion; launch a
new `:Pair` in the desired project instead.

## Safety and behavior

The bridge is authenticated on loopback with a fresh token per launch; it is
not a sandbox against a local process able to read the terminal's environment
or Neovim memory. It cannot apply source changes or grant permissions.

Guarded writes inspect visible and hidden named buffers, including symlink and
hard-link aliases, without opening or saving them. If a target or relevant
buffer cannot be checked, the operation fails rather than assuming it is clean.
A configured but disconnected editor also blocks guarded writes. Source paths
are resolved within the launch project. Highlights are cleared when their source
changes or their connection closes. Diff previews are non-file, read-only
snapshots; closing or focusing one is not approval. Source buffers and saved
files are never changed by the bridge's presentation operations.

A passive source or diff display leaves keyboard focus in the terminal;
explicit source navigation selects the requested lines in the source window.
Neovim's terminal handles its own keys; this companion does not intercept a
leader key or advertise `pair_focus`.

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

Install this repository as a Neovim plugin. For example, with lazy.nvim:

```lua
{ 'Cmdv/pi-pair', cmd = 'Pair' }
```

Or, with Neovim 0.12's built-in package manager:

```lua
vim.pack.add({ 'https://github.com/Cmdv/pi-pair' })
```

The backend npm artifact also contains the complete plugin and bridge. As an
alternative to a plugin manager, add its installed `pi-pair` package directory
to Neovim's `runtimepath` before plugins load. Installing the Neovim plugin does
not install or configure the Pi backend.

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

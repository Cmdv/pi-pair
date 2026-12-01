# Shared editor bridge

Pi Pair keeps conversation, notes, questions, learning controls and permission
decisions in Pi. Editor companions provide current-source navigation, temporary
highlights, unsaved-buffer checks and read-only diff snapshots. They do not own
Pair history or an alternative comment/reply interface.

[`v1.schema.json`](v1.schema.json) is the canonical payload schema. Select a
`$defs` entry; the root is a schema collection. [`bridge.schema.json`](bridge.schema.json)
defines the transport envelopes. The shared TypeScript implementation is
[`bridge.ts`](bridge.ts); the Emacs server is
[`pi-pair-bridge.el`](../editors/emacs/pi-pair-bridge.el), and Neovim uses
[`bridge.mjs`](../editors/neovim/bridge.mjs) with the shared TypeScript listener.

## Launch and ownership

The companions launch Pi directly with `--pair`, without typing startup text or
sending an initial model prompt. VS Code requires a trusted local desktop
workspace and verifies the selected/discovered Pi executable before launch.
Emacs launches through Ghostel. Each launched terminal receives its own loopback
listener and fresh 256-bit token through `PI_PAIR_BRIDGE_ENDPOINT` and
`PI_PAIR_BRIDGE_TOKEN`. There are no discovery files or terminal-output parsing.
See the [VS Code](../editors/vscode/README.md),
[Emacs](../editors/emacs/README.md) and [Neovim](../editors/neovim/README.md) setup guides.

The authenticated root is the canonical Pi working directory, within the launch
folder's canonical boundary. Every request resolves against that owner's root,
not the active editor or selected task. A valid replacement connection aborts
and cleans up only the previous owner of that launch. Separate launched
terminals have separate listeners and tokens.

Terminal closure, extension disposal, stop and session replacement close the
corresponding connection and cancel its work. Editor reload does not restart Pi,
replace a draft or silently reconnect. Start a fresh editor-owned Pair terminal
after updating the companion. In VS Code, a missing backend/handshake after 15
seconds offers an explicit Retry that leaves the old terminal and draft alone.

This is local-process authentication, not a sandbox against processes that can
read Pi's environment or the editor's memory. No remote host mapping or TLS is
claimed. The bridge cannot execute commands, inject chat, write source or grant
permissions.

## Framing and negotiation

TCP binds to IPv4 `127.0.0.1` on an OS-assigned port. Clients reject other hosts
and endpoint spellings. A frame is a four-byte unsigned big-endian byte length
followed by that many UTF-8 JSON bytes. Empty frames, malformed UTF-8/JSON,
non-object envelopes, extra/missing fields and bodies over **1 MiB** close the
connection. The size is checked before waiting for the body. Split and coalesced
frames are supported; stdout and terminal input are not transport channels.

The first frame, within five seconds, authenticates the launch:

```json
{"type":"hello","version":1,"token":"<64 lowercase hex characters>","session":"<fresh UUID>","root":"<absolute Pi cwd>"}
```

The server compares the token in constant time, validates the canonical root and
returns `{"type":"ready","session":"<same UUID>"}`. An invalid peer is closed
without replacing a valid owner or performing editor operations.

Authentication is followed by a version-1 capability handshake. This is the
first unreleased protocol; other version numbers are rejected, not negotiated:

```json
{"type":"request","session":"<UUID>","id":1,"method":"handshake","args":{"version":1,"coreVersion":"0.1.0"}}
{"type":"response","session":"<UUID>","id":1,"result":{"version":1,"editor":"example","capabilities":["show","clear"]}}
```

Only implemented methods are advertised. VS Code implements `open`,
`open_location`, `buffer_state`, `show`, `clear`, `diff` and `diff_close`.
Neovim implements the same seven source and diff methods. Emacs also implements
`pair_focus`. The editor label does not select behavior, and
capabilities do not confer source-read proof or execution authority.

## Requests, cancellation and failures

Request IDs are strictly increasing positive safe integers per connection.
Replies correlate the same session and ID and may arrive out of order. A
handshake is required before editor methods. Unsupported methods return
`{"ok":false,"error":"Unsupported bridge method."}` without dispatch.

Clients wait five seconds by default. Abort or timeout rejects the request and
sends `{"type":"cancel","session":"<UUID>","id":2}`. The server aborts that
request; late results cannot settle another operation. Unknown cancellation IDs
are no-ops. A zero client timeout disables only its timer, not the server's
five-second handler deadline. There is no automatic retry, replay or assumed
rollback of an operation that already happened.

The TypeScript listener permits at most 32 in-flight requests per connection and
16 sockets per launch. Unauthenticated connections expire after five seconds;
output is bounded. Handler exceptions return a generic failure. EOF, malformed
or wrong-session responses reject pending work and make subsequent sends fail.
Well-formed responses for already-retired IDs are ignored.

## Editor methods

All methods use request/response envelopes. Pi's ordinary RPC mode remains
independent; it is not an editor UI transport.

| Method | Arguments schema | Successful reply schema |
| --- | --- | --- |
| `handshake` | `handshakeRequest` | `handshakeReply` |
| `show` | `showRequest` | `reply` |
| `clear` | `clearRequest` | `reply` |
| `open` | `openRequest` | `reply` |
| `open_location` | `openLocationRequest` | `reply` |
| `buffer_state` | `bufferStateRequest` | `bufferStateReply` |
| `diff` | `diffRequest` | `reply` |
| `diff_close` | `diffCloseRequest` | `reply` |
| `pair_focus` | `pairFocusRequest` | `reply` |

A successful ordinary acknowledgement is exactly `{"ok":true}`. Methods may
instead return `{"ok":false,"error":"explanation"}`. Malformed or negative
acknowledgements are failures, not evidence that presentation succeeded.

### Current source and highlights

Source ranges contain exactly `path`, `start_line` and `end_line`. Paths are
project-relative `/`-separated nonempty components, without absolute paths,
`.`/`..`, backslashes, colons or ASCII controls. Lines are positive safe integers,
1-based and inclusive, with `end_line >= start_line`. Validate against current
buffer contents, including unsaved text and CRLF, before converting positions.
Resolved containment, symlinks and current bounds must also be checked; lexical
schema validation is not a filesystem boundary.

- `open`: `{"path":"src/index.ts"}` passively opens the actual current file,
  without taking terminal keyboard focus or reverting unsaved text.
- `open_location`: `{"path":"src/index.ts","start_line":4,"end_line":8}` is
  explicit user navigation. It focuses the real source editor and selects the
  current range. It is not an unfocused fallback to `open`.
- `show`: `{"ranges":[{"path":"src/index.ts","start_line":4,"end_line":8}]}`
  replaces this owner's temporary highlights and passively reveals the first
  range. Validate the complete batch before installing it; failure preserves the
  previous batch. Editing can move verified anchors or make them stale; closing
  and reopening source must revalidate bounds and captured context.
- `clear`: `{"all":true}` clears only this owner's temporary highlights. Local
  dismissal and disconnect likewise affect presentation, not saved Pair notes.
  They do not close, pin, save or edit source tabs.

Cancelled, superseded or disconnected operations must not restore disposed
highlights or diff presentations after an awaited editor operation.

### Buffer state and guarded writes

`buffer_state` accepts `{"paths":["src/index.ts"]}`: unique project-relative
paths, or host-native absolute paths for external targets. Windows drive/UNC
paths are supported; drive-relative, root-relative and device paths are not.
Reply once per requested path in the same order:

```json
{"ok":true,"buffers":[{"path":"src/index.ts","open":true,"modified":true}]}
```

Never open, save or modify a buffer to answer. Inspect hidden as well as visible
buffers and dirty aliases. A missing file without a buffer is closed/unmodified;
an uncheckable target is a failure, not fabricated clean state. Resolved relative
paths must remain in the project.

Either bridge variable being present configures an expected editor, including
incomplete configuration. Negotiation failure, disconnection, missing
`buffer_state`, cancellation or malformed replies cannot turn a guarded write
into editor-free operation. With no configured editor, saved-file-only operation
is a separate case. The backend retains originating request, exact input,
resolved target, saved-version and final editor-buffer checks after permission
waits. Displaying source or a proposal does not satisfy those checks.

### Read-only diffs

`diff` carries exact before/after snapshot text and phase `proposal` or `review`.
It does not open an editable scratch copy or apply bytes to disk. An opaque UUID
identifies presentation, not approval. `diff_close` accepts exactly that `id` and
closes only its owner's snapshot. Disconnect and cancellation clean up owned
presentations without changing source buffers. Optional `focus: true` requests
explicit keyboard focus on the diff; absent or false preserves terminal focus.
It never changes the read-only or ownership rules. Core and companions must be
updated together; an older strict companion may reject the optional field.

The Work review navigator keeps its inventory separate from these payloads and
sends one selected comparison at a time. It closes the previous owned preview
before replacing it and retires late replies after navigation or closure. Single
recorded-review comparisons use a VS Code preview tab; permission proposals and
multi-record payloads retain their existing presentation.

Payloads are limited to 64 files and 900 KiB serialized; each text side is at
most 256 KiB and must be lossless UTF-8. `before: null` represents a new file;
empty `after` represents an emptied file. An unavailable entry carries a reason
instead of text. Proposal paths may be absolute external paths; recorded review
paths remain project-relative. Request/task metadata, partial coverage and
changed-since warnings remain explicit. See the canonical schema and
[`diff.ts`](diff.ts) for exact validation.

Permission decisions remain in Pi. Previewing, closing or focusing a diff is
never permission to write; final request/target/source checks still apply.

### Pair keyboard focus

`pair_focus` accepts exactly `{"navigation":true}` or `{"navigation":false}`.
It reports whether Pair navigation owns terminal input; it does not move focus,
inject input or execute a command. Emacs enables its configured navigation
leader only in that state, not in composers, forms or dialogs. Disconnect and
replacement clear it. VS Code has no host leader and does not advertise it.

## Implementation checks versus live acceptance

From the repository root, run `npm run check`, `npm test` and `git diff --check`.
For the companion, run its check/build/package scripts and inspect the fresh
VSIX for both correct contributions and stale generated modules/assets. The
build clears old output before compiling the active dependency graph.

Existing deterministic checks exercise the real authenticated transport and
retained method composition with mocked editor APIs. The isolated VS Code
`check:editor`/`check:vsix` smoke uses a credential-free Pi stub. Neither artifact
inspection nor mocked checks establish full native Pi/editor/model/permission
acceptance. The [current acceptance ledger](../docs/acceptance.md) lists actual
artifacts, environments and results separately from unperformed walkthroughs.
The backend npm package ships the runtime contract, four Emacs libraries and
the Neovim plugin; the VS Code companion is distributed separately as a VSIX.
Loading a component is not implicit Pair start: ordinary Pi stays off, the
launchers use `--pair`, and `/pair:start` / `/pair:stop` control Pair's explicit lifecycle.

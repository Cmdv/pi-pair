# pi-pair v2 adapter contract

[`v2.schema.json`](v2.schema.json) is the canonical JSON Schema for payloads.
The TypeScript client validates it with TypeBox, the same library Pi uses for
its tools. Select a `$defs` entry; the document root is a schema collection.

## Terminal bridge envelope (Emacs and VS Code)

Both editors use the same authenticated loopback transport, not RPC UI requests
or terminal-output parsing. The envelope schema is [`bridge.schema.json`](bridge.schema.json);
the TypeScript implementation is [`bridge.ts`](bridge.ts). The Emacs server is
[`pi-pair-bridge.el`](../editors/emacs/pi-pair-bridge.el).

### Launch and ownership

In Emacs, `M-x pi-pair` launches Pi directly through Ghostel's `ghostel-exec`:
separate argv entries, a fresh loopback listener/token, and environment scoped
to that terminal. It needs no pi.el. Killing the terminal closes its listener,
highlights and snapshot. Emacs advertises `buffer_state`, `open`, `show`, `clear`, `diff`, `diff_close`
and `pair_focus`; all questions and decisions stay in Pi.

The VS Code **Pi Pair: Start** requires a trusted, local desktop workspace. The
workspace extension prompts for a folder in a multi-root window, canonicalizes
it, then verifies that the selected/discovered external Pi executable can run
with a five-second `--version` probe before creating a loopback listener and
256-bit random token for that terminal. Missing executables and interpreter/
execution failures offer explicit selection, Retry and official installation
guidance; nothing is installed automatically. Probe and direct terminal launch
share an explicit environment (`strictEnv`), not shell startup-file state. The
verified version is reported without claiming compatibility. Pi opens in a new
right-hand editor group anchored to the actual source, not the active terminal. It sets only that terminal's `PI_PAIR_BRIDGE_ENDPOINT` (`127.0.0.1:port`)
and `PI_PAIR_BRIDGE_TOKEN` (64 lowercase hex characters), removing inherited
`PI_PAIR_EDITOR`. There are no discovery files, process scans, global terminal
environment changes, credentials stores or second agent sessions. The one
agent process is launched directly with the verified executable (Windows npm
shims use a constrained `cmd.exe` invocation); no startup text is typed. The bridge cannot
execute shell/VS Code commands, inject chat, write files or grant permission.
Chat, Pair/profile/question menus, learning choices and approvals remain in Pi's TUI.
Both editor launchers pass `--pair`, an extension flag that opens Pair in TUI
mode without sending a model prompt. Plain `pi` remains unchanged; `pi --pair`
opts in, and `/pair` still opens it manually. The launcher passes no initial prompt;
a missing backend cannot accidentally send startup text to a model.

Either bridge variable being present, even empty or incomplete, configures an
expected editor. The retired `PI_PAIR_EDITOR`/RPC editor discovery is ignored.
The backend captures that expectation at session start: negotiation failure,
disconnection, missing `buffer_state`, timeout, cancellation or malformed reply
cannot turn an existing guarded write into editor-free operation. No bridge
configuration retains ordinary saved-file-only behaviour.
The companion advertises **`open`, `buffer_state`, `diff`, `diff_close`, `show`,
`annotate`, `present` and `clear`**. Guarded writes require
clean, checkable buffers and retain the backend's final request/saved-version
checks. It never advertises `ask` or redirects terminal dialogs.

### Framing and authentication

TCP binds exclusively to IPv4 `127.0.0.1` on an OS-assigned port; clients reject
other endpoint spellings/hosts. Each frame is a four-byte unsigned big-endian
length followed by exactly that many UTF-8 JSON bytes. Empty frames, invalid
UTF-8/JSON, non-object envelopes, extra/missing fields and bodies over 1 MiB
close the connection. The length is checked before waiting for the body. Split
and coalesced frames are supported; there is no terminal/stdout protocol.

The first frame within five seconds is:

```json
{"type":"hello","version":1,"token":"<launch token>","session":"<fresh UUID>","root":"<absolute Pi cwd>"}
```

The backend creates a fresh UUID for every session/generation and canonicalizes
its cwd. The listener authenticates the token in constant time, resolves the
root and requires a directory inside the launch folder's canonical boundary
(including symlinks/junctions). The project may be a descendant of that folder.
A bad token, incompatible version, invalid root or malformed hello closes only
that socket, without editor operations or echoing/logging the token. This is
local-process authentication, not protection against a process that can read
Pi's environment or the extension's memory; no TLS or remote host mapping is claimed.

Success returns `{"type":"ready","session":"<same UUID>"}`. A valid replacement
connection retires the previous owner **of that launch only**, aborting its
pending work. Another terminal/window has a separate listener/token and remains
untouched. Subsequent operations always resolve against the authenticated
owner's canonical Pi root, never the active file/window. A repeated live UUID
is refused rather than reusing ownership.

### Requests, cancellation and failure

After authentication, negotiate with the existing v1 handshake:

```json
{"type":"request","session":"<UUID>","id":1,"method":"handshake","args":{"version":1,"coreVersion":"0.1.0"}}
{"type":"response","session":"<UUID>","id":1,"result":{"version":1,"editor":"VS Code <version>","capabilities":["open","buffer_state","diff","diff_close","show","annotate","present","clear"]}}
```

Request IDs are strictly increasing positive safe integers per connection.
Responses carry the same session and ID; replies may arrive out of order.
The handshake must succeed before any other method. Unknown/unimplemented
methods return `{"ok":false,"error":"Unsupported bridge method."}` inside
`result`, without dispatch. The method allowlist contains only the existing
presentation/safety operations, not `ask` or any generic execution/write API.
Method payloads and replies retain their v1 validation. VS Code's file handlers
validate resolved containment, request lifetime and trust before editor operations.
Source presentations share the same document/path/range preparation as `open`;
only implemented methods are advertised.

The client waits five seconds by default (the `Send` timeout argument can
shorten it; zero removes the client timer). Abort or timeout rejects that ID
and sends `{"type":"cancel","session":"<UUID>","id":2}`. The server aborts and
forgets its request controller; late results are not sent or accepted. Unknown
cancel IDs are no-ops. Server handlers also have a five-second deadline, so
zero is not an unlimited bridge operation. Cancellation is not rollback: a
future presentation may already have happened. There is no retry/replay.
Each connection permits at most 32 in-flight operations; output is bounded
and a launch permits at most 16 connected sockets, with unauthenticated sockets
expiring after five seconds. Handler errors return a bounded generic failure.

Backend setup is asynchronous and never holds `session_start`. Session shutdown,
replacement or reload aborts the old transport. EOF/errors reject every pending
operation, make subsequent sends fail immediately, and visibly warn Pi that
its guarded writes remain blocked. Wrong-session/malformed replies close the
connection; well-formed late replies for retired IDs are ignored. The listener
lives only as long as its launched terminal/extension; terminal close or extension
disposal closes its sockets. Pair Exit alone keeps the editor connection.
Editor reload does not restart Pi, replace its draft or silently reconnect:
use **Pi Pair: Start** deliberately after fixing/reloading/upgrading.
The extension warns separately after 15 seconds without a successful v1 handshake
if the Pair backend is missing/disabled or cannot connect. Authentication alone
does not suppress the warning. Explicit Retry creates a fresh terminal, leaving
the old session/draft alone; late answers after successful negotiation/disposal
are ignored. Extension disposal also cancels setup still awaiting user input or
executable probing.

## Editor methods

Methods below use authenticated bridge request/response frames. Pi's ordinary
RPC mode remains available but no longer carries editor requests. Emacs exposes
the code/focus methods listed above; legacy presentation methods remain in
the VS Code companion until its separate UI trim.

| Method | Arguments schema | Successful reply schema |
|--------|------------------|-------------------------|
| `handshake` | `handshakeRequest` | `handshakeReply` |
| `show` | `showRequest` | `reply`, with `ok: true` |
| `annotate` | `annotateRequest` | `reply`, with `ok: true` |
| `present` | `presentRequest` | `reply`, with `ok: true` |
| `clear` | `clearRequest` | `reply`, with `ok: true` |
| `open` | `openRequest` | `reply`, with `ok: true` |
| `buffer_state` | `bufferStateRequest` | `bufferStateReply` |
| `diff` | `diffRequest` | `reply`, with `ok: true` |
| `diff_close` | `diffCloseRequest` | `reply`, with `ok: true` |
| `pair_focus` (optional) | `pairFocusRequest` | `reply`, with `ok: true` |

Every method may instead return `{"ok":false,"error":"explanation"}` (the
failure branch of `reply`). Malformed replies are errors, not acknowledgements.
Timeout/cancellation stops waiting; the editor may already have applied a
request. There is no automatic retry or assumed rollback.

## Pair keyboard focus

Optional `pair_focus` accepts exactly `{"navigation":true}` or
`{"navigation":false}`. It reports whether Pair navigation owns terminal input;
it does not select windows, inject input, execute commands or grant authority.
Emacs enables its configured leader prefix only for navigation, never for the
composer, filters, forms or dialogs. Disconnect and replacement clear this state.
The backend reports changes only to companions advertising this capability;
VS Code needs no host leader and does not advertise it.

## Handshake

Request: `{"version":2,"coreVersion":"0.1.0"}` (the actual package version).
Reply: `{"version":2,"editor":"example","capabilities":["show","clear"]}`.

Only v2 is accepted. Capabilities are independent; unknown names are ignored.
The editor label does not select behaviour. With a `show` or `present`
capability, `pair_show_code` is available whenever Pair is on, including Home
without a profile, spec or task. The optional `"showWhenOff":true` also keeps
it available with Pair off. Neither grants edit access. The frontend already
knows the Pi process's project directory and resolves message paths relative
to it.

## Annotations and presentation

```json
{"id":"opaque-core-generated-id","path":"src/index.ts","start_line":4,"end_line":8,"note":"Why this matters","kind":"note"}
```

- The core generates an ID per annotation and returns it in the tool result.
  Treat IDs as opaque. Receiving the same ID again replaces that annotation.
- `kind` is only `"note"` in v1. Notes are plain text, never executable content.
- Paths use `/` separators and non-empty components; no absolute paths,
  `.`/`..`, backslashes, colons or ASCII control characters.
- Lines are positive safe integers, 1-based and inclusive. In addition to
  schema validation, require `end_line >= start_line`. An empty document has no
  presentable range; a final newline ends the last line rather than adding one.
  VS Code converts to zero-based positions only after validating current text,
  including unsaved edits and CRLF.
- The adapter checks the range against the current buffer, preserving unsaved
  edits. It must keep resolved paths inside the project, including symlink
  resolution; lexical schema validation alone is not a filesystem boundary.
- `annotate` records one highlight/note without visiting a window. `present`
  accepts `{annotations:[...]}`, installs every note and opens the first one.
  Use a single-item array for one note.
- Reply `{"ok":true}` only after updating the display. On an error, return
  the failure reply. Neither operation edits source text or saves a buffer.

## Show

`show` accepts `{"ranges":[{"path":"src/index.ts","start_line":4,"end_line":8}]}`:
the same path and line rules, with no IDs or notes. Highlight every range and
open the first without taking keyboard focus. These highlights are temporary:
the next `show` replaces them, and the developer can dismiss them locally.
The core does not record them and `clear` does not touch them. Reject the
whole request if any range is invalid, keeping the previous highlights.

The core's `pair_show_code` tool needs `show` for its `show` mode and
`present` for its `annotate` mode; it is offered when either is available.

### VS Code note state

Native source decorations and the lower notes webview share one connection/ID-keyed
store, separate from visible editors. Batch preparation validates every current
document before replacing that owner's notes/highlights; display failures are
negative acknowledgements. `present` opens the first source range and its full
explanation in the lower pane with terminal focus preserved; `annotate` only
upserts. Repeated IDs are upserts, including within a batch. Locations are grouped
by file and line; explanations are separate wrapped plain-text content assigned
through `textContent`, never HTML. Pair creates no native comments or language
hovers and changes no Comments settings. Navigation, keep and dismissal are not
tool approvals, source edits or model requests; only explicit reply submission
sends a user-authored request.

Temporary shows have a source-editor-only dismissal action/Escape binding, not
a terminal key handler. Persistent clear/dismissal does not remove plain shows.
Close/reopen retains locations and revalidates boundaries/ranges/captured context.
Document changes shift anchors only when demonstrably before the range; replaced
content stays stale until re-presented, including after undo. Unavailable/stale
locations lose verified highlights, remain in state and are labelled in the
locations list and selected explanation. Pair Exit does not clear them;
disconnect/replacement removes only the retired owner's state. Clearing the last
session closes the empty notes pane unless an unsent reply is being retained.
Reply editors keep a fixed owner/note identity and an opaque local draft token;
stale webview messages cannot submit a newer editor's draft.

## Open

`open` accepts `{"path":".pi/pi-pair/specs/plan.md"}` under the same path and
resolved-project-boundary rules. Open the actual file at line 1 without taking
chat keyboard focus. Refresh a visiting buffer only if it has no unsaved changes;
never revert a modified buffer. No highlighting or scratch representation is
required. Acknowledge only after opening. The core requests this on initial
spec creation or the explicit **Show spec file** action. Task/list navigation
and model turns do not automatically reopen the spec. The Markdown is a generated
view of code-owned data in the matching `.state.json`; hand edits to the view
are not imported and may be overwritten. Opening a spec view does not approve
or implement it. Stages, agreement and ordering remain backend-owned; these
use the existing menus, not new editor protocol methods. Written question answers
save locally and return to the task menu without a model request. **Prepare task
brief** saves content (or missing questions only), then stops at **ready for
review**; **Approve task** is the user's separate content approval. There is no
fresh research pass. Once all tasks are approved, **Approve spec & start pairing…**
can request one model order suggestion, then presents the order in the profile
question. Only profile Submit approves the spec and starts work. Cancel starts
nothing; **Change task order…** offers a manual override. **Archive spec** shelves
the plan without completing its tasks. Saved task stage IDs and v1 wire envelopes
are unchanged.

## Buffer state

`buffer_state` accepts `{"paths":["docs/plan.md"]}`: unique paths, each
project-relative under the same rules, or absolute for a target outside the
project. Reply with one entry per path, in request order:
`{"ok":true,"buffers":[{"path":"docs/plan.md","open":true,"modified":true}]}`.
`open` means the editor has a buffer for the file; `modified` means that
buffer has unsaved changes. Never open, save or change a buffer to answer.
A path with no buffer, including one for a missing file, is closed and
unmodified. Reject the whole request if any path is invalid, or if a
project-relative path resolves outside the project.

Absolute paths use host-native semantics: POSIX `/...`, or drive/UNC paths on
Windows. Windows root-relative, drive-relative and device paths are refused.
The shared schema accepts Windows spellings without changing portable source
paths or existing POSIX/RPC payloads; clients also enforce host-aware validity.
Backend-generated relative separators are normalized to `/`.

VS Code inspects all open file documents, not just visible editors. Canonical
paths and filesystem IDs identify symlink, hard-link and case aliases; any dirty
alias makes the target modified. Missing targets resolve through existing
ancestors without creating anything. Dangling links, non-directory parents and
uncheckable buffers fail, rather than fabricating clean state. A possible case
alias without a disk identity is treated conservatively as open/modified. Neither
buffer inspection nor file opening saves, formats or reverts a document.

The core checks the generated spec view and authoritative state before model
spec writes and approval, and each target file just before a model `edit` or
`write` lands. Modified buffers, an expected but unavailable editor connection,
unavailable capability, failed/cancelled requests or malformed replies block
the write. With no configured editor, there is no view of unsaved editor text;
that is distinct from a failed advertised editor. The model cannot edit the spec
or its state directly. While pairing, the core also asks after the model reads
a file: if its buffer is modified, or the editor cannot say, the model
is told it read the saved file. That never blocks the read.

## Permissions, writes and diffs

Pair owns an always-loaded tool permission gate, including ordinary Pi before
`/pair`. Authorization, request authority and final file checks live in
`src/permissions/`, not competing file and diff permission paths. Rules decide
which files may be changed, including external targets and Pair-owned files.

Talk retains ordinary Pi's tool loadout and instructions; task driver, approval
and read-before-replace rules do not turn Talk into a task. The same permission
policy, diff approvals and final unsaved-buffer/file-version checks still apply.

Config is global `<agentDir>/extensions/pi-pair/config.json`, then trusted
`<cwd>/.pi/extensions/pi-pair/config.json`, then ephemeral session/task grants.
Options › Permissions displays the destination of settings and rule changes.
Importing another permission system's rules requires consent; it does not
change that extension's mode or unload it. Remove the other extension to avoid
two independent gates asking.

Edit/write diff review is on by default. It is one decision in Pi, not a file
approval followed by another diff approval. A connected editor receives a
read-only `diff` snapshot with `phase: "proposal"`; it cannot approve or apply
it. The matching `diff_close` is sent after the decision, including cancellation.
Proposals may name an absolute external path; recorded `phase: "review"`
snapshots remain project-relative. Neither phase is a write grant.

Normal `edit` and `write` retain Pi's tool definitions and mutation queue.
After permission waits, the backend rechecks the originating request, exact
input, resolved target, saved file and editor buffers. The displayed proposal
must still match the actual bytes to write. Task-scoped Pair requests also retain model-read
versions and slice baselines: rereading does not rebase a newer user save.
An unsafe operation fails without undoing earlier successful changes or
revoking unrelated operations. New requests cannot inherit old tool authority.

Rules govern tool calls, not arbitrary extension code or an allowed program's
operating-system access. This is not a filesystem or process sandbox.

## Pair controls and presentation

No new wire envelope is needed for controls. Core status key `pair` identifies
home (`Pair`), Spec or Pairing and the selected task when applicable; it is not
an edit grant. Removing it restores ordinary Pi styling without disconnecting
the editor or clearing persistent annotations. Widget `pi-pair` lists contextual
control invocations on one line. `/pair --control menu Options` is available
whenever Pair is on, including Home before starting any activity. Home also
offers `profile` and `exit` without requiring a chosen profile. An
`/pair --control approve` action appears only when there is something to approve,
`tasks` when tasks exist, `profile` at Home or while pairing (not in Spec), `respond` while a
user-driving, **Learning**-on response chooser is pending, and `exit` while Pair
is active. Frontends may bind keys to these invocations, preserving an existing
composer draft. Match the complete control prefix before its display label;
never rewrite an unbound `/pair --control …` action as the bare Menu shortcut.

**Only `pair` is registered as a Pi command.** Every editor uses the same route:

```json
{"type":"prompt","message":"/pair --control tasks"}
```

Actions are `menu`, `approve`, `tasks`, `profile`, `respond`, `exit`, `next` and `clear`.
All take no further arguments except `clear`, which requires `all` or annotation
IDs. Whenever Pair is on, `menu` opens an Options chooser containing
Home, Task list (only with a selected spec), Profile and Testing style (outside Spec) and Exit Pair.
Testing style has no control action of its own: it is a row of Options (and of the task list),
so a frontend needs no new binding to offer it. It does not append these
actions to normal task menus. `/pair` opens Home and `/pair <name>` opens a spec. `--control` is
reserved at the start of the arguments; unknown/malformed controls are refused
without starting an activity or a model turn. Retired `/pair:*` input is also
refused without reaching the model. No aliases or completion filters are used.
Update the backend and adapters together; the control widget literals changed,
but the v1 JSON adapter envelopes and schemas did not.

The backend remains authoritative. `/pair` executes immediately even during
streaming: dispatch control arguments before the normal menu's wait-for-idle
path, and send Tasks/Profile without `streamingBehavior: "steer"`. Exit must
retain abort/queue-clearing semantics rather than waiting behind busy work.
Controls are routing, not permission grants; existing backend validations apply.
Browsing never starts work or changes the active target. Explicit work/mutation
actions use one backend pending slot and dispatch only after settlement and
captured-context validation. Status key `pair-pending` shows the queued action;
stale/duplicate actions are visibly cancelled/refused. Exit cancels rather than
queueing and keeps its existing abort/clear-queue behaviour.

Concurrent Pair controls must not cancel or answer model-owned permission or
question requests. The Emacs add-on uses separate, session-owned pickers inside
the chat column during activity; input controls use a blank local typed row,
not the chat answer or draft. Closing them leaves the original request intact.

While pairing, status text separates work and saved profile settings, for example:
`Pairing: flow · Task: 11 (2 of 4) · Ready for user review · Driver: model · Pause: after requested work · Learning: off`.
The task ID and ordinal position are not a completed count. **Tasks: all marked done**
means all tasks were marked complete, not that the spec was closed or changes
reviewed. No-spec Pairing omits task progress; home and Spec omit profile settings.
**Ready for user review** follows an actual presentation of model changes, not every
finished response, and clears on the next request without changing completion.
**Assistance** appears only for the User-driving modes (Learn, Coach). Settings remain
subject to next-request timing; status text is never a grant.

The Emacs add-on uses the existing status/widget hooks: one compact context/control
row below the bottom rule, or at most two at narrow widths, with metrics left in
the native footer. Only the active Pair/Specs/Learn activity appears. The `|`
divider is used only for the one-row layout. The `C-c C-o Options` entry appears
whenever Pair is on, including Home, and is hidden inside the Options chooser. That
chooser's hint includes `C-c C-x exit`; Home is separately bound to `C-c C-p`.
The raw RPC widget remains availability data for direct-control guards. Narrow
layouts prioritize driver and **User review** over long names/secondary
settings; full text stays in help. No new wire envelope is introduced.

The profile dialog is an `ask` with a breadcrumb `title` and three `closed`
questions: **Mode** (Learn, Coach or Delegate), **Help level** and **Model pauses**,
whose options are marked `(current)` or `(proposed)`.

The testing style is not an `ask`: it is an ordinary menu page (`select`) titled
`Pair › … › Testing style`, reached from the Options and task-list rows. **Tick rows:** a
row whose label starts `[ ] ` or `[x] ` can be ticked, and every tick behaves the same
way. A frontend that ticks a row answers with that row's label, optionally behind
U+001E, and the core treats both forms as a tick, refreshes the page and sends it
again; the frontend should reselect the ticked row when the page reopens. U+0006
(C-c C-c in Emacs) answers the page's save row. A plain label answer also ticks, so a
frontend that knows nothing about tick rows still works. The terminal UI keeps the
cursor row itself. Model proposals never include testing.

Without a spec, the session's profile is stored in the `pi-pair` session entry
(`loose`) and restored with Pair's other state, so a reload keeps it.

For user-driving with **Learning on**, core schedules one ordinary `select` after
an eligible guidance/review request settles, outside the notification lifecycle.
Pi remains idle while it is open. Title starts `Pair › Learn › Respond`; options
are exactly **Continue**, **Check user changes**, **Explain that differently**,
**Show a hint**, and **Enter a request…**. Continue gives the next bounded
guidance step after an explanation, without requiring or claiming a reviewed edit.
The first four dispatch one guidance-only request; the fifth opens `input` titled
`Pair › Learn › Respond › Specific request`
with no prefill. Selection alone, cancel and blank input make no model call.
Emacs opens the idle chooser inline, keeping source editing available; busy or
already-occupied controls use a separate owned window. Neither path consumes an
existing draft or model-owned answer.

The same chooser returns after continuation, success, error, explanation, hint or a final-step
response, never approving/completing or advancing to another task. Review uses
saved code seen in the latest guidance; missing, unchanged, unsaved or uncheckable
context must not be treated as a successful edit. The `respond` control only reopens this
pending chooser after cancellation. Replies are checked against the captured
request, task/spec version, profile and session; duplicate settlements cannot
open a second gate. New requests or changed scope invalidate stale replies.
Without UI, core warns and stays idle. No new wire envelope or model `pair_ask`
call is involved, and no choice is persisted as a profile setting.

A Spec write outside the task under review also uses an ordinary `select` naming
what would change. Model-driven source `edit`/`write` calls follow the permission
policy and current request/profile checks; there is no separate file-proposal
dialog, and a guidance-only response cannot `edit`/`write` under either driver.
The **Model pauses** question offers **After each small change** (`each_step`)
and **After finishing the requested work** (`after_slice`). Stored values and
meanings do not change. Neither permits another task. Finishing a request always
expires its edit access, independently of whether any message is displayed.

`pair_report` accepts optional `review: false` for entirely trivial returned work
when the user did not request a full presentation (default true for consequential
work). This is independent of pause/testing settings. Its task id is required for
captured spec tasks and omitted without a spec. Reports never mark tasks done or
certify check results. The user reviews the model's changes; no automatic model
self-review is started. With no spec, the current request is the review boundary.

Pair is quiet after ordinary responses: no routine completion, changed-file,
no-change or deferred-review banners. Save/profile confirmations remain in the
menu/status or tool-result surface. Work-start messages and Learning dispatches
remain intact. A consequential boundary can show one concise user-review action;
a blocked report instead shows the cause and next user action, never a ready
status. Tool failures, partial/interrupted work and later file changes remain
visible when they need attention. A return-to-task menu does not repeat the report.

Existing `details.review.files` and `details.summary` payloads are retained in
`customType: "pi-pair"` messages, including contributing `requests` IDs and the
before/after, partial and changed-since data. An evidence-only message has
`display: false` and placeholder content; consumers read its details, not its
prose. Pair filters its own hidden evidence records from subsequent model context;
hidden instruction messages from other custom types are unaffected. Evidence does
not grant edits, approve work, start a request or fold intervening user edits into
the model's changes. Only matching current model versions can receive annotations.
Task/spec scope changes, completion and session restoration still reset accumulated
evidence; hiding a message does not change that lifecycle.

Profile choices stay unsaved until Submit; `(current)` marks the saved value,
not a queued switch. Submit saves settings for the next message or task request;
switching to User revokes model editing immediately. Permission increases and other settings cannot change a running
request's captured contract. No frontend answer grants anything the core has not
validated, and a cancelled, stale or failed save grants nothing.
Visible `customType: "pi-pair"` messages carry work-start prompts, explicit
questions, user-review actions or problems. Render them with Pair styling, apart
from user-authored messages. Honour `display: false` for all message types, including
Pair evidence records, during both live output and history replay. Do not turn
hidden metadata into a banner, diff or approval. Control actions are not inferred
from conversational replies.

## Ask

`ask` accepts `{"title":"Pair question","questions":[{"label":"Scope","question":"Which files?","options":["src","all"]}]}`:
one to five questions, each with a short tab label and zero to five options.
An optional nonempty `title` appears above the tabs. Model-authored `pair_ask`
calls always supply **Pair question**; show both that title and the actual
question/options/typed-answer path, not just a generic waiting status. Each question may set
`closed: true` to omit `Other…` and allow only its options (it can still be
skipped); absent or false keeps typed answers. With no options an open question
is typed into; a closed question can only be skipped. `pair_ask` still requires
two or more options and does not expose either new field to the model.
These fields are additive, but an editor that ignores `closed` may offer invalid
profile input: the adapter rejects typed replies to closed questions rather than
saving a profile. Update that frontend; do not turn an invalid reply into approval.
The first option is the model's recommendation and arrives labelled
`(recommended)`, unless it already names a recommendation or is marked `(current)`
or `(proposed)`, as in the core's profile dialog; show options in the order given.  Show a tab per question and a final
Submit tab; the user moves between them freely, picks an option or types
an answer (`Other…`), and may skip questions. With one question, answering submits.
Reply once on Submit/cancel, with exactly one entry per question in request order,
`null` for each skipped question: `{"ok":true,"answers":[{"answer":"src","typed":false}]}`.
Cancelling skips every question. Blank typed replies become skipped answers;
selected replies must match an offered option. Typed text is not parsed as an
option label or stripped of a literal `(recommended)` suffix.

Pi sets no ask timeout. Cancellation and captured request/session/task/profile
ownership apply through display and completion; late answers cannot apply to a
replacement scope. Model questions are cancelled by newer input, changed work or
profile, Exit Pair and session replacement. Preserve the owning draft/answer
where supported, never redirect it. An answer covers only the stated decision,
not task approval, tool permission, a profile change or unrelated tests/edits.

Required decisions and explicit test authorization use `pair_ask`; dependent work
waits. On skip/cancel, the model must not reopen the question in chat or another
call. Essential input stays blocked until fresh user instructions; only low-risk
assumptions within current authority may be stated and used. Spec's written task
questions and Learn's response chooser remain code-owned and are not duplicated
with model calls. These instructions guide model prose; no question-mark parser,
automatic model retry or new approval engine enforces semantic compliance.

Questions use Pair's view or Pi's own terminal tabs/dialogs, never an editor
`ask` method. Both editor bridges keep questions and permission decisions in Pi. With no interactive UI, the model states the
limitation and asks one clearly labelled Pair question in text, without claiming
a dialog/banner appeared. Keep one coherent question/answer record, not duplicate
prompts in chat plus a dialog or an extra model request.

Developer check guidance is in [CONTRIBUTING.md](../CONTRIBUTING.md#verification).
Record results and native UI gaps with the task; historical frontend records
are not a current acceptance baseline.

## Clear

Request either `{"ids":["id-1","id-2"]}` or `{"all":true}`, never both.
The ID list must be non-empty and unique. Unknown IDs and an already-empty
set are successful no-ops. Clear only this Pi connection's annotations, not
other clients' overlays or the developer's unrelated editor state.

The shared route accepts `/pair --control clear all` and
`/pair --control clear <id> [id ...]`, including
while pairing is off. Switching off alone never clears annotations. Confirmed
annotate/clear actions are recorded in the core session; display replay is
not automatic. The editor holds display state, not the authoritative history.

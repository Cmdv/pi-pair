# pi-pair v1 adapter contract

[`v1.schema.json`](v1.schema.json) is the canonical JSON Schema for payloads.
The TypeScript client validates it with TypeBox, the same library Pi uses for
its tools. Select a `$defs` entry; the document root is a schema collection.

## RPC envelope

Pi sends an `extension_ui_request` with `method: "input"`, a correlation `id`,
`title: "pi-pair:v1:<method>"`, and JSON arguments in `placeholder`.
Reply with `{"type":"extension_ui_response","id":"<same id>","value":"<JSON reply>"}`.
Pi owns correlation, cancellation and the five-second timeout (none for `ask`).

| Method | Arguments schema | Successful reply schema |
|--------|------------------|-------------------------|
| `handshake` | `handshakeRequest` | `handshakeReply` |
| `show` | `showRequest` | `reply`, with `ok: true` |
| `annotate` | `annotateRequest` | `reply`, with `ok: true` |
| `present` | `presentRequest` | `reply`, with `ok: true` |
| `clear` | `clearRequest` | `reply`, with `ok: true` |
| `open` | `openRequest` | `reply`, with `ok: true` |
| `buffer_state` | `bufferStateRequest` | `bufferStateReply` |
| `ask` | `askRequest` | `askReply` |

Every method may instead return `{"ok":false,"error":"explanation"}` (the
failure branch of `reply`). Malformed replies are errors, not acknowledgements.
Timeout/cancellation stops waiting; the editor may already have applied a
request. There is no automatic retry or assumed rollback.

## Handshake

Request: `{"version":1,"coreVersion":"0.1.0"}` (the actual package version).
Reply: `{"version":1,"editor":"example","capabilities":["annotate","clear"]}`.

Only v1 is accepted. Capabilities are independent; unknown names are ignored.
The editor label does not select behaviour.  The optional `"showWhenOff":true`
is the developer's editor setting to keep `pair_show_code` while pairing is
off; without it, showing code is for pairing only. The frontend already knows the
Pi process's project directory and resolves message paths relative to it.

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
  schema validation, require `end_line >= start_line`.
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

## Open

`open` accepts `{"path":".pi/pi-pair/specs/plan.md"}` under the same path and
resolved-project-boundary rules. Open the actual file at line 1 without taking
chat keyboard focus. Refresh a visiting buffer only if it has no unsaved changes;
never revert a modified buffer. No highlighting or scratch representation is
required. Acknowledge only after opening. The core requests this on initial
spec creation or the explicit **Show spec file** action. Task/list navigation
and model turns do not automatically reopen the spec.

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

The core checks the active spec and companion state before every write and
before approval, and each target file just before a model `edit` or `write`
lands. Modified buffers, an expected but unavailable editor connection,
unavailable capability, failed/cancelled requests or malformed replies block
the write. With no configured editor, there is no view of unsaved editor text;
that is distinct from a failed advertised editor. The model cannot edit the spec
or its state directly. While pairing, the core also asks after the model reads
a file: if its buffer is modified, or the editor cannot say, the model
is told it read the saved file. That never blocks the read.

## Pair controls and presentation

No new wire envelope is needed for controls. Core status key `pair` identifies
home (`Pair`), Spec or Pairing and the selected task when applicable; it is not
an edit grant. Removing it restores ordinary Pi styling without disconnecting
the editor or clearing persistent annotations. Widget `pi-pair` lists contextual
slash commands on one line. Home offers `/pair Menu` and `/pair:exit Exit Pair`
without requiring a profile. `/pair:approve`
appears only when there is something to approve, `/pair:tasks` when tasks exist,
`/pair:profile` while pairing (not in Spec), `/pair:respond` while a user-driving,
**Learning**-on response chooser is pending, and `/pair:exit` while Pair is active. Frontends
may bind keys to these commands, preserving an existing composer draft. The
backend remains authoritative. Registered extension commands execute immediately:
send Tasks/Profile as `prompt` commands without `streamingBehavior: "steer"`.
Browsing never starts work or changes the active target. Explicit work/mutation
actions use one backend pending slot and dispatch only after settlement and
captured-context validation. Status key `pair-pending` shows the queued action;
stale/duplicate actions are visibly cancelled/refused. Exit cancels rather than
queueing and keeps its existing abort/clear-queue behaviour.

Concurrent Pair controls must not cancel or answer model-owned permission or
question requests. The Emacs add-on uses separate, session-owned pickers inside
the chat column during activity; input controls use a blank local typed row,
not the chat answer or draft. Closing them leaves the original request intact.

While pairing, the `pair` status ends with who drives and what applies to them
(`you drive · hints`, `model driving · Everything I asked for`), then `review`
when applicable. Show it as text:
colour alone must not say who has control, and at narrow widths keep this part
and shorten the spec and task part first.

The profile dialog is an `ask` with a breadcrumb `title` and four `closed`
questions
covering who drives, assistance, checkpoint and the independent **Learning**
preference, whose options are marked `(current)` or `(proposed)`. The learning
question is additive: an older profile that omits it defaults to off, and a
framework that still sends three answers keeps learning unchanged.

For user-driving with **Learning on**, core schedules one ordinary `select` after
an eligible guidance/review request settles, outside the notification lifecycle.
Pi remains idle while it is open. Title starts `Pair › Pairing › Respond`; options
are exactly **I’ve made the edit**, **Explain that differently**, **Give me a hint**,
and **I have a specific request**. The first three dispatch one guidance-only
request; the fourth opens `input` titled `Pair › Pairing › Respond › Specific request`
with no prefill. Selection alone, cancel and blank input make no model call.
Emacs keeps these controls separate even while idle so the composer/source remain
editable. Neither dialog consumes an existing draft or model-owned answer.

The same chooser returns after success, error, explanation, hint or a final-step
response, never approving/completing or advancing to another task. Review uses
saved code seen in the latest guidance; missing, unchanged, unsaved or uncheckable
context must not be treated as a successful edit. `/pair:respond` only reopens this
pending chooser after cancellation. Replies are checked against the captured
request, task/spec version, profile and session; duplicate settlements cannot
open a second gate. New requests or changed scope invalidate stale replies.
Without UI, core warns and stays idle. No new wire envelope or model `pair_ask`
call is involved, and no choice is persisted as a profile setting.

A Spec write outside the task under review also uses an ordinary `select` naming
what would change. Model-driven source `edit`/`write` calls follow the permission
policy and current request/profile checks; there is no separate file-proposal
dialog, and a guidance-only response cannot `edit`/`write` under either driver.
Profile Submit saves settings for the next request; permission reductions revoke
immediately. Permission increases and other settings cannot change a running
request's captured contract. No frontend answer grants anything the core has not
validated, and a cancelled, stale or failed save grants nothing.
Visible `customType: "pi-pair"` messages carry full prompt/save/handoff text;
render them prominently and persistently, tinted apart from the developer's own. Never display `display: false`
contracts. Control actions are not inferred from conversational replies.

## Ask

`ask` accepts `{"questions":[{"label":"Scope","question":"Which files?","options":["src","all"]}]}`:
one to five questions, each with a short tab label and zero to five options.
An optional nonempty `title` appears above the tabs. Each question may set
`closed: true` to omit `Other…` and allow only its options (it can still be
skipped); absent or false keeps typed answers. With no options an open question
is typed into; a closed question can only be skipped. `pair_ask` still requires
two or more options and does not expose either new field to the model.
These fields are additive: older editors that ignore them still work; profile
parsing ignores any typed answer they return.
The first option is the model's recommendation and arrives labelled
`(recommended)`, unless it is already marked `(current)` or `(proposed)`, as in
the core's profile dialog; show the options in the order given.  Show a tab per question and a final
Submit tab; the developer moves between them freely, picks an option or types
their own (`Other…`), and may skip questions.  With one question, answering it submits.  Reply once they submit
or cancel, in request order, `null` for each skipped question:
`{"ok":true,"answers":[{"answer":"src","typed":false},null]}`.  Cancelling
skips every question.  Pi sets no timeout; if it stops waiting, the request is
cancelled and a late reply is ignored.  The core's `pair_ask` uses `ask` when
offered, else it asks one question at a time with Pi's own dialogs.

## Clear

Request either `{"ids":["id-1","id-2"]}` or `{"all":true}`, never both.
The ID list must be non-empty and unique. Unknown IDs and an already-empty
set are successful no-ops. Clear only this Pi connection's annotations, not
other clients' overlays or the developer's unrelated editor state.

The core exposes `/pair:clear all` and `/pair:clear <id> [id ...]`, including
while pairing is off. Switching off alone never clears annotations. Confirmed
annotate/clear actions are recorded in the core session; display replay is
not automatic. The editor holds display state, not the authoritative history.

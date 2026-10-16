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
Home, Task list (only with a selected spec), Profile (outside Spec) and Exit Pair. It does not append these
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
`Pairing: flow · Task: 11 (2 of 4) · Changes awaiting review · Driver: model · Pause: after this request · Learning: off`.
The task ID and ordinal position are not a completed count. **Tasks: all marked done**
means all tasks were marked complete, not that the spec was closed or changes
reviewed. No-spec Pairing omits task progress; home and Spec omit profile settings.
**Changes awaiting review** follows an actual full review presentation, not every
ended request, and clears on the next request without changing completion.
**Assistance** appears only for the developer-driving profile. Settings remain
subject to next-request timing; status text is never a grant.

The Emacs add-on uses the existing status/widget hooks: one compact context/control
row below the bottom rule, or at most two at narrow widths, with metrics left in
the native footer. Only the active Pair/Specs/Learn activity appears. The `|`
divider is used only for the one-row layout. The `C-c C-o Options` entry appears
whenever Pair is on, including Home, and is hidden inside the Options chooser. That
chooser's hint includes `C-c C-x exit`; Home is separately bound to `C-c C-p`.
The raw RPC widget remains availability data for direct-control guards. Narrow
layouts prioritize driver and **Review pending** over long names/secondary
settings; full text stays in help. No new wire envelope is introduced.

The profile dialog is an `ask` with a breadcrumb `title` and four `closed`
questions
covering who drives, assistance, checkpoint and the independent **Learning**
preference, whose options are marked `(current)` or `(proposed)`. The learning
question is additive: an older profile that omits it defaults to off, and a
framework that still sends three answers keeps learning unchanged.

For user-driving with **Learning on**, core schedules one ordinary `select` after
an eligible guidance/review request settles, outside the notification lifecycle.
Pi remains idle while it is open. Title starts `Pair › Learn › Respond`; options
are exactly **Continue**, **I’ve made the edit**, **Explain that differently**,
**Give me a hint**, and **I have a specific request**. Continue gives the next bounded
guidance step after an explanation, without requiring or claiming a reviewed edit.
The first four dispatch one guidance-only request; the fifth opens `input` titled
`Pair › Learn › Respond › Specific request`
with no prefill. Selection alone, cancel and blank input make no model call.
Emacs keeps these controls separate even while idle so the composer/source remain
editable. Neither dialog consumes an existing draft or model-owned answer.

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
The checkpoint question is **When should the model pause?**, offering **After each
small change** (`each_step`) and **After completing this request** (`after_slice`).
The persisted keys/meaning do not change. Neither permits another task. Request
settlement always expires edit access. Brief interim summaries normally defer
full model-change review to task hand-back; explicit review may occur earlier.
No spec means the current request is the review boundary.

`pair_report` accepts optional `review: false` for a trivial brief hand-back
(default true at consequential hand-back), independently of pause/testing settings.
Its task id is required for captured spec tasks, omitted without a spec. Reports
never mark tasks done. No effective changes produce no full review. A visible
Pair message's `details.review.files` includes contributing `requests` IDs;
`details.summary` is the brief current-request alternative. Session-local evidence
never extends grants or attributes intervening developer edits to the model.
Only matching current model versions can receive review annotations. Task/spec
scope changes, completion and session restoration reset accumulated evidence.
Failed tools, interruptions and later external changes remain immediately visible.

Profile choices stay unsaved until Submit; `(current)` marks the saved value,
not a queued switch. Submit saves settings for the next message or task request;
switching to User revokes model editing immediately. Permission increases and other settings cannot change a running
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

The shared route accepts `/pair --control clear all` and
`/pair --control clear <id> [id ...]`, including
while pairing is off. Switching off alone never clears annotations. Confirmed
annotate/clear actions are recorded in the core session; display replay is
not automatic. The editor holds display state, not the authoritative history.

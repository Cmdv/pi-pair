# VS Code diff integration investigation

Task 3's approved scope remains proposed edits before approval **and** completed
review. This document recommends an integration boundary; it does not implement
diffs, approve an upstream change, or replace the spec.

## Current versions

- Pi and Pi TUI: **1.3.0**.
- Optional permission-system integration: **41.0.0**.
- No compatibility layer for Pi 0.87 is proposed.

These are the published versions inspected, not a claim of live integration
acceptance. Dependency upgrades alone do not enable previews.

## What the public APIs actually provide

Pi exports tool constructors with pluggable file operations and
`prepareArguments`. They can produce non-mutating proposals using Pi's actual
edit/write implementation, without importing private edit helpers or copying
fuzzy matching. This resolves proposal computation, not permission correlation.

Pi's `tool_execution_start` supplies `toolCallId`, tool name and arguments.
However, it occurs before argument preparation/validation and before `tool_call`
handlers can mutate input. A cached start event is therefore not a guarantee of
the exact input currently being approved. The new `ui_prompt_start/end` events
contain prompt kind/title, not a tool-call or permission-request ID. Renderers
have a call ID and arguments, but do not identify the actual permission wait.

Permission-system's `permissions:ui_prompt` identifies the permission request
and actual UI presentation, while `permissions:decision` ends that request. The
prompt broadcast deliberately omits full input and the tool-call ID. One tool
call can raise several permission requests. Its synchronous input formatter has
full input but no correlation context; prompt evidence contains display text,
not a typed full-input contract.

The public `registerAuthorizer` seam is a genuine additional source of identity:
`PromptPermissionDetails` has both IDs. A link that **always returns `defer`**
decides nothing, so it is not inherently a second approval UI. It must be named
by the operator in `authorizerChain`, however, and its callback still receives no
typed full tool input. Combining its IDs with prompt/decision events solves the
ID join, not the complete input-fidelity problem. It must not be presented as a
working pre-approval integration on that evidence alone.

## Alternatives considered

| Route | Assessment |
| --- | --- |
| Start events or tool renderers alone | No reliable actual-permission-prompt association; start arguments may not be the approved arguments. |
| Pi UI-prompt events | No IDs; matching titles, timing or the latest pending call is not a contract. |
| Permission formatter alone | No call identity or cancellation; asynchronous editor work cannot be coupled safely to a particular prompt. |
| Always-defer authorizer plus prompt events | Public, opt-in correlation route worth distinguishing from an approving authorizer. Adds operator configuration and puts correlation code on an authority path, without supplying typed live input. Not the preferred presentation boundary. |
| Serialize calls, match paths, encode IDs in prompt text, or rely on object identity/load order | Avoids or disguises ambiguity instead of establishing a supported data contract; rejected. |
| Another edit-approval package | Adds/replaces approval policy and UI. For example, pi-edit-approval owns allow/deny/session memory; it is not a drop-in presentation adapter for the existing permission owner. |
| Generic repository diff UI | Useful for manual Git review, not exact pending edit semantics or Pair's recorded model attribution. |
| Preview from the live tool's execute method | Runs after permission approval; cannot honestly provide pre-approval review. |
| A new RPC/SDK chat host | Can own the whole boundary, but changes the settled terminal-companion workflow and is not this task. |

## Recommendation: a non-blocking, typed prompt observer

Keep presentation outside the authorizer chain. Add a small, separately reviewed
upstream observation seam at **actual local prompt presentation**, after queue
admission, supplying:

- Owning session identity, permission-request ID, tool-call ID and tool name.
- An immutable copy of the exact prepared/validated input that the gate is
  presenting, not a formatted preview or an earlier streamed argument object.
- Prompt lifetime/cancellation, ending on every decision, abort or teardown.

Use an explicitly registered, session-owned consumer rather than broadcasting
full tool arguments to every extension. Its return value must not allow, deny,
replace, suppress or answer a permission request. It must not inspect or modify
private policy. Synchronous and asynchronous observer failures must be isolated
from the permission decision.

The permission UI need not await VS Code. The observer starts bounded background
presentation while the ordinary prompt remains usable. If the user answers
before the snapshot is ready, cancel the pending presentation; never display a
late preview as though it preceded approval. If guaranteed display before an
answer is required, a bounded awaited presentation is a different UX trade-off,
not something an asynchronous notification can promise.

Pair must still check read/path authority before capturing file contents,
canonical containment, dirty buffers and current work ownership. Execution must
recheck arguments and saved versions; an earlier preview is no edit permission
and cannot transfer to a changed proposal.

This is an upstream prerequisite, not an API claimed to exist in 41.0.0. The
always-defer option remains an alternative if its configuration/authority-path
trade-offs are explicitly accepted and exact live input can be established.

## Independent completed-review path

Use `reviewChanges`/Pair's existing captured before/after evidence and hand-back
policy, preserving separate noncontiguous versions, contributing request IDs,
partial state and changed-since warnings. Do not substitute Git HEAD or today's
editor buffer. Brief/trivial/deferred hand-backs must remain brief.

Both phases use VS Code's native read-only diff editor and virtual documents.
Bound serialized payload size and session/open-view retention; use opaque URIs,
not source text or tokens. Opening/closing a diff approves, applies and rolls
back nothing. No model-facing edit/apply/approve endpoint is added.

## Sources inspected

- [Pi extension contracts](https://pi.dev/docs/latest/extensions) and published
  Pi 1.3.0 `ExtensionAPI`, UI-prompt/tool event types, tool definitions and agent
  call preparation order.
- [Permission-system public cross-extension API](https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/cross-extension-api.md),
  41.0.0 public declarations, prompt builder, gate pipeline and authorizer chain.
- [Authorizer-chain ADR](https://github.com/gotgenes/pi-packages/blob/main/packages/pi-permission-system/docs/decisions/0007-model-judge-authorizer-chain-adr.md),
  including explicit operator opt-in and `defer` semantics.
- [pi-edit-approval](https://pi.dev/packages/pi-edit-approval) and
  [pi-diff-review](https://github.com/badlogic/pi-diff-review/blob/main/src/index.ts)
  as contrasting approval and manual-review designs, not dependencies.

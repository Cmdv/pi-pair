# Investigation: tool cancellation before either dialog opened

Date: 2026-11-15. Investigation only; no product fix or runtime reproduction.

## Finding

Pair blocked both `compress` and `pair_ask` before execution because its combined cancellation signal was aborted. The recorded calls did not open permission or question dialogs. This was not evidence that you declined either operation, nor evidence of a retained compression/modal lock.

There is also a reachable, source-confirmed bug: **opening the already-selected task in an owned Work cancels its active requests even though the selected context has not changed**. That can produce this failure pattern. The existing records do not establish that this action caused this particular incident, or which constituent cancellation signal fired.

## Recorded sequence

Times are UTC on 2026-11-15, from the local Pair permission log and Pi session events. Tool arguments, credentials and personal message contents are omitted.

| Time | Recorded outcome |
| --- | --- |
| 00:52:05.152 | Document edit allowed. |
| 00:54:08.568–00:54:08.569 | `compress` call rejected in about 1 ms: `The permission request was cancelled.` |
| 00:55:01.498 | `pair_ask` call and rejection share the same timestamp and cancellation reason. |
| 19:24:07.757 | A fresh request's `compress` call allowed; that compression subsequently completed. |

Neither rejected call has a corresponding permission-ask or prompt-rendered event in the inspected log. Two intervening saved UI metadata events retain the same owner and selected task, but those records do not identify the action: selection and hide/show can both persist that metadata. They do not prove a particular click or cancellation gesture.

## Source-confirmed path

1. **Opening an owned Work task forwards selection unconditionally.** `openWorkTask` calls `shell.selectTask` even for the current task; the session forwards it to the runtime. Saved/nonowned browsing uses a different, presentation-only branch. See `src/view/shell/view.ts:226-239` and `src/app/session.ts:277-280`.
2. **Storage already recognises unchanged selection.** It reuses the task context and changes the authority epoch only when the selected context ID differs. See `src/core/storage/workspace-store.ts:440-449`.
3. **The runtime cancels anyway.** After a successful selection, `selectTask` always calls `this.cancel(token.workId)`. That aborts registered request controllers for the Work, including when storage selection was a no-op. See `src/app/workspace-runtime.ts:127` and `src/app/workspace-runtime.ts:92-94`.
4. **The next tool is rejected before its UI.** Authorization combines the permission lifetime, Pi context signal and request controller signal, then checks cancellation before the workflow-tool allow branch. Even `pair_ask`, which needs no second permission decision, cannot reach its implementation through an aborted signal. See `src/permissions/index.ts:182-211`.
5. **The error hides the cancellation source.** The catch reports any aborted combined signal as `The permission request was cancelled.` An ordinary permission refusal instead reports `The user declined this operation.` See `src/permissions/index.ts:287-308`.

This is a code path, not a reproduced causal trace of the historical incident.

## Why subsequent tools can appear locked

Runtime cancellation aborts the request controller; it does not itself call `Run.close()` or stop the native Pi agent. A request can therefore remain open/serving with an irreversibly aborted controller, and later tools bound to it encounter the same rejection. Tool completion releases per-call receipts and ownership, not that controller. See `src/app/workspace-runtime.ts:92-94`, `src/app/requests/run.ts:103-105` and `src/index.ts:213-219`.

A new delivered request has a fresh controller; delivery closes the previous request rather than reviving it. See `src/app/requests/run.ts:23-26` and `src/app/requests/run.ts:114-132`. This fits recovery on a later user request. The inspected evidence does not show a permission queue or question-open mutex stuck waiting, and does not establish a compressor defect.

## Suggested fix, not implemented

- Make same-context selection idempotent at the runtime boundary: do not cancel requests unless selection actually changes authority. `controlWork` already conditionally cancels after an authority-epoch change; use that as a starting pattern, preserving stale-token checks. See `src/app/workspace-runtime.ts:107-112`.
- Record structured cancellation origins and distinguish stopped/superseded requests from actual permission refusals. Surface request invalidation coherently instead of leaving the agent to discover it through repeated generic tool failures. Do not log credentials or full prompts for this purpose.
- Preserve cancellation on genuine context/authority changes. Do not reset an aborted controller to reuse old request authority, auto-retry a denied operation, or bypass permission checks.

A future fix should check that same-task reselection preserves an outstanding request, actual task changes invalidate old authority, and the following context/question tools still work in the unchanged context.

## Evidence limits and checks

- Inspected source and sanitized log/session timing; no live reproduction, application launch or project tests were run.
- Document references and whitespace checked; this does not verify runtime behavior.
- Read relevant cases in `test/runtime-lifecycle.test.ts`, `test/work-navigation.test.ts` and `test/permissions-ui.test.ts`. Those inspected cases cover real lifecycle changes, settled navigation, permission policy and cancellation of an open permission; they do not exercise this same-task-reselection → context-tool → question sequence with an outstanding request. This is not a claim about every test in the repository.
- The related source files predate this Pi session's startup, but modification times do not verify the exact modules loaded by the running extension. The original abort origin remains unproven without additional telemetry.
- This is separate from the editor/Ghostel rendering investigation in `docs/permission-freeze.md`.
- The Plan UX review remains at S20. The failed question recorded no answer; no failure-persistence preference is inferred from it.

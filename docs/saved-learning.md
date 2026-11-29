# Saved learning Works

This is a greenfield format. Existing Plans and Works used during development are test data: there is **no automatic migration or backwards-compatibility guarantee** for old learning progress, passage conversations or reference pins.

## Native storage

A Work's goal, local-outline task or Plan task context owns a `lessonPath` with `version: 2`. Its ordered Lessons directly own ordered Read, Code, Try and Question Steps. `position` counts Lessons, including the ended position `lessons.length`; it is not task completion. The canonical context JSON is shared by project-local and global SQLite storage. No new SQLite schema is needed.

- `WorkspaceStore.saveLocal` accepts `lessonPath` with the captured context/path token and next path revision. A context cannot have both `path` and `lessonPath`, and writes never implicitly convert one to the other. Existing legacy algorithms are not a native-path adapter.
- Saved check evidence and conversations name their Work, context, path, Lesson, Step and, where appropriate, check and attempt. Canonical check-history IDs use `lessonHistoryId(pathId, checkOrAttemptId, event)`, so sibling tasks can reuse local names without sharing submissions. Native checks require their actual canonical history; a missing transcript cannot supply an answer or a pass.
- Interrupted Try attempts stay `checking`, even when they have a provisional result. Failed, passed and cancelled attempts retain their source snapshots. Single Question attempts retain their chosen option, result and evidence. Keys and recorded outcomes cannot be rewritten in a later path revision.
- `markLessonRead(workId, receipt)` validates the complete `LessonReadReceipt`. The existing read collection stores `lesson-v2:` plus a JSON tuple of context/path/Lesson/Step IDs. Receipts do not revise the Work or path, advance progress, or settle checks. An absent receipt remains unread. Raw `markRead` is for Work/legacy card IDs, not unchecked native receipts.
- `projectWork` exposes a detached `lessonPath` for internal application updates, without flattening it into a legacy journey. Reader-facing consumers must use `viewLessonPath` to withhold private keys and source snapshots.
- Opening or inspecting only validates and projects saved records. It does not resume execution, recover assessment authority, or manufacture progress from Pi session pointers. Fresh request capture validates current context ownership, path revision and current Lesson identity in a transaction.

## Incompatible test data

An unsupported native version, or an unrecognized old learning shape, is reported as `IncompatibleLearningWork`. The message identifies the **Work UUID and context UUID** and says nothing was removed. Other malformed records report `InvalidWorkspace`. Opening, retrying or inspecting does not delete or repair either kind of data.

If a development Work cannot reopen:

1. Stop Pair and back up the storage directory before changing anything. Project-local data is under `<project>/.pi/pi-pair/`; global data is under `<agentDirectory>/pi-pair/`. Back up the directory, including any SQLite sidecars, rather than copying only the database while it is open.
2. Use the reported IDs to identify the test Work/context. Recreate the Work (and its Plan if necessary) manually in the new format. Copy only prose you still want; do not infer new submissions, code passes or completion from old passage data.
3. If the incompatible record prevents loading the workspace at all, manually move the backed-up development storage directory aside and start a fresh workspace. For global storage this resets all test projects there, not just the named Work. Keep the backup until you have recovered anything useful.

These are manual development-data recovery steps, not an opening-time conversion or reset. No data is silently removed.

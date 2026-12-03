# Saved data and backups

Pair keeps Plans and Works between sessions. Reopening restores their saved
conversations and progress, not running requests, queued input or temporary
permission grants.

## Where data lives

The default workspace is **`~/.pi/agent/pi-pair/workspace.sqlite`**. Setting
`PI_CODING_AGENT_DIR` changes the `~/.pi/agent` base directory.

The shared database contains project records, Plans, Works, profiles, task
progress, conversations, Lessons, cards, check results, recorded file comparisons
and reviewed learning-memory notes. It can contain private source excerpts and
project information. Treat it and its backups as sensitive.

Pi's native session files are separate; Pair stores references to them, not a
replacement for Pi's own session storage. Permission config and logs live
separately under **`~/.pi/agent/extensions/pi-pair/`**.

Generated Markdown under `pi-pair/exports/` is for reading or sharing. Editing an
export does not edit the saved Plan.

## Back up or restore

1. Close every Pi/Pair instance that could access the workspace.
2. Copy the **whole `pi-pair/` directory**, including any SQLite journal or
   sidecar files, to a safe location. Also back up permission config and native
   Pi sessions separately if you want those.
3. Keep all instances closed while restoring the complete backup to its original
   location, then reopen Pair.

Do not copy only a live database file or edit it by hand. A backup contains data
for multiple projects and learning memory, not just the Work currently on screen.
Restoring one can replace newer saved progress across those projects. Keep a copy
of the current directory before restoring an older one.

## What deletion removes

| Action | Removed | Kept |
| --- | --- | --- |
| Delete a Work | Its Pair conversations, progress, Lessons, cards, checks and recorded comparisons. | Source files, its Plan, other Works, native Pi sessions and global learning memory. |
| Delete a Plan | The Plan and its task definitions. | Source files and native Pi sessions. Linked Works must be deleted separately first, including finished ones. |

Finishing or leaving Work is not deletion. Use those actions when you want to
keep its history. Deleting a Work or project does not erase independent
[learning memory](learning-memory.md) or copies in your backups.

## Recovery

- **Project folder or drive unavailable:** Pair stops the affected request rather
  than redirecting its writes. Reconnect the original folder, inspect current
  files and start a fresh request. Queued input is not automatically replayed.
- **Incompatible development learning data:** follow [saved-learning recovery](saved-learning.md).
  There is no automatic migration or reset.
- **Corrupt or unsupported storage:** preserve the directory and restore a known
  backup, or report the error. Do not change version headers or delete live
  database/lock files to force it to open.

Several Pair instances can work in the same project, but Pair is not a
cross-instance source lock. Coordinate overlapping edits and use Git for source
history; recorded Pair comparisons are not a substitute for a repository backup.

[Plans and Work](work-ui.md) · [Permissions](permissions.md)

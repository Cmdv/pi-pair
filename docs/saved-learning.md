# Recovering incompatible learning data

A development build may refuse to open a Work saved with an incompatible
learning format. The error names the Work and context and says that nothing
was removed. Pair does not silently migrate, reset or discard it.

## Keep the data before recovering

1. Close all Pi/Pair instances using the workspace.
2. Back up the complete `pi-pair/` directory under your Pi agent directory
   (normally `~/.pi/agent/`). Also preserve `<project>/.pi/pi-pair/` if older
   development data exists there. See [Saved data](workspace-storage.md).
3. Keep the error text and backup. If the affected development Work can be
   removed through Pair, recreate it manually rather than editing its stored
   learning-format fields.

If incompatible development data prevents the workspace from opening at all,
keep the backup and move the affected **development** storage aside before
creating a fresh workspace. Moving the shared `pi-pair/` directory starts fresh
for **all projects, Plans, Works and learning memory** in it, not only the named
Work. Do not do this to valuable data without a recoverable backup.

Never edit database rows, change format/version headers or delete live locks to
force compatibility. For data you need to retain, report the error and keep the
original storage for recovery.

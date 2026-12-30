# Workspace memory storage

`openMemory({ workspace, dataDir, bundle? })` opens a local Markdown bundle. Pass
an explicit `bundle` to open an existing OKF directory. Opening a handle is
read-only. Direct API callers authorize their own writes. The host application
handles its approvals, audit trail, and task selection.

Use one writer per bundle on a local filesystem. Route mutations through one
Node.js thread. Ordinary calls run synchronously in invocation order. A nested
write through another handle to the same bundle raises `MEMORY_BUSY`. Separate
worker threads, processes, and manual editors must coordinate externally.

A write updates the concept first, then the root index, then the change log.
Each replacement stages a sibling file and renames it into place. Deletion
unlinks the concept. A process interruption can leave these three files at
different stages. Power-loss durability depends on the filesystem.

## Recover after an interrupted write

1. Stop writers and copy the bundle to a backup directory. Inspect the surviving
   concept with `read(id)` or `list()`. A completed deletion leaves the concept
   absent. Use a backup if you need an earlier version.
2. Open the affected bundle and call `memory.recover()`. This explicit mutation
   rebuilds `index.md` from the surviving concepts, adds a dated recovery entry
   to `log.md` indicating that history may be incomplete, and returns the
   validation report. Earlier log entries are retained. A missing log starts
   with the recovery entry. Running recovery again adds another recovery entry.
3. Review the report's errors and warnings. Restore any damaged concept or
   historical log from backup and run recovery again if necessary. Inspect the
   resulting concept and index before deciding whether to repeat the original
   edit. Restore custom index prose separately if needed.
4. An interrupted rename may leave a sibling named `.pi-memory-<UUID>.tmp`.
   Discovery ignores it. After checking the recovered bundle and backup, the
   operator can remove these staging files.

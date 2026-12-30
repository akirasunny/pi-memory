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

## Pi extension

Pi 0.87.1 discovers the extension through the package manifest. With the
package installed locally, run `pi -e ./node_modules/pi-memory --memory-digest`
from the workspace. The flag opts in to sending stored titles, IDs, and short
descriptions to Pi's selected model on each agent run. The digest includes up
to 20 complete entries totaling at most 4,000 characters. Full concept bodies
stay out of the digest. Omitting the flag disables automatic recall.

The default data directory is `~/.local/share/pi-memory`. Pass
`--memory-data-dir /path/to/data` to share a store with standalone callers of
`openMemory`. Relative paths resolve against the current Pi workspace.

Pi also registers three tools for the current workspace. `memory_recall` reads
a concept by ID or searches summaries, including in headless sessions. Explicit
recall returns the result to the host model even when automatic recall is off.

`memory_remember` creates or replaces a concept. `memory_delete` removes one.
Both show the workspace, bundle, concept ID, existing contents and proposed
replacement or deletion in Pi's confirmation dialog. Closing or declining the
dialog leaves the bundle unchanged. Mutations require an interactive decision
and a fresh review if the concept changes while the dialog is open.

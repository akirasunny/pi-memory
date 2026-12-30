# Pi memory preview

## Quickstart from a checkout

Use Node.js 22.19 or later on macOS or Linux. From the repository root, build
a tarball and install it in a disposable project:

```sh
npm ci
demo=$(mktemp -d)
npm pack ./packages/pi-memory --pack-destination "$demo"
cd "$demo"
npm init -y
npm install ./pi-memory-0.1.0-preview.0.tgz
node --input-type=module <<'JS'
import { openMemory } from "pi-memory";

const memory = openMemory({ workspace: process.cwd(), dataDir: "./memory-data" });
const { id } = memory.remember({
  title: "Test command", type: "note", body: "Run npm test.", generatedBy: "quickstart"
});
console.log(memory.read(id).body.trim()); // Run npm test.
console.log(memory.bundle);              // Directory containing this workspace's files
JS
```

To recall that entry with Pi 0.87.1, stay in the demo directory and run
`pi -e ./node_modules/pi-memory --memory-data-dir ./memory-data`. Ask Pi to
recall the test command. An explicit recall can send the entry to the selected
model provider. Add `--memory-digest` to include summaries automatically.

## Storage and deletion

The data directory contains a bundle for each canonical workspace path. Each
bundle contains Markdown concept files, an index, and a dated change log.
`memory.delete(id)` or Pi's confirmed `memory_delete` removes the concept and
its index entry. The log retains the title and ID as deletion history. To
remove all local memory for one workspace, stop its writers, inspect the exact
path reported by `memory.bundle`, and remove that bundle directory, including
its log. Handle any backups and Pi session copies separately. Deleting local
memory cannot retract content already sent to a model provider.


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


## Upgrade and rollback

Keep the previous tarball and copy each affected bundle while writers are
stopped. Install the new tarball in the same consumer project and restart Pi
with the same workspace and data directory. Moving the workspace changes its
default bundle key. Existing source-agent users can open an original bundle
from Node with `openMemory({ workspace, dataDir, bundle: existingPath })`.
To use it with Pi, copy the stopped bundle to the path reported by
`openMemory({ workspace, dataDir }).bundle` in an empty destination.

To roll back, stop Pi, run `npm install /absolute/path/to/previous.tgz` in the
consumer project, restart, and verify a known concept and `memory.validate()`.
The local development build and this preview use the same storage format.
If a future release changes the format, restore the matching backup before
resuming writes. See the [changelog](CHANGELOG.md).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { openMemory } from "pi-memory";

const [dataDir, operation, boundary, child] = process.argv.slice(2);
const options = { workspace: process.cwd(), dataDir };
const memory = openMemory(options);
const id = "concepts/recovery-test";
const original = { id, title: "Original", type: "note", body: "Complete body", generatedBy: "consumer" };
const updated = { ...original, title: "Updated" };

if (child) {
  // Stop with a complete staging file on disk, immediately before its rename.
  const rename = fs.renameSync;
  fs.renameSync = (source, destination) => {
    if (basename(destination) === boundary) process.exit(73);
    rename(source, destination);
  };
  // Propagate the injected rename to the named node:fs import already held by the library.
  syncBuiltinESMExports();
  if (operation === "delete") memory.delete(id);
  else memory.remember(updated);
  throw new Error("Interruption point was never reached");
}

const other = openMemory(options);
memory.remember({
  ...original,
  get body() {
    assert.throws(() => other.remember(updated), { code: "MEMORY_BUSY" });
    return original.body;
  },
});
const log = join(memory.bundle, "log.md");
const history = fs.readFileSync(log, "utf8");
const result = spawnSync(process.execPath, [
  fileURLToPath(import.meta.url), dataDir, operation, boundary, "child",
], { stdio: "inherit" });
assert.equal(result.status, 73);
const reopened = openMemory(options);
const expected = boundary === "recovery-test.md" ? [original.title] : operation === "delete" ? [] : [updated.title];
assert.deepEqual(reopened.list().map(item => item.title), expected);
assert.equal(fs.readFileSync(log, "utf8"), history);
assert.ok(reopened.recover().ok);
const index = fs.readFileSync(join(memory.bundle, "index.md"), "utf8");
for (const title of [original.title, updated.title]) {
  assert.equal(index.includes(`[${title}](/${id}.md)`), expected.includes(title));
}
const repaired = fs.readFileSync(log, "utf8");
assert.ok(repaired.includes("Change history may be incomplete"));
assert.ok(repaired.includes("**Creation**"));
assert.equal(repaired.includes("**Deletion**"), false);
assert.equal(repaired.includes("**Update**"), false);

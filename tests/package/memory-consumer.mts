import assert from "node:assert/strict";
import { existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { openMemory, MemoryError } from "pi-memory";

const [mode, dataDir, otherWorkspace, fixture] = process.argv.slice(2);
const workspace = process.cwd();
const memory = openMemory({ workspace, dataDir });
const id = "concepts/package-verification";

if (mode === "write") {
  assert.equal(existsSync(dataDir), false);
  const alias = join(fixture, "..", "workspace-alias");
  symlinkSync(workspace, alias, "dir");
  assert.equal(openMemory({ workspace: alias, dataDir }).bundle, memory.bundle);
  const legacy = openMemory({ workspace, dataDir, bundle: fixture });
  assert.equal(legacy.read("concepts/login-flow").id, "concepts/login-flow");
  assert.ok(legacy.validate().ok);
  assert.deepEqual(memory.list(), []);
  const input = { id, type: "note", title: "Verification", body: "First version", generatedBy: "consumer" };
  const blocked = openMemory({ workspace, dataDir: join(fixture, "index.md") });
  assert.throws(() => blocked.remember(input), { code: "MEMORY_STORAGE" });
  assert.ok(memory.remember(input).created);
  assert.equal(memory.remember({ ...input, body: "Updated version" }).created, false);
} else {
  assert.equal(memory.read(id).body.trim(), "Updated version");
  assert.deepEqual(memory.search("Updated version").map(item => item.id), [id]);
  assert.ok(memory.validate().ok);
  assert.equal(memory.digest(1, 1000).concepts, 1);
  assert.equal(memory.digest(1, 1).text, "");
  const other = openMemory({ workspace: otherWorkspace, dataDir });
  assert.notEqual(other.bundle, memory.bundle);
  assert.deepEqual(other.list(), []);
  assert.throws(() => memory.read("../escape"), { code: "MEMORY_PATH_ESCAPE" });
  memory.delete(id);
  assert.throws(() => memory.read(id), (error: unknown) =>
    error instanceof MemoryError && error.code === "MEMORY_NOT_FOUND");
  assert.ok(memory.validate().ok);
}

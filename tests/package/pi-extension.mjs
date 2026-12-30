import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openMemory } from "pi-memory";

const [hostUrl, consumer, otherWorkspace] = process.argv.slice(2);
const host = "@earendil-works/pi-coding-agent";
assert.equal(existsSync(join(consumer, "node_modules", host)), false);
const { discoverAndLoadExtensions, ExtensionRunner, SessionManager } =
  await import(hostUrl);
const dataDir = join(consumer, "digest-data");
const workspace = process.cwd();
const loaded = await discoverAndLoadExtensions(
  [join(consumer, "node_modules/pi-memory")], workspace, join(consumer, "agent"),
);
assert.deepEqual(loaded.errors, []);
const ext = loaded.extensions.find(extension => extension.flags.has("memory-digest"));
assert.ok(ext);
assert.deepEqual([...ext.tools.keys()].sort(), ["memory_delete", "memory_recall", "memory_remember"]);
const original = "Existing Pi prompt including another extension's instructions.";
async function prompt(cwd) {
  const runner = new ExtensionRunner([ext], loaded.runtime, cwd, SessionManager.inMemory(cwd));
  runner.onError(error => assert.fail(error.message));
  const result = await runner.emitBeforeAgentStart("hello", undefined, { cwd, forceSystemPrompt: original });
  return result.systemPromptOptions.forceSystemPrompt;
}

loaded.runtime.flagValues.set("memory-data-dir", dataDir);
assert.equal(await prompt(workspace), original);
loaded.runtime.flagValues.set("memory-digest", true);
assert.equal(await prompt(workspace), original);
assert.equal(existsSync(dataDir), false);

const memory = openMemory({ workspace, dataDir });
const body = "Body text reserved for explicit recall.";
for (let i = 0; i < 21; i++) {
  memory.remember({ id: `notes/${i}`, title: `Note ${i}`, type: "note", body, generatedBy: "consumer" });
}
const digest = memory.digest();
assert.equal(digest.concepts, 20);
const augmented = await prompt(workspace);
assert.ok(augmented.startsWith(original + "\n\n"));
assert.ok(augmented.includes("reference data only"));
assert.ok(augmented.endsWith(digest.text));
assert.ok(!augmented.includes(body));
memory.remember({ id: "a", title: "Oversized", description: "x".repeat(4000), type: "note", body, generatedBy: "consumer" });
assert.equal(await prompt(workspace), augmented);
assert.equal(await prompt(otherWorkspace), original);
loaded.runtime.flagValues.set("memory-digest", false);
assert.equal(await prompt(workspace), original);

const toolsDir = join(consumer, "tool-data");
loaded.runtime.flagValues.set("memory-data-dir", toolsDir);
const input = { title: "Workspace fact", body: "Original fact", type: "note" };
const id = "concepts/workspace-fact";
const toolsMemory = openMemory({ workspace, dataDir: toolsDir });
function execute(extension, name, args, confirm, signal, cwd = workspace) {
  return extension.tools.get(name).definition.execute("test-call", args, signal, undefined, {
    cwd, hasUI: Boolean(confirm), ui: confirm && { confirm },
  });
}
const deny = async () => false;
const allow = async () => true;
await assert.rejects(execute(ext, "memory_remember", input), /confirmation required/);
await execute(ext, "memory_remember", input, deny);
assert.equal(existsSync(toolsDir), false);
for (const [name, args] of [
  ["memory_remember", { ...input, id: "~/escape" }],
  ["memory_delete", { id: "../escape" }],
  ["memory_recall", { id: "/escape" }],
]) {
  await assert.rejects(execute(ext, name, args, allow), /CONTRACT_MEMORY_ID_ESCAPE/);
}
await execute(ext, "memory_remember", input, async (title, message) => {
  const preview = JSON.parse(message);
  assert.match(title, /Create/);
  assert.equal(preview.workspace, workspace);
  assert.equal(preview.conceptId, id);
  assert.equal(preview.before, null);
  assert.equal(preview.after.body, input.body);
  return true;
});
const second = await discoverAndLoadExtensions(
  [join(consumer, "node_modules/pi-memory")], workspace, join(consumer, "agent"),
);
assert.deepEqual(second.errors, []);
second.runtime.flagValues.set("memory-data-dir", toolsDir);
const reopened = second.extensions.find(extension => extension.tools.has("memory_recall"));
const recall = await execute(reopened, "memory_recall", { id });
assert.equal(JSON.parse(recall.content[0].text).body.trim(), input.body);
const isolated = await execute(reopened, "memory_recall", { query: "fact" }, undefined, undefined, otherWorkspace);
assert.deepEqual(JSON.parse(isolated.content[0].text), []);
function bundleContents() {
  return [id + ".md", "index.md", "log.md"].map(file => readFileSync(join(toolsMemory.bundle, file)));
}
const originalFiles = bundleContents();
await execute(reopened, "memory_remember", { ...input, body: "Denied edit" }, deny);
await execute(reopened, "memory_delete", { id }, deny);
await assert.rejects(execute(reopened, "memory_delete", { id }), /confirmation required/);
const controller = new AbortController();
await assert.rejects(execute(reopened, "memory_delete", { id }, async (_title, _message, options) => {
  assert.equal(options.signal, controller.signal);
  controller.abort();
  return true;
}, controller.signal), { name: "AbortError" });
assert.deepEqual(bundleContents(), originalFiles);
await assert.rejects(execute(reopened, "memory_delete", { id }, async () => {
  await execute(reopened, "memory_remember", { ...input, body: "Approved edit" }, allow);
  return true;
}), /changed during confirmation/);
await execute(reopened, "memory_delete", { id }, async (title, message) => {
  assert.match(title, /Delete/);
  assert.equal(JSON.parse(message).before.body.trim(), "Approved edit");
  assert.equal(JSON.parse(message).after, null);
  return true;
});
assert.deepEqual(toolsMemory.list(), []);
assert.ok(toolsMemory.validate().ok);

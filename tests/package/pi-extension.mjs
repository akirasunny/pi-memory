import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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
assert.equal(ext.tools.size, 0);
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

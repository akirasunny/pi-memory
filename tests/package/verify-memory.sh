#!/usr/bin/env bash
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
consumer=$(mktemp -d)
trap 'rm -rf "$consumer"' EXIT
workspace=${1:-"$consumer/workspace"}
other_workspace=${2:-"$consumer/other"}
if [[ $# -eq 0 ]]; then mkdir "$workspace" "$other_workspace"; fi
cd "$consumer"

echo '{"private":true,"type":"module"}' > package.json
cp "$root/tests/package/memory-consumer.mts" consumer.ts
cp "$root/tests/package/memory-recovery.mjs" "$root/tests/package/pi-extension.mjs" .
cp -R "$root/fixtures/memory/okf" fixture

npm pack "$root/packages/pi-memory" --pack-destination "$consumer"
archive=(./*.tgz)
tar -tzf "${archive[0]}" | LC_ALL=C sort > actual
cat > expected <<'FILES'
package/CHANGELOG.md
package/LICENSE
package/README.md
package/dist/contract.js
package/dist/extension.d.ts
package/dist/extension.js
package/dist/index.d.ts
package/dist/index.js
package/package.json
FILES
diff -u expected actual
npm install --prefer-offline --ignore-scripts --no-audit --no-fund "${archive[0]}"
"$root/node_modules/.bin/tsc" --strict --module NodeNext --target ES2022 --typeRoots "$root/node_modules/@types" --types node consumer.ts
cd "$workspace"
node "$consumer/consumer.js" write "$consumer/data" "$other_workspace" "$consumer/fixture"
diff -r "$root/fixtures/memory/okf" "$consumer/fixture"
node "$consumer/consumer.js" recall "$consumer/data" "$other_workspace" "$consumer/fixture"
for target in recovery-test.md index.md log.md; do
  node "$consumer/memory-recovery.mjs" "$consumer/update-$target" update "$target"
done
for target in index.md log.md; do
  node "$consumer/memory-recovery.mjs" "$consumer/delete-$target" delete "$target"
done
host_url=$(cd "$root" && node --input-type=module -e 'console.log(import.meta.resolve("@earendil-works/pi-coding-agent"))')
node "$consumer/pi-extension.mjs" "$host_url" "$consumer" "$other_workspace"
if [[ -n ${PI_MEMORY_PREVIOUS_TARBALL:-} ]]; then
  cd "$consumer"
  candidate_version=$(node -p 'require("./node_modules/pi-memory/package.json").version')
  node --input-type=module <<'JS'
import { openMemory } from "pi-memory";
const memory = openMemory({ workspace: process.cwd(), dataDir: "./rollback-data" });
memory.remember({ id: "rollback", title: "Rollback", type: "note", body: "Candidate fact", generatedBy: "verification" });
JS
  npm install --ignore-scripts --no-audit --no-fund "$PI_MEMORY_PREVIOUS_TARBALL"
  previous_version=$(node -p 'require("./node_modules/pi-memory/package.json").version')
  [[ "$previous_version" != "$candidate_version" ]]
  node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { openMemory } from "pi-memory";
const memory = openMemory({ workspace: process.cwd(), dataDir: "./rollback-data" });
assert.equal(memory.read("rollback").body.trim(), "Candidate fact");
assert.ok(memory.validate().ok);
JS
  echo "Verified rollback from $candidate_version to $previous_version"
fi
echo "Verified packed memory API in $workspace"

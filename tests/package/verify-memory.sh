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
cp -R "$root/fixtures/memory/okf" fixture

npm pack "$root/packages/pi-memory" --pack-destination "$consumer"
archive=(./*.tgz)
tar -tzf "${archive[0]}" | LC_ALL=C sort > actual
cat > expected <<'FILES'
package/LICENSE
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
echo "Verified packed memory API in $PWD"

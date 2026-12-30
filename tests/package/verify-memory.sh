#!/usr/bin/env bash
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
consumer=$(mktemp -d)
trap 'rm -rf "$consumer"' EXIT
cd "$consumer"
export npm_config_cache="$consumer/.npm-cache"
echo '{"private":true,"type":"module"}' > package.json
echo 'import * as memory from "pi-memory"; console.log(Object.keys(memory));' > consumer.ts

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
npm install --offline --ignore-scripts --no-audit --no-fund "${archive[0]}"
"$root/node_modules/.bin/tsc" --strict --module NodeNext --target ES2022 consumer.ts
node consumer.js

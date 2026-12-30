# Contributing

Start with the [offline walkthrough](README.md#run-the-agent) on Node.js 22.19 or later. Use a separate branch and keep each change focused. For vulnerabilities, use [private reporting](SECURITY.md).

## Local checks

From the checkout root, run the following before submitting a TypeScript or configuration change. The approval tests need permission to listen on loopback.

```sh
npm ci
npm run check
npm test
npm run build
```

For Python changes, create the relevant environment using the [retrieval setup](rag/README.md) or [approval service setup](README.md#tests-and-scripts). Run the affected suites from the root. The regression tests use local test doubles and do not require paid model calls.

```sh
PYTHONPATH=rag rag/.venv/bin/python -m unittest discover -s rag/tests
.venv/bin/python -m pytest -q hitl
```

The bug-fix fixture intentionally starts with failing tests. Use `npm run cli -- eval --case fix_tests` to exercise the repair on a temporary copy. Keep the baseline defect intact.

## Pull requests

- Describe the user-visible change, the relevant task or issue, and how you verified it. Include a regression test for a behavior fix.
- Use synthetic fixtures. Keep credentials, local paths, memory, audit databases, generated reports and model files out of commits. Check `git status --short` and `git diff --cached` before submitting.
- Include the source and license of new third-party materials in [ATTRIBUTION.md](ATTRIBUTION.md). Submit only work you can contribute under the [MIT license](LICENSE).
- For a change to a script, replay the affected task and check the generated report against its source files. When changing retrieval behavior, check both English and Chinese queries.

## Memory preview release

The repository owner, **@akirasunny**, owns the package name/version decision,
review of the macOS and Linux CI runs, and the decision to publish the reviewed
tarball. Pack from `packages/pi-memory`. The root manifest belongs to the private
application. The [package quickstart](packages/pi-memory/README.md) covers a
local installation, upgrade, and rollback.

Run `bash tests/package/verify-memory.sh` from the root to compare every
tarball entry against the distribution allowlist and exercise the installed
package in a temporary consumer. To rehearse a downgrade as well, set
`PI_MEMORY_PREVIOUS_TARBALL` to the absolute path of a retained compatible
tarball with a different version. The verification writes a synthetic fact
with the candidate, reinstalls the previous package, and checks the fact and
bundle in a fresh Node process.

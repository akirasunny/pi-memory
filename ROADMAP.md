# Roadmap

The [current application](README.md) runs from a source checkout. It includes project-scoped Markdown memory, approved writes, a managed Pi agent and an optional Python retrieval backend. The root npm project stays private to prevent accidental publication of the application.

## Standalone memory

Extract the OKF store into a typed Node package. Keep existing bundles readable and test workspace isolation, bounded recall and recovery after interrupted writes. Verify the packed package in a project without Pi or Python.

## Pi extension

Expose recall, save and delete operations through a lightweight extension that respects the host model and tools. Require confirmation before changing memory. Verify cross-session recall and read-only use without an interactive approval UI.

## Optional retrieval

Package the Python indexer and query commands separately. Replace pickle persistence, support explicit store and cache directories, and make answer generation opt-in. Test the installed Python and Node packages together using English and Chinese queries, including retrieval when the answer provider is unavailable.

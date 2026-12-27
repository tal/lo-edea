# Lo-Edea

Orca sidebar plugin that watches `docs/ideas/`. See `docs/development.md` for commands and layout, `docs/behavior.md` for how it behaves. Keep `README.md` to what it is and how to install it.

- Before changing plugin code, run `orca skills get orca-plugin-authoring` (add `--reference references/<file>.md` for API details). It matches the installed Orca; older notes about the plugin API may not.
- There is no build step. Panel code imports only `orca`, `orca/*` and relative files; npm packages are dev-only.
- Finish with `bun run typecheck && bun run test && bun run check`.
- State is modelled with string-literal unions (`status: 'ready' | 'remote' | ...`), not booleans.

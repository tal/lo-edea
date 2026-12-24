# Lo-Edea

An [Orca](https://github.com/stablyai/orca) sidebar panel that watches `docs/ideas/` in the focused workspace. Lists every `.md` file there, newest first; press one to open it in an editor tab.

## Develop

```sh
bun install         # TypeScript and Node typings, for type checking only
bun run types       # writes .orca/types/ (git-ignored); needed on a fresh clone
bun run dev         # loads this folder into Orca, reloads on save; Ctrl-C unloads it
```

The first `bun run dev` stops and prints the access the plugin wants plus a fingerprint. Run it again with that fingerprint: `bun run dev --approve <fingerprint>`. Changing `capabilities` asks again.

| Command | Does |
| --- | --- |
| `bun run typecheck` | Type-checks. Orca only strips types when it loads the plugin, so it never does this for you |
| `bun run test` | Runs `src/*.test.ts(x)` in Node with Orca's test kit |
| `bun run check` | Validates the manifest and renders the panel in each `src/panel.check.ts` scenario |
| `orca plugin logs local.lo-edea` | Prints what the worker logged |
| `orca plugin shot local.lo-edea` | Saves a PNG of the panel as Orca draws it |

## Layout

| File | Role |
| --- | --- |
| `orca-plugin.json` | Manifest: panel, worker, capabilities |
| `src/panel.tsx` | The panel, in Orca's own components (no DOM, no hooks) |
| `src/worker.ts` | Node process: finds the focused workspace, answers the panel |
| `src/watcher.ts` | File watching |
| `src/ideas.ts` | Reads and parses idea files |
| `src/protocol.ts` | Types for the messages between panel and worker |
| `fixtures/` | Fake checkouts for `bun run check` |

## Good to know

- **Capabilities:** `workspace:read` finds the focused workspace; `workspace:write` is only for opening a file in the editor.
- **Idle workers:** Orca stops a worker after about 5 idle minutes, watcher included. The open panel asks again every minute, which keeps it alive.
- **Limits:** local workspaces only (no SSH), and only `.md` files directly inside `docs/ideas/`.
- **`orca plugin inspect .`** fails while `node_modules/` exists, because it refuses symlinks. Dev loading skips that folder.

Authoring guide for your Orca version: `orca skills get orca-plugin-authoring`.

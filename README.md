# Lo-Edea

An [Orca](https://github.com/stablyai/orca) sidebar panel that watches `docs/ideas/` in the focused workspace. Lists every `.md` file there, newest first; press one to open it in an editor tab. Type in the field at the top and press Enter to add one.

Agents that Orca launches get an `add_idea` tool (MCP server `lo-edea`), which saves to the project they are working in.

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
| `src/mcp.ts` | MCP server for agents; each agent runs its own copy |
| `src/ideas.ts` | Reads, parses and writes idea files |
| `src/protocol.ts` | Types for the messages between panel and worker |
| `fixtures/` | Fake checkouts for `bun run check` |

## Good to know

- **New ideas** use Sort Of's file shape: heading, full text, `_Captured … via Lo-Edea._` footer. The file is named after the first words; a taken name gets `-2`, never an overwrite.
- **Testing live updates:** use another project. Orca reloads the plugin when any file in this folder changes, `docs/ideas/` included, which refreshes the panel by itself.
- **Capabilities:** `workspace:read` finds the focused workspace; `workspace:write` is only for opening a file in the editor.
- **Idle workers:** Orca stops a worker after about 5 idle minutes, watcher included. The open panel asks again every minute, which keeps it alive.
- **MCP paths:** `orca-plugin.json` names this Mac's `node` and this folder in full, because Orca starts MCP commands in the agent's project and offers no way to point at the plugin's folder. Change both if the folder moves or the plugin is published.
- **Limits:** local workspaces only (no SSH), and only `.md` files directly inside `docs/ideas/`.
- **`orca plugin inspect .`** fails while `node_modules/` exists, because it refuses symlinks. Dev loading skips that folder.

Authoring guide for your Orca version: `orca skills get orca-plugin-authoring`.

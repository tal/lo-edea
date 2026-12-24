# Initial stub

- Scaffolded with `orca plugin create --template worker-panel`, then replaced the demo counter with a panel that lists `docs/ideas/*.md` for the focused workspace, live.
- Added type checking (`typescript`, `@types/node`), Bun scripts, tests and `plugin check` scenarios.

Learned along the way:

- Panels cannot read files, so the plugin needs a Node worker (`trusted-worker`).
- Orca stops idle workers after about 5 minutes, which also ends the file watcher. The open panel re-asks every minute.
- `workspace.readContext().workspaceId` matches `workspace.list` ids, but Orca may hide it from panels, so the worker resolves the workspace.
- `orca plugin inspect` rejects `node_modules/` symlinks; dev loading skips the folder.

Not done yet: loading it in the real Orca app.

Renamed from `lo-idea` to `lo-edea` the same day, before the first commit or load: folder, plugin id, display name and package name. The watched folder is still `docs/ideas/`.

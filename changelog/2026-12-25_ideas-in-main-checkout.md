# Worktrees share the ideas in the main checkout

- In a linked Git worktree, the panel now lists, watches, adds, archives, finishes and deletes ideas in `docs/ideas/` of the project's main checkout. So do `add_idea`, `mark_idea` and `finish_idea`, which also accept the idea's full path.
- The worktree's own copies are ignored. Tal chose this over showing both or offering to move them.
- Edit opens the file in the main checkout's workspace and goes there (Tal's choice over opening it in the background). If Orca does not list that workspace, the panel says so.
- Refine and Send to agent still start the agent in the focused worktree. The prompt gives the idea's full path and says that the code to work on is in the worktree.
- Building and ready marks are kept per main checkout, so every worktree of a project shows them.
- Worktrees of a bare repository, submodules and folders without Git use their own folder, as before. No new plugin capabilities.

How: `src/main-checkout.ts` follows the `.git` file of a linked worktree to the main `.git` folder, without starting Git.

Learned:

- The idea's slug says "locally", but its heading and text say "in the main worktree", which is what was built.
- Of Tal's worktrees that were compared, the extra idea files were all stale copies. `flippant/channel-builder` still listed an idea that `flippant` has in `done/`.
- Orca's `editor.open` takes only paths inside the workspace it is given, so a file in the main checkout needs that workspace's id.
- Two tests in `src/history.test.ts` wait at most 2 s for a file lock. They failed once while an Xcode build had the load average above 130.
- Agents that were already running in a linked worktree have the old MCP server and use the worktree's own folder until they are restarted.

Not checked: the real Orca switching workspaces on Edit.

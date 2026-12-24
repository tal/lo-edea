# Agents can add ideas

- Added an MCP server (`src/mcp.ts`) with one tool, `add_idea`: a one-line idea plus optional Markdown details. Orca offers it to the agents it launches.
- It saves to `docs/ideas/` at the root of the Git project the agent started in, or in the start folder when there is no Git. The footer says `via Lo-Edea (agent)`.

Decisions:

- A process per agent rather than a server inside the worker: the start folder tells it which project to use, and Orca stops idle workers.
- The manifest holds absolute paths, since the installed Orca (1.4.321) passes MCP commands on without resolving the plugin's folder. Fine for this Mac, not for publishing.
- `node` is a full path too: an old Node 16 is also installed through nvm and cannot run TypeScript.

Tested live, same day: a Claude agent launched by Orca in this project was asked to save an idea, found `add_idea` by itself, and wrote the file with the right footer. Other agents (Codex and so on) are untested, and so is the panel's own file watcher in another project.

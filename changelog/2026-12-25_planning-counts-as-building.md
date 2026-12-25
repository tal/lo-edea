# Planning counts as building

- An idea now shows as being built from the moment an agent starts on it, planning, interviews and refining included. Before, it stayed normal until Tal agreed to the plan. Tal asked for this after an idea looked normal while an agent was asking about it.
- This overrules "Planning with an agent is still normal" in `docs/ideas/ready-state-check.md`. That file is unchanged.
- Refine and Send to agent mark the idea themselves, right after the agent has started, so it does not depend on the agent remembering. Both prompts also ask for the mark first thing, in case the first one does not reach the agent.
- After refining, the agent marks the idea `normal`. If its tab closes first, that happens by itself.
- The Send to agent prompt still makes the agent wait for a yes before it changes files.
- An idea still showed as normal while an agent fixed something Tal found. `2026-12-25_idea-history-front-matter.md` changed that later the same day.

How: a mark used to hold the process id of the agent's MCP server, which the worker cannot know. The worker now writes the terminal id that `agent.launch` returns, and the MCP server that finds this id in its own `ORCA_TERMINAL_HANDLE` puts in its process id. If none does within a minute, the idea is normal again.

Learned:

- Orca gives agents' MCP servers `ORCA_TERMINAL_HANDLE`, and it has the same form as the ids `agent.launch` returns. Its plugin docs do not mention it.
- The file watcher tests in `src/worker.test.ts` fail now and then because no change is reported within 5 s: 1 of 7 full runs before this change, 1 of 8 after it. `src/watcher.ts` is unchanged. Not looked into.

Checked: typecheck, 98 tests and `bun run check` pass. Not checked: pressing Refine or Send to agent in the running Orca, which starts a real Claude.

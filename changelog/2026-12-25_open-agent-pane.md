# Go to an agent's pane from its idea

**On hold:** Tal tried it in Orca the same day and it does not work. The cause is not known yet. The code stays in; see `docs/ideas/open-agent-pane.md`.

- Pressing an expanded idea that is being built now goes to the pane of the agent working on it, also in another workspace. The idea stays expanded.
- Such an idea has a small collapse button next to Archive and Delete, because pressing it no longer shrinks it. Tal chose this over shrinking it on the way to the agent.
- Normal, ready and done ideas shrink on a press, as before.
- It covers ideas started with Refine or Send to agent, and those an agent marked itself.
- If the pane is closed, Orca does not switch to it, or the agent's terminal is not known, the panel says so and refreshes the list. No new plugin capabilities.

How: a mark in `src/states.ts` lost the terminal when the agent's MCP server put in its process id. It now keeps both, and `mark_idea` writes the terminal from `ORCA_TERMINAL_HANDLE`. The panel asks for it with the new request `ideas.showAgent`.

Learned:

- Any refresh that worked used to clear the panel's error message. When an agent is gone, the worker drops its mark, which causes a refresh at once, so this message would have flashed by. It now stays until an idea or Refresh is pressed, or the workspace changes. Other messages still go at the next refresh.
- `terminal.focus` answers `focused: false` when a newer request to focus won, so a second press is ignored while the first is under way.
- Scenarios in `src/panel.check.ts` cannot press anything, so `bun run check` cannot draw an expanded idea.
- Agents that were already running have the old MCP server, which does not write its terminal. For their ideas the panel says it does not know the terminal until they are restarted.

Not checked: the real Orca switching to a pane, and a picture of the collapse button. `orca plugin shot --act` only works while Orca's window is hidden, and it was in use.

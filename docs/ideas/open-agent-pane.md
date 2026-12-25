# Pressing an expanded idea that an agent is working on goes to that agent's pane 🤖🪟👆

Tal's words: "also make it so when you click on an expanded item in the sidebar thats in the working state it takes you to the agent pane itself".

"Working state" is `building`, which includes planning and refining.

## On hold: built, but it does not work

Tal tried it in Orca on December 25, 2026, said "it doesnt work", and put it on hold. What went wrong is not known yet. The code is still in place, and its tests pass against Orca's mock host only: nobody has seen the real `terminal.focus` go to a pane from a press. To pick it up again, start there, with an agent started after this was built, as older ones do not write down their terminal.

## Agreed with Tal

- An idea being built gets a small collapse button next to Archive and Delete, because pressing it no longer collapses it.
- Going to the agent leaves the idea expanded, so pressing it again goes there again.

## Details picked by the builder

Not asked, so open to change:

- The first press still expands the idea. Only a press on one that is already expanded goes to the agent, also when the agent is in another workspace.
- Normal and ready ideas stay as they are: a press collapses them, and they get no collapse button and no way to the agent.
- It works however the idea came to be building: through Refine, through Send to agent, or because an agent marked it itself.
- If the pane is gone, Orca does not switch to it, or it is not known which terminal the agent runs in, the panel says so and refreshes the list. The idea then looks normal if its agent has ended.

## Found in the code

- A mark in `src/states.ts` holds the agent's terminal only until the agent's MCP server replaces it with its own process id. It has to keep both.
- `src/mcp.ts` can read its own terminal from `ORCA_TERMINAL_HANDLE`, so ideas that agents mark themselves are covered too. An agent outside Orca has none.
- Agents that are already running keep the old MCP server, so their ideas have no known terminal until they are restarted.
- `terminal.focus` needs `workspace:write`, which the plugin already has: nothing new to approve. It can also answer `focused: false` without failing.
- Orca's `ListItem` cannot hold a button, so the collapse button goes in the row of buttons below it.

## Done when

- [ ] Tests show a press on an expanded building idea asking for the agent's pane and leaving the idea expanded, and the collapse button collapsing it.
- [ ] A test shows normal and ready ideas still collapsing on a press, without the collapse button.
- [ ] Tests show the right terminal being focused for an idea started from the panel, before and after its agent takes the mark over, and for one an agent marked itself.
- [ ] Tests show a message in the panel when the pane is gone, when Orca does not switch to it, and when the terminal is not known.
- [ ] A look at the real panel shows an expanded building idea with its collapse button. `bun run check` cannot draw it, as its scenarios cannot press anything.
- [ ] `bun run typecheck && bun run test && bun run check` passes.

_Captured December 25, 2026 at 10:03 AM via Lo-Edea (agent)._

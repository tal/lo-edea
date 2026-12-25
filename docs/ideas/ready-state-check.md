# Show which ideas are being built and which are ready to check 🔨👀

Give an idea two new states in the Ideas panel: building, and ready to check. Ready to check means the agent has built it and now it is my turn to look, before it counts as done. Today the agent moves an idea to `done/` as soon as its own check passes, so it leaves the panel before I have looked at it.

## The states

| State | Starts when | Looks like |
| --- | --- | --- |
| Normal | Always, unless one of the others applies. Planning with an agent is still normal | As today |
| Building | I agreed to the plan and the agent says it is starting to build | Its own icon and a coloured border |
| Ready to check | The agent says the whole idea is built and its own check passes | Another icon and another border colour |

- The agent reports both states itself. An agent that has merely stopped, for example with a plan or a question, does not make an idea ready.
- If the agent's tab is closed or the agent quits before the idea is ready, the idea goes back to normal by itself.

## After I check it

- **Good:** I press a Done button in the expanded idea, or I tell the agent and it calls `finish_idea`. Both move the file to `docs/ideas/done/`. Only ideas that are ready to check have the button.
- **Not good:** I tell the agent in its terminal. While it fixes things the idea looks normal, not building, until the agent says it is ready again.

A ready idea offers nothing else new: no button to the agent's terminal and no note about what to check.

## Remembering the state

- The state is never written to the idea file.
- It lasts until Orca quits. It survives closing the panel and Orca stopping the plugin's worker. After Orca restarts, every idea is normal again.

## Found in the code

- `planPrompt` in `src/worker.ts` tells the agent to call `finish_idea` once its check passes, or to move the file itself if it lacks the tool. Both have to wait for my OK now. The description of `finish_idea` in `src/mcp.ts` needs the same change.
- Orca stops the worker after about 5 idle minutes, and a plugin reload restarts it, so a variable in the worker does not last long enough.
- `src/mcp.ts` runs as a separate process for each agent and has no access to Orca's plugin API. It needs some way to hand the state to the worker, and `src/watcher.ts` only watches `docs/ideas/`.
- Orca's plugin storage (`storage:own`) outlives the worker, but nothing in its docs says it is cleared when Orca quits. Using it means recognising a new run of Orca.
- `agents.list` and `agent.status.changed` (`agent:read`) tell which agents are running. `ideas.send` gets the agent's `terminalId` but does not keep it.
- Adding `storage:own` or `agent:read` to `orca-plugin.json` makes Orca ask for approval again.
- `ListItem` has an `icon` but no colour for it. The `Box` around each idea in `src/panel.tsx` accepts a colour as its `border`. An expanded idea already has a plain border, so the colour has to show there too.
- `finishIdea` in `src/ideas.ts` already does the move. The panel has no request for it yet.
- File names can be used again once an idea is done, archived or deleted, so its state has to go with it, or a new idea could inherit it.

## Left to the builder

- Which icons and colours to use.
- How the agent reports the states, and what it does if it lacks the `lo-edea` tools.
- How to check it. I had no preference, so the list below is a suggestion.

## Done when

- [ ] Tests show an idea going from normal to building to ready to check when the agent reports it, and staying normal while the agent only plans.
- [ ] A test shows a ready idea going back to normal when the agent starts a fix, then to ready again.
- [ ] A test shows a building idea going back to normal when its agent is gone.
- [ ] Tests show the Done button on ready ideas only, and that pressing it moves the file to `docs/ideas/done/`.
- [ ] The Send to agent prompt tells the agent to report building and ready, and to call `finish_idea` only after I say the idea is good.
- [ ] A test shows the state surviving a worker restart, and gone after a restart of Orca.
- [ ] A test shows the idea file is unchanged by going through the states.
- [ ] A screenshot shows a normal, a building and a ready idea, each with its own look.
- [ ] `bun run typecheck && bun run test && bun run check` passes.

_Captured December 24, 2026 at 11:00 PM via Lo-Edea._

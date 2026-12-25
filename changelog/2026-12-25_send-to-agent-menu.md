# Send to agent asks how to build

- Send to agent now opens a menu instead of starting an agent at once: Std on the left, and Dynamic small, medium and large together on the right. The button in an idea opens it below itself; the item in the right-click menu puts it in that menu's place.
- Std sends the same prompt as before.
- The dynamic ones also ask Claude to build the idea with a dynamic workflow, of fewer than 5, 10 or 50 agents. The planning stays as it was, with one Claude and a question before it builds.
- The robot is white on Claude's orange (`#d97757`), and the dynamic sizes are teal, blue and violet, a bit lighter in the dark theme. Yellow and green stay for the states of ideas.
- By keyboard: all four arrow keys, Home, End, Enter and Escape. Escape goes back to the button, or to the idea if it came from the right-click menu.
- All four are icons, at Tal's request: a robot for Std, and one agent handing out work to more and more others for the dynamic sizes. The names are in the tooltips and for screen readers. Before, they were words, which only fit the panel's usual width on two lines.
- `bun run shots` has a scene for the menu, `send-menu`, and also takes a wide picture of every scene.

Tal chose that "dynamic" means the size of Claude Code's dynamic workflows, not the model or the size of the idea, and that the menu shows up in both places.

Learned:

- `agent.launch` takes only a prompt, no settings or flags, so the size has to be asked for in the prompt. Claude Code's docs say that a prompt overrules its own "Dynamic workflow size" setting, and that a workflow only runs when the user asks for one.

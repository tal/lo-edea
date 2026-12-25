# Send to agent asks for a build

- The prompt now opens with "Build the idea in …". Before, it opened with "Read the idea …" and only got to building halfway through.
- The agent has to end its plan by asking whether to build it. After a yes it builds all of it without asking again. It still changes no files before that.
- The button's tooltip says that the agent builds the idea, not only plans it.

Why: an agent's plan was mistaken for a finished build, because nothing made it clear that it was waiting for a yes.

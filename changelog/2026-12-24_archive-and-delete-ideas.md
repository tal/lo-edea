# Buttons on each idea: edit, refine, send to agent, archive, delete

- Pressing an idea expands it into a card with its buttons inside; pressing it again shrinks it. One idea is expanded at a time. Pressing used to open the file, which is now the Edit button.
- Refine starts a new Claude in the same workspace, told to search the code, ask what was meant, and rewrite only the idea file.
- Send to agent starts a new Claude in the same workspace and shows its terminal. The prompt points at the idea file and asks for questions and a plan before any file changes.
- Archive is an icon, left of Delete. It moves the file to `docs/ideas/archive/`; a taken name there gets `-2`.
- Delete is an icon. It asks in the card first, then moves the file to the macOS Trash with `/usr/bin/trash` (macOS 15 or later).
- Removed the age from each idea. The list is still sorted newest first.
- New access: `agent:launch`, so Orca asks for approval again.
- Replaced the same day: a ⋯ button with loose buttons under the idea, then with a box styled as a context menu, then with an expanding card. Orca 1.4.321's panel components have no context menu, cannot float over other content, and cannot see presses elsewhere.
- Learned: a `ListItem` with `onPress` cannot hold other controls, so the buttons sit beside it in the card and each idea is its own one-item `List`.
- Reworked both prompts around one tip: give the agent a check it can run itself. Send to agent now plans that check, then runs it until it passes. Refine interviews until it could write the spec, adds a "Done when" list to the idea, and rereads the file against the answers.
  - Sources: Claude Code's best practices ("Give Claude a check to run") and Boris Cherny, who puts the gain at 2–3x (his estimate, via InfoQ, January 2026).
  - Not used: sending the prompt twice (arXiv 2512.14982), which helps models that are not reasoning and does little for ones that are.

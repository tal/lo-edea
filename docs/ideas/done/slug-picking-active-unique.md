# Short, descriptive slugs that are unique among active ideas

Give every idea a slug that says what it is about and that no other active idea has. Try to keep it to 3 words; up to 5 is fine when that makes it unique or much easier to understand. The slug is the file name, a prefix in the Ideas panel, and preferably part of the agent's tab name. Today the file name is the idea's first words up to 60 characters, which gave this idea a 10-word name.

## Picking the words

- A small model picks them, with no setup: no API key, no settings, nothing to install. It runs through a command-line agent that is already installed and signed in.
- Try Haiku through `claude -p`, then Luna through `codex exec`, then the plain-code rule below. Saving an idea never fails because a model was missing, slow or wrong.
- The model gets the idea and the active slugs, and is asked for 3 words, or 4-5 only to be unique or significantly easier to understand.
- Code checks the answer: 1-5 lowercase words joined by hyphens, not taken by an active idea. Anything else counts as a failure.
- `add_idea` follows the same steps as the panel.

Plain-code rule, the backup:

- Drop filler words (have, that, are, but…) and keep the first 3 meaningful ones. Go to 4 or 5 only to make the slug unique.
- Stop at the end of the first sentence. Read on only if that gave fewer than 3 words.
- An idea with fewer than 3 meaningful words gets a shorter slug: "Have sonar" becomes `sonar.md`.
- Example: "have slugs that are unique but still descriptive. they should be 3-5 words and…" becomes `slugs-unique-descriptive.md`.

## Keeping it unique

- Unique means among active ideas, the ones directly in `docs/ideas/`. Names in `archive/` and `done/` do not count.
- If the slug is taken, swap or add words from the idea, up to 5 in total, so both names say what differs. Use a number only when the words run out.

## Where it shows

- **Panel:** the title line reads `slug: title`.
- **Progress bar:** an idea shows a progress bar next to it in the panel while its slug is being picked, and the bar goes away once it has one. This covers ideas just typed in and old files being renamed.
  - A new idea shows up in the list right away with its bar, before its file exists.
  - The idea's buttons are off while the bar shows, so Refine and Send never start with a name that is about to change.
- **Tab name (preferred, not required):** Refine opens a tab named `refine: <slug>`, and Send to agent opens one named `build: <slug>`.

## Existing files

- When the panel lists an active idea whose file name is over 5 words, the plugin renames it by the same steps. The list does not wait for the model. This includes files written by hand.
- Shorter names stay as they are.
- Accepted cost: a rename breaks any agent or editor tab still using the old name, and shows up in Git.

## Found in the code

- `slugOf` and `addIdea` in `src/ideas.ts` name new files for both the panel and `add_idea`. `withFreeName` adds the `-2`, and archiving and finishing use it too.
- `src/worker.test.ts` expects the current `-2` name for a repeated idea.
- A 5-word slug plus a number must not count as over 5 words, or it would be renamed again on every listing.
- Orca offers plugins no model access or API keys, but the worker and `src/mcp.ts` are Node processes that can run other programs, as `trashIdea` already does.
- Tried from a shell on this Mac with this idea, not yet from the plugin: `claude -p --model haiku` took 1.4-1.8 s, with no tools, no saved session and a bare environment. `codex exec -m gpt-6-luna` took 6 s, with the normal shell environment. Set the time limit with that in mind.
- Orca may not have the shell's `PATH`, so look for `claude` and `codex` in their usual install folders too. `codex` here is a Node script, so it also needs `node` to be found.
- Orca's panel components include `Progress`, whose `value` is optional. The model calls report no percentage, so leave `value` out rather than make one up.
- Today the panel shows a new idea only after `ideas.add` has answered and the list is read again, so both the new row and the "being named" state have to be added to the panel and `src/protocol.ts`.
- `add_idea` runs in the agent's own process, so the panel cannot see an agent's idea until its file is saved. Those get no bar.
- `agent.launch` takes no tab title. `orca terminal rename --terminal <handle> --title <text>` can set one afterwards; not yet tried from the plugin.
- This file's own name is over 5 words, so the finished plugin will rename it. Look up its new name before calling `finish_idea`.

## Done when

- [ ] Tests with real idea texts check the exact slug the plain-code rule gives, including the example above and "Have sonar".
- [ ] Tests with a stand-in for the model show that a good answer is used, and that a missing program, a timeout, an answer over 5 words and a taken slug each move on to the next choice and still save the idea. No test calls a real model.
- [ ] With no keys or settings added, an idea typed into the panel in Orca gets a slug picked by a model.
- [ ] A test adds two ideas that would get the same slug, and they end up with different words. Another shows a number appearing only when the words run out.
- [ ] A test shows that a name used only in `archive/` or `done/` is free to use.
- [ ] A test lists a folder with a file name over 5 words and finds it renamed, its content unchanged and no other file overwritten. Names of 5 words or fewer stay, and listing again renames nothing.
- [ ] A screenshot from `orca plugin shot local.lo-edea` shows `slug: title` on each idea.
- [ ] Panel tests show the bar on a new idea and on a file being renamed while the slug is being picked, with that idea's buttons off, and no bar afterwards, including when every model failed. A screenshot shows the bar.
- [ ] Refine and Send to agent name their tabs `refine: <slug>` and `build: <slug>`, or the builder reports why Orca would not allow it.
- [ ] `bun run typecheck && bun run test && bun run check` passes.

_Captured December 24, 2026 at 8:44 PM via Lo-Edea._

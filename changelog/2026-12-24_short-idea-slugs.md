# Short slugs picked by a model

- New ideas get a file name of about 3 words, 5 at most, instead of the first 60 characters. Haiku picks it (`claude -p`), then Luna (`codex exec`), then a plain-code rule. No keys or settings; it uses the logins already on this Mac.
- A taken name gets different words, and a number only when the words run out. Only active ideas count.
- When the panel lists an idea whose file name is over 5 words, the plugin renames the file in the background.
- The panel shows `slug: title`, and a progress bar beside an idea that is being named, with its buttons off. A new idea shows up at once, before its file exists.
- Refine and Send to agent name their tabs `refine: <slug>` and `build: <slug>` through `orca terminal rename`.
- New files: `src/naming.ts`, `src/models.ts`, `src/programs.ts`, `src/idea-jobs.ts`. `LO_EDEA_PROGRAMS` keeps tests away from the real programs.
- The fixture `an-icon-with-a-rain-drop.md` is now `rain-drop-icon.md`, since its 6 words would have triggered a rename.

Bugs found and fixed on the way:

- Two renames of one file at the same moment could leave the idea under two names, because on this Mac both `unlink` calls usually succeed. Archive and finish had the same flaw.
- An idea was lost if an agent's MCP server was stopped while a model was thinking. It is now saved under its plain-code name.
- An idea could recreate a checkout that was deleted while a model was thinking.
- "able" counted as a meaningful word.

Learned:

- `agent.launch`'s `terminalId` is the handle `orca terminal rename` takes. Orca's docs do not say so; its bundled code does.
- `orca plugin dev request` can call the live worker without switching workspace, but wants the plugin's own workspace id (`identity:wt2:local:<instanceId>`), not the one `orca worktree list` calls `id`.

Checked: typecheck, 72 tests and `bun run check` pass. One idea saved through the live worker in Orca was named `remember-expanded-idea-across-workspaces` in 2.2 s.

Seen live afterwards: opening the panel renamed both long-named ideas (`double-click-edit-idea`, `slug-picking-active-unique`) with their content and dates unchanged, and Send to agent opened a tab that kept the name `build: double-click-edit-idea` with Claude running. Tal looked at the result and approved it.

Not checked: a Refine tab, and a screenshot of the progress bar.

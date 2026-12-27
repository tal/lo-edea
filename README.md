# Lo-Edea

An [Orca](https://github.com/stablyai/orca) sidebar panel that watches `docs/ideas/` in the focused workspace's project. All worktrees of a project share the ideas in its main checkout. Lists every `.md` file there as `🌧️💧 slug: title`, newest first; press one to expand it. The slug is the file name without `.md`; the 2-3 emojis are the ones that end the file's heading. Type in the field at the top and press Enter to add one. An expanded idea has buttons to edit it, refine it, send it to an agent here or in a new worktree, archive it, or delete it; a right click on any idea offers the same without expanding it, and can copy its file's path, and a double click opens its file. An idea that an agent is building has a hammer and a yellow border; one that is ready for you to check has a check mark, a border in the accent color and a Done button. Press an expanded idea to shrink it again, or, while an agent is building it, to go to that agent's pane; such an idea has a collapse button instead. The bar above the list has a chunk per state in the same colors, and a green one for done ideas, each as wide as its share of the ideas, with their number in it. The buttons above the bar each show or hide one kind of idea: normal, building, ready, or done in the last n days.

Agents that Orca launches get three tools (MCP server `lo-edea`) for the project they are working in: `add_idea` saves an idea, `mark_idea` says it is being built or ready to check, and `finish_idea` moves a checked one to `docs/ideas/done/`.

## Install

You need macOS 15 or later, Orca 1.4.321 or later, `jq`, and a Node that runs TypeScript files as they are (22.18 or later, or 23.6 or later).

`orca-plugin.json` holds two full paths that fit only the author's Mac: the one to `node` and the one to `src/mcp.ts`. Orca offers no way to make them relative, so clone the repository to where it will stay and set both before you load it. If you skip this, agents do not get the three tools.

```sh
git clone https://github.com/tal/lo-edea.git
cd lo-edea
jq --arg node "$(command -v node)" --arg mcp "$PWD/src/mcp.ts" \
  '.contributes.mcpServers[0] |= (.command = $node | .args = [$mcp])' \
  orca-plugin.json > orca-plugin.json.new && mv orca-plugin.json.new orca-plugin.json
orca plugin dev load .
```

The last command stops and prints the access the plugin wants plus a fingerprint. If you agree, run it again with that fingerprint: `orca plugin dev load . --approve <fingerprint>`.

- `orca plugin install tal/lo-edea` skips the step with the paths, so do not use it.
- Set the paths again if you move the folder or your Node, for example when a version manager switches versions.
- `orca plugin dev unload .` removes the plugin from Orca.

## Develop

```sh
bun install         # for type checking and the tests only: TypeScript, Node typings, a YAML parser and a DOM
bun run types       # writes .orca/types/ (git-ignored); needed on a fresh clone
bun run dev         # loads this folder into Orca, reloads on save; Ctrl-C unloads it
```

The first `bun run dev` stops and prints the access the plugin wants plus a fingerprint. Run it again with that fingerprint: `bun run dev --approve <fingerprint>`. Changing `capabilities` asks again, and so did moving the panel to another file.

| Command | Does |
| --- | --- |
| `bun run typecheck` | Type-checks. Orca only strips types when it loads the plugin, so it never does this for you |
| `bun run test` | Runs the `*.test.ts` files under `src/` in Node with Orca's test kit |
| `bun run check` | Validates the manifest. Orca renders only panels made of its own components here, not this one |
| `bun run shots [scene…]` | Saves a PNG of the panel in each of `src/panel/scenes.ts`, light, dark, wide and narrow, to `.orca/shots/scenes/` (git-ignored). Uses a hidden Google Chrome with its own empty profile; `CHROME` names another one |
| `orca plugin logs local.lo-edea` | Prints what the worker logged |
| `orca plugin shot local.lo-edea` | Saves a PNG of the panel as Orca shows it now. It cannot press anything in an HTML panel first |

## Layout

| File | Role |
| --- | --- |
| `orca-plugin.json` | Manifest: panel, worker, capabilities |
| `src/panel/index.html`, `panel.css` | The panel's page and its looks, in Orca's theme colors |
| `src/panel/main.ts`, `panel.ts` | Starts the panel; what it knows, asks the worker and does when something is pressed |
| `src/panel/views.ts`, `icons.ts` | What it draws |
| `src/panel/dom.ts` | Updates the page to match, and the only place that writes to it |
| `src/panel/state.ts`, `storage.ts` | Filters, counts and titles; what is kept in `localStorage` |
| `src/panel/scenes.ts`, `fake-orca.ts` | Example states with a stand-in for Orca, for the tests and `bun run shots` |
| `scripts/shots.ts` | `bun run shots` |
| `src/worker.ts` | Node process: finds the focused workspace, answers the panel |
| `src/main-checkout.ts` | Finds the main checkout of a linked worktree |
| `src/watcher.ts` | File watching |
| `src/mcp.ts` | MCP server for agents; each agent runs its own copy |
| `src/ideas.ts` | Reads, parses, writes, renames, archives, finishes and trashes idea files |
| `src/commits.ts` | Commits a change to an idea |
| `src/history.ts` | Adds entries to the history in an idea's front matter, and edits idea files in place |
| `src/idea-jobs.ts` | Keeps track of the ideas being added, given a name or emojis, or used, so these do not collide |
| `src/states.ts` | Keeps which ideas are being built or ready to check, outside the project |
| `src/naming.ts` | Picks a slug and emojis: asks each model in turn, then falls back to a plain-code rule for the slug |
| `src/emoji.ts` | Finds the emojis in a heading or in a model's answer |
| `src/models.ts` | The models: Haiku through `claude`, Luna through `codex` |
| `src/briefs.ts` | Keeps instructions that are too long for an agent's prompt in files, outside the project |
| `src/programs.ts` | Finds and runs command-line programs |
| `src/protocol.ts` | Types for the messages between panel and worker |
| `fixtures/` | Fake checkouts for the panel test that uses the real worker |

## Good to know

- **Worktrees:** in a linked Git worktree, the panel and the agents' tools use `docs/ideas/` of the project's main checkout: the folder it was first cloned to, on whatever branch that has out. The worktree's own copies are ignored, so an idea file that is only on its branch shows up once merged. What you change from a worktree is committed or shows up in Git in the main checkout, not on the worktree's branch.
- **Projects without a main checkout,** such as worktrees of a bare repository, keep their ideas per worktree. A submodule and a folder without Git use their own folder too.
- **Edit from a linked worktree** goes to the main checkout's workspace, because Orca opens only files inside the workspace it is given. If Orca does not list that workspace, the panel says so.
- **Agents from a linked worktree:** Refine and Send to agent start the agent in that worktree, and give it the idea's full path. Refining may ask you for permission, because the idea file is outside the agent's folder.
- **New ideas** use Sort Of's file shape: heading, full text, `_Captured … via Lo-Edea._` footer, under front matter with the history. They show in the list right away, with a progress bar until the file has a name. An idea never overwrites another.
- **Commits:** adding, archiving or deleting an idea makes a Git commit right away, such as `Add idea: sonar`, from the panel and from agents' `add_idea`. So does giving one a short name or emojis in the background. A commit holds only that idea's file, with anything else that changed in it, and leaves whatever else you staged staged. It goes on the branch that the main checkout has out, is never pushed, and runs no Git hooks.
- **What is not committed on its own:** Done and `finish_idea`, marks and other history entries, and your own edits. Those to an active idea go along with its next commit.
- **When a commit is not made:** without a branch checked out, in the middle of a merge, rebase or the like, or when Git fails, for example for lack of a name and email. The change to the idea stands, and `orca plugin logs` or the agent's answer says why. Nothing tries again later. An idea that Git ignores, or a folder without Git, goes without a commit and without a message.
- **Slugs** are 3 words when possible, up to 5, and differ from every active idea. Haiku picks them through `claude -p` (7 s limit), then Luna through `codex exec` (13 s), then a plain-code rule that keeps the first words that carry meaning. There is nothing to set up: a program that is missing, signed out or slow is passed over, and `orca plugin logs` says why. If the worker or an agent's MCP server is stopped before a model answers, a new idea is saved under its plain-code name. Names in `archive/` and `done/` are free to use again.
- **Emojis** come from the same model answer as the slug and are saved at the end of the `# ` heading. If no model gives any, the idea goes without and the panel tries again, at most once per worker run.
- **Existing ideas without emojis** get them in the background when the panel lists them, handwritten files included, but not ones that are being built or ready to check. Until that is done the idea has a progress bar and its buttons are off. Only the heading and the history change (a file without a heading gets one made from its name), the modified time stays, and the change is committed. If you take the emojis out, the idea gets new ones; to pick your own, end the heading with 2-3 of them.
- **Long file names:** when the panel lists an idea whose file name is over 5 words, it renames the file the same way, handwritten files included, but not one that is being built or ready to check. The idea has a progress bar and its buttons are off until that is done. The rename is committed, and an agent or editor tab that still uses the old name loses the file. A rename that fails is logged and not tried again until the worker restarts.
- **Refine** starts a new Claude that searches the code, asks what you meant, then rewrites the idea file with a "Done when" list and marks the idea normal again. It is told to touch nothing else.
- **Send to agent** first asks how to build the idea, in a small menu of icons with tooltips: Std (a robot), or Dynamic small, medium or large (one agent above two, three or six others). A pick starts a new Claude in the same workspace, told to build the idea there: it plans it with you, asks whether to build it, and once you agree builds all of it and runs its own check until that passes, and then marks it ready for you to check. Orca shows its terminal.
- **New worktree** opens the same menu as Send to agent. A pick there has Orca make a new workspace, a worktree with its own branch, named after the idea's slug, start Claude in it with the same prompt, and switch you to it. That agent gets the idea's full path, as the file stays in the main checkout. Once you say the build is good, it commits on its own branch and finishes the idea, then asks whether to merge the branch, open a pull request or leave it, and does none of those until you answer.
- **What a new worktree starts from** is Orca's default base for the project, usually the remote's main branch. Commits that are not pushed and changes that are not committed are not in it, the idea's own file included, so the agent reads that in the main checkout. `orca repo set-base-ref` changes the base.
- **Where New worktree fails:** in a folder without Git, a submodule, and a worktree of a bare repository, as a new worktree would not find the ideas, and in a workspace that Orca has no project for. Orca itself refuses a project whose setup script is set to ask before it runs.
- **Slow worktrees:** the panel waits 2 minutes for an answer, the most that Orca allows. If Orca takes longer, the panel says that it could not start one, although Orca goes on. A second try while it does is refused.
- **Dynamic** differs from Std only in the prompt: that runs `/dynamic-workflow` and asks Claude to do the building, not the planning, with a [dynamic workflow](https://code.claude.com/docs/en/workflows) of fewer than 5, 10 or 50 agents. Those are Claude Code's own small, medium and large, and overrule the size in its settings for this idea. It is a request, not a limit that anything enforces. If the agent has no Workflow tool, it says so in its plan.
- **`/dynamic-workflow`** is Tal's own Claude Code command, in `~/.claude/commands/`, on which model and effort to give each agent of a workflow. It is not part of Lo-Edea. When neither that file nor `~/.claude/skills/dynamic-workflow/SKILL.md` exists, the prompt leaves it out and is otherwise the same, because Claude Code does nothing at all with a prompt that starts with an unknown command.
- **Dynamic's instructions are in a file**, in `~/Library/Caches/lo-edea/briefs/`, that the prompt tells Claude to read first. Orca pastes prompts, and Claude Code runs no command in a long paste: one of 600 characters worked, one of 1,100 did not. `LO_EDEA_BRIEFS` names another folder, for the tests.
- **Tab names:** Refine names its terminal tab `refine: <slug>`, and Send to agent and New worktree name theirs `build: <slug>`, with `orca terminal rename`, because `agent.launch` takes no title. If that fails, the agent still starts and the log says why.
- **States:** an idea counts as being built while an agent does any work on it: planning, refining, building, or fixing something you found. Refine, Send to agent and New worktree mark it themselves, so that does not depend on the agent. Agents report the rest with `mark_idea`: `ready`, `normal` when they are done refining or stop early, and `building` when they start a fix or an idea they were not started on from the panel. Each mark needs a note of at most 300 characters. Nothing checks that an agent reports honestly, or at all: one that forgets to mark a refined idea `normal` leaves it as being built until its tab is closed.
- **Whose mark it is:** the worker writes down the terminal of the agent it started, and the agent's MCP server takes the mark over when it sees its own terminal (`ORCA_TERMINAL_HANDLE`). If none does within a minute, the idea is normal again. In a new worktree that is 10 minutes, as Claude can have to wait there for the project's setup script.
- **Going to an agent's pane** did not work when tried in Orca and is on hold; see `docs/ideas/open-agent-pane.md`. It is meant for any idea that is being built, also when the agent marked it itself or is in another workspace: each mark keeps the agent's terminal. If the pane is closed, Orca does not switch to it, or the agent runs outside Orca, the panel says so. That message stays until you press an idea or Refresh, while others go at the next refresh. An agent whose MCP server started before this existed has to be restarted first.
- **Where states live:** in `~/Library/Caches/lo-edea/states/`, per main checkout, so all worktrees of a project show the same. The history in the idea file mentions them, but nothing reads them from there. They last until Orca quits; the worker compares their age with that of its parent process, which is Orca. `LO_EDEA_STATES` names another folder, for the tests.
- **History:** each idea file lists what happened to it under `history:` in its front matter, one line per event with the exact time: `captured`, `emojis`, `refine`, `send`, `building`, `ready`, `normal`, `stopped`, `renamed`, `archived` and `done`. Marks carry the agent's note, a rename the old name. The panel does not show it; press Edit. Each entry changes the file, but keeps the file's modified time.
- **History of older ideas** starts at the next event, with a `captured` entry from the `_Captured …_` line if there is one. Files already in `done/` and `archive/` get none.
- **When an entry cannot be written**, because `history:` or the front matter was edited into something else or the file is not UTF-8, the file stays as it is and the action still goes through. `orca plugin logs` or the agent's answer says why. Deleting an idea is not logged.
- **An agent that ends** takes its `building` marks along: its MCP server ends with it and clears them. If that was killed outright, the panel notices at its next refresh, within a minute. Either way the history gets a `stopped`. A `ready` idea stays ready.
- **Done:** press Done on a ready idea, or tell the agent it is good and it calls `finish_idea`. Both move the file to `docs/ideas/done/`, which the panel lists only while the Done filter is on.
- **Filters** go on and off separately; at first all but Done are on. Each workspace keeps its own choice, also after Orca restarts. The number beside "Ideas" counts what the filters show; the colored bar always counts all ideas, done ones of any age included. Adding an idea turns Normal on, so that it shows. A done idea only has an Edit button, and listing it never changes its file.
- **Done in the last n days** means at most n × 24 hours ago. While the field holds anything but a whole number from 1, the last good number counts.
- **When an idea was done** comes from the last `done` in its history. Without one, as in files from before there was history, it is when the file system last recorded a change to the file (`ctime`), which moving it to `done/` sets. That is a guess: editing such a file or cloning the project makes it look finished at that moment.
- **Archive** moves the file to `docs/ideas/archive/`, which the panel does not list. A taken name gets `-2`, never an overwrite.
- **Delete** asks first, then moves the file to the Trash with `/usr/bin/trash`, so it needs macOS 15 or later.
- **Right-click menu:** Done, Edit, Refine, Send to agent, New worktree, Archive and Delete, whichever the idea has buttons for, and Copy path. Also by keyboard: arrow keys, Enter, Escape.
- **Copy path** puts the full path of the idea's file on the clipboard, in the main checkout like the file itself. The worker does that with macOS's `osascript`, as Orca gives plugins no clipboard.
- **Double click** opens the idea's file and leaves the idea expanded. A mouse press on an expanded idea that is being built therefore waits 0.3 s before it goes to the agent; Enter does not.
- **Text is only text:** ideas, notes and error messages reach the page as text nodes and attribute values, never as HTML. Keep it so: no `innerHTML`.
- **What the panel keeps:** each workspace's filters and a half-typed idea, in the page's `localStorage`. Also what was on screen last (the list, the expanded idea, the scroll position and the cursor), so that a page that is loaded again goes on from there until the worker answers. It shows that only if the same workspace still has the focus. Orca's own storage for plugins would need another capability.
- **Not Orca's own:** Orca hands a panel its theme colors, but no yellow, green, icons or font. The two colors are copied from Orca 1.4.321, the icons are from [Lucide](https://lucide.dev) (ISC) except the three Dynamic ones, and the font is Geist (`src/panel/fonts/`, OFL).
- **Testing live updates:** use another project. Orca reloads the plugin when any file in this folder changes, `docs/ideas/` included, and has no setting to leave a folder out. It then replaces the panel's page, which leaves the panel empty for about 0.3 s, closes an open right-click menu and takes the keyboard out of the panel. Ideas in other projects change in place.
- **New panel files:** add each module that the page loads to the `modulepreload` list in `src/panel/index.html`, or the panel stays empty for longer. A test compares the two.
- **Capabilities:** `workspace:read` finds the focused workspace; `workspace:write` opens a file in the editor and shows an agent's terminal; `agent:launch` starts the agent; `workspace:create` makes the new worktree. A change to this list asks you to approve the plugin again.
- **Idle workers:** Orca stops a worker after about 5 idle minutes, watcher included. The open panel asks again every minute, which keeps it alive.
- **MCP paths:** `orca-plugin.json` names this Mac's `node` and this folder in full, because Orca starts MCP commands in the agent's project and offers no way to point at the plugin's folder. Change both if the folder moves; [Install](#install) has the command.
- **`LO_EDEA_PROGRAMS`:** when set, `claude`, `codex`, `orca` and `osascript` are looked for only in the folders it lists (separated like `PATH`). The tests use it to stay away from the real ones.
- **Limits:** local workspaces only (no SSH), and only `.md` files directly inside `docs/ideas/` and `docs/ideas/done/`. An idea that an agent adds has no progress bar, as the panel first sees it when its file is saved.
- **`orca plugin inspect .`** fails while `node_modules/` exists, because it refuses symlinks. Dev loading skips that folder.

Authoring guide for your Orca version: `orca skills get orca-plugin-authoring`.

## License

[MIT](LICENSE). The Geist font (`src/panel/fonts/`) is under the SIL Open Font License, and the Lucide icons are under the ISC license.

# Developing Lo-Edea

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

The README's screenshots are in `design/screenshots/`. To take them again after the panel changes:

```sh
bun run shots list send-menu done
cp .orca/shots/scenes/{list,send-menu,done}-{light,dark}.png design/screenshots/
```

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

Authoring guide for your Orca version: `orca skills get orca-plugin-authoring`.

# Ideas show when they are being built and when they are ready to check

- Two new states in the panel: building (hammer, yellow border) and ready to check (check mark, accent border). A ready idea has a Done button that moves it to `docs/ideas/done/`.
- A full-width bar above the list has a colored chunk per state, as wide as its share of the ideas, with their number under it. States without ideas have no chunk; an idea still being saved counts as normal. A first version, a row of badges, was not what Tal meant.
- New agent tool `mark_idea` with `building`, `ready` and `normal`. The Send to agent prompt uses it, and tells the agent to call `finish_idea` only once the user says the idea is good. Before, the agent finished an idea by itself.
- States live in `~/Library/Caches/lo-edea/states/`, one small file per idea, because the agent's MCP server and the panel's worker are separate processes. The idea file is not touched. New file: `src/states.ts`.
- No new plugin capabilities, so nothing to approve again.
- An idea that is being built or ready is not renamed for having a long name, as its agent still uses that name.
- A new idea never inherits the state of an older one with its name.

Learned:

- Agent terminals outlive Orca, so "until Orca quits" cannot be tied to the agent. A state older than the worker's parent process, which is Orca, is ignored.
- An agent's MCP server ends with the agent, so its process id tells whether anyone is still building. That avoids asking for `agent:read`.
- Orca draws a `Box` border with the tone `success` so faintly that it looks like no color. Only the live screenshot showed it.
- Box backgrounds are only faint tints of a tone. The bar's solid color is a stack of 2-pixel boxes that are all border.
- Watching a folder that was just made reports the folder itself, which made the panel refresh for nothing.

Decided by Tal while refining the idea: this replaces the earlier plan to keep a `status:` in the idea file.

Checked: typecheck, all tests and `bun run check` pass. In the running Orca, a real MCP server marked ideas as building and ready, and the panel showed all three looks; when that server ended, its building mark was gone.

Not checked: quitting the real Orca (a test covers it with an old file), and a full Send to agent run.

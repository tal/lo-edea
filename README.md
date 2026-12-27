# Lo-Edea

An [Orca](https://github.com/stablyai/orca) sidebar panel for the ideas in a project's `docs/ideas/` folder, one Markdown file each.

- **Capture:** type an idea and press Enter. It gets a short name and emojis, and is committed to Git.
- **Build:** have Claude refine an idea or build it, in the current workspace or a new worktree.
- **Track:** see which ideas are being built, ready to check or done.
- **From agents:** agents that Orca launches can add, mark and finish ideas themselves, through an MCP server.

| Capture | Build | Track |
| --- | --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="design/screenshots/list-dark.png"><img src="design/screenshots/list-light.png" width="260" alt="The panel with a field for a new idea above a list of three ideas: a normal one, one being built and one ready to check"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="design/screenshots/send-menu-dark.png"><img src="design/screenshots/send-menu-light.png" width="260" alt="An expanded idea with the Send to agent menu open: one agent, or a small, medium or large group"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="design/screenshots/done-dark.png"><img src="design/screenshots/done-light.png" width="260" alt="The list with the Building and Done filters on, showing ideas finished in the last 7 days"></picture> |

## Install

You need:

- macOS 15 or later
- Orca 1.4.321 or later, with plugins turned on in Settings → Plugins
- Node 22.18 or later, or 23.6 or later
- `jq`
- Claude Code, to refine and build ideas

Clone the repository to where it will stay, then load it:

```sh
git clone https://github.com/tal/lo-edea.git
cd lo-edea
jq --arg node "$(command -v node)" --arg mcp "$PWD/src/mcp.ts" \
  '.contributes.mcpServers[0] |= (.command = $node | .args = [$mcp])' \
  orca-plugin.json > orca-plugin.json.new && mv orca-plugin.json.new orca-plugin.json
orca plugin dev load .
```

The last command prints the access the plugin wants and a fingerprint. To agree, run `orca plugin dev load . --approve <fingerprint>`.

- The `jq` step sets the full paths to your Node and to this folder, which agents need to reach the MCP server. Run it again if either moves.
- Do not use `orca plugin install tal/lo-edea`: it skips that step.
- To remove the plugin, run `orca plugin dev unload .`.

## More

- [How it behaves](docs/behavior.md): the panel, commits, agents, worktrees and limits
- [Developing](docs/development.md): commands and file layout

## License

[MIT](LICENSE). The Geist font (`src/panel/fonts/`) is under the SIL Open Font License, and the Lucide icons are under the ISC license.

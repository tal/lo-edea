# Public repository, MIT license and install steps

- The repository is public: https://github.com/tal/lo-edea
- `LICENSE` is MIT; `package.json` and `orca-plugin.json` say so too. The Geist font (OFL) and the Lucide icons (ISC) keep their own licenses.
- The README has an "Install" section. It covers the two full paths in `orca-plugin.json` (Node and `src/mcp.ts`), which fit only Tal's Mac: without changing them, agents do not get the three idea tools.
- The steps clone the repository and use `orca plugin dev load` rather than `orca plugin install tal/lo-edea`, because the paths have to be changed before Orca loads the plugin.

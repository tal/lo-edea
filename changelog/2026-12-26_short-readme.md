# Short README

- `README.md` now says only what Lo-Edea is and how to install it.
- Everything else moved, with its wording kept: commands and file layout to `docs/development.md`, the full panel description and "Good to know" to `docs/behavior.md`. The panel does not list these, as it reads only `docs/ideas/`.
- The README has three screenshots, light and dark, in `design/screenshots/`. They come from `bun run shots`, with its example ideas; `docs/development.md` says how to take them again.
- The install steps were missing two needs: plugins have to be turned on in Orca, and refining or building an idea needs Claude Code.
- The project instructions moved from `CLAUDE.md` to `AGENTS.md`, so that other agents read them too, and point at the new files. `CLAUDE.md` only imports `AGENTS.md`. It is not a symlink, because `orca plugin inspect` refuses those.

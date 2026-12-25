# Emojis on ideas

- Every idea gets 2-3 emojis. The panel shows them before the slug: `🌧️💧🎨 rain-drop-icon: An icon with a rain drop`.
- They are saved at the end of the `# ` heading. Tal chose that over frontmatter, the file name or a cache.
- The model that picks the slug gives them in the same answer. Existing ideas get them in the background when the panel lists them, unless they are being built or ready to check.
- No model, no emojis: the plain-code rule does not make any up.
- Refine is told to keep the emojis.
- New file: `src/emoji.ts`. `pickSlug` is now `pickName`, which gives a slug and emojis; `pickEmoji` is for ideas that keep their name.

Also changed: a heading is now only its own line. Before, text directly under it, without a blank line, was shown as part of the title.

Learned:

- The idea's text said suffix and its file name said prefix. Tal first picked a place between the slug and the title, then moved them to the front after seeing it. In the file they stay at the end of the heading.
- `orca plugin shot --scenario` needs Orca's window hidden or minimized; a shot of the live panel does not.
- The live plugin reloaded on save and gave three ideas in this project their emojis before the work was finished, as expected.

Checked: typecheck, 95 tests and `bun run check` pass. Real Haiku on temporary copies of two ideas added emojis and changed nothing else in the files; two new ideas got a name and emojis in one answer.

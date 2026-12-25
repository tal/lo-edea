# The panel in its own HTML

The Ideas panel is now a page with its own HTML, CSS and DOM code (`src/panel/`) instead of Orca's components (`src/panel.tsx`, removed). The worker and the messages in `src/protocol.ts` are unchanged.

## New or different

| | Before | Now |
| --- | --- | --- |
| Look | Stacked borders as a bar, plain icons, the time beside the row | A solid bar, icons in the color of their state, the time inside the row, titles over two lines |
| Bar | Counted active ideas, with the numbers under it | Also has a green chunk for all done ideas, of any age, and the numbers are in the bar (Tal asked for both after trying the panel) |
| Right click | Nothing | A menu with the idea's actions, without expanding it |
| Double click | Expanded and shrank it | Opens the file and leaves the idea expanded |
| Click on an expanded idea that is being built | Went to its agent at once | Waits 0.3 s for a second click; Enter goes at once |
| Half-typed idea | Survived a reload | Also survives closing the panel |
| Saved filters | In Orca's panel state | In the page's `localStorage`; they start over once |
| Delete question | Focus stayed where it was | Focus goes to Cancel, and back afterwards |

- `bun run shots` takes a picture of 19 states in light, dark and narrow in a hidden Chrome.
- `happy-dom` is a new development dependency, for the tests. Nothing from npm runs in the panel.
- The font Geist and the Lucide icons are part of the plugin now, because Orca does not hand them to an HTML panel.

## Learned

- **Orca asks for approval again** when the panel's `entry` or `ui` changes, although the access stays the same. The plan said that it would not; that was a wrong reading of Orca's code. The panel is off until it is approved.
- `orca plugin check` skips HTML panels, `orca plugin shot --act` refuses them, and the test kit cannot mount them.
- Orca's test runner takes about 16 s to load `happy-dom` on a busy Mac, whichever way it is imported.
- Going to an agent's pane still does not work, and the cause is still unknown. The behavior is carried over as it was.

## Bugs found while building

- The tests hung: one waited for requests that never end. Waiting now gives up after 5 s and says so.
- In a narrow sidebar the small buttons touched Edit, and at normal width the delete question put Cancel and Delete on different lines. Both wrap as a group now.
- The picture of the menu came out without the menu, because the script resized the page and that closes it.

## Checked

- `bun run typecheck && bun run test && bun run check` passes, 139 tests. With the load average above 500, one or both tests in `src/history.test.ts` where several processes write to one file failed with `EAGAIN`; they passed alone and in the last full run.
- Mouse and keyboard were tried in Chrome with real input. In Orca itself, only that the panel draws the real ideas at 320 and 220 px: pressing things there, and the filters surviving a restart of Orca, are for Tal to check.

---
history:
  - { at: 2026-12-25T10:52:05-05:00, event: captured, via: "Lo-Edea" }
  - { at: 2026-12-25T10:52:05-05:00, event: emojis, emojis: "🔨🌐" }
  - { at: 2026-12-25T12:09:41-05:00, event: building, note: "Planning the rewrite of the panel in HTML, CSS and DOM code: comparing what Orca's components give today with what an HTML panel can do." }
  - { at: 2026-12-25T12:18:43-05:00, event: building, note: "Agreed plan: panel in own HTML/CSS/DOM code, same layout tidied up (solid bar, colored icons, time inside the row, titles over two lines), plus a right-click menu and double-click to edit. Tests in a simulated DOM, pictures in a real browser." }
  - { at: 2026-12-25T13:20:21-05:00, event: ready, note: "Panel rebuilt as an HTML page, tidied up, with a right-click menu and double-click to edit. 139 tests pass and it draws in Orca. For you to try there: the menu, double click, and whether filters survive a restart of Orca." }
  - { at: 2026-12-25T13:26:04-05:00, event: building, note: "Tal asked for the bar to count everything, done ideas too. Adding a green chunk for done." }
  - { at: 2026-12-25T13:27:24-05:00, event: ready, note: "The bar now has a green chunk for all done ideas, of any age, and the numbers are inside it. 140 tests pass and it draws in Orca. Still to try there: the menu, double click, and whether filters survive a restart of Orca." }
  - { at: 2026-12-25T16:18:59-05:00, event: done }
---
# rebuild with html 🔨🌐

The Ideas panel gets its own HTML, CSS and DOM code instead of Orca's ready-made components (`src/panel.tsx`), and keeps everything it does today.

## Agreed with Tal

- Same layout, tidied up: a real solid bar in place of the stacked borders, icons in the color of their state, the time of a done idea inside its row, and long titles over two lines.
- A right-click menu on an idea with Edit, Refine, Send to agent, Archive and Delete. The buttons stay too.
- Double-clicking an idea opens its file. This also builds `double-click-edit-idea.md`. A single press still expands an idea.
- Asked after trying it: the bar counts everything, so done ideas get a green chunk. That is all of them, whatever the filters and the days field say. The numbers are in the bar, not under it.

## Details picked by the builder

Not asked, so open to change:

- Delete in the menu asks first, in the idea itself, like the Delete button. A ready idea has Done in the menu as well, and a done idea only Edit.
- Double-clicking does nothing while the idea is getting a name, when Edit is off too.
- Clicking an expanded idea that is being built goes to its agent about a third of a second later than before, to leave time for a second click. Enter and Space go at once.
- A half-typed idea now also survives closing the panel, not only a reload.

## Found on the way

- Orca asks Tal to approve the plugin again because the panel moved to another file. The access is the same as before. Orca's own storage for plugins would need more (`storage:own`), so the filters go in the page's `localStorage`, which Orca keeps per plugin. The filters saved by the old panel cannot be read from there and start over once.
- Orca gives an HTML page its theme colors but no green or yellow, not its icons, and not its own font Geist. The panel brings those along.
- `orca plugin check` does not draw HTML panels, `orca plugin shot` can take a picture of one but not press or type in it, and the test kit cannot mount one. So the tests use a simulated DOM (`happy-dom`, for development only) and the pictures of the states come from Chrome.
- Going to an agent's pane is carried over as it was, see `open-agent-pane.md`.

## Done when

- [x] `src/panel.tsx` is gone and the manifest names the HTML page.
- [x] Everything the old panel's tests covered is covered by tests of the new one.
- [x] Tests show idea text with HTML in it being drawn as plain text.
- [x] Tests show the menu by mouse and keyboard, and a double click opening the file without also collapsing or going to the agent.
- [x] Pictures of the main states look right in light, dark and a narrow sidebar, and the panel works in Orca itself.
- [x] `bun run typecheck && bun run test && bun run check` passes.

_Captured December 25, 2026 at 10:52 AM via Lo-Edea._

# The panel no longer flashes when it changes

Tal: "the panel flashes whenver it changes. have it not".

## Cause

Orca replaces the panel's whole page whenever a file in a plugin folder in dev mode changes. This project's own ideas are in that folder, so each change to one did that. Filmed in the real Orca: the list was updated in place, then the panel was empty for 0.6 to 0.8 s, then said "Looking for ideas" for about 0.4 s, then showed the same list again.

## Changed

| | Before | Now |
| --- | --- | --- |
| Page loaded again | Empty, "Looking for ideas", the list | Empty for about 0.3 s, then the list as it was, with the expanded idea, scroll position, half-typed text and cursor |
| Files of the page | Each found after the one that needs it, the font last, so text came in late | All asked for at once (`index.html`) |
| An idea gets another name | Shrank and lost the focus | Stays expanded and keeps the focus |
| Something is done with an idea | The buttons of every idea went off, and the pressed one lost the focus | Only that idea's buttons, and the focus stays |
| An idea moves in the list | Lost the focus for a moment, and getting it back could scroll | Moves with `moveBefore`, without either |
| A terminal opens or gets another title | Took an error message off the screen | Only another workspace does |

- The remembered list shows only once Orca says that its workspace has the focus. An error or an empty list replaces it.
- The worker's `remote` answer now has the `workspaceId`, for the same check.

## Not possible from inside the page

- The empty 0.3 s, the closed right-click menu and the lost keyboard when Orca replaces the page. Orca skips only `.git`, `.orca` and `node_modules`. Moving the plugin to its own subfolder would keep `docs/` out of it, but Tal is fine with the short blink, as only this project has it.

## Learned

- In a test, `assert.equal` on two different elements hangs for minutes while it describes them. Compare with `===` instead.

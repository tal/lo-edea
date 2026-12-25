# make a filter for the idea list, include "done for n-days" 🔍📋⏳

A filter above the idea list picks which ideas it shows, including ideas finished within the last n days. Today the panel shows every active idea and never a done one.

## Agreed with Tal

- One choice at a time: **All active**, **Normal**, **Building**, **Ready** or **Done**.
- **All active** is today's list: everything directly in `docs/ideas/`.
- **Done** shows the ideas in `docs/ideas/done/` that were finished within the last n days, not older ones.
- I type n as any whole number of days. The field shows only while the filter is on Done.
- It starts on All active. After that each workspace keeps its last choice, n included, also after Orca restarts.
- No text search, and no choice that mixes active and done ideas.

## Details picked by the builder

Not asked, so open to change:

- n starts at 7 and must be at least 1. While the field is empty or holds something else it is marked as wrong, and the list keeps using the last good number.
- "Within n days" means at most n × 24 hours ago.
- Done ideas are sorted by when they were finished, newest first, and say how long ago that was. Pressing one offers only Edit, as the other buttons are for active ideas.
- The number beside "Ideas" counts what the filter shows. The colored bar keeps counting all active ideas, so it still tells what a filter hides.
- Adding an idea while the filter would hide it switches the filter to All active.
- A filter that matches nothing says so, instead of "No ideas yet".
- Done ideas are never renamed and never given emojis: listing them does not change their files.

## When an idea was done

1. From the done entry in the history that `idea-history-front-matter.md` adds, whatever its final format is.
2. Without a usable entry, from the time the file system last recorded a change to the file (`ctime`), which moving it to `done/` sets. The modified time does not work: the move keeps it. The two files in `done/` now have no history and get their time this way.

The second way is a guess: editing a done file, or cloning the project, makes it look finished at that moment.

## Found in the code

- `readIdeas` in `src/ideas.ts` reads only files directly in `docs/ideas/`, so the worker has to send done ideas as something new.
- `ideas.open` in `src/worker.ts` only opens files directly in `docs/ideas/`.
- Orca has `Select` and `Input` for panels, but no number field, so the panel checks the number itself.
- An atom with `persist` keeps the choice without a new permission.

## Done when

- [ ] Tests show each of the five choices listing exactly the right ideas.
- [ ] A test with n = 7 lists an idea done 6 days ago and not one done 8 days ago, and changing n to 9 lists both.
- [ ] A test on real temporary files takes the time from the history entry when there is one, and from `ctime` when there is not.
- [ ] A test shows that an empty, zero, negative or non-number n is marked as wrong and leaves the list alone.
- [ ] A test shows two workspaces each keeping their own choice when the panel is opened again.
- [ ] A test shows that listing done ideas leaves their files untouched.
- [ ] `bun run check` draws the panel with the Done filter on, and Tal gets a screenshot of it.
- [ ] `bun run typecheck && bun run test && bun run check` passes.

_Captured December 25, 2026 at 10:00 AM via Lo-Edea (agent)._

---
history:
  - { at: 2026-12-25T09:44:00-05:00, event: captured, via: "Lo-Edea (agent)" }
  - { at: 2026-12-25T10:06:20-05:00, event: ready, note: "Each event is logged in front matter; typecheck, 111 tests and check pass" }
  - { at: 2026-12-25T10:53:12-05:00, event: done }
---
# keep an idea's history in front matter 📜🗂️

Every idea file keeps a list of what happened to it, in front matter at the very top. I want to look back at when an idea was captured, built and finished, give agents the context of what was already tried, and compute stats later, such as how long ideas take from captured to done.

## What it looks like

One line per event under `history:`, valid YAML, with an exact time:

```yaml
---
history:
  - { at: 2026-12-25T09:44:00-05:00, event: captured, via: Lo-Edea (agent) }
  - { at: 2026-12-25T10:02:11-05:00, event: send }
  - { at: 2026-12-25T10:02:40-05:00, event: building, note: "Planning it with Tal" }
  - { at: 2026-12-25T10:20:31-05:00, event: building, note: "Plan: add src/history.ts and log each event" }
  - { at: 2026-12-25T11:02:10-05:00, event: ready, note: "All events logged, tests pass" }
---
```

## What gets an entry

| When | Entry says |
| --- | --- |
| The idea is captured | How it was added: from the panel or by an agent |
| Emojis are picked | The emojis. They also stay in the heading, as today |
| I press Refine or Send to agent | Which of the two |
| An agent marks it `building`, `ready` or `normal` | The state and the agent's note |
| Its agent ends while the idea is `building` | `stopped`, so the next agent knows the work may be half done. If the agent was killed outright, the entry comes when the panel notices, so its time can be late |
| It is renamed for its long file name | The old name |
| It is archived or done | Which of the two |

- `building` means an agent is working on the idea, whatever the work is: planning, refining, building, or fixing something I found. This overrules `ready-state-check.md`, where planning and fixing look normal.
- `mark_idea` gets a required short note, and refuses a mark without one:

| State | Note says |
| --- | --- |
| `building` | What the agent is about to do. Once I agree to a plan, it marks the idea again with the plan as the note. For a fix, what I found wrong |
| `ready` | What was built and checked |
| `normal` | After refining, what was decided. Otherwise why the agent stopped |

## State changes in the file

This overrules one line in `ready-state-check.md`: "The state is never written to the idea file". State changes are now written, but only as past events. The panel still takes the current state from the cache in `~/Library/Caches/lo-edea/states/`, so every idea is still normal after Orca restarts, whatever its history says.

## Where I see it

Only in the file: I press Edit and it is at the top. The panel shows no history and looks the same as today.

## Ideas that exist already

- An active idea without history gets it the next time something happens to it. If it has a `_Captured …_` line, its first entry is `captured`, with the time from that line.
- Files already in `done/` and `archive/` stay as they are.

## Found in the code

- `src/ideas.ts` already skips front matter when it reads the title, the emojis and the summary.
- `writeEmoji` in `src/ideas.ts` changes a file in place, refuses text that is not UTF-8, and keeps the modified time, which the panel sorts by. I had no preference on whether an entry moves an idea to the top, only for what is easiest. Keeping the time is what the code already does.
- `src/mcp.ts` (marks, `finish_idea`, `add_idea`) and `src/worker.ts` (everything else) are separate processes that can write to the same file.
- The Refine agent rewrites the whole file, and `refinePrompt` in `src/worker.ts` does not tell it to keep front matter yet.
- `planPrompt` and `refinePrompt` in `src/worker.ts` and the description of `mark_idea` in `src/mcp.ts` have to ask for the note, and to say that a fix counts as `building`. The description also says "The idea file itself does not change".
- The time in a `_Captured …_` line has no seconds and no time zone.
- The history makes the file change in Git each time something happens.

## Left to the builder

- The names of the events and of the fields besides `at`, `event` and `note`.
- What to do with front matter that has other keys, or a `history:` that was edited by hand into something else.
- What happens when the file changes but the entry cannot be written, or the other way around.

## Done when

- [ ] For each event in the table, a test checks the entry in a real temporary file, and that nothing else in that file changed.
- [ ] A test shows `mark_idea` refusing a mark without a note.
- [ ] The prompts tell the agent to mark the idea `building` for any work, fixes included, and to note the agreed plan and what refining decided.
- [ ] A test shows an existing idea getting a `captured` entry from its `_Captured …_` line at its next event, and files in `done/` and `archive/` staying untouched.
- [ ] A test shows an idea whose history ends in `ready` being normal in the panel when the cache says nothing.
- [ ] A run on a temporary project takes one idea through added, emojis, building, ready and finished, and I get to see the resulting file.
- [ ] A YAML parser reads that front matter, and the time from captured to done is computed from it.
- [ ] The Refine prompt tells the agent to keep the front matter.
- [ ] `bun run typecheck && bun run test && bun run check` passes.

_Captured December 25, 2026 at 9:44 AM via Lo-Edea (agent)._

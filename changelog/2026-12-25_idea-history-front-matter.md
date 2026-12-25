# Ideas keep their history in front matter

- Each idea file now lists what happened to it under `history:` in its front matter, one line per event with the exact time: captured, emojis, refine, send, building, ready, normal, stopped, renamed, archived, done.
- `mark_idea` needs a note of at most 300 characters, which goes into the history: what the agent is about to do or the agreed plan, what it built and checked, or what refining decided.
- `building` now means an agent does any work on the idea, fixes included. Before, a fix showed as normal.
- The panel looks the same. Tal reads the history in the file, through Edit.
- Older ideas get history at their next event, starting with a `captured` entry from their `_Captured …_` line. Files already in `done/` and `archive/` stay as they are.
- The prompts for Refine and Send to agent say what to note, and to leave the front matter alone.
- If an entry cannot be written, the action still goes through and the log or the agent's answer says why.
- New files: `src/history.ts`, and `src/test-history.ts` for the tests. New dev-only package: `yaml`, so the tests read the history with a real parser. No new plugin capabilities.

Decided by Tal: this overrules "The state is never written to the idea file" in `docs/ideas/ready-state-check.md`. The current state still comes only from the cache, so it still ends when Orca quits. Emojis stay in the heading and also get an entry.

Learned:

- An entry at the top moves everything below it, so a file read halfway through a write is badly cut off. A test caught the panel's own reading code doing that. Edits and the plugin's reads now lock the file (`O_EXLOCK` and `O_SHLOCK`, macOS only). Without the locks the new tests fail. Orca's editor and agents do not use the lock, so they could still catch that moment.
- A lock that waits inside `open` can block all of Node's file threads, so the code tries again every 3 ms instead.
- Orca lets only `*.test.ts` files import npm packages, not files they share, so `src/test-history.ts` loads `yaml` with `createRequire`.
- A test about renaming many ideas at once counted a hidden file that exists for a moment during a rename. It now waits until the renames are done.

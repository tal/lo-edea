# Filters for the idea list

- Four buttons above the list, Normal, Building, Ready and Done, each show or hide one kind of idea. Any mix works. At first all but Done are on, which is the same list as before.
- Done shows ideas finished in the last n days, last finished first, with how long ago that was. You type n; it starts at 7. Until now the panel never showed done ideas.
- Each workspace keeps its own choice, also after Orca restarts.
- The worker now sends the ideas in `docs/ideas/done/` too, and `ideas.open` can open them. No new plugin capabilities.
- When an idea was done comes from the `done` entry in its history. Older files have none, so for those it is the time the file system last recorded a change (`ctime`).

Decided by Tal: "done for n-days" means finished within the last n days, not at least n days ago. n is typed, not picked from a list. No text search. The first version was a menu with one choice at a time; after trying it, Tal wanted separate filters that can be on together.

Learned:

- `finish_idea` keeps a file's modified time, so that says nothing about when an idea was done.
- Orca can keep a value per workspace by itself (`persist: 'workspace'`), but its docs do not say what happens when the focus moves while the panel stays open. The filters are kept in one value for the whole plugin instead, by workspace id.
- The history test "entries written at once by several processes all survive" can fail with `EAGAIN` when the Mac is very busy, because an edit waits at most 2 s for the file's lock.

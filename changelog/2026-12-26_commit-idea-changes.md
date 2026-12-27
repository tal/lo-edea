# Commit idea changes right away

- Adding, archiving or deleting an idea makes a Git commit at once, from the panel and from the agents' `add_idea` tool. So do the background renames and emojis.
- Done and `finish_idea`, state marks and hand edits are not committed on their own (Tal's choice). For an active idea they go along with its next commit.
- Each commit holds only the idea's own files, on the branch the main checkout has out. Other staged changes stay staged. Nothing is pushed, and Git hooks do not run.
- Without a branch, in the middle of a merge or rebase, or when Git fails, the change to the idea stands. The log or the agent's answer says why it is not committed, and nothing retries it later.
- `add_idea` tells agents that it commits the file.

How: new `src/commits.ts`, called from `src/ideas.ts`, so the worker and the MCP server share it.

Found on the way: when two commits are made at once, Git can also refuse the second with `cannot lock ref 'HEAD'`, not only with `index.lock': File exists`. Both are now tried again for up to 5 seconds.

# Dynamic runs /dynamic-workflow

- Dynamic small, medium and large now start their agent with Tal's own `/dynamic-workflow` command, for both Send to agent and New worktree. The planning, the marks and the limits of 5, 10 and 50 agents are as before. Std and Refine have not changed.
- The full instructions are now in a file in `~/Library/Caches/lo-edea/briefs/` (`src/briefs.ts`), and the prompt is short and tells Claude to read that first.
- Without the command in `~/.claude`, the old prompt goes out, with everything in it.

Learned, by starting agents through Orca with Claude Code 2.1.358:

- The command has `disable-model-invocation`, so an agent cannot run it. The prompt has to start with it.
- Just putting the command in front of the old prompt passed the tests but did not work. Orca pastes the prompt, and Claude Code wraps a long paste in `<pasted_content>` and runs no command in it. 600 characters worked, 1,100 did not.
- An unknown command makes an agent in a terminal say "Unknown command" and do nothing. With `claude -p` the same prompt goes through as text, so that is no way to test it.

Not tried: New worktree in Orca itself, as that makes a branch. Its prompt is built the same way, but Orca may deliver it differently.

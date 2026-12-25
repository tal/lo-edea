// The real models behind src/naming.ts, run through command-line agents the user already has and is signed in to.
import type { NamingModel } from './naming.ts'
import { runProgram } from './programs.ts'

/**
 * Best first. Together they stay well under the 30 s that a panel request may take.
 * The prompt comes last and never starts with "-". Neither model gets tools, so an idea cannot make one act.
 */
export const MODELS: readonly NamingModel[] = [
  {
    name: 'Haiku',
    timeLimitMs: 7_000,
    ask: (prompt, signal) =>
      runProgram(
        'claude',
        ['-p', '--model', 'haiku', '--tools', '', '--no-session-persistence', '--safe-mode', '--strict-mcp-config', prompt],
        signal
      )
  },
  {
    name: 'Luna',
    timeLimitMs: 13_000,
    ask: (prompt, signal) =>
      runProgram(
        'codex',
        [
          'exec',
          ...['-m', 'gpt-6-luna', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check', '-s', 'read-only'],
          ...['shell_tool', 'apps', 'plugins', 'hooks'].flatMap((feature) => ['--disable', feature]),
          ...['-c', 'web_search="disabled"'],
          prompt
        ],
        signal
      )
  }
]

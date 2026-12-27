// Commits a change to an idea right after it was made: only the idea's own files, on the branch the checkout has out.
// Never pushes.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { Log } from './history.ts'
import { childEnvironment, programFolders } from './programs.ts'

/** Enough to sign a commit. The panel or the agent waits meanwhile. */
const GIT_LIMIT_MS = 10_000
/** How long to wait for another Git command in the same checkout. */
const LOCK_LIMIT_MS = 5_000
/** What Git keeps in its folder while one of these is half done, and a commit in between could end up in it. */
const HALF_DONE = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer', 'rebase-merge', 'rebase-apply']

type Git = (...args: string[]) => Promise<string>

async function gitIn(folder: string): Promise<Git> {
  const inherited = Object.entries(childEnvironment(await programFolders()))
  const env = {
    // An agent started from a Git hook has these, and they name another repository or index.
    ...Object.fromEntries(inherited.filter(([name]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|PREFIX)$/.test(name))),
    // Its messages are read below.
    LC_ALL: 'C',
    // Looking must not lock out the user's own commands.
    GIT_OPTIONAL_LOCKS: '0'
  }
  // No hooks: a slow or failing one must not hold up an idea. File names are taken as they are, not as patterns.
  const always = ['-C', folder, '--literal-pathspecs', '-c', 'core.hooksPath=/dev/null']
  return async (...args) => {
    for (const deadline = Date.now() + LOCK_LIMIT_MS; ; await sleep(50)) {
      try {
        // It ends Git with SIGTERM, which lets Git remove its lock.
        return (await promisify(execFile)('git', [...always, ...args], { env, timeout: GIT_LIMIT_MS })).stdout
      } catch (error) {
        const { stderr = '', killed } = error as { stderr?: string; killed?: boolean }
        // The second is what a commit says when another one was made while it was at it.
        if (/\.lock': File exists|cannot lock ref 'HEAD'/.test(stderr) && Date.now() < deadline) continue
        if (killed) throw new Error(`git ${args[0]} took too long`)
        throw stderr.trim() ? new Error(stderr.trim()) : error
      }
    }
  }
}

/** Null when Git does not know the folder. `prefix` is where the folder is inside `root`. */
async function findRepository(folder: string): Promise<{ root: string; gitFolder: string; prefix: string } | null> {
  const git = await gitIn(folder)
  try {
    const answer = await git('rev-parse', '--show-toplevel', '--absolute-git-dir', '--show-prefix')
    const [root = '', gitFolder = '', prefix = ''] = answer.split('\n')
    return { root, gitFolder, prefix }
  } catch (error) {
    if (/not a git repository/.test(String(error))) return null
    throw error
  }
}

async function commit(checkout: string, files: string[], message: string): Promise<void> {
  const repository = await findRepository(checkout)
  if (!repository) return
  const { root, gitFolder, prefix } = repository
  const git = await gitIn(root)
  const paths = files.map((file) => `${prefix}${file}`)

  // Leaves out what Git ignores, and an old name that it never knew. The second letter is about the file itself, the
  // first about what is staged.
  const status = await git('status', '--porcelain', '-z', '--untracked-files=all', '--no-renames', '--', ...paths)
  const changed = status.split('\0').filter(Boolean)
  if (changed.length === 0) return
  if (HALF_DONE.some((name) => existsSync(join(gitFolder, name)))) {
    throw new Error('Git is in the middle of a merge, a rebase or the like')
  }
  await git('symbolic-ref', '--quiet', 'HEAD').catch(() => {
    throw new Error('no branch is checked out')
  })

  const unstaged = changed.filter((line) => line[1] !== ' ').map((line) => line.slice(3))
  if (unstaged.length > 0) await git('add', '--all', '--', ...unstaged)
  // Asked again, because a file that was only ever staged and is gone now leaves nothing to commit.
  const staged = await git('diff', '--cached', '--name-only', '-z', '--no-renames', '--', ...paths)
  const toCommit = staged.split('\0').filter(Boolean)
  // `--only`: whatever else the user has staged stays staged.
  if (toCommit.length > 0) await git('commit', '--quiet', '--only', '--message', message, '--', ...toCommit)
}

/**
 * Commits what changed in `files`, which are relative to the checkout and can be gone. Does nothing without Git, or when
 * Git ignores them. Never fails: the change to the idea stands, and `log` hears why it is not committed.
 */
export async function commitIdea(checkout: string, files: string[], message: string, log: Log): Promise<void> {
  try {
    await commit(checkout, files, message)
  } catch (error) {
    log(`not committed ("${message}"): ${error instanceof Error ? error.message : String(error)}`)
  }
}

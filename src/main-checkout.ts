// Finds a project's main checkout. All its linked worktrees share the ideas there, instead of each showing the copies
// that its own branch happens to have.
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

const isAbsent = (error: unknown): boolean =>
  ['ENOENT', 'ENOTDIR', 'EISDIR'].includes((error as NodeJS.ErrnoException)?.code ?? '')

/** Null when there is no such file. */
async function readIfThere(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (isAbsent(error)) return null
    throw error
  }
}

/** A bare repository can be in a folder named `.git` too, and then the folder around it holds no checkout. */
async function kindOf(gitFolder: string): Promise<'bare' | 'normal'> {
  // Git moves the setting to the second file when worktrees have settings of their own.
  const settings = await Promise.all(['config', 'config.worktree'].map((name) => readIfThere(join(gitFolder, name))))
  return settings.some((text) => /^\s*bare\s*=\s*true\b/im.test(text ?? '')) ? 'bare' : 'normal'
}

/**
 * The main checkout of the project that `checkout` is a linked worktree of. Anything else is its own: a main checkout,
 * a submodule, a folder without Git, and a worktree of a bare repository, which has no main checkout.
 */
export async function mainCheckout(checkout: string): Promise<string> {
  // In a linked worktree `.git` is a file that names the worktree's own folder inside the main `.git`.
  const pointer = /^gitdir: (.+)/.exec((await readIfThere(join(checkout, '.git'))) ?? '')?.[1]
  if (!pointer) return checkout
  // It can be relative, which counts from the real path.
  const own = resolve(await realpath(checkout), pointer.trim())
  // A submodule has a pointer as well, but not this file.
  const common = await readIfThere(join(own, 'commondir'))
  if (!common) return checkout
  const gitFolder = resolve(own, common.trim())
  if (basename(gitFolder) !== '.git' || (await kindOf(gitFolder)) === 'bare') return checkout
  return dirname(gitFolder)
}

/**
 * Whether a new worktree of the project would find its way back to the ideas in `checkout`, which `mainCheckout` gave.
 * Not without a `.git` folder there: then it is a plain folder, a submodule or a worktree of a bare repository.
 */
export async function newWorktreesShareIdeas(checkout: string): Promise<'yes' | 'no'> {
  const gitFolder = join(checkout, '.git')
  const found = await stat(gitFolder).catch((error: unknown) => {
    if (isAbsent(error)) return null
    throw error
  })
  return found?.isDirectory() && (await kindOf(gitFolder)) === 'normal' ? 'yes' : 'no'
}

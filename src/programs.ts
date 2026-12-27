// Finds and runs command-line programs: the agents that name ideas, and Orca's own `orca`.
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, readdir, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'

/**
 * When set, programs are looked for in these folders only (separated like PATH), and nowhere if it is empty.
 * It keeps tests off the real ones, including in src/mcp.ts, which runs as its own process.
 */
export const PROGRAMS_VARIABLE = 'LO_EDEA_PROGRAMS'

const MAX_OUTPUT = 10_000
/** Where `orca` is inside `Orca.app/Contents/`. */
const ORCA_BIN = 'Resources/bin'

/** Orca may start the plugin without the shell's PATH, so this adds the places installers use. */
export async function programFolders(): Promise<string[]> {
  const only = process.env[PROGRAMS_VARIABLE]
  if (only !== undefined) return only.split(delimiter).filter(isAbsolute)
  const home = homedir()
  const nvm = join(home, '.nvm/versions/node')
  const nodeVersions = await readdir(nvm).catch(() => [])
  // The worker runs on a program inside Orca.app, whose own `orca` knows the terminals this Orca opened.
  const app = /^.+?\.app\/Contents\//.exec(process.execPath)?.[0]
  return [
    ...(app ? [join(app, ORCA_BIN)] : []),
    // A relative entry would be looked up in the user's project.
    ...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute),
    ...['.local/bin', '.claude/local', '.bun/bin'].map((folder) => join(home, folder)),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...['.volta/bin', '.npm-global/bin', '.asdf/shims', '.local/share/mise/shims', 'Library/pnpm'].map((folder) =>
      join(home, folder)
    ),
    ...nodeVersions
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .map((version) => join(nvm, version, 'bin')),
    ...['/', home].map((folder) => join(folder, 'Applications/Orca.app/Contents', ORCA_BIN))
  ]
}

async function findProgram(name: string, folders: string[]): Promise<string> {
  for (const folder of folders) {
    const path = join(folder, name)
    try {
      await access(path, constants.X_OK)
      if ((await stat(path)).isFile()) return path
    } catch {
      // Not here.
    }
  }
  throw new Error(`${name} was not found`)
}

/**
 * Without what ties a process to the agent or Orca tab that started it: add_idea runs inside one, and its
 * helper must not report to that tab or pass for that session. Sign-in settings stay, and so does the folder
 * that tells `orca` which running Orca to talk to.
 */
export function childEnvironment(folders: string[]): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(
    ([name]) => !/^(ORCA_(?!USER_DATA_PATH$)|CLAUDECODE$|CLAUDE_CODE_(ENTRYPOINT|SESSION|CHILD|MESSAGING|PLUGIN_DIRS))/.test(name)
  )
  // Programs installed with npm are Node scripts that look for `node` on the PATH.
  const path = [...folders, dirname(process.execPath), '/usr/bin', '/bin', '/usr/sbin', '/sbin']
  return { ...Object.fromEntries(kept), PATH: [...new Set(path)].join(delimiter) }
}

/** Runs a program to its end and returns what it printed; `signal` kills it and everything it started. */
export async function runProgram(name: string, args: string[], signal: AbortSignal): Promise<string> {
  const folders = await programFolders()
  const program = await findProgram(name, folders)
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      // Not the project: its instructions and settings have no say in a name.
      cwd: tmpdir(),
      env: childEnvironment(folders),
      stdio: ['ignore', 'pipe', 'ignore'],
      // Its own process group, because `codex` is a script whose real work happens in a child.
      detached: true
    })
    const stop = (reason: string): void => {
      reject(new Error(reason))
      child.stdout.destroy()
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL')
      } catch {
        // Already gone.
      }
    }
    const onAbort = (): void => stop(`${name} was stopped`)
    signal.addEventListener('abort', onAbort, { once: true })
    let output = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk
      if (output.length > MAX_OUTPUT) stop(`${name} printed too much`)
    })
    child.on('error', reject)
    child.on('close', (code, killedBy) => {
      signal.removeEventListener('abort', onAbort)
      if (code === 0) resolve(output)
      else reject(new Error(`${name} ended with ${killedBy ?? `code ${code}`}`))
    })
  })
}

// Which ideas are being built or ready to check. The worker marks an idea when it starts an agent on it, agents report
// the rest through src/mcp.ts, a process of its own, and the worker shows it. So it lives in small files that both can
// reach: outside the project, one per idea. The history in the idea's own file tells what happened, not what is.
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, realpathSync, watch } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { slugKey } from './naming.ts'
import type { BuildPlace, IdeaState } from './protocol.ts'

/** Names another folder to keep the states in. The tests use it to stay away from the real one. */
export const STATES_VARIABLE = 'LO_EDEA_STATES'

const DEBOUNCE_MS = 50
/**
 * How long an agent has to start before its idea is normal again. It takes a few seconds, but in a new worktree it can
 * have to wait for the project's setup script, such as an install. Normal too early would invite a second worktree.
 */
const START_LIMITS_MS: Record<BuildPlace, number> = { here: 60_000, 'new-worktree': 10 * 60_000 }

/** An idea without one of these is normal. */
type Mark = { file: string; state: Exclude<IdeaState, 'normal'> } & (
  | /** The agent's MCP server, which ends when the agent does, and its terminal if Orca gave it one. */ {
      pid: number
      terminalId?: string
    }
  | /** Orca's id for the terminal of an agent that was just started, until its MCP server puts in its `pid`. */ {
      terminalId: string
      /** Without one it is `here`. */
      where?: BuildPlace
    }
)

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 32)

/** One folder per checkout. The real path, because an agent and Orca can know a checkout by different ones. */
function folderOf(checkout: string): string {
  const root = process.env[STATES_VARIABLE] || join(homedir(), 'Library/Caches/lo-edea/states')
  return join(root, hash(realpathSync(checkout)))
}

const pathOf = (checkout: string, file: string): string => join(folderOf(checkout), `${hash(slugKey(file))}.json`)

/** For an agent's MCP server; `terminalId` is the terminal the agent runs in. */
export async function setState(checkout: string, file: string, state: IdeaState, terminalId?: string): Promise<void> {
  if (state === 'normal') return rm(pathOf(checkout, file), { force: true })
  await writeMark(checkout, { file, state, pid: process.pid, terminalId })
}

/** For the worker, right after it started an agent on an idea: planning and interviews count as building too. */
export const startBuilding = (checkout: string, file: string, terminalId: string, where?: BuildPlace): Promise<void> =>
  writeMark(checkout, { file, state: 'building', terminalId, where })

async function writeMark(checkout: string, mark: Mark): Promise<void> {
  const path = pathOf(checkout, mark.file)
  await mkdir(folderOf(checkout), { recursive: true })
  // Renamed into place, so nobody reads half a file.
  const draft = `${path}.${randomUUID()}`
  await writeFile(draft, JSON.stringify(mark))
  await rename(draft, path)
}

async function readMark(path: string): Promise<(Mark & { path: string; at: number }) | null> {
  try {
    const [content, { mtimeMs }] = await Promise.all([readFile(path, 'utf8'), stat(path)])
    return { ...(JSON.parse(content) as Mark), path, at: mtimeMs }
  } catch {
    // Taken away between listing and reading, or damaged. Either way the idea is normal.
    return null
  }
}

async function readMarks(checkout: string) {
  let folder: string
  let names: string[]
  try {
    folder = folderOf(checkout)
    names = await readdir(folder)
  } catch {
    // Nothing was reported yet, or the checkout is gone.
    return []
  }
  const marks = await Promise.all(names.filter((name) => name.endsWith('.json')).map((name) => readMark(join(folder, name))))
  return marks.filter((mark) => mark !== null)
}

/** For an agent's MCP server: takes over what the worker marked for the terminal the agent runs in. */
export async function claimStarted(checkout: string, terminalId: string | undefined): Promise<void> {
  if (!terminalId) return
  const marks = await readMarks(checkout)
  const mine = marks.filter((mark) => !('pid' in mark) && mark.terminalId === terminalId)
  await Promise.all(mine.map(({ file, state }) => setState(checkout, file, state, terminalId)))
}

function processOf(pid: number): 'running' | 'gone' {
  try {
    process.kill(pid, 0)
    return 'running'
  } catch {
    return 'gone'
  }
}

/** Leaves out what was reported before `since`, and what is being built by an agent that is gone or never got going. */
async function readCurrentMarks(checkout: string, since: number) {
  const marks = await readMarks(checkout)
  const agentOf = (mark: (typeof marks)[number]): 'running' | 'gone' => {
    if ('pid' in mark) return processOf(mark.pid)
    return Date.now() - mark.at < START_LIMITS_MS[mark.where ?? 'here'] ? 'running' : 'gone'
  }
  return marks.filter((mark) => mark.at >= since && (mark.state === 'ready' || agentOf(mark) === 'running'))
}

/** The ideas that are not normal, by the `slugKey` of their file name. */
export async function readStates(checkout: string, since: number): Promise<Map<string, IdeaState>> {
  const marks = await readCurrentMarks(checkout, since)
  return new Map(marks.map(({ file, state }) => [slugKey(file), state]))
}

/** `elsewhere`: it does not run in an Orca terminal, or its MCP server is from before marks kept the terminal. */
type AgentPlace = { status: 'terminal'; terminalId: string } | { status: 'elsewhere' } | { status: 'gone' }

/** Where the agent is that is building an idea. */
export async function findAgent(checkout: string, file: string, since: number): Promise<AgentPlace> {
  const marks = await readCurrentMarks(checkout, since)
  const mark = marks.find((one) => one.state === 'building' && slugKey(one.file) === slugKey(file))
  if (!mark) return { status: 'gone' }
  return mark.terminalId ? { status: 'terminal', terminalId: mark.terminalId } : { status: 'elsewhere' }
}

/** Takes the `building` marks of these processes away. Gives the files it did that for, each to one caller only. */
async function dropBuilding(checkout: string, whose: (pid: number) => boolean): Promise<string[]> {
  const marks = await readMarks(checkout)
  const theirs = marks.filter((mark) => mark.state === 'building' && 'pid' in mark && whose(mark.pid))
  const dropped = await Promise.all(
    theirs.map(async ({ path, file }) => {
      // Not a plain remove: on macOS two of those at once both succeed.
      const claimed = `${path}.${randomUUID()}`
      try {
        await rename(path, claimed)
      } catch {
        return []
      }
      await rm(claimed, { force: true })
      return [file]
    })
  )
  return dropped.flat()
}

/** For an agent that ends: what it was building is normal again. Gives those files. */
export const stopBuilding = (checkout: string): Promise<string[]> => dropBuilding(checkout, (pid) => pid === process.pid)

/** For the worker: the same for agents that were killed before they could do it. */
export const dropGoneAgents = (checkout: string): Promise<string[]> =>
  dropBuilding(checkout, (pid) => processOf(pid) === 'gone')

export function watchStates(
  checkout: string,
  onChange: () => void,
  onError: (error: unknown) => void
): { close(): void } {
  const folder = folderOf(checkout)
  mkdirSync(folder, { recursive: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const watcher = watch(folder, (_event, name) => {
    // Also hears of the drafts, and of the folder itself having just been made.
    if (!name?.endsWith('.json')) return
    clearTimeout(timer)
    timer = setTimeout(onChange, DEBOUNCE_MS)
  })
  watcher.on('error', onError)
  return {
    close() {
      clearTimeout(timer)
      watcher.close()
    }
  }
}

/**
 * When Orca started, which is when every idea became normal again. Orca is the worker's parent process. Agents cannot
 * tell: their terminals outlive Orca.
 */
export async function orcaStartedAt(): Promise<number> {
  const { stdout } = await promisify(execFile)('/bin/ps', ['-o', 'etime=', '-p', String(process.ppid)])
  return Date.now() - elapsedMs(stdout)
}

/** Reads `[[days-]hours:]minutes:seconds`. */
export function elapsedMs(etime: string): number {
  const match = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime.trim())
  if (!match) throw new Error(`not an elapsed time: ${etime}`)
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0)) as [number, number, number, number]
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000
}

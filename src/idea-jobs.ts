// Keeps track of the ideas that are being added, given a name or emojis, or used right now, so that these do not get in each other's
// way and the panel can show them. Lives as long as the worker does.
import { join } from 'node:path'
import { addEmoji, addIdea, readIdeas, renameLongIdea } from './ideas.ts'
import { isLongName, slugKey, type Naming } from './naming.ts'
import type { AddedIdea, IdeaState, ListedIdea } from './protocol.ts'

/** Each one can start a model, so a folder full of ideas must not start them all at once. */
const PICKS_AT_ONCE = 3
/** Picks that end together are reported together: each report makes the panel read the whole folder again. */
const REPORT_DELAY_MS = 50

export type IdeaJobs = {
  /** The active ideas, newest first; null without a docs/ideas/ folder. Starts on those with a long name or no emojis. */
  list(workspaceId: string, checkout: string): Promise<{ ideas: ListedIdea[]; added: AddedIdea[] } | null>
  /** Saves a new idea and returns its file name; `id` is the caller's own name for it. */
  add(checkout: string, text: string, id: string): Promise<string>
  /** Runs `act`, which relies on the file keeping its name. Refuses while the file is getting a name or emojis. */
  use<T>(checkout: string, file: string, act: () => Promise<T>): Promise<T>
  /** Saves what is being added under a plain name, drops the rest, and waits for both. */
  stop(): Promise<void>
}

type Options = Naming & {
  log: (line: string) => void
  /** An idea is done getting a name or emojis, or will not get any. */
  onChange: (workspaceId: string) => void
  /** The ideas that are not normal, by the `slugKey` of their file name. */
  readStates: (checkout: string) => Promise<ReadonlyMap<string, IdeaState>>
}

export function createIdeaJobs({ onChange, readStates, ...options }: Options): IdeaJobs {
  const stopping = new AbortController()
  const naming = { ...options, stop: stopping.signal }

  /** The ideas getting a name or emojis, each with its new name once that is picked. */
  const picking = new Map<string, string | null>()
  /** Not tried again until the worker restarts: every listing would run the models for nothing. */
  const failed = new Set<string>()
  /** One entry per request, as two can use the same idea. */
  const inUse: string[] = []
  /** By the caller's id. Kept after saving, because a list can reach the panel before the answer to its request. */
  const added = new Map<string, string>()

  const lanes = Array.from({ length: PICKS_AT_ONCE }, () => Promise.resolve())
  let nextLane = 0
  const adding = new Set<Promise<string>>()

  const toReport = new Set<string>()
  let reportTimer: ReturnType<typeof setTimeout> | undefined

  const keyOf = (checkout: string, file: string): string => join(checkout, slugKey(file))

  function report(workspaceId: string): void {
    if (stopping.signal.aborted) return
    toReport.add(workspaceId)
    reportTimer ??= setTimeout(() => {
      reportTimer = undefined
      const workspaceIds = [...toReport]
      toReport.clear()
      workspaceIds.forEach(onChange)
    }, REPORT_DELAY_MS)
  }

  async function pick(workspaceId: string, checkout: string, file: string): Promise<void> {
    const key = keyOf(checkout, file)
    try {
      if (isLongName(file)) {
        const onPick = (picked: string): void => void picking.set(key, keyOf(checkout, picked))
        await renameLongIdea(checkout, file, { ...naming, onPick })
      } else if ((await addEmoji(checkout, file, naming)).status === 'unanswered') {
        failed.add(key)
      }
    } catch (error) {
      // Stopped, so the next worker does it.
      if (stopping.signal.aborted) return
      failed.add(key)
      options.log(`cannot ${isLongName(file) ? 'rename' : 'add emojis to'} ${file}: ${String(error)}`)
    } finally {
      picking.delete(key)
      report(workspaceId)
    }
  }

  function startPick(workspaceId: string, checkout: string, file: string): void {
    const key = keyOf(checkout, file)
    if (stopping.signal.aborted || picking.has(key) || failed.has(key) || inUse.includes(key)) return
    picking.set(key, null)
    const lane = nextLane++ % lanes.length
    lanes[lane] = lanes[lane]!.then(() => pick(workspaceId, checkout, file))
  }

  return {
    async list(workspaceId, checkout) {
      const [ideas, states] = await Promise.all([readIdeas(checkout), readStates(checkout)])
      if (!ideas) return null
      const files = new Map(ideas.map(({ file }) => [keyOf(checkout, file), file]))
      // For a moment a file has both its old and its new name.
      const twins = new Set([...picking].filter(([old]) => files.has(old)).map(([, picked]) => picked))
      const listed = ideas.filter(({ file }) => !twins.has(keyOf(checkout, file)))
      const stateOf = (file: string): IdeaState => states.get(slugKey(file)) ?? 'normal'
      for (const { file, emoji } of listed) {
        // The agent that built an idea still uses its file.
        if ((isLongName(file) || !emoji) && stateOf(file) === 'normal') startPick(workspaceId, checkout, file)
      }
      return {
        ideas: listed.map((idea) => ({
          ...idea,
          naming: picking.has(keyOf(checkout, idea.file)) ? 'running' : 'idle',
          state: stateOf(idea.file)
        })),
        added: [...added].flatMap(([id, key]) => {
          const file = files.get(key)
          return file === undefined ? [] : [{ id, file }]
        })
      }
    },

    async add(checkout, text, id) {
      const saving = addIdea(checkout, text, { ...naming, onPick: (file) => added.set(id, keyOf(checkout, file)) }, { log: options.log })
      adding.add(saving)
      try {
        return await saving
      } catch (error) {
        added.delete(id)
        throw error
      } finally {
        adding.delete(saving)
      }
    },

    async use(checkout, file, act) {
      const key = keyOf(checkout, file)
      if (picking.has(key)) {
        throw Object.assign(new Error('it is getting a name or emojis, so try again in a moment'), { code: 'conflict' })
      }
      inUse.push(key)
      try {
        return await act()
      } finally {
        inUse.splice(inUse.indexOf(key), 1)
      }
    },

    async stop() {
      stopping.abort()
      clearTimeout(reportTimer)
      await Promise.allSettled([...adding, ...lanes])
    }
  }
}

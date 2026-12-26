// What the panel knows, and everything that follows from it without asking anyone.
import { slugOf, type BuildPlace, type DoneIdea, type Idea, type IdeasView, type IdeaState, type ListedIdea } from '../protocol.ts'

/** An idea on its way to the worker, which can take 20 s to pick a name and only then writes the file. */
export type NewIdea = { id: string; workspaceId: string; text: string }

/** What can be shown or hidden, each apart from the others. */
export type Kind = IdeaState | 'done'
/** `days` is how long ago a done idea may have been finished. */
export type Filter = { shown: Kind[]; days: number }

/**
 * `idea`: the right-click menu. `send`: how to build the idea, opened by `from`, which gets the focus back, for an agent
 * that will work `where`.
 */
export type Menu = { key: string; x: number; y: number } & ({ kind: 'idea' } | { kind: 'send'; from: 'button' | 'idea-menu'; where: BuildPlace })

export type State = {
  view: IdeasView | { status: 'loading' }
  /** `until` a refresh that works, or until the user presses an idea or Refresh: a refresh can follow at once, unasked. */
  problem: { text: string; until: 'refresh' | 'press' } | null
  /** What the field for a new idea holds. */
  draft: string
  /** Newest first. */
  saving: NewIdea[]
  /** The one idea showing its buttons, named by `keyOf`. */
  expanded: { key: string; step: 'actions' | 'confirm-delete' } | null
  /** The ideas that something is being done with, named by `keyOf`. */
  acting: string[]
  /** By workspace id, as the panel stays open when another workspace gets the focus. */
  filters: Record<string, Filter>
  /** What the days field holds, which need not be a number; null when that is the filter's own `days`. */
  typedDays: { workspaceId: string; text: string } | null
  /** The open menu: which one, of which idea, and where. */
  menu: Menu | null
}

/** Any idea with a file, and which folder that is in. */
export type Row = { workspaceId: string; key: string } & (
  | { folder: 'active'; idea: ListedIdea }
  | { folder: 'done'; idea: DoneIdea }
)

/** File names repeat between workspaces, and between active and done ideas. */
const keyOf = (workspaceId: string, idea: Idea, folder: Row['folder']): string => `${workspaceId}/${folder}/${idea.file}`

export const titleOf = (idea: Idea): string => `${[idea.emoji, slugOf(idea.file)].filter(Boolean).join(' ')}: ${idea.title}`

const MAX_NEW_TITLE = 80
export function shorten(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > MAX_NEW_TITLE ? `${line.slice(0, MAX_NEW_TITLE - 1).trimEnd()}…` : line
}

export const STATES: readonly IdeaState[] = ['normal', 'building', 'ready']
export const KINDS: readonly Kind[] = [...STATES, 'done']
const DEFAULT_FILTER: Filter = { shown: [...STATES], days: 7 }
const DAY_MS = 24 * 60 * 60 * 1000

export const filterOf = ({ filters }: State, workspaceId: string): Filter => filters[workspaceId] ?? DEFAULT_FILTER
export const withFilter = (state: State, workspaceId: string, change: Partial<Filter>): State['filters'] => ({
  ...state.filters,
  [workspaceId]: { ...filterOf(state, workspaceId), ...change }
})

/** Null for anything but a whole number from 1. */
export function parseDays(text: string): number | null {
  const days = /^\d+$/.test(text.trim()) ? Number(text) : 0
  return days >= 1 ? days : null
}

export const daysText = (state: State, workspaceId: string): string =>
  state.typedDays?.workspaceId === workspaceId ? state.typedDays.text : String(filterOf(state, workspaceId).days)

/** New ideas in this workspace, up to the moment the list has their file. */
function savingIn({ view, saving }: State): NewIdea[] {
  if (view.status !== 'ready' && view.status !== 'missing-folder') return []
  const listed = view.status === 'ready' ? view.added.map(({ id }) => id) : []
  return saving.filter(({ id, workspaceId }) => workspaceId === view.workspaceId && !listed.includes(id))
}

export type Lists = { newIdeas: NewIdea[]; active: Extract<Row, { folder: 'active' }>[]; done: Extract<Row, { folder: 'done' }>[] }

/** Everything in the workspace on screen. */
export function listsOf(state: State): Lists {
  const { view } = state
  const newIdeas = savingIn(state)
  if (view.status !== 'ready') return { newIdeas, active: [], done: [] }
  const { workspaceId } = view
  return {
    newIdeas,
    active: view.ideas.map((idea) => ({ workspaceId, key: keyOf(workspaceId, idea, 'active'), folder: 'active', idea })),
    done: view.done.map((idea) => ({ workspaceId, key: keyOf(workspaceId, idea, 'done'), folder: 'done', idea }))
  }
}

/** What is left of the lists after the filter. */
export function shownOf({ newIdeas, active, done }: Lists, { shown, days }: Filter, now: number): Lists {
  return {
    newIdeas: shown.includes('normal') ? newIdeas : [],
    active: active.filter(({ idea }) => shown.includes(idea.state)),
    done: shown.includes('done') ? done.filter(({ idea }) => now - idea.doneAt <= days * DAY_MS) : []
  }
}

export const countOf = ({ newIdeas, active, done }: Lists): number => newIdeas.length + active.length + done.length

/** Undefined once the list no longer has it. */
export const findRow = (state: State, key: string): Row | undefined => {
  const { active, done } = listsOf(state)
  return [...active, ...done].find((row) => row.key === key)
}

/** The key in `next` of an idea that had `key` before: the same one, unless its file was given another name meanwhile. */
export function followKey(before: State, next: State, key: string): string {
  const was = findRow(before, key)
  if (!was || findRow(next, key)) return key
  const known = new Set(listsOf(before).active.map((row) => row.key))
  const same = listsOf(next).active.filter((row) => !known.has(row.key) && row.workspaceId === was.workspaceId && row.idea.title === was.idea.title)
  return was.folder === 'active' && same.length === 1 ? same[0]!.key : key
}

/** Orca's own way of writing times in a panel, such as "2h ago". */
export function timeAgo(at: number, now: number, locale: string): string {
  const units = [['day', DAY_MS], ['hour', 3_600_000], ['minute', 60_000]] as const
  const [unit, ms] = units.find(([, each]) => Math.abs(now - at) >= each) ?? (['second', 1000] as const)
  return new Intl.RelativeTimeFormat(locale, { numeric: 'always', style: 'narrow' }).format(Math.trunc((at - now) / ms), unit)
}

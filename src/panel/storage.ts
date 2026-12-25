// What outlives the page. Orca keeps `localStorage` per plugin, also after a restart, without the plugin having to ask
// for more access. Where a page has none, as in a browser client, all of this lasts as long as the page.
import type { IdeasView } from '../protocol.ts'
import { KINDS, type Filter, type State } from './state.ts'

const DRAFT = 'draft'
const FILTERS = 'filters'
/** Raise it when the shape changes. A filter saved in any other version starts over. */
const FILTERS_VERSION = 2
const SCREEN = 'screen'
/** Raise it when `Screen` or `IdeasView` changes shape. */
const SCREEN_VERSION = 1

export type Saved = Pick<State, 'draft' | 'filters'>
export type Store = Pick<Storage, 'getItem' | 'setItem'> | null

export function pageStore(): Store {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function read(store: Store, key: string): string | null {
  try {
    return store?.getItem(key) ?? null
  } catch {
    return null
  }
}

function write(store: Store, key: string, text: string): void {
  try {
    store?.setItem(key, text)
  } catch (error) {
    console.error(`cannot keep the ${key}: ${String(error)}`)
  }
}

const isFilter = (value: unknown): value is Filter => {
  const { shown, days } = (value ?? {}) as Partial<Record<keyof Filter, unknown>>
  return Array.isArray(shown) && shown.every((kind) => KINDS.includes(kind)) && Number.isInteger(days) && Number(days) >= 1
}

function parseFilters(text: string | null): State['filters'] {
  try {
    const { version, value } = JSON.parse(text ?? '{}')
    if (version !== FILTERS_VERSION) return {}
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, Filter] => isFilter(entry[1])))
  } catch {
    return {}
  }
}

export const load = (store: Store): Saved => ({ draft: read(store, DRAFT) ?? '', filters: parseFilters(read(store, FILTERS)) })

export function save(store: Store, was: Saved, { draft, filters }: Saved): void {
  if (draft !== was.draft) write(store, DRAFT, draft)
  if (filters !== was.filters) write(store, FILTERS, JSON.stringify({ version: FILTERS_VERSION, value: filters }))
}

/** Where the keyboard was: an element's `data-focus`, and the cursor if that is a text field. */
export type Focused = { name: string; cursor: [number, number] | null }
/**
 * What was on screen, for the next page to start from. Orca loads the page again whenever a file in a plugin that is
 * being developed changes, and asking the worker takes a while then, as Orca restarts that too.
 */
export type Screen = Pick<State, 'expanded' | 'typedDays'> & { view: IdeasView; scroll: number; focused: Focused | null }

export function loadScreen(store: Store): Screen | null {
  try {
    const { version, value } = JSON.parse(read(store, SCREEN) ?? '{}')
    return version === SCREEN_VERSION ? value : null
  } catch {
    return null
  }
}

export const saveScreen = (store: Store, screen: Screen): void => write(store, SCREEN, JSON.stringify({ version: SCREEN_VERSION, value: screen }))

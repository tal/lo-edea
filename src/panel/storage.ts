// What outlives the page. Orca keeps `localStorage` per plugin, also after a restart, without the plugin having to ask
// for more access. Where a page has none, as in a browser client, all of this lasts as long as the page.
import { KINDS, type Filter, type State } from './state.ts'

const DRAFT = 'draft'
const FILTERS = 'filters'
/** Raise it when the shape changes. A filter saved in any other version starts over. */
const FILTERS_VERSION = 2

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

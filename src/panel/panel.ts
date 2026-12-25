// The panel itself: asks the worker, keeps the state and does what the user presses. No build step:
// Orca strips the types when the page loads this.
import type { OrcaFrameApi } from 'orca/frame'
import { draw } from './dom.ts'
import { filterOf, findRow, parseDays, withFilter, type Row, type State } from './state.ts'
import { load, save, type Store } from './storage.ts'
import { focusName, panelView, type Act, type Actions } from './views.ts'

/**
 * Orca stops a worker after 5 idle minutes, and its file watcher with it. Asking again while the
 * panel is open keeps the worker alive, and catches anything the watcher missed. It also keeps the times right.
 */
const REFRESH_MS = 60_000
/** How long a click waits for a second one, where doing both would be wrong. */
export const SECOND_CLICK_MS = 300

/** The part of Orca's frame API that the panel uses. */
export type PanelOrca = Pick<OrcaFrameApi, 'on' | 'plugin' | 'locale'>

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** Draws the panel into `root` until the returned function is called. */
export function startPanel(root: HTMLElement, orca: PanelOrca, store: Store): () => void {
  const page = root.ownerDocument
  const { plugin } = orca
  let state: State = {
    view: { status: 'loading' },
    problem: null,
    saving: [],
    expanded: null,
    acting: 'idle',
    typedDays: null,
    menu: null,
    ...load(store)
  }

  function change(next: Partial<State>): void {
    const was = state
    state = { ...state, ...next }
    save(store, was, state)
    draw(root, panelView({ state, actions, now: Date.now(), locale: orca.locale }))
  }
  const report = (text: string, until: 'refresh' | 'press' = 'refresh'): void => change({ problem: { text, until } })

  function focus(name: string): void {
    // Not a selector, as the name holds a file name.
    ;[...root.querySelectorAll<HTMLElement>('[data-focus]')].find((element) => element.dataset.focus === name)?.focus()
  }

  let requests = 0
  let latest = Promise.resolve()

  /** Resolves once the panel shows an answer that is at least as new as this call. */
  function refresh(): Promise<void> {
    latest = askForIdeas(++requests)
    return latest
  }

  async function askForIdeas(request: number): Promise<void> {
    try {
      const view = await plugin.request('ideas.list')
      // A newer request is on its way, maybe for another workspace.
      if (request !== requests) return latest
      change({ view, problem: state.problem?.until === 'press' ? state.problem : null })
      // Otherwise it would come back along with its idea.
      if (state.menu && !findRow(state, state.menu.key)) change({ menu: null })
    } catch (error) {
      if (request !== requests) return latest
      report(messageOf(error))
    }
  }

  async function open({ workspaceId, idea, folder }: Row): Promise<void> {
    try {
      await plugin.request('ideas.open', { workspaceId, file: idea.file, folder })
      change({ problem: null })
    } catch (error) {
      report(`Could not open ${idea.file}: ${messageOf(error)}`)
    }
  }

  async function add(workspaceId: string): Promise<void> {
    const text = state.draft
    if (!text.trim()) return
    const id = `${Date.now()}-${Math.random()}`
    const { shown } = filterOf(state, workspaceId)
    change({
      saving: [{ id, workspaceId, text }, ...state.saving],
      // Cleared first: in this plugin's own folder the new file makes Orca reload the panel mid-save.
      draft: '',
      // Otherwise the new idea would seem to get lost.
      ...(shown.includes('normal') ? {} : { filters: withFilter(state, workspaceId, { shown: [...shown, 'normal'] }) })
    })
    try {
      await plugin.request('ideas.add', { workspaceId, text, id })
      await refresh()
    } catch (error) {
      // Back in the field, to try again, before anything typed since.
      change({ draft: [text, state.draft].filter(Boolean).join(' ') })
      report(`Could not save the idea: ${messageOf(error)}`)
    } finally {
      change({ saving: state.saving.filter((idea) => idea.id !== id) })
    }
  }

  async function act(action: Act, { workspaceId, key, idea }: Row): Promise<void> {
    if (state.acting === 'working') return
    change({ acting: 'working' })
    try {
      await plugin.request(`ideas.${action}`, { workspaceId, file: idea.file })
      // From the menu, another idea may be the expanded one.
      change({ problem: null, ...(state.expanded?.key === key ? { expanded: null } : {}) })
      await refresh()
    } catch (error) {
      report(`Could not ${action} ${idea.file}: ${messageOf(error)}`)
    } finally {
      change({ acting: 'idle' })
    }
  }

  /** Not in the state, as nothing on screen depends on it. */
  let going: 'idle' | 'working' = 'idle'

  /** To the pane of the agent that is building this idea, which can be in another workspace. */
  async function goToAgent({ workspaceId, idea }: Row): Promise<void> {
    // Of two requests at once, Orca would report the first as failed.
    if (going === 'working') return
    going = 'working'
    try {
      await plugin.request('ideas.showAgent', { workspaceId, file: idea.file })
      change({ problem: null })
    } catch (error) {
      report(`Could not go to the agent working on ${idea.file}: ${messageOf(error)}`, 'press')
      // The agent may have ended, and then the idea is normal again.
      await refresh()
    } finally {
      going = 'idle'
    }
  }

  /** The idea that the first click of what may become a double click was on. */
  let pressed: string | null = null
  let secondClick: ReturnType<typeof setTimeout> | undefined

  const actions: Actions = {
    refresh() {
      change({ problem: null })
      void refresh()
    },
    setDraft: (draft) => change({ draft }),
    add: (workspaceId) => void add(workspaceId),
    toggleKind(workspaceId, kind) {
      const { shown } = filterOf(state, workspaceId)
      change({
        filters: withFilter(state, workspaceId, { shown: shown.includes(kind) ? shown.filter((one) => one !== kind) : [...shown, kind] }),
        ...(kind === 'done' ? { typedDays: null } : {})
      })
    },
    typeDays(workspaceId, text) {
      const days = parseDays(text)
      change({ typedDays: { workspaceId, text }, ...(days === null ? {} : { filters: withFilter(state, workspaceId, { days }) }) })
    },
    press(row, { detail }) {
      // `detail` counts clicks in quick succession, and is 0 for a press by keyboard.
      if (detail > 1) return
      pressed = row.key
      const now = state.expanded?.key === row.key ? 'expanded' : 'collapsed'
      if (now === 'expanded' && row.folder === 'active' && row.idea.state === 'building') {
        clearTimeout(secondClick)
        if (detail === 0) void goToAgent(row)
        else secondClick = setTimeout(() => void goToAgent(row), SECOND_CLICK_MS)
        return
      }
      change({ problem: null, expanded: now === 'expanded' ? null : { key: row.key, step: 'actions' } })
    },
    doublePress(row) {
      clearTimeout(secondClick)
      // The first click can take a message off the screen, which puts another idea under the mouse.
      if (pressed !== row.key || (row.folder === 'active' && row.idea.naming === 'running')) return
      change({ expanded: { key: row.key, step: 'actions' } })
      void open(row)
    },
    collapse(row) {
      change({ problem: null, expanded: null })
      focus(focusName.row(row.key))
    },
    open: (row) => void open(row),
    act: (action, row) => void act(action, row),
    askDelete(row) {
      change({ expanded: { key: row.key, step: 'confirm-delete' } })
      focus(focusName.cancel)
    },
    keep(row) {
      change({ expanded: { key: row.key, step: 'actions' } })
      focus(focusName.delete)
    },
    openMenu(row, event) {
      event.preventDefault()
      change({ menu: { key: row.key, x: event.clientX, y: event.clientY } })
      placeMenu(event.clientX, event.clientY)
    },
    leaveMenu(pick) {
      const key = state.menu?.key
      change({ menu: null })
      if (key !== undefined) focus(focusName.row(key))
      pick?.()
    }
  }

  /** At the mouse, but never outside the panel. */
  function placeMenu(x: number, y: number): void {
    const menu = root.querySelector<HTMLElement>('.menu')
    if (!menu) return
    const { clientWidth, clientHeight } = page.documentElement
    menu.style.left = `${Math.max(0, Math.min(x, clientWidth - menu.offsetWidth))}px`
    menu.style.top = `${Math.max(0, Math.min(y, clientHeight - menu.offsetHeight))}px`
    ;(menu.querySelector<HTMLElement>('button:not([disabled])') ?? menu).focus()
  }

  const closeMenu = (event: Event): void => {
    if (!state.menu) return
    const inside = event.target instanceof page.defaultView!.Node && root.querySelector('.menu')?.contains(event.target)
    if (!inside) change({ menu: null })
  }

  const stops = new AbortController()
  const { signal } = stops
  page.addEventListener('pointerdown', closeMenu, { capture: true, signal })
  page.addEventListener('scroll', closeMenu, { capture: true, signal })
  page.defaultView!.addEventListener('resize', closeMenu, { signal })
  page.defaultView!.addEventListener('blur', closeMenu, { signal })
  const subscriptions = [
    orca.on('workspace.changed', () => {
      change({ problem: null })
      void refresh()
    }),
    plugin.on('ideas.changed', () => void refresh())
  ]
  const timer = setInterval(() => void refresh(), REFRESH_MS)
  change({})
  void refresh()

  return () => {
    stops.abort()
    clearInterval(timer)
    clearTimeout(secondClick)
    for (const subscription of subscriptions) subscription.dispose()
  }
}

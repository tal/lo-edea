// The panel itself: asks the worker, keeps the state and does what the user presses. No build step:
// Orca strips the types when the page loads this.
import type { OrcaFrameApi } from 'orca/frame'
import type { BuildPlace, BuildStyle, IdeasView } from '../protocol.ts'
import { draw } from './dom.ts'
import { filterOf, findRow, followKey, listsOf, parseDays, withFilter, type Menu, type Row, type State } from './state.ts'
import { load, loadScreen, save, saveScreen, type Focused, type Store } from './storage.ts'
import { focusName, panelView, type Act, type Actions } from './views.ts'

/**
 * Orca stops a worker after 5 idle minutes, and its file watcher with it. Asking again while the
 * panel is open keeps the worker alive, and catches anything the watcher missed. It also keeps the times right.
 */
const REFRESH_MS = 60_000
/** The most that Orca allows; it gives up after 30 s by itself. Making a worktree can take a while in a big project. */
const WORKTREE_LIMIT_MS = 120_000
/** How long a click waits for a second one, where doing both would be wrong. */
export const SECOND_CLICK_MS = 300

/** The part of Orca's frame API that the panel uses. */
export type PanelOrca = Pick<OrcaFrameApi, 'on' | 'host' | 'plugin' | 'locale'>

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** Null when no workspace has the focus. */
const workspaceOf = (view: IdeasView): string | null => (view.status === 'no-workspace' ? null : view.workspaceId)

/** Draws the panel into `root` until the returned function is called. */
export function startPanel(root: HTMLElement, orca: PanelOrca, store: Store): () => void {
  const page = root.ownerDocument
  const { plugin } = orca
  let state: State = {
    view: { status: 'loading' },
    problem: null,
    saving: [],
    expanded: null,
    acting: [],
    typedDays: null,
    menu: null,
    ...load(store)
  }

  function change(next: Partial<State>): void {
    const was = state
    state = { ...state, ...next }
    save(store, was, state)
    draw(root, panelView({ state, actions, now: Date.now(), locale: orca.locale }))
    remember()
  }
  const report = (text: string, until: 'refresh' | 'press' = 'refresh'): void => change({ problem: { text, until } })

  function focus(name: string, options?: FocusOptions): HTMLElement | undefined {
    // Not a selector, as the name holds a file name.
    const found = [...root.querySelectorAll<HTMLElement>('[data-focus]')].find((element) => element.dataset.focus === name)
    found?.focus(options)
    return found
  }
  const isField = (element: Element | null | undefined): element is HTMLInputElement => element?.tagName === 'INPUT'

  /** Null when the keyboard is elsewhere in Orca, so that a new page never takes it from there. */
  function focused(): Focused | null {
    const element = page.activeElement as HTMLElement | null
    const name = element?.dataset?.focus
    if (name === undefined || !page.hasFocus()) return null
    return { name, cursor: isField(element) ? [element.selectionStart ?? 0, element.selectionEnd ?? 0] : null }
  }

  /** What the page before this one showed, until this one has shown that or something newer. */
  let before = loadScreen(store)
  /** Whether the view on screen is the worker's answer or still that of the page before. */
  let source: 'before' | 'answer' = 'answer'

  function remember(): void {
    const { view, expanded, typedDays } = state
    if (view.status === 'loading') return
    saveScreen(store, { view, expanded, typedDays, scroll: page.documentElement.scrollTop, focused: focused() })
  }

  /** Goes on where the page before this one was, in that workspace only, with its own list or with `answer`. */
  function resume(workspaceId: string | null, answer?: IdeasView): void {
    const screen = before
    before = null
    if (!screen || workspaceOf(screen.view) !== workspaceId) return change(answer ? { view: answer } : {})
    const { view, expanded, typedDays, scroll, focused: had } = screen
    // First as it was, as an idea may have another name by now.
    state = { ...state, view, expanded, typedDays }
    if (!answer) source = 'before'
    show(answer ?? view)
    page.documentElement.scrollTop = scroll
    if (!had) return
    const field = focus(had.name, { preventScroll: true })
    if (isField(field) && had.cursor) field.setSelectionRange(...had.cursor)
  }

  /** Puts a view on screen, following ideas that have another name in it. */
  function show(view: IdeasView, more: Partial<State> = {}): void {
    const was = state
    const next: State = { ...state, ...more, view }
    const follow = (key: string): string => followKey(was, next, key)
    const name = focused()?.name
    change({
      ...more,
      view,
      expanded: state.expanded && { ...state.expanded, key: follow(state.expanded.key) },
      menu: state.menu && { ...state.menu, key: follow(state.menu.key) }
    })
    // An idea with another name is another element, so the focus did not come along.
    if (name === undefined || focused()) return
    const row = listsOf(was).active.find(({ key }) => focusName.row(key) === name)
    focus(row ? focusName.row(follow(row.key)) : name, { preventScroll: true })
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
      if (before) resume(workspaceOf(view), view)
      else show(view, { problem: state.problem?.until === 'press' ? state.problem : null })
      source = 'answer'
      // Otherwise it would come back along with its idea.
      if (state.menu && !findRow(state, state.menu.key)) change({ menu: null })
    } catch (error) {
      if (request !== requests) return latest
      before = null
      // Without an answer, nothing says that those ideas are still there.
      if (source === 'before') change({ view: { status: 'loading' }, expanded: null, menu: null })
      source = 'answer'
      report(messageOf(error))
    }
  }

  const open = (row: Row): Promise<void> => withFile(row, 'ideas.open', 'open')
  const copyPath = (row: Row): Promise<void> => withFile(row, 'ideas.copyPath', 'copy the path of')

  /** For what leaves the idea as it is; `what` is for the message when it fails. */
  async function withFile({ workspaceId, idea, folder }: Row, request: 'ideas.open' | 'ideas.copyPath', what: string): Promise<void> {
    try {
      await plugin.request(request, { workspaceId, file: idea.file, folder })
      change({ problem: null })
    } catch (error) {
      report(`Could not ${what} ${idea.file}: ${messageOf(error)}`)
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

  const act = (action: Act, row: Row): Promise<void> =>
    doWith(row, action, () => plugin.request(`ideas.${action}`, { workspaceId: row.workspaceId, file: row.idea.file }))
  const send = (row: Row, style: BuildStyle, where: BuildPlace): Promise<void> =>
    doWith(row, where === 'here' ? 'send' : 'start a new worktree for', () =>
      plugin.request(
        'ideas.send',
        { workspaceId: row.workspaceId, file: row.idea.file, style, where },
        where === 'here' ? {} : { timeoutMs: WORKTREE_LIMIT_MS }
      )
    )

  /** `what` is for the message when it fails. */
  async function doWith({ key, idea }: Row, what: Act | 'send' | 'start a new worktree for', ask: () => Promise<unknown>): Promise<void> {
    if (state.acting.includes(key)) return
    change({ acting: [...state.acting, key] })
    try {
      await ask()
      // From the menu, another idea may be the expanded one.
      change({ problem: null, ...(state.expanded?.key === key ? { expanded: null } : {}) })
      await refresh()
    } catch (error) {
      report(`Could not ${what} ${idea.file}: ${messageOf(error)}`)
    } finally {
      change({ acting: state.acting.filter((one) => one !== key) })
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

  /**
   * Asks Orca itself which workspace has the focus: that takes a few milliseconds, also while the worker is starting.
   * Until then the page stays empty, as "Looking for ideas" would only flash by.
   */
  async function continueFromBefore(): Promise<void> {
    try {
      const context = await orca.host.call('workspace.readContext')
      // Unless the worker was faster.
      if (before) resume(context?.workspaceId ?? null)
    } catch (error) {
      console.error(`cannot go on from the page before: ${messageOf(error)}`)
      if (source === 'answer' && !before) return
      before = null
      source = 'answer'
      change({ view: { status: 'loading' }, expanded: null, typedDays: null })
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
    copyPath: (row) => void copyPath(row),
    act: (action, row) => void act(action, row),
    send: (row, style, where) => void send(row, style, where),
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
      showMenu({ kind: 'idea', key: row.key, x: event.clientX, y: event.clientY })
    },
    chooseStyle(row, event, where) {
      // From the right-click menu it takes that menu's place. Another selector may be open, which this is not from.
      if (state.menu?.kind === 'idea') return showMenu({ kind: 'send', from: 'idea-menu', where, key: row.key, x: state.menu.x, y: state.menu.y })
      const { left, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect()
      showMenu({ kind: 'send', from: 'button', where, key: row.key, x: left, y: bottom + 4 })
    },
    leaveMenu(pick) {
      const { menu } = state
      change({ menu: null })
      if (menu) {
        const opener = menu.kind === 'send' && menu.from === 'button' ? (menu.where === 'here' ? focusName.send : focusName.sendNewWorktree) : null
        focus(opener ?? focusName.row(menu.key))
      }
      pick?.()
    }
  }

  /** Where it says, but never outside the panel. */
  function showMenu(shown: Menu): void {
    change({ menu: shown })
    const { x, y } = shown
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
  for (const type of ['scrollend', 'focusin', 'focusout', 'selectionchange']) page.addEventListener(type, remember, { signal })
  page.defaultView!.addEventListener('blur', remember, { signal })
  const subscriptions = [
    orca.on('workspace.changed', ({ context }) => {
      const now = context?.workspaceId ?? null
      // Orca also says this when a terminal opens, closes or gets another title, which is no reason to hide a message.
      if (state.view.status !== 'loading' && workspaceOf(state.view) !== now) change({ problem: null })
      void refresh()
    }),
    plugin.on('ideas.changed', () => void refresh())
  ]
  const timer = setInterval(() => void refresh(), REFRESH_MS)
  if (before) void continueFromBefore()
  else change({})
  void refresh()

  return () => {
    stops.abort()
    clearInterval(timer)
    clearTimeout(secondClick)
    for (const subscription of subscriptions) subscription.dispose()
  }
}

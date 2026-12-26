// What the panel looks like for a given state. Nothing in here changes anything; that is up to `Actions`.
import type { BuildPlace, BuildStyle, IdeaState } from '../protocol.ts'
import { h, type Child, type VNode } from './dom.ts'
import { icon, type IconName } from './icons.ts'
import {
  countOf,
  daysText,
  filterOf,
  findRow,
  KINDS,
  listsOf,
  parseDays,
  shorten,
  shownOf,
  STATES,
  timeAgo,
  titleOf,
  type Kind,
  type Lists,
  type NewIdea,
  type Row,
  type State
} from './state.ts'

export type Act = 'refine' | 'finish' | 'archive' | 'delete'
export type Actions = {
  refresh(): void
  setDraft(text: string): void
  add(workspaceId: string): void
  toggleKind(workspaceId: string, kind: Kind): void
  typeDays(workspaceId: string, text: string): void
  press(row: Row, event: MouseEvent): void
  doublePress(row: Row): void
  collapse(row: Row): void
  open(row: Row): void
  copyPath(row: Row): void
  act(action: Act, row: Row): void
  send(row: Row, style: BuildStyle, where: BuildPlace): void
  /** Shows the question in the idea itself. */
  askDelete(row: Row): void
  keep(row: Row): void
  openMenu(row: Row, event: MouseEvent): void
  /** Opens the menu with the ways to build an idea, at the pressed button or in place of the right-click menu. */
  chooseStyle(row: Row, event: MouseEvent, where: BuildPlace): void
  /** Closes the menu, then does what was picked, if anything. */
  leaveMenu(pick?: () => void): void
}
/** `now` and `locale` are for the relative times. */
export type Scene = { state: State; actions: Actions; now: number; locale: string }

/** Names an element that `panel.ts` may give the focus. Other buttons go by what they say. */
export const focusName = { row: (key: string) => `row ${key}`, delete: 'delete', cancel: 'cancel', send: 'send', sendNewWorktree: 'send new worktree', newIdea: 'new idea', days: 'days' } as const

const LOOKS: Record<IdeaState, { icon: IconName; says?: string }> = {
  normal: { icon: 'lightbulb' },
  building: { icon: 'hammer', says: 'Being built' },
  ready: { icon: 'check', says: 'Ready to check' }
}

/**
 * Why a button does nothing now. `busy`: something is being done with its idea. That can end within a blink, so such a
 * button keeps the focus, which a browser takes from one that is really disabled.
 */
type Off = 'disabled' | 'busy' | null
const offProps = (off: Off = null) => ({ disabled: off === 'disabled' ? '' : null, 'aria-disabled': off === 'busy' ? 'true' : null })

type ButtonLook = { icon?: IconName; look?: 'outline' | 'solid'; tone?: 'danger'; title?: string; off?: Off; focus?: string; opens?: 'menu' }
const button = (text: string, onPress: (event: MouseEvent) => void, { icon: name, look = 'outline', tone, title, off, focus, opens }: ButtonLook = {}): VNode =>
  h(
    'button',
    { type: 'button', class: `button ${look}`, 'data-tone': tone, 'data-focus': focus ?? text, title, 'aria-haspopup': opens, ...offProps(off), on: { click: onPress } },
    name ? icon(name) : null,
    text
  )
const iconButton = (name: IconName, label: string, onPress: () => void, { look, tone, off, focus }: Omit<ButtonLook, 'icon' | 'title' | 'opens'> = {}): VNode =>
  h(
    'button',
    {
      type: 'button',
      class: `button square ${look ?? 'ghost'}`,
      'data-tone': tone,
      'data-focus': focus ?? label,
      'aria-label': label,
      title: label,
      ...offProps(off),
      on: { click: onPress }
    },
    icon(name)
  )

const ARROWS = {
  across: { ArrowLeft: -1, ArrowRight: 1 },
  down: { ArrowUp: -1, ArrowDown: 1 },
  /** For buttons beside each other that go below each other when there is no room. */
  both: { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }
} as const

/** Moves the focus with the arrow keys, Home and End through the buttons of `event`'s element. */
function arrowKeys(event: KeyboardEvent, direction: keyof typeof ARROWS): void {
  const buttons = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button:not([disabled], [aria-disabled])')]
  const at = buttons.indexOf(event.target as HTMLButtonElement)
  const step = (ARROWS[direction] as Record<string, number>)[event.key]
  const to = step === undefined ? { Home: 0, End: buttons.length - 1 }[event.key] : at + step
  if (to === undefined || buttons.length === 0) return
  event.preventDefault()
  buttons[(to + buttons.length) % buttons.length]!.focus()
}

function newIdeaField({ state, actions }: Scene, workspaceId: string): VNode {
  return h(
    'div',
    { class: 'line' },
    h('input', {
      class: 'field',
      type: 'text',
      'aria-label': 'New idea',
      'data-focus': focusName.newIdea,
      placeholder: 'New idea…',
      maxlength: '2000',
      value: state.draft,
      on: {
        input: (event) => actions.setDraft((event.target as HTMLInputElement).value),
        // While composing, as in Japanese, Enter picks a word.
        keydown: (event) => {
          if (event.key === 'Enter' && !event.isComposing) actions.add(workspaceId)
        }
      }
    }),
    iconButton('add', 'Add idea', () => actions.add(workspaceId), { off: state.draft.trim() ? null : 'disabled' })
  )
}

const KIND_NAMES: Record<Kind, string> = { normal: 'Normal', building: 'Building', ready: 'Ready', done: 'Done' }

function filterButtons({ state, actions }: Scene, workspaceId: string): VNode {
  const { shown } = filterOf(state, workspaceId)
  return h(
    'div',
    { class: 'filters', role: 'toolbar', 'aria-label': 'Show', on: { keydown: (event) => arrowKeys(event, 'across') } },
    ...KINDS.map((kind) => {
      const now = shown.includes(kind) ? 'on' : 'off'
      return h(
        'button',
        {
          type: 'button',
          class: 'button filter',
          'data-kind': kind,
          'data-focus': KIND_NAMES[kind],
          'aria-pressed': now === 'on' ? 'true' : 'false',
          title: `${now === 'on' ? 'Hide' : 'Show'} ${kind} ideas`,
          on: { click: () => actions.toggleKind(workspaceId, kind) }
        },
        KIND_NAMES[kind]
      )
    })
  )
}

function daysField({ state, actions }: Scene, workspaceId: string): VNode {
  const text = daysText(state, workspaceId)
  return h(
    'div',
    { class: 'line days' },
    'Done in the last',
    h('input', {
      class: 'field',
      type: 'text',
      inputmode: 'numeric',
      'aria-label': 'Days',
      'data-focus': focusName.days,
      maxlength: '5',
      value: text,
      'aria-invalid': parseDays(text) === null ? 'true' : null,
      on: { input: (event) => actions.typeDays(workspaceId, (event.target as HTMLInputElement).value) }
    }),
    'days'
  )
}

/** One bar over the full width, with a chunk per kind that is as wide as its share of the ideas and says how many. */
function kindBar({ active, newIdeas, done }: Lists): VNode {
  // An idea still being saved is in the list too, and nobody has started on it.
  const kinds: Kind[] = [...newIdeas.map(() => 'normal' as const), ...active.map(({ idea }) => idea.state), ...done.map(() => 'done' as const)]
  const chunks = KINDS.map((kind) => ({ kind, count: kinds.filter((one) => one === kind).length })).filter(({ count }) => count > 0)
  return h(
    'div',
    { class: 'bar', role: 'img', 'aria-label': chunks.map(({ kind, count }) => `${count} ${kind}`).join(', ') },
    ...chunks.map(({ kind, count }) => h('div', { key: kind, class: 'chunk', 'data-kind': kind, style: `flex-grow: ${count}` }, String(count)))
  )
}

const namingBar = (title: string): VNode =>
  h('div', { class: 'naming', role: 'progressbar', 'aria-label': `Picking a name and emojis for ${title}` })

/** Has no buttons yet, as there is no file for them to act on. */
function savingRow({ id, text }: NewIdea): VNode {
  const title = shorten(text)
  return h(
    'li',
    { key: `saving ${id}`, class: 'idea', 'data-state': 'normal' },
    h(
      'div',
      { class: 'head' },
      h('div', { class: 'row' }, icon('lightbulb'), h('span', { class: 'text' }, h('span', { class: 'title' }, title))),
      namingBar(title)
    )
  )
}

const isNaming = (row: Row): boolean => row.folder === 'active' && row.idea.naming === 'running'
const offWhile = (state: State, row: Row): Off => (isNaming(row) ? 'disabled' : state.acting.includes(row.key) ? 'busy' : null)
const offWhileNaming = (row: Row): Off => (isNaming(row) ? 'disabled' : null)

function ideaButtons({ state, actions }: Scene, row: Row): VNode {
  const off = offWhile(state, row)
  const edit = button('Edit', () => actions.open(row), { icon: 'edit', off: offWhileNaming(row) })
  // A done idea is only for looking back, so the one thing to do with it is open its file.
  if (row.folder === 'done') return h('div', { class: 'actions' }, edit)
  const small = { look: 'outline', off } as const
  return h(
    'div',
    { class: 'actions' },
    h(
      'div',
      { class: 'wide' },
      row.idea.state === 'ready'
        ? button('Done', () => actions.act('finish', row), {
            icon: 'check',
            look: 'solid',
            title: 'You checked it and it is good: move it to docs/ideas/done/',
            off
          })
        : null,
      edit,
      button('Refine', () => actions.act('refine', row), {
        icon: 'search',
        title: 'Start a new Claude that searches the code and asks what you meant',
        off
      }),
      button('Send to agent', (event) => actions.chooseStyle(row, event, 'here'), {
        icon: 'agent',
        title: 'Start a new Claude that plans this idea with you, then builds it',
        off,
        focus: focusName.send,
        opens: 'menu'
      }),
      button('New worktree', (event) => actions.chooseStyle(row, event, 'new-worktree'), {
        icon: 'branch',
        title: 'Start a new Claude in a new worktree with its own branch, which plans this idea with you, then builds it',
        off,
        focus: focusName.sendNewWorktree,
        opens: 'menu'
      })
    ),
    h(
      'div',
      { class: 'small' },
      // Pressing an idea that is being built goes to its agent, so that one needs another way to shrink.
      row.idea.state === 'building' ? iconButton('collapse', 'Collapse', () => actions.collapse(row), { look: 'outline' }) : null,
      iconButton('package', 'Archive', () => actions.act('archive', row), small),
      iconButton('delete', 'Delete', () => actions.askDelete(row), { ...small, tone: 'danger', focus: focusName.delete })
    )
  )
}

function confirmDelete({ state, actions }: Scene, row: Row): VNode {
  const off = offWhile(state, row)
  return h(
    'div',
    { class: 'actions confirm', role: 'group', 'aria-label': 'Move this idea to the Trash?' },
    h('span', { class: 'question' }, 'Move this idea to the Trash?'),
    h(
      'div',
      { class: 'small' },
      button('Cancel', () => actions.keep(row), { off, focus: focusName.cancel }),
      button('Delete', () => actions.act('delete', row), { look: 'solid', tone: 'danger', off })
    )
  )
}

/** Pressing an idea grows it into a card with its buttons inside. */
function ideaRow(scene: Scene, row: Row): VNode {
  const { state, actions, now, locale } = scene
  const { idea, folder } = row
  const step = state.expanded?.key === row.key ? state.expanded.step : 'collapsed'
  const look = folder === 'done' ? { icon: 'check' as const, says: 'Done' } : LOOKS[row.idea.state]
  const title = titleOf(idea)
  return h(
    'li',
    {
      key: row.key,
      class: 'idea',
      'data-state': folder === 'done' ? 'done' : row.idea.state,
      'data-step': step,
      on: { contextmenu: (event) => actions.openMenu(row, event) }
    },
    h(
      'div',
      { class: 'head' },
      h(
        'button',
        {
          type: 'button',
          class: 'row',
          'aria-expanded': step === 'collapsed' ? 'false' : 'true',
          'data-focus': focusName.row(row.key),
          title,
          on: { click: (event) => actions.press(row, event), dblclick: () => actions.doublePress(row) }
        },
        icon(look.icon, look.says),
        h(
          'span',
          { class: 'text' },
          h('span', { class: 'title' }, title),
          idea.summary ? h('span', { class: 'summary' }, idea.summary) : null
        ),
        folder === 'done'
          ? h(
              'time',
              { datetime: new Date(row.idea.doneAt).toISOString(), title: new Date(row.idea.doneAt).toLocaleString(locale) },
              timeAgo(row.idea.doneAt, now, locale)
            )
          : null
      ),
      isNaming(row) ? namingBar(idea.title) : null
    ),
    step === 'actions' ? ideaButtons(scene, row) : step === 'confirm-delete' ? confirmDelete(scene, row) : null
  )
}

const STYLES: { style: BuildStyle; icon: IconName; text: string; title: string }[] = [
  { style: 'std', icon: 'agent', text: 'Std', title: 'Claude builds it as it sees fit' },
  { style: 'dynamic-small', icon: 'dynamic-small', text: 'Dynamic small', title: 'Claude builds it with a workflow of fewer than 5 agents' },
  { style: 'dynamic-medium', icon: 'dynamic-medium', text: 'Dynamic medium', title: 'Claude builds it with a workflow of fewer than 10 agents' },
  { style: 'dynamic-large', icon: 'dynamic-large', text: 'Dynamic large', title: 'Claude builds it with a workflow of fewer than 50 agents' }
]

function menu(scene: Scene): VNode | null {
  const { state, actions } = scene
  const row = state.menu ? findRow(state, state.menu.key) : undefined
  if (!state.menu || !row) return null
  const { kind } = state.menu
  const title = titleOf(row.idea)
  const label =
    state.menu.kind === 'idea' ? title : `${state.menu.where === 'here' ? 'Send to agent' : 'New worktree'}: ${title}`
  return h(
    'div',
    {
      // Another menu is another element, so nothing of the one before it, such as its place, is left.
      key: state.menu.kind === 'idea' ? 'menu idea' : `menu send ${state.menu.where}`,
      class: 'menu',
      'data-kind': kind,
      role: 'menu',
      tabindex: '-1',
      'aria-label': label,
      on: {
        contextmenu: (event) => event.preventDefault(),
        keydown: (event) => {
          if (event.key === 'Escape' || event.key === 'Tab') {
            event.preventDefault()
            actions.leaveMenu()
          } else arrowKeys(event, kind === 'send' ? 'both' : 'down')
        }
      }
    },
    ...(state.menu.kind === 'send' ? styleItems(scene, row, state.menu.where) : ideaItems(scene, row))
  )
}

/** Std on the left, and the dynamic ones together on the right. */
function styleItems({ state, actions }: Scene, row: Row, where: BuildPlace): Child[] {
  const off = offWhile(state, row)
  const [std, ...dynamic] = STYLES.map(({ style, icon: name, text, title }) =>
    h(
      'button',
      {
        type: 'button',
        class: `button square ${style === 'std' ? 'solid' : 'outline'}`,
        'data-style': style,
        role: 'menuitem',
        tabindex: '-1',
        'aria-label': text,
        title: `${text}: ${title}`,
        ...offProps(off),
        on: { click: () => actions.leaveMenu(() => actions.send(row, style, where)) }
      },
      icon(name)
    )
  )
  return [std!, h('div', { class: 'dynamic', role: 'group', 'aria-label': 'With a dynamic workflow' }, ...dynamic)]
}

/** The same things to do as the buttons in an idea, without expanding it, and copying its path. */
function ideaItems({ state, actions }: Scene, row: Row): Child[] {
  const off = offWhile(state, row)
  type More = { off?: Off; tone?: 'danger'; opens?: 'menu' }
  const item = (name: IconName, text: string, onPress: (event: MouseEvent) => void, more: More = { off }): VNode =>
    h(
      'button',
      {
        type: 'button',
        class: 'item',
        role: 'menuitem',
        tabindex: '-1',
        'data-tone': more.tone,
        'aria-haspopup': more.opens,
        ...offProps(more.off),
        on: { click: onPress }
      },
      icon(name),
      text
    )
  const leaving = (pick: () => void) => () => actions.leaveMenu(pick)
  const act = (action: Act) => leaving(() => actions.act(action, row))
  return [
    row.folder === 'active' && row.idea.state === 'ready' ? item('check', 'Done', act('finish')) : null,
    item('edit', 'Edit', leaving(() => actions.open(row)), { off: offWhileNaming(row) }),
    item('copy', 'Copy path', leaving(() => actions.copyPath(row)), { off: offWhileNaming(row) }),
    ...(row.folder === 'active'
      ? [
          item('search', 'Refine', act('refine')),
          item('agent', 'Send to agent', (event) => actions.chooseStyle(row, event, 'here'), { off, opens: 'menu' }),
          item('branch', 'New worktree', (event) => actions.chooseStyle(row, event, 'new-worktree'), { off, opens: 'menu' }),
          h('div', { class: 'separator', role: 'separator' }),
          item('package', 'Archive', act('archive')),
          item('delete', 'Delete…', leaving(() => actions.askDelete(row)), { off, tone: 'danger' })
        ]
      : [])
  ]
}

const emptyState = (name: IconName, title: string, description?: string): VNode =>
  h('div', { class: 'empty' }, icon(name), h('p', { class: 'title' }, title), description ? h('p', { class: 'summary' }, description) : null)

function nothingShown({ state }: Scene, workspaceId: string): VNode {
  const { shown, days } = filterOf(state, workspaceId)
  if (shown.length === 0) return emptyState('filter', 'Every filter is off', 'Turn one on above.')
  const states = STATES.filter((one) => shown.includes(one))
  if (states.length === STATES.length && !shown.includes('done')) {
    return emptyState('lightbulb', 'No ideas yet', 'Type one above, or add a .md file to docs/ideas/.')
  }
  const missing = [
    ...(states.length > 0 ? [`no ${states.join(' or ')} ideas`] : []),
    ...(shown.includes('done') ? [`nothing done in the last ${days === 1 ? 'day' : `${days} days`}`] : [])
  ].join(', and ')
  return emptyState('filter', `${missing[0]!.toUpperCase()}${missing.slice(1)}`)
}

/** The bar is about all ideas, done ones of any age included, so it also tells what the filter leaves out. */
function ideas(scene: Scene, workspaceId: string, lists: Lists, shown: Lists): Child[] {
  return [
    countOf(lists) > 0 ? kindBar(lists) : null,
    countOf(shown) === 0
      ? nothingShown(scene, workspaceId)
      : h('ul', { class: 'ideas', 'aria-label': 'Ideas' }, ...shown.newIdeas.map(savingRow), ...[...shown.active, ...shown.done].map((row) => ideaRow(scene, row)))
  ]
}

function body(scene: Scene, lists: Lists, shown: Lists): Child[] {
  const { view, problem } = scene.state
  switch (view.status) {
    case 'loading':
      return [problem ? null : h('div', { class: 'loading', role: 'status' }, h('span', { class: 'spinner' }), 'Looking for ideas')]
    case 'no-workspace':
      return [emptyState('folder', 'No workspace', 'Focus a workspace to see its ideas.')]
    case 'remote':
      return [emptyState('cloud', 'Remote workspace', `${view.workspace} is on another host, so its files can't be read from here.`)]
    case 'missing-folder':
      return lists.newIdeas.length > 0
        ? ideas(scene, view.workspaceId, lists, shown)
        : [emptyState('lightbulb', 'No docs/ideas/ folder', `Add an idea and ${view.workspace} gets one.`)]
    case 'ready':
      return ideas(scene, view.workspaceId, lists, shown)
  }
}

export function panelView(scene: Scene): Child[] {
  const { state, actions, now } = scene
  const { view, problem } = state
  const workspaceId = view.status === 'ready' || view.status === 'missing-folder' ? view.workspaceId : null
  const lists = listsOf(state)
  const shown = workspaceId === null ? lists : shownOf(lists, filterOf(state, workspaceId), now)
  const showsDone = view.status === 'ready' && filterOf(state, view.workspaceId).shown.includes('done')
  return [
    h(
      'header',
      { class: 'line' },
      h('h2', {}, 'Ideas'),
      view.status === 'ready' ? h('span', { class: 'badge' }, String(countOf(shown))) : null,
      h('span', { class: 'space' }),
      iconButton('refresh', 'Refresh', actions.refresh)
    ),
    workspaceId === null ? null : newIdeaField(scene, workspaceId),
    view.status === 'ready' ? filterButtons(scene, view.workspaceId) : null,
    showsDone ? daysField(scene, view.workspaceId) : null,
    problem
      ? h('div', { class: 'problem', role: 'alert' }, icon('error'), h('div', {}, h('p', { class: 'title' }, 'Something went wrong'), h('p', {}, problem.text)))
      : null,
    h('main', {}, ...body(scene, lists, shown)),
    menu(scene)
  ]
}

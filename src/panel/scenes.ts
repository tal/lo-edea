// The panel in every state worth looking at. The tests draw each, and `bun run shots` takes a picture of each.
import type { DoneIdea, Idea, IdeasView, IdeaState, ListedIdea } from '../protocol.ts'
import type { Hands, Requests } from './fake-orca.ts'

type Ready = Extract<IdeasView, { status: 'ready' }>
export type Scene = {
  view: IdeasView | 'never' | 'fails'
  /** The filter of the workspace, if it is not the one it starts with. */
  filter?: { shown: string[]; days: number }
  /** What the worker does with other requests than for the list. */
  requests?: Requests
  /** What the user did. */
  act?(hands: Hands): void
}

export const WORKSPACE = 'w-boat'
const idea = (file: string, emoji: string, title: string, summary = ''): Idea => ({ file, title, emoji, summary, modifiedAt: 0 })
const listed = (state: IdeaState, ...rest: Parameters<typeof idea>): ListedIdea => ({ ...idea(...rest), naming: 'idle', state })
const done = (hoursAgo: number, ...rest: Parameters<typeof idea>): DoneIdea => ({ ...idea(...rest), doneAt: Date.now() - hoursAgo * 3_600_000 })
const ready = (ideas: ListedIdea[], finished: DoneIdea[] = []): Ready => ({
  status: 'ready',
  workspaceId: WORKSPACE,
  workspace: 'boat',
  ideas,
  done: finished,
  added: []
})

const depth = listed('normal', 'depth-graph.md', '📉🌊', 'Show the depth under the boat as a graph', 'With the last hour in it, so a slope is easy to see.')
const icon = listed('building', 'rain-drop-icon.md', '🌧️💧🎨', 'An icon with a rain drop')
const radar = listed('ready', 'radar-sonar.md', '📡🚢', 'Have radar and sonar on one screen, with a switch for each', 'Both at once is too much on a small screen.')
const mixed = [depth, icon, radar]
const finished = [
  done(3, 'chart-colors.md', '🗺️🎨', 'Chart colors that can be told apart at night', 'Red light only.'),
  done(6 * 24, 'anchor-alarm.md', '⚓🚨', 'Warn when the anchor drags'),
  done(8 * 24, 'tide-table.md', '🌊📅', 'Too old for this filter')
]
const never = () => new Promise<never>(() => {})

export const scenes: Record<string, Scene> = {
  loading: { view: 'never' },
  empty: { view: ready([]) },
  list: { view: ready(mixed) },
  long: {
    view: ready([
      ...mixed,
      ...Array.from({ length: 24 }, (_, index) =>
        listed('normal', `idea-number-${index + 1}.md`, '🧭⛵', index % 3 === 0 ? `Idea ${index + 1}, with a title that goes on and on until it no longer fits on even two lines of the panel and has to be cut` : `Idea ${index + 1}`, index % 2 === 0 ? 'A first paragraph that says a little more about it than the title.' : '')
      )
    ])
  },
  expanded: { view: ready(mixed), act: (hands) => hands.pressRow(0) },
  building: { view: ready(mixed), act: (hands) => hands.pressRow(1) },
  ready: { view: ready(mixed), act: (hands) => hands.pressRow(2) },
  done: {
    view: ready(mixed, finished),
    filter: { shown: ['building', 'done'], days: 7 },
    act: (hands) => hands.pressRow(1)
  },
  'nothing-shown': { view: ready(mixed, finished), filter: { shown: ['done'], days: 1 }, act: (hands) => hands.type('Days', 'x') },
  'filters-off': { view: ready(mixed), filter: { shown: [], days: 7 } },
  adding: {
    view: ready(mixed),
    requests: { 'ideas.add': never },
    act(hands) {
      hands.type('New idea', 'a horn that sounds by itself in fog')
      hands.press('Add idea')
      hands.type('New idea', 'the next one')
    }
  },
  naming: { view: ready([{ ...depth, file: 'show-the-depth-under-the-boat-as-a-graph.md', emoji: '', naming: 'running' }, icon]), act: (hands) => hands.pressRow(0) },
  'delete-question': {
    view: ready(mixed),
    act(hands) {
      hands.pressRow(0)
      hands.press('Delete')
    }
  },
  menu: { view: ready(mixed), act: (hands) => hands.rightPress(hands.row(2)) },
  'send-menu': {
    view: ready(mixed),
    act(hands) {
      hands.pressRow(0)
      hands.press('Send to agent')
    }
  },
  'worktree-menu': {
    view: ready(mixed),
    act(hands) {
      hands.pressRow(0)
      hands.press('New worktree')
    }
  },
  html: { view: ready([listed('normal', '<b>x<b>.md', '', '<img src=x onerror="document.title=1"> & <script>1</script>', '<b>bold</b> &amp;')]) },
  failed: { view: 'fails' },
  'missing-folder': { view: { status: 'missing-folder', workspaceId: WORKSPACE, workspace: 'boat' } },
  remote: { view: { status: 'remote', workspaceId: WORKSPACE, workspace: 'boat' } },
  'no-workspace': { view: { status: 'no-workspace' } }
}

/** What to start the panel with for a scene. */
export function propsOf({ view, filter, requests }: Scene): { requests: Requests; saved: Record<string, string> } {
  return {
    requests: {
      ...requests,
      'ideas.list': () => {
        if (view === 'never') return never()
        if (view === 'fails') throw new Error('The worker is not running')
        return view
      }
    },
    saved: filter ? { filters: JSON.stringify({ version: 2, value: { [WORKSPACE]: filter } }) } : {}
  }
}

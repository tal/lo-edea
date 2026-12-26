// The test kit only mounts components panels, so this runs the page's own code in a simulated DOM. That knows no layout
// and no styles: `bun run shots` is for those.
import { Window } from 'happy-dom'
import { afterEach, assert, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IdeasView } from '../protocol'
import * as workerModule from '../worker'
import { fakeOrca, handsOn, type FakeOrca, type Hands, type Requests } from './fake-orca'
import { SECOND_CLICK_MS, startPanel } from './panel'
import { propsOf, scenes } from './scenes'

let fake: FakeOrca
let hands: Hands
let root: HTMLElement
let page: Window | undefined
let stop: (() => void) | undefined
/** What the page keeps between runs. */
let saved: Map<string, string>
let worker: TestWorker | undefined

function close(): void {
  stop?.()
  stop = undefined
}
afterEach(async () => {
  close()
  await page?.happyDOM.close()
  page = undefined
  await worker?.deactivate()
  worker = undefined
})

type ReadContext = Parameters<typeof fakeOrca>[1]
/** Opens the panel; `before` is what an earlier run kept, and `readContext` says which workspace has the focus. */
function start(requests: Requests, before: Map<string, string> = new Map(), readContext: ReadContext = () => ({ workspaceId: 'w1' })): void {
  close()
  page = new Window({ width: 320, height: 800 })
  page.document.body.innerHTML = '<div id="panel"></div>'
  root = page.document.getElementById('panel') as unknown as HTMLElement
  saved = before
  fake = fakeOrca(requests, readContext)
  hands = handsOn(root)
  stop = startPanel(root, fake.orca, { getItem: (key) => saved.get(key) ?? null, setItem: (key, text) => void saved.set(key, text) })
}
/** And waits for the list. */
async function open(...from: Parameters<typeof start>): Promise<void> {
  start(...from)
  await fake.settled()
}

type Ready = Extract<IdeasView, { status: 'ready' }>
const ready = (...titles: string[]): Ready => ({
  status: 'ready',
  workspaceId: 'w1',
  workspace: 'demo',
  ideas: titles.map((title) => ({ file: `${title}.md`, title, emoji: '', summary: '', modifiedAt: 0, naming: 'idle', state: 'normal' })),
  done: [],
  added: []
})
const threeStates = (): Ready => {
  const view = ready('dish', 'radar', 'sonar')
  view.ideas[1]!.state = 'building'
  view.ideas[2]!.state = 'ready'
  return view
}
const failing = (message: string) => () => {
  throw new Error(message)
}

const textOf = (selector: string): string | null => root.querySelector(selector)?.textContent ?? null
const titles = (): (string | null)[] => hands.all('.row .title').map(({ textContent }) => textContent)
const bars = (): number => hands.all('[role=progressbar]').length
const problem = (): string | null => textOf('[role=alert] p:last-child')
const emptyTitle = (): string | null => textOf('.empty .title')
const draft = (): string => hands.field('New idea').value
const nameOf = (element: HTMLElement): string => element.getAttribute('aria-label') ?? element.textContent!
/** The buttons inside expanded ideas, and whether each can be pressed. */
const ideaButtons = (): string[] => hands.all('.actions button').map((one) => `${nameOf(one)}${one.matches('[disabled], [aria-disabled]') ? ' (off)' : ''}`)
const menuItems = (): string[] => hands.all('[role=menuitem]').map((one) => `${nameOf(one)}${one.matches('[disabled], [aria-disabled]') ? ' (off)' : ''}`)
const focused = (): string => nameOf(root.ownerDocument.activeElement as HTMLElement)
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('lists ideas, refreshes when the worker reports a change, and opens one', async () => {
  let answer: IdeasView = ready('sonar')
  await open({ 'ideas.list': () => answer, 'ideas.open': () => ({ status: 'opened' }) })
  assert.deepEqual(titles(), ['sonar: sonar'])
  assert.equal(textOf('.badge'), '1')

  answer = ready('radar', 'sonar')
  fake.hear('ideas.changed', { workspaceId: 'w1' })
  await fake.settled()
  assert.deepEqual(titles(), ['radar: radar', 'sonar: sonar'])

  assert.deepEqual(ideaButtons(), [])
  hands.pressRow(0)
  hands.press('Edit')
  assert.deepEqual(fake.callsOf('ideas.open'), [{ workspaceId: 'w1', file: 'radar.md', folder: 'active' }])
})

test('follows the focused workspace, and Refresh asks again', async () => {
  let answer: IdeasView = ready('sonar')
  await open({ 'ideas.list': () => answer })
  answer = { status: 'missing-folder', workspaceId: 'w2', workspace: 'other' }
  fake.hear('workspace.changed')
  await fake.settled()
  assert.equal(emptyTitle(), 'No docs/ideas/ folder')
  assert.deepEqual(titles(), [])
  answer = ready('radar')
  hands.press('Refresh')
  await fake.settled()
  assert.deepEqual(titles(), ['radar: radar'])
})

test('shows only the newest answer when an older one comes in last', async () => {
  const answers: ((view: IdeasView) => void)[] = []
  await open({ 'ideas.list': () => (answers.length === 0 ? (answers.push(() => {}), ready('first')) : new Promise((resolve) => answers.push(resolve))) })
  fake.hear('ideas.changed')
  fake.hear('ideas.changed')
  await later(0)
  answers[2]!(ready('newest'))
  await later(0)
  answers[1]!(ready('older'))
  await fake.settled()
  assert.deepEqual(titles(), ['newest: newest'])
})

test('says so when the worker fails', async () => {
  await open({ 'ideas.list': failing('worker is down') })
  assert.equal(problem(), 'worker is down')
  assert.equal(root.querySelector('.loading'), null)
})

test('stops listening when it is closed', async () => {
  await open({ 'ideas.list': () => ready() })
  assert.equal(fake.listening(), 2)
  close()
  assert.equal(fake.listening(), 0)
})

test('adds a typed idea to the workspace on screen and clears the field', async () => {
  let answer: IdeasView = { status: 'missing-folder', workspaceId: 'w1', workspace: 'demo' }
  await open({
    'ideas.list': () => answer,
    'ideas.add': () => {
      answer = ready('sonar')
      return { status: 'added', file: 'sonar.md' }
    }
  })
  const added = () => fake.callsOf('ideas.add').map((input) => {
    const { id, ...rest } = input as { id: string }
    assert.ok(id)
    return rest
  })
  hands.type('New idea', '   ')
  hands.key('Enter')
  assert.throws(() => hands.press('Add idea'), /is off/)
  assert.deepEqual(added(), [])

  hands.type('New idea', 'sonar')
  // Enter that picks a word while composing one, as in Japanese.
  hands.key('Enter', { isComposing: true })
  assert.deepEqual(added(), [])
  hands.key('Enter')
  assert.equal(draft(), '')
  await fake.settled()
  assert.deepEqual(added(), [{ workspaceId: 'w1', text: 'sonar' }])
  assert.deepEqual(titles(), ['sonar: sonar'])
  assert.equal(focused(), 'New idea')

  hands.type('New idea', 'radar')
  hands.press('Add idea')
  await fake.settled()
  assert.deepEqual(added()[1], { workspaceId: 'w1', text: 'radar' })
})

test('keeps the text when saving fails', async () => {
  await open({ 'ideas.list': () => ready(), 'ideas.add': failing('disk is full') })
  hands.type('New idea', 'sonar')
  hands.key('Enter')
  await fake.settled()
  assert.equal(draft(), 'sonar')
  assert.equal(problem(), 'Could not save the idea: disk is full')
})

test('a half-typed idea survives a reload, and one that is being saved does not come back', async () => {
  const requests: Requests = { 'ideas.list': () => ready(), 'ideas.add': () => new Promise(() => {}) }
  await open(requests)
  hands.type('New idea', 'sonar')
  await open(requests, saved)
  assert.equal(draft(), 'sonar')
  hands.field('New idea').focus()
  hands.key('Enter')
  await open(requests, saved)
  assert.equal(draft(), '')
})

test('expands one idea at a time, and shrinks it again', async () => {
  await open({ 'ideas.list': () => ready('radar', 'sonar') })
  const states = () => hands.all('button.row').map((row) => row.getAttribute('aria-expanded'))
  hands.pressRow(0)
  assert.deepEqual(states(), ['true', 'false'])
  hands.pressRow(1)
  assert.deepEqual(states(), ['false', 'true'])
  assert.deepEqual(ideaButtons(), ['Edit', 'Refine', 'Send to agent', 'New worktree', 'Archive', 'Delete'])
  hands.pressRow(1)
  assert.deepEqual([states(), ideaButtons()], [['false', 'false'], []])
})

/** Two ideas, radar and sonar; an archived or deleted one leaves the list. */
function twoIdeas(): Requests {
  let answer = ready('radar', 'sonar')
  const without = (file: string): void => {
    answer = { ...answer, ideas: answer.ideas.filter((idea) => idea.file !== file) }
  }
  return {
    'ideas.list': () => answer,
    'ideas.open': () => ({ status: 'opened' }),
    'ideas.refine': () => ({ status: 'sent' }),
    'ideas.send': () => ({ status: 'sent' }),
    'ideas.archive': ({ file }) => {
      without(file)
      return { status: 'archived', file }
    },
    'ideas.delete': ({ file }) => {
      without(file)
      return { status: 'deleted' }
    }
  }
}

test('refines, archives and deletes the expanded idea, asking before it deletes', async () => {
  await open(twoIdeas())
  for (const [name, button] of [['ideas.refine', 'Refine'], ['ideas.archive', 'Archive']] as const) {
    hands.pressRow(0)
    hands.press(button)
    assert.throws(() => hands.press(button), /is off/)
    await fake.settled()
    assert.deepEqual(fake.callsOf(name), [{ workspaceId: 'w1', file: 'radar.md' }])
    assert.deepEqual(ideaButtons(), [])
  }
  assert.deepEqual(titles(), ['sonar: sonar'])

  hands.pressRow(0)
  hands.press('Delete')
  assert.deepEqual([textOf('.question'), focused()], ['Move this idea to the Trash?', 'Cancel'])
  hands.press('Cancel')
  assert.equal(focused(), 'Delete')
  hands.press('Delete')
  assert.deepEqual(fake.callsOf('ideas.delete'), [])
  assert.deepEqual(ideaButtons(), ['Cancel', 'Delete'])
  hands.press('Delete')
  await fake.settled()
  assert.deepEqual(fake.callsOf('ideas.delete'), [{ workspaceId: 'w1', file: 'sonar.md' }])
  assert.equal(emptyTitle(), 'No ideas yet')
})

test('keeps the idea and says so when deleting fails', async () => {
  await open({ 'ideas.list': () => ready('sonar'), 'ideas.delete': failing('no Trash here') })
  hands.pressRow(0)
  hands.press('Delete')
  hands.press('Delete')
  await fake.settled()
  assert.equal(problem(), 'Could not delete sonar.md: no Trash here')
  assert.deepEqual(titles(), ['sonar: sonar'])
})

/** A worker that answers `ideas.add` when the test says so. */
function slowWorker(first: IdeasView) {
  const slow = {
    view: first,
    added: [] as { id: string; save: (file: string) => void; fail: () => void }[],
    requests: {} as Requests
  }
  slow.requests = {
    'ideas.list': () => slow.view,
    'ideas.add': ({ id }) =>
      new Promise((resolve, reject) => {
        slow.added.push({ id, save: (file) => resolve({ status: 'added', file }), fail: () => reject(new Error('disk is full')) })
      })
  }
  return slow
}
/** Leaves the request open. */
async function addWithoutWaiting(text: string): Promise<void> {
  hands.type('New idea', text)
  hands.key('Enter')
  await later(0)
}

test('shows emojis, slug and title', async () => {
  const view = ready('ping-ships', 'dish')
  Object.assign(view.ideas[0]!, { title: 'Have sonar', emoji: '🚢📡', summary: 'It pings.' })
  await open({ 'ideas.list': () => view })
  assert.deepEqual(titles(), ['🚢📡 ping-ships: Have sonar', 'dish: dish'])
  assert.deepEqual(hands.all('.row .summary').map(({ textContent }) => textContent), ['It pings.'])
  assert.equal(bars(), 0)
})

test('a new idea shows at once with a bar and no buttons, and only once when it is saved', async () => {
  const slow = slowWorker({ status: 'missing-folder', workspaceId: 'w1', workspace: 'demo' })
  await open(slow.requests)
  await addWithoutWaiting('a')
  assert.equal(emptyTitle(), null)
  assert.deepEqual([titles(), bars()], [['a'], 1])
  assert.deepEqual([hands.all('button.row'), ideaButtons()], [[], []])
  hands.rightPress(hands.all('.row')[0]!)
  assert.deepEqual(menuItems(), [])

  // The next one does not have to wait for it.
  await addWithoutWaiting('b')
  assert.deepEqual([titles(), bars()], [['b', 'a'], 2])

  // The list has the file before the request is answered.
  slow.view = { ...ready('ping'), added: [{ id: slow.added[0]!.id, file: 'ping.md' }] }
  fake.hear('ideas.changed', { workspaceId: 'w1' })
  await later(5)
  assert.deepEqual([titles(), bars()], [['b', 'ping: ping'], 1])
  slow.added[0]!.save('ping.md')
  slow.view = ready('dish', 'ping')
  slow.added[1]!.save('dish.md')
  await fake.settled()
  assert.deepEqual([titles(), bars()], [['dish: dish', 'ping: ping'], 0])
})

test('an idea that cannot be saved leaves the list and goes back before what was typed since', async () => {
  const slow = slowWorker(ready())
  await open(slow.requests)
  await addWithoutWaiting('a')
  hands.type('New idea', 'b')
  slow.added[0]!.fail()
  await fake.settled()
  assert.equal(draft(), 'a b')
  assert.deepEqual([titles(), bars()], [[], 0])
  assert.ok(problem())
})

test('a new idea stays with its own workspace', async () => {
  const slow = slowWorker(ready())
  await open(slow.requests)
  await addWithoutWaiting('a')
  const focusOn = async (view: IdeasView) => {
    slow.view = view
    fake.hear('workspace.changed')
    await later(5)
  }
  const other = { ...ready('radar'), workspaceId: 'w2' }
  await focusOn(other)
  assert.deepEqual([titles(), bars()], [['radar: radar'], 0])
  await focusOn(ready())
  assert.deepEqual([titles(), bars()], [['a'], 1])
  await focusOn(other)
  slow.added[0]!.save('sonar.md')
  await fake.settled()
  assert.deepEqual([titles(), bars()], [['radar: radar'], 0])
})

test('an idea that is being renamed has a bar and nothing to do with it, until it has its name', async () => {
  const naming = ready('one-two-three-four-five-six', 'radar')
  naming.ideas[0]!.naming = 'running'
  let answer: IdeasView = naming
  await open({ 'ideas.list': () => answer })
  assert.equal(bars(), 1)
  hands.pressRow(0)
  assert.deepEqual(ideaButtons(), ['Edit (off)', 'Refine (off)', 'Send to agent (off)', 'New worktree (off)', 'Archive (off)', 'Delete (off)'])
  hands.rightPress(hands.row(0))
  assert.deepEqual(menuItems(), ['Edit (off)', 'Copy path (off)', 'Refine (off)', 'Send to agent (off)', 'New worktree (off)', 'Archive (off)', 'Delete… (off)'])
  hands.key('Escape')
  hands.doublePressRow(0)
  await fake.settled()
  assert.deepEqual(fake.callsOf('ideas.open'), [])
  hands.pressRow(1)
  assert.deepEqual(ideaButtons(), ['Edit', 'Refine', 'Send to agent', 'New worktree', 'Archive', 'Delete'])

  answer = ready('ping', 'radar')
  fake.hear('ideas.changed', { workspaceId: 'w1' })
  await fake.settled()
  assert.deepEqual([titles(), bars()], [['ping: ping', 'radar: radar'], 0])
  hands.pressRow(0)
  assert.deepEqual(ideaButtons(), ['Edit', 'Refine', 'Send to agent', 'New worktree', 'Archive', 'Delete'])
})

test('ideas look different while being built and when ready, and only a ready one can be marked done', async () => {
  let answer = threeStates()
  await open({
    'ideas.list': () => answer,
    'ideas.finish': () => {
      answer = ready('dish', 'radar')
      return { status: 'finished', file: 'sonar.md' }
    }
  })
  const looks = () =>
    hands.all('.idea').map((one) => [one.dataset.state, one.querySelector<HTMLElement>('.icon')!.dataset.icon, one.querySelector('.icon')!.getAttribute('aria-label')])
  const expected = [['normal', 'lightbulb', null], ['building', 'hammer', 'Being built'], ['ready', 'check', 'Ready to check']]
  assert.deepEqual(looks(), expected)
  for (const [index, wanted] of [[0, 'no'], [1, 'no'], [2, 'yes']] as const) {
    hands.pressRow(index)
    assert.equal(ideaButtons().includes('Done') ? 'yes' : 'no', wanted)
  }
  // The color stays while the idea is open.
  assert.deepEqual(looks(), expected)

  hands.press('Done')
  await fake.settled()
  assert.deepEqual(fake.callsOf('ideas.finish'), [{ workspaceId: 'w1', file: 'sonar.md' }])
  assert.deepEqual(titles(), ['dish: dish', 'radar: radar'])
})

/** The chunks of the bar: how many ideas, of what kind, and their share of the width. */
const chunks = () => hands.all('.chunk').map((one) => [one.textContent, one.dataset.kind, one.getAttribute('style')])

test('the bar has a chunk per kind, as wide as its share, counts new ideas as normal, and needs ideas to show', async () => {
  const slow = slowWorker(ready())
  await open(slow.requests)
  assert.deepEqual(chunks(), [])
  await addWithoutWaiting('a')
  assert.deepEqual(chunks(), [['1', 'normal', 'flex-grow: 1']])

  const view = ready('a', 'dish', 'radar', 'sonar', 'ping', 'pong')
  view.ideas[1]!.state = 'building'
  for (const index of [2, 3]) view.ideas[index]!.state = 'ready'
  slow.view = view
  slow.added[0]!.save('a.md')
  await fake.settled()
  assert.deepEqual(chunks(), [['3', 'normal', 'flex-grow: 3'], ['1', 'building', 'flex-grow: 1'], ['2', 'ready', 'flex-grow: 2']])
  assert.equal(root.querySelector('.bar')!.getAttribute('aria-label'), '3 normal, 1 building, 2 ready')
})

test('the bar counts done ideas of any age, also when there are no others', async () => {
  await open({ 'ideas.list': () => ({ ...ready(), done: [doneIdea('dish', 6), doneIdea('mast', 400)] }) })
  assert.deepEqual(chunks(), [['2', 'done', 'flex-grow: 2']])
  assert.equal(root.querySelector('.bar')!.getAttribute('aria-label'), '2 done')
})

const DAY = 24 * 60 * 60 * 1000
const doneIdea = (title: string, daysAgo: number): Ready['done'][number] => ({
  file: `${title}.md`, title, emoji: '', summary: '', modifiedAt: 0, doneAt: Date.now() - daysAgo * DAY
})
/** One active idea per state, and done ones from 6 and 8 days ago. The first has the name of an active one. */
const mixed = (): Ready => ({ ...threeStates(), done: [doneIdea('dish', 6), doneIdea('mast', 8)] })
const filtersOn = (): string[] => hands.all('.filter[aria-pressed=true]').map((one) => one.textContent!)
const toggle = (...names: string[]): void => names.forEach((name) => hands.filter(name))
const daysField = () => root.querySelector<HTMLInputElement>('.days input')

test('each filter goes on and off apart from the others, and the bar keeps counting all ideas', async () => {
  await open({ 'ideas.list': mixed })
  const rows = { Normal: 'dish: dish', Building: 'radar: radar', Ready: 'sonar: sonar', Done: 'dish: dish' }
  const names = Object.keys(rows) as (keyof typeof rows)[]
  assert.deepEqual(hands.all('.filter').map((one) => [one.textContent, one.title]), [
    ['Normal', 'Hide normal ideas'], ['Building', 'Hide building ideas'], ['Ready', 'Hide ready ideas'], ['Done', 'Show done ideas']
  ])
  assert.deepEqual(filtersOn(), ['Normal', 'Building', 'Ready'])
  const bar = chunks()
  assert.deepEqual(bar.map(([count, kind]) => [count, kind]), [['1', 'normal'], ['1', 'building'], ['1', 'ready'], ['2', 'done']])
  // Every combination.
  for (let bits = 0; bits < 16; bits++) {
    const wanted = names.filter((_, index) => bits & (1 << index))
    toggle(...names.filter((name) => wanted.includes(name) !== filtersOn().includes(name)))
    assert.deepEqual(filtersOn(), wanted)
    assert.deepEqual(titles(), wanted.map((name) => rows[name]))
    assert.equal(textOf('.badge'), String(wanted.length))
    assert.equal(daysField() !== null, wanted.includes('Done'))
    assert.deepEqual(chunks(), bar)
  }
})

test('the arrow keys go through the filters', async () => {
  await open({ 'ideas.list': mixed })
  hands.all('.filter')[0]!.focus()
  const visited = ['ArrowRight', 'End', 'ArrowRight', 'ArrowLeft', 'Home'].map((key) => {
    hands.key(key)
    return focused()
  })
  assert.deepEqual(visited, ['Building', 'Done', 'Normal', 'Done', 'Normal'])
})

test('done ideas are those from the last n days, and a number that makes no sense changes nothing', async () => {
  await open({ 'ideas.list': mixed })
  toggle('Normal', 'Building', 'Ready', 'Done')
  assert.equal(daysField()!.value, '7')
  assert.deepEqual(titles(), ['dish: dish'])
  const type = (text: string) => hands.type('Days', text)
  const invalid = () => daysField()!.getAttribute('aria-invalid')
  type('9')
  assert.deepEqual(titles(), ['dish: dish', 'mast: mast'])
  for (const wrong of ['', '0', '-3', 'x']) {
    type(wrong)
    assert.equal(invalid(), 'true', wrong)
    assert.deepEqual(titles(), ['dish: dish', 'mast: mast'], wrong)
  }
  // Typed one by one, so the 2 counted for a moment.
  type('2.5')
  assert.equal(invalid(), 'true')
  assert.deepEqual(titles(), [])
  type('3')
  assert.equal(invalid(), null)
  assert.equal(emptyTitle(), 'Nothing done in the last 3 days')
})

test('a done idea says when it was finished and only offers to open its file', async () => {
  await open({ 'ideas.list': mixed, 'ideas.open': () => ({ status: 'opened' }) })
  // The active idea with the same name being open does not open the done one.
  hands.pressRow(0)
  toggle('Normal', 'Building', 'Ready', 'Done')
  assert.deepEqual(ideaButtons(), [])
  assert.deepEqual(hands.all('time').map(({ textContent }) => textContent), ['6d ago'])
  hands.pressRow(0)
  assert.deepEqual(ideaButtons(), ['Edit'])
  hands.press('Edit')
  hands.rightPress(hands.row(0))
  assert.deepEqual(menuItems(), ['Edit', 'Copy path'])
  hands.key('Escape')
  hands.doublePressRow(0)
  assert.deepEqual(fake.callsOf('ideas.open'), Array(2).fill({ workspaceId: 'w1', file: 'dish.md', folder: 'done' }))
})

test('each workspace keeps its own filter, also when the panel is opened again', async () => {
  let answer = mixed()
  const requests: Requests = { 'ideas.list': () => answer }
  const focusOn = async (workspaceId: string) => {
    answer = { ...mixed(), workspaceId }
    fake.hear('workspace.changed')
    await fake.settled()
  }
  await open(requests)
  toggle('Normal', 'Building', 'Ready', 'Done')
  hands.type('Days', '9')
  await focusOn('w2')
  assert.deepEqual(filtersOn(), ['Normal', 'Building', 'Ready'])
  toggle('Ready')

  await open(requests, saved)
  assert.deepEqual(filtersOn(), ['Normal', 'Building'])
  await focusOn('w1')
  assert.deepEqual([filtersOn(), daysField()!.value], [['Done'], '9'])
  assert.deepEqual(titles(), ['dish: dish', 'mast: mast'])
})

test('a saved filter of another version, or that makes no sense, starts over', async () => {
  for (const text of [
    JSON.stringify({ version: 1, value: { w1: { show: 'done', days: 3 } } }),
    JSON.stringify({ version: 2, value: { w1: { shown: ['nonsense'], days: 3 } } }),
    JSON.stringify({ version: 2, value: null }),
    'null',
    '{'
  ]) {
    await open({ 'ideas.list': mixed }, new Map([['filters', text]]))
    assert.deepEqual(filtersOn(), ['Normal', 'Building', 'Ready'], text)
  }
})

/** Any request that the worker, which Orca restarts along with the page, has yet to answer. */
const starting = () => new Promise<never>(() => {})

test('a page that is loaded again goes on with what was on screen until the worker answers', async () => {
  let answer = ready('dish', 'radar', 'sonar')
  await open({ 'ideas.list': () => answer })
  toggle('Done')
  hands.pressRow(1)
  hands.type('Days', '3x')
  hands.type('New idea', 'half an id')
  hands.field('New idea').setSelectionRange(2, 5)
  root.ownerDocument.documentElement.scrollTop = 120
  root.ownerDocument.dispatchEvent(new root.ownerDocument.defaultView!.Event('scrollend'))

  let send = (): void => {}
  start({ 'ideas.list': () => new Promise((resolve) => (send = () => resolve(answer))) }, saved)
  // Not even for a moment.
  assert.equal(textOf('.loading'), null)
  await later(5)
  const showsTheSame = (): void => {
    assert.equal(hands.row(1).getAttribute('aria-expanded'), 'true')
    assert.equal(daysField()!.value, '3x')
    const field = hands.field('New idea')
    assert.equal(focused(), 'New idea')
    assert.deepEqual([field.value, field.selectionStart, field.selectionEnd], ['half an id', 2, 5])
    assert.equal(root.ownerDocument.documentElement.scrollTop, 120)
  }
  assert.deepEqual(titles(), ['dish: dish', 'radar: radar', 'sonar: sonar'])
  showsTheSame()
  const radar = hands.row(1)

  answer = ready('dish', 'radar')
  send()
  await fake.settled()
  assert.deepEqual(titles(), ['dish: dish', 'radar: radar'])
  // Not `equal`, which takes minutes to describe two elements that differ.
  assert.ok(hands.row(1) === radar)
  showsTheSame()
})

test('goes on where it was also when the worker answers before Orca says which workspace has the focus', async () => {
  await open({ 'ideas.list': () => ready('radar', 'sonar') })
  hands.pressRow(1)
  await open({ 'ideas.list': () => ready('sonar', 'dish') }, saved, starting)
  assert.deepEqual(titles(), ['sonar: sonar', 'dish: dish'])
  assert.equal(hands.row(0).getAttribute('aria-expanded'), 'true')
})

test('ideas from the page before give way to an error and to an empty list', async () => {
  await open({ 'ideas.list': () => ready('sonar') })
  const kept = new Map(saved)
  await open({ 'ideas.list': failing('worker is down') }, new Map(kept))
  assert.deepEqual([titles(), problem()], [[], 'worker is down'])

  let fail = (): void => {}
  start({ 'ideas.list': () => new Promise((_, reject) => (fail = () => reject(new Error('worker is down')))) }, new Map(kept))
  await later(5)
  assert.deepEqual(titles(), ['sonar: sonar'])
  fail()
  await fake.settled()
  assert.deepEqual([titles(), problem()], [[], 'worker is down'])

  await open({ 'ideas.list': () => ready() }, new Map(kept))
  assert.deepEqual([titles(), emptyTitle()], [[], 'No ideas yet'])
})

test('never shows the ideas of a workspace that does not have the focus', async () => {
  await open({ 'ideas.list': () => ready('sonar') })
  hands.pressRow(0)
  const contexts: ReadContext[] = [() => ({ workspaceId: 'w2' }), () => ({}), () => null, failing('not permitted')]
  const error = console.error
  console.error = () => {}
  try {
    for (const readContext of contexts) {
      start({ 'ideas.list': starting }, new Map(saved), readContext)
      await later(5)
      assert.deepEqual(titles(), [])
      assert.ok(root.querySelector('.loading'))
    }
  } finally {
    console.error = error
  }
  // Until it knows, it shows neither those nor that it is looking.
  start({ 'ideas.list': starting }, new Map(saved), starting)
  await later(5)
  assert.equal(root.textContent, '')
})

test('what another version kept of the screen, or that makes no sense, is not shown', async () => {
  const error = console.error
  console.error = () => {}
  try {
    for (const text of ['{', 'null', '7', JSON.stringify({ version: 0, value: {} }), JSON.stringify({ version: 1, value: { view: { status: 'ready', workspaceId: 'w1' } } })]) {
      start({ 'ideas.list': starting }, new Map([['screen', text]]))
      await later(5)
      assert.ok(root.querySelector('.loading'), text)
      await open({ 'ideas.list': () => ready('sonar') }, new Map([['screen', text]]))
      assert.deepEqual(titles(), ['sonar: sonar'], text)
    }
  } finally {
    console.error = error
  }
})

test('the page asks for all its files at once', async () => {
  const folder = new URL('./', import.meta.url)
  const html = await readFile(new URL('index.html', folder), 'utf8')
  const asked = [...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(([, path]) => new URL(path!, folder).href)
  const needed = new Set([new URL('main.ts', folder).href])
  // A set also goes through what is added on the way.
  for (const file of needed) {
    const code = await readFile(new URL(file), 'utf8')
    for (const [, path] of code.matchAll(/^import (?!type )[^']*'(\.[^']+)'/gm)) needed.add(new URL(path!, file).href)
  }
  assert.ok(needed.size > 5)
  assert.deepEqual(asked.sort(), [...needed].sort())
})

test('works without a place to keep things', async () => {
  await open({ 'ideas.list': mixed })
  close()
  const refuses = failing('no storage')
  const error = console.error
  console.error = () => {}
  try {
    stop = startPanel(root, fake.orca, { getItem: refuses, setItem: refuses })
    await fake.settled()
    toggle('Normal')
    assert.deepEqual(filtersOn(), ['Building', 'Ready'])
  } finally {
    console.error = error
  }
})

test('adding an idea turns Normal on, so the new idea shows, and leaves the other filters alone', async () => {
  await open({ 'ideas.list': mixed, 'ideas.add': () => ({ status: 'added', file: 'x.md' }) })
  toggle('Normal', 'Ready', 'Done')
  assert.deepEqual(filtersOn(), ['Building', 'Done'])
  hands.type('New idea', 'x')
  hands.key('Enter')
  await fake.settled()
  assert.deepEqual(filtersOn(), ['Normal', 'Building', 'Done'])
})

test('says what is missing when the filters leave nothing', async () => {
  await open({ 'ideas.list': () => ready() })
  assert.equal(emptyTitle(), 'No ideas yet')
  toggle('Normal')
  assert.equal(emptyTitle(), 'No building or ready ideas')
  toggle('Ready', 'Done')
  assert.equal(emptyTitle(), 'No building ideas, and nothing done in the last 7 days')
  toggle('Building', 'Done')
  assert.equal(emptyTitle(), 'Every filter is off')
})

test('pressing an expanded idea goes to its agent while it is being built, and shrinks it otherwise', async () => {
  await open({ 'ideas.list': threeStates, 'ideas.showAgent': () => ({ status: 'shown' }) })
  const openRows = () => hands.all('button.row[aria-expanded=true]').length
  const shown = () => fake.callsOf('ideas.showAgent')
  for (const index of [0, 2]) {
    hands.pressRow(index)
    assert.equal(openRows(), 1)
    assert.equal(ideaButtons().includes('Collapse'), false)
    hands.pressRow(index)
    assert.equal(openRows(), 0)
  }

  hands.pressRow(1)
  await later(SECOND_CLICK_MS + 50)
  assert.deepEqual(shown(), [])
  hands.pressRow(1)
  assert.deepEqual(shown(), [])
  await later(SECOND_CLICK_MS + 50)
  assert.deepEqual(shown(), [{ workspaceId: 'w1', file: 'radar.md' }])
  // There is no such thing as a double press of Enter, so nothing to wait for.
  hands.pressRowByKey(1)
  assert.equal(shown().length, 2)
  assert.equal(openRows(), 1)
  await fake.settled()
  hands.press('Collapse')
  assert.equal(openRows(), 0)
  assert.equal(root.ownerDocument.activeElement, hands.row(1))
  assert.equal(shown().length, 2)
})

test("when an agent's pane is gone, the panel says so until the next press, and shows the idea as it is now", async () => {
  let answer = ready('radar')
  answer.ideas[0]!.state = 'building'
  await open({
    'ideas.list': () => answer,
    'ideas.showAgent': () => {
      answer = ready('radar')
      throw new Error('its pane is gone')
    }
  })
  hands.pressRow(0)
  hands.pressRowByKey(0)
  await fake.settled()
  assert.equal(problem(), 'Could not go to the agent working on radar.md: its pane is gone')
  assert.equal(hands.all('.idea')[0]!.dataset.state, 'normal')

  // The worker reports the change of state too, which must not wipe the message.
  fake.hear('ideas.changed', { workspaceId: 'w1' })
  await fake.settled()
  assert.ok(problem())
  hands.pressRow(0)
  assert.equal(problem(), null)
})

test('a double click opens the file and leaves the idea expanded, without going to an agent', async () => {
  await open({ 'ideas.list': threeStates, 'ideas.open': () => ({ status: 'opened' }) })
  const opened = () => fake.callsOf('ideas.open').map((input) => (input as { file: string }).file)
  const isOpen = (index: number) => hands.row(index).getAttribute('aria-expanded')
  // Collapsed first, then expanded.
  for (const file of ['dish.md', 'dish.md']) {
    hands.doublePressRow(0)
    await fake.settled()
    assert.equal(opened().at(-1), file)
    assert.equal(isOpen(0), 'true')
  }
  hands.doublePressRow(1)
  hands.doublePressRow(1)
  await later(SECOND_CLICK_MS + 50)
  assert.deepEqual(opened(), ['dish.md', 'dish.md', 'radar.md', 'radar.md'])
  assert.equal(isOpen(1), 'true')
  assert.deepEqual(fake.callsOf('ideas.showAgent'), [])
})

test('a second click that lands on another idea does not open that one', async () => {
  await open({ 'ideas.list': () => ready('radar', 'sonar') })
  hands.pressRow(0)
  const { MouseEvent } = root.ownerDocument.defaultView!
  for (const type of ['click', 'dblclick']) hands.row(1).dispatchEvent(new MouseEvent(type, { bubbles: true, detail: 2 }))
  await fake.settled()
  assert.deepEqual(fake.callsOf('ideas.open'), [])
})

test('the right-click menu does what the buttons do, without expanding the idea', async () => {
  await open(twoIdeas())
  for (const [name, item] of [['ideas.open', 'Edit'], ['ideas.refine', 'Refine'], ['ideas.archive', 'Archive']] as const) {
    hands.rightPress(hands.row(0))
    assert.deepEqual(menuItems(), ['Edit', 'Copy path', 'Refine', 'Send to agent', 'New worktree', 'Archive', 'Delete…'])
    hands.press(item)
    assert.deepEqual([menuItems(), ideaButtons()], [[], []])
    await fake.settled()
    assert.deepEqual(fake.callsOf(name).map((input) => (input as { file: string }).file), ['radar.md'])
  }
  hands.rightPress(hands.row(0))
  hands.press('Delete…')
  assert.deepEqual([ideaButtons(), focused(), fake.callsOf('ideas.delete')], [['Cancel', 'Delete'], 'Cancel', []])
  hands.press('Delete')
  await fake.settled()
  assert.deepEqual(titles(), [])
})

const STYLES = [['Std', 'std'], ['Dynamic small', 'dynamic-small'], ['Dynamic medium', 'dynamic-medium'], ['Dynamic large', 'dynamic-large']] as const

test('Send to agent asks how to build the idea, and sends it only then', async () => {
  await open(twoIdeas())
  for (const [text, style] of STYLES) {
    hands.pressRow(0)
    hands.press('Send to agent')
    assert.deepEqual([menuItems(), focused()], [STYLES.map(([one]) => one), 'Std'])
    const before = fake.callsOf('ideas.send').length
    hands.press(text)
    assert.deepEqual(menuItems(), [])
    assert.throws(() => hands.press('Send to agent'), /is off/)
    await fake.settled()
    assert.deepEqual(fake.callsOf('ideas.send').slice(before), [{ workspaceId: 'w1', file: 'radar.md', style, where: 'here' }])
    assert.deepEqual(ideaButtons(), [])
  }
})

test('Send to agent in the right-click menu puts the ways to build in its place', async () => {
  await open(twoIdeas())
  hands.rightPress(hands.row(1))
  const { left, top } = root.querySelector<HTMLElement>('.menu')!.style
  hands.press('Send to agent')
  assert.deepEqual([menuItems(), focused(), ideaButtons()], [STYLES.map(([one]) => one), 'Std', []])
  const { style } = root.querySelector<HTMLElement>('.menu')!
  assert.deepEqual([style.left, style.top], [left, top])
  hands.press('Dynamic large')
  await fake.settled()
  assert.deepEqual(fake.callsOf('ideas.send'), [{ workspaceId: 'w1', file: 'sonar.md', style: 'dynamic-large', where: 'here' }])
})

test('the ways to build work by keyboard, and Escape sends nothing and goes back to where they were opened', async () => {
  await open(twoIdeas())
  hands.pressRow(0)
  hands.press('Send to agent')
  const visited = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].map((key) => {
    hands.key(key)
    return focused()
  })
  assert.deepEqual(visited, ['Dynamic small', 'Dynamic medium', 'Dynamic small', 'Std', 'Dynamic large', 'Std', 'Dynamic large'])
  hands.key('Escape')
  assert.deepEqual([menuItems(), focused()], [[], 'Send to agent'])

  hands.pressRow(0)
  hands.rightPress(hands.row(1))
  hands.press('Send to agent')
  hands.key('Escape')
  assert.deepEqual([menuItems(), root.ownerDocument.activeElement === hands.row(1)], [[], true])
  assert.deepEqual(fake.callsOf('ideas.send'), [])
})

const PLACES = [['Send to agent', 'here'], ['New worktree', 'new-worktree']] as const
const menuLabel = (): string | null => root.querySelector('.menu')?.getAttribute('aria-label') ?? null

test('both buttons and both menu items send the picked style to their own place, and only after the pick', async () => {
  await open({ 'ideas.list': () => ready('radar'), 'ideas.send': () => ({ status: 'sent' }) })
  for (const [name, where] of PLACES) {
    for (const from of ['button', 'menu'] as const) {
      for (const [text, style] of STYLES) {
        if (from === 'button') hands.pressRow(0)
        else hands.rightPress(hands.row(0))
        const before = fake.callsOf('ideas.send').length
        hands.press(name)
        assert.deepEqual([menuItems(), menuLabel(), focused()], [STYLES.map(([one]) => one), `${name}: radar: radar`, 'Std'])
        await fake.settled()
        assert.equal(fake.callsOf('ideas.send').length, before)
        hands.press(text)
        await fake.settled()
        assert.deepEqual(fake.callsOf('ideas.send').slice(before), [{ workspaceId: 'w1', file: 'radar.md', style, where }])
        assert.deepEqual([menuItems(), ideaButtons(), problem()], [[], [], null])
      }
    }
  }
})

test('waits as long as Orca allows for a new worktree, which can take longer than the usual 30 s', async () => {
  await open({ 'ideas.list': () => ready('radar'), 'ideas.send': () => ({ status: 'sent' }) })
  for (const [name] of PLACES) {
    hands.pressRow(0)
    hands.press(name)
    hands.press('Std')
    await fake.settled()
  }
  assert.deepEqual(fake.limitsOf('ideas.send'), [undefined, 120_000])
})

test('New worktree opens the same selector by keyboard, and Escape goes back to where it was opened', async () => {
  await open(twoIdeas())
  hands.pressRow(0)
  hands.press('New worktree')
  const visited = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].map((key) => {
    hands.key(key)
    return focused()
  })
  assert.deepEqual(visited, ['Dynamic small', 'Dynamic medium', 'Dynamic small', 'Std', 'Dynamic large', 'Std', 'Dynamic large'])
  hands.key('Escape')
  assert.deepEqual([menuItems(), focused()], [[], 'New worktree'])

  // Shrunk, so that the menu's item is the only one with that name.
  hands.pressRow(0)
  hands.rightPress(hands.row(1))
  hands.press('New worktree')
  hands.key('Escape')
  assert.deepEqual([menuItems(), root.ownerDocument.activeElement === hands.row(1)], [[], true])
  assert.deepEqual(fake.callsOf('ideas.send'), [])
})

test('going straight from one selector to the other places and labels it anew', async () => {
  await open(twoIdeas())
  hands.pressRow(0)
  const button = (name: string) => hands.all('.actions button').find((one) => nameOf(one) === name)!
  // The simulated DOM has no layout, so the panel gets a size and each button a place of its own.
  Object.defineProperties(root.ownerDocument.documentElement, { clientWidth: { value: 320 }, clientHeight: { value: 800 } })
  for (const [index, [name]] of PLACES.entries()) {
    button(name).getBoundingClientRect = () => ({ left: 10 + index * 20, top: 0, bottom: 30 + index * 20 }) as DOMRect
  }
  for (const [name, left, top] of [['Send to agent', '10px', '34px'], ['New worktree', '30px', '54px'], ['Send to agent', '10px', '34px']] as const) {
    hands.press(name)
    const { style } = root.querySelector<HTMLElement>('.menu')!
    assert.deepEqual([menuLabel(), style.left, style.top], [`${name}: radar: radar`, left, top])
  }
  hands.key('Escape')
  assert.equal(focused(), 'Send to agent')
})

test('a new worktree that cannot be started says so, and keeps the idea', async () => {
  await open({ 'ideas.list': () => ready('radar'), 'ideas.send': failing('no base branch') })
  hands.pressRow(0)
  hands.press('New worktree')
  hands.press('Std')
  await fake.settled()
  assert.equal(problem(), 'Could not start a new worktree for radar.md: no base branch')
  assert.deepEqual([titles(), ideaButtons().filter((one) => one.endsWith('(off)'))], [['radar: radar'], []])
  assert.equal(hands.row(0).getAttribute('aria-expanded'), 'true')
})

test('Copy path in the menu asks for the file in its own folder, and says so when that fails', async () => {
  let copy: Requests['ideas.copyPath'] = () => ({ status: 'copied' })
  await open({ 'ideas.list': mixed, 'ideas.copyPath': (input) => copy!(input) })
  const copyFirst = async () => {
    hands.rightPress(hands.row(0))
    hands.press('Copy path')
    await fake.settled()
  }
  hands.pressRow(0)
  await copyFirst()
  assert.deepEqual([menuItems(), problem(), hands.row(0).getAttribute('aria-expanded')], [[], null, 'true'])
  toggle('Normal', 'Building', 'Ready', 'Done')
  copy = failing('no clipboard')
  await copyFirst()
  assert.deepEqual(fake.callsOf('ideas.copyPath').map((input) => (input as { folder: string }).folder), ['active', 'done'])
  assert.match(problem()!, /copy the path of dish\.md: no clipboard/)
})

test('the menu of a ready idea has Done, and using a menu leaves another expanded idea alone', async () => {
  await open({ 'ideas.list': threeStates, 'ideas.finish': () => ({ status: 'finished', file: 'sonar.md' }) })
  hands.pressRow(0)
  hands.rightPress(hands.row(2))
  assert.equal(menuItems()[0], 'Done')
  hands.key('Enter')
  hands.all('[role=menuitem]')[0]!.click()
  await fake.settled()
  assert.deepEqual(fake.callsOf('ideas.finish'), [{ workspaceId: 'w1', file: 'sonar.md' }])
  assert.equal(hands.row(0).getAttribute('aria-expanded'), 'true')
})

test('the menu works by keyboard, and closes by Escape, a press elsewhere and when its idea is gone', async () => {
  let answer = ready('radar', 'sonar')
  await open({ 'ideas.list': () => answer })
  hands.rightPress(hands.row(0))
  const visited = ['ArrowDown', 'ArrowUp', 'ArrowUp', 'Home', 'End'].map((key) => {
    hands.key(key)
    return focused()
  })
  assert.deepEqual([visited, root.querySelector('.menu')!.getAttribute('role')], [['Copy path', 'Edit', 'Delete…', 'Edit', 'Delete…'], 'menu'])
  hands.key('Escape')
  assert.deepEqual([menuItems(), root.ownerDocument.activeElement], [[], hands.row(0)])

  const { Event } = root.ownerDocument.defaultView!
  const pointerDown = (target: Element) => target.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  hands.rightPress(hands.row(0))
  pointerDown(hands.all('[role=menuitem]')[1]!)
  assert.equal(menuItems().length, 7)
  pointerDown(root.querySelector('h2')!)
  assert.deepEqual(menuItems(), [])

  hands.rightPress(hands.row(0))
  answer = ready('sonar')
  fake.hear('ideas.changed')
  await fake.settled()
  assert.deepEqual(menuItems(), [])
  answer = ready('radar', 'sonar')
  fake.hear('ideas.changed')
  await fake.settled()
  assert.deepEqual(menuItems(), [])
})

test('keeps the focus and the typed text while the list changes around them', async () => {
  let answer = ready('sonar')
  await open({ 'ideas.list': () => answer })
  hands.type('New idea', 'half an id')
  const field = hands.field('New idea')
  answer = ready('radar', 'sonar')
  fake.hear('ideas.changed')
  await fake.settled()
  assert.equal(root.ownerDocument.activeElement, field)
  assert.equal(field.value, 'half an id')

  const sonar = hands.row(1)
  sonar.focus()
  answer = ready('sonar', 'radar')
  fake.hear('ideas.changed')
  await fake.settled()
  assert.equal(hands.row(0), sonar)
  assert.equal(root.ownerDocument.activeElement, sonar)
})

test('does not scroll when the element with the focus moves', async () => {
  let answer = ready('dish', 'radar', 'sonar')
  await open({ 'ideas.list': () => answer })
  const sonar = hands.row(2)
  sonar.focus()
  const asked: (FocusOptions | undefined)[] = []
  const focus = sonar.focus.bind(sonar)
  sonar.focus = (options) => {
    asked.push(options)
    focus(options)
  }
  answer = ready('sonar', 'radar', 'dish')
  fake.hear('ideas.changed')
  await fake.settled()
  assert.ok(root.ownerDocument.activeElement === sonar)
  assert.equal(titles()[0], 'sonar: sonar')
  assert.ok(asked.length > 0)
  assert.deepEqual(asked.filter((options) => options?.preventScroll !== true), [])
})

test('an idea that gets another name stays expanded and keeps the focus', async () => {
  let answer = ready('sonar', 'radar')
  await open({ 'ideas.list': () => answer })
  const renameTo = async (file: string) => {
    answer = structuredClone(answer)
    answer.ideas[0]!.file = file
    fake.hear('ideas.changed')
    await fake.settled()
  }
  hands.pressRow(0)
  hands.row(0).focus()
  await renameTo('sound.md')
  assert.deepEqual(titles(), ['sound: sonar', 'radar: radar'])
  assert.equal(hands.row(0).getAttribute('aria-expanded'), 'true')
  assert.equal(focused(), 'sound: sonar')

  const edit = hands.all('.actions button').find((one) => nameOf(one) === 'Edit')!
  edit.focus()
  await renameTo('echo.md')
  assert.equal(hands.row(0).getAttribute('aria-expanded'), 'true')
  assert.equal(focused(), 'Edit')
})

test('while something is done with an idea, only its own buttons are off, and the pressed one keeps the focus', async () => {
  let done = (): void => {}
  await open({ 'ideas.list': () => ready('radar', 'sonar'), 'ideas.refine': () => new Promise((resolve) => (done = () => resolve({ status: 'sent' }))) })
  hands.pressRow(0)
  const refine = hands.all('.actions button').find((one) => nameOf(one) === 'Refine')!
  refine.focus()
  hands.press('Refine')
  await later(0)
  assert.deepEqual(ideaButtons(), ['Edit', 'Refine (off)', 'Send to agent (off)', 'New worktree (off)', 'Archive (off)', 'Delete (off)'])
  // A browser takes the focus from an element with this one.
  assert.equal(refine.hasAttribute('disabled'), false)
  assert.ok(root.ownerDocument.activeElement === refine)
  refine.click()
  await later(0)
  assert.equal(fake.callsOf('ideas.refine').length, 1)

  hands.pressRow(1)
  assert.deepEqual(ideaButtons(), ['Edit', 'Refine', 'Send to agent', 'New worktree', 'Archive', 'Delete'])
  done()
  await fake.settled()
})

test('a message stays while Orca reports on the same workspace, such as a terminal that got another title', async () => {
  await open({ 'ideas.list': () => ready('sonar'), 'ideas.open': failing('no editor') })
  hands.pressRow(0)
  hands.press('Edit')
  await later(5)
  assert.ok(problem())
  fake.hear('workspace.changed', { context: { workspaceId: 'w1' } })
  assert.ok(problem())
  fake.hear('workspace.changed', { context: { workspaceId: 'w2' } })
  assert.equal(problem(), null)
})

test('text from files, agents and errors is never read as HTML', async () => {
  const evil = '<img src=x onerror=alert(1)><script>alert(1)</script>&lt;b&gt;'
  const view = mixed()
  Object.assign(view.ideas[0]!, { file: `${evil}.md`, title: evil, emoji: evil, summary: evil, naming: 'running' })
  Object.assign(view.done[0]!, { title: evil, summary: evil })
  await open({ 'ideas.list': () => view, 'ideas.open': failing(evil), 'ideas.add': () => new Promise(() => {}) })
  toggle('Done')
  hands.type('New idea', evil)
  hands.key('Enter')
  hands.pressRow(3)
  hands.press('Edit')
  await later(5)
  hands.rightPress(hands.row(0))
  // A new idea, the active one twice (the expanded card's text and the menu's label), the done one and the message.
  assert.ok(problem()!.includes(evil))
  assert.equal(hands.all('.title').filter(({ textContent }) => textContent!.includes('<img')).length, 3)
  assert.equal(root.querySelectorAll('img, script, b').length, 0)
  const attributes = [...root.querySelectorAll('*')].flatMap((element) => element.getAttributeNames())
  assert.deepEqual(attributes.filter((name) => name.startsWith('on')), [])

  // Nor when it comes from what the page before kept.
  start({ 'ideas.list': starting }, saved)
  await later(5)
  assert.ok(hands.all('.title').some(({ textContent }) => textContent!.includes('<img')))
  assert.equal(root.querySelectorAll('img, script, b').length, 0)

  await open({ 'ideas.list': () => ({ status: 'remote', workspaceId: 'w1', workspace: evil }) })
  assert.ok(textOf('.empty .summary')!.startsWith(evil))
  assert.equal(root.querySelectorAll('img, script, b').length, 0)
})

test('draws every scene of `bun run shots`', async () => {
  const drawnBy: Record<string, string> = {
    loading: '.loading', empty: '.empty', failed: '[role=alert]', 'missing-folder': '.empty', remote: '.empty', 'no-workspace': '.empty',
    'nothing-shown': '[aria-invalid]', 'filters-off': '.empty', adding: '[role=progressbar]', naming: '[role=progressbar]',
    'delete-question': '.question', menu: '.menu', 'send-menu': '.menu', 'worktree-menu': '.menu', done: 'time', expanded: '.actions', building: '.actions', ready: '.actions'
  }
  for (const [name, scene] of Object.entries(scenes)) {
    const { requests, saved: before } = propsOf(scene)
    // Not all requests end, so this cannot wait for them.
    start(requests, new Map(Object.entries(before)))
    await later(5)
    scene.act?.(hands)
    assert.ok(root.querySelector(drawnBy[name] ?? '.row'), name)
  }
})

test('shows what the real worker finds', async () => {
  // Otherwise a fixture with a long name would be renamed for real, by a real model.
  process.env.LO_EDEA_PROGRAMS = ''
  process.env.LO_EDEA_STATES = join(tmpdir(), 'lo-edea-panel-test-states')
  const show = async (name: string, hostId: string | null = null, focusedId: string | null = 'w1') => {
    await worker?.deactivate()
    const path = fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url))
    const host = mockHost({
      results: {
        'workspace.readContext': focusedId === null ? null : { workspaceId: focusedId, branch: 'main', displayName: name, terminals: [] },
        'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name, path, branch: 'main', hostId }], truncated: false }
      }
    })
    worker = await mountWorker(workerModule, { host })
    await open({ 'ideas.list': () => worker!.request('ideas.list') })
    assert.deepEqual([problem(), worker.refusals], [null, []])
  }
  await show('busy')
  assert.equal(titles().length, 2)
  await show('bare')
  assert.equal(emptyTitle(), 'No docs/ideas/ folder')
  await show('busy', 'ssh:somewhere')
  assert.equal(emptyTitle(), 'Remote workspace')
  await show('busy', null, null)
  assert.equal(emptyTitle(), 'No workspace')
})

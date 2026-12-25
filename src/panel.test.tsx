// Runs in Node with the same runtime and checks Orca uses.
import { afterEach, assert, hostError, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panelModule from './panel'
import type { IdeasView } from './protocol'

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

type Ready = Extract<IdeasView, { status: 'ready' }>
const ready = (...titles: string[]): Ready => ({
  status: 'ready',
  workspaceId: 'w1',
  workspace: 'demo',
  ideas: titles.map((title) => ({ file: `${title}.md`, title, emoji: '', summary: '', modifiedAt: 0, naming: 'idle', state: 'normal' })),
  added: []
})

test('lists ideas, refreshes when the worker reports a change, and opens one', async () => {
  let answer: IdeasView = ready('sonar')
  const opened: unknown[] = []
  const host = mockHost({
    results: { 'workspace.readContext': null },
    requests: {
      'ideas.list': () => answer,
      'ideas.open': (input) => {
        opened.push(input)
        return { status: 'opened' }
      }
    }
  })
  panel = await mount(panelModule, { host })
  assert.equal(panel.findAll({ type: 'ListItem' }).length, 1)

  answer = ready('radar', 'sonar')
  await panel.post('ideas.changed', { workspaceId: 'w1' })
  const items = panel.findAll({ type: 'ListItem' })
  assert.equal(items.length, 2)

  assert.equal(panel.find({ type: 'Button' }), null)
  await panel.press(items[0]!)
  await panel.press({ type: 'Button', text: 'Edit' })
  assert.deepEqual(opened, [{ workspaceId: 'w1', file: 'radar.md' }])
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.refusals, [])
})

test('follows the focused workspace', async () => {
  let answer: IdeasView = ready('sonar')
  panel = await mount(panelModule, { host: mockHost({ requests: { 'ideas.list': () => answer } }) })
  answer = { status: 'missing-folder', workspaceId: 'w2', workspace: 'other' }
  await panel.emit('workspace.changed', { context: { branch: 'main', displayName: 'other', terminals: [] } })
  assert.ok(panel.find({ type: 'EmptyState' }))
  assert.equal(panel.findAll({ type: 'ListItem' }).length, 0)
})

test('says so when the worker fails', async () => {
  const host = mockHost({
    requests: {
      'ideas.list': () => {
        throw hostError('unavailable', 'worker is down')
      }
    }
  })
  panel = await mount(panelModule, { host })
  assert.ok(panel.find({ type: 'Callout' }))
  assert.equal(panel.find({ type: 'Spinner' }), null)
})

test('adds a typed idea to the workspace on screen and clears the field', async () => {
  let answer: IdeasView = { status: 'missing-folder', workspaceId: 'w1', workspace: 'demo' }
  const added: unknown[] = []
  const host = mockHost({
    requests: {
      'ideas.list': () => answer,
      'ideas.add': ({ id, ...input }) => {
        assert.ok(id)
        added.push(input)
        answer = ready('sonar')
        return { status: 'added', file: 'sonar.md' }
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.type({ label: 'New idea' }, '   ', { submit: true })
  assert.deepEqual(added, [])

  await panel.type({ label: 'New idea' }, 'sonar', { replace: true, submit: true })
  assert.deepEqual(added, [{ workspaceId: 'w1', text: 'sonar' }])
  assert.equal(panel.valueOf({ label: 'New idea' }), '')
  assert.equal(panel.findAll({ type: 'ListItem' }).length, 1)

  await panel.type({ label: 'New idea' }, 'radar')
  await panel.press({ label: 'Add idea' })
  assert.deepEqual(added[1], { workspaceId: 'w1', text: 'radar' })
  assert.deepEqual(panel.errors, [])
})

test('keeps the text when saving fails', async () => {
  const host = mockHost({
    requests: {
      'ideas.list': () => ready(),
      'ideas.add': () => {
        throw hostError('unavailable', 'disk is full')
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.type({ label: 'New idea' }, 'sonar', { submit: true })
  assert.equal(panel.valueOf({ label: 'New idea' }), 'sonar')
  assert.ok(panel.find({ type: 'Callout' }))
})

test('clears the field before the idea is written, so a reload mid-save cannot bring it back', async () => {
  let shown: unknown
  const host = mockHost({
    requests: {
      'ideas.list': () => ready(),
      'ideas.add': async () => {
        // Long enough for the panel to redraw while the save runs.
        await new Promise((resolve) => setTimeout(resolve, 50))
        shown = panel?.find({ label: 'New idea' })?.props.value
        return { status: 'added', file: 'sonar.md' }
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.type({ label: 'New idea' }, 'sonar', { submit: true })
  assert.equal(shown, '')
  assert.equal(panel.find({ type: 'Callout' }), null)
})

test('expands one idea at a time, and shrinks it again', async () => {
  panel = await mount(panelModule, { host: mockHost({ requests: { 'ideas.list': () => ready('radar', 'sonar') } }) })
  const press = (index: number) => panel!.press(panel!.findAll({ type: 'ListItem' })[index]!)
  await press(0)
  await press(1)
  assert.equal(panel.findAll({ type: 'IconButton', label: 'Archive' }).length, 1)
  await press(1)
  assert.equal(panel.find({ type: 'Button' }), null)
})

test('refines, sends, archives and deletes the expanded idea, asking before it deletes', async () => {
  let answer = ready('radar', 'sonar')
  const calls: unknown[] = []
  const host = mockHost({
    requests: {
      'ideas.list': () => answer,
      'ideas.refine': (input) => {
        calls.push(['refine', input])
        return { status: 'sent' }
      },
      'ideas.send': (input) => {
        calls.push(['send', input])
        return { status: 'sent' }
      },
      'ideas.archive': (input) => {
        calls.push(['archive', input])
        answer = ready('sonar')
        return { status: 'archived', file: 'radar.md' }
      },
      'ideas.delete': (input) => {
        calls.push(['delete', input])
        answer = ready()
        return { status: 'deleted' }
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.press(panel.findAll({ type: 'ListItem' })[0]!)
  await panel.press({ type: 'Button', text: 'Refine' })
  assert.deepEqual(calls.splice(0), [['refine', { workspaceId: 'w1', file: 'radar.md' }]])

  await panel.press(panel.findAll({ type: 'ListItem' })[0]!)
  await panel.press({ type: 'Button', text: 'Send to agent' })
  assert.deepEqual(calls, [['send', { workspaceId: 'w1', file: 'radar.md' }]])

  await panel.press(panel.findAll({ type: 'ListItem' })[0]!)
  await panel.press({ type: 'IconButton', label: 'Archive' })
  assert.deepEqual(calls[1], ['archive', { workspaceId: 'w1', file: 'radar.md' }])

  await panel.press({ type: 'ListItem' })
  await panel.press({ type: 'IconButton', label: 'Delete' })
  await panel.press({ type: 'Button', text: 'Cancel' })
  assert.equal(calls.length, 2)
  await panel.press({ type: 'IconButton', label: 'Delete' })
  assert.equal(calls.length, 2)
  await panel.press({ type: 'Button', text: 'Delete' })
  assert.deepEqual(calls[2], ['delete', { workspaceId: 'w1', file: 'sonar.md' }])
  assert.ok(panel.find({ type: 'EmptyState' }))
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
})

test('keeps the idea and says so when deleting fails', async () => {
  const host = mockHost({
    requests: {
      'ideas.list': () => ready('sonar'),
      'ideas.delete': () => {
        throw hostError('unavailable', 'no Trash here')
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.press({ type: 'ListItem' })
  await panel.press({ type: 'IconButton', label: 'Delete' })
  await panel.press({ type: 'Button', text: 'Delete' })
  assert.ok(panel.find({ type: 'Callout' }))
  assert.equal(panel.findAll({ type: 'ListItem' }).length, 1)
})

/** A worker that answers `ideas.add` when the test says so. */
function slowWorker(first: IdeasView) {
  const worker = { view: first, added: [] as { id: string; save: (file: string) => void; fail: () => void }[] }
  const host = mockHost({
    requests: {
      'ideas.list': () => worker.view,
      'ideas.add': ({ id }) =>
        new Promise((resolve, reject) => {
          worker.added.push({
            id,
            save: (file) => resolve({ status: 'added', file }),
            fail: () => reject(hostError('unavailable', 'disk is full'))
          })
        })
    }
  })
  return Object.assign(worker, { host })
}
/**
 * While a request is open, waiting for an act would wait for its answer too, and the test kit only draws at the
 * start of an act. So this keeps asking for a new drawing until it shows what it should.
 */
async function until(check: () => boolean): Promise<void> {
  for (const deadline = Date.now() + 5_000; !check(); await new Promise((resolve) => setTimeout(resolve, 2))) {
    assert.ok(Date.now() < deadline, 'it never happened')
    void panel!.rerender()
  }
}
/** One letter, because the kit waits after each. */
async function addWithoutWaiting(text: string): Promise<void> {
  assert.equal(text.length, 1)
  const button = () => panel!.find({ type: 'IconButton', label: 'Add idea' })
  void panel!.type({ label: 'New idea' }, text)
  await until(() => button()?.props.disabled === false)
  void panel!.press({ label: 'Add idea' })
  await until(() => titles().includes(text))
}
const titles = () => panel!.findAll({ type: 'ListItem' }).map(({ props }) => props.title)
const bars = () => panel!.findAll({ type: 'Progress' }).length

test('shows emojis, slug and title', async () => {
  const view: IdeasView = {
    ...ready(),
    ideas: [
      { file: 'ping-ships.md', title: 'Have sonar', emoji: '🚢📡', summary: '', modifiedAt: 0, naming: 'idle', state: 'normal' },
      { file: 'dish.md', title: 'Have a dish', emoji: '', summary: '', modifiedAt: 0, naming: 'idle', state: 'normal' }
    ]
  }
  panel = await mount(panelModule, { host: mockHost({ requests: { 'ideas.list': () => view } }) })
  assert.deepEqual(titles(), ['🚢📡 ping-ships: Have sonar', 'dish: Have a dish'])
  assert.equal(bars(), 0)
})

test('a new idea shows at once with a bar and no buttons, and only once when it is saved', async () => {
  const worker = slowWorker({ status: 'missing-folder', workspaceId: 'w1', workspace: 'demo' })
  panel = await mount(panelModule, { host: worker.host })
  await addWithoutWaiting('a')
  assert.equal(panel.find({ type: 'EmptyState' }), null)
  assert.deepEqual([titles(), bars()], [['a'], 1])
  assert.equal(panel.find({ type: 'ListItem' })?.props.onPress, undefined)
  assert.equal(panel.find({ type: 'Button' }), null)

  // The next one does not have to wait for it.
  await addWithoutWaiting('b')
  assert.deepEqual([titles(), bars()], [['b', 'a'], 2])

  // The list has the file before the request is answered.
  worker.view = { ...ready('ping'), added: [{ id: worker.added[0]!.id, file: 'ping.md' }] }
  void panel.post('ideas.changed', { workspaceId: 'w1' })
  await until(() => titles().length === 2 && bars() === 1)
  assert.deepEqual(titles(), ['b', 'ping: ping'])
  worker.added[0]!.save('ping.md')
  worker.view = ready('dish', 'ping')
  worker.added[1]!.save('dish.md')
  await panel.settled()
  assert.deepEqual([titles(), bars()], [['dish: dish', 'ping: ping'], 0])
  assert.deepEqual([panel.errors, panel.warnings, panel.refusals], [[], [], []])
})

test('an idea that cannot be saved leaves the list and goes back before what was typed since', async () => {
  const worker = slowWorker(ready())
  panel = await mount(panelModule, { host: worker.host })
  await addWithoutWaiting('a')
  void panel.type({ label: 'New idea' }, 'b')
  await until(() => panel!.valueOf({ label: 'New idea' }) === 'b')
  worker.added[0]!.fail()
  await panel.settled()
  assert.equal(panel.valueOf({ label: 'New idea' }), 'a b')
  assert.deepEqual([titles(), bars()], [[], 0])
  assert.ok(panel.find({ type: 'Callout' }))
})

test('a new idea stays with its own workspace', async () => {
  const worker = slowWorker(ready())
  panel = await mount(panelModule, { host: worker.host })
  await addWithoutWaiting('a')
  const context = { branch: 'main', displayName: 'other', terminals: [] }
  worker.view = { ...ready('radar'), workspaceId: 'w2' }
  void panel.emit('workspace.changed', { context })
  await until(() => titles().includes('radar: radar'))
  assert.deepEqual([titles(), bars()], [['radar: radar'], 0])

  worker.view = ready()
  void panel.emit('workspace.changed', { context })
  await until(() => bars() === 1)
  assert.deepEqual(titles(), ['a'])

  worker.view = { ...ready('radar'), workspaceId: 'w2' }
  worker.added[0]!.save('sonar.md')
  await panel.settled()
  assert.deepEqual([titles(), bars()], [['radar: radar'], 0])
})

test('an idea that is being renamed has a bar and its buttons are off, until it has its name', async () => {
  const naming = ready('one-two-three-four-five-six', 'radar')
  naming.ideas[0]!.naming = 'running'
  let answer: IdeasView = naming
  panel = await mount(panelModule, { host: mockHost({ requests: { 'ideas.list': () => answer } }) })
  assert.equal(bars(), 1)
  const buttons = () => [...panel!.findAll({ type: 'Button' }), ...panel!.findAll({ type: 'IconButton' })]
    .filter(({ props }) => !['Refresh', 'Add idea'].includes(String(props.label)))
    .map(({ props }) => props.disabled === true ? 'off' : 'on')
  await panel.press(panel.findAll({ type: 'ListItem' })[0]!)
  assert.deepEqual(buttons(), ['off', 'off', 'off', 'off', 'off'])
  await panel.press(panel.findAll({ type: 'ListItem' })[1]!)
  assert.deepEqual(buttons(), ['on', 'on', 'on', 'on', 'on'])

  answer = ready('ping', 'radar')
  await panel.post('ideas.changed', { workspaceId: 'w1' })
  assert.deepEqual([titles(), bars()], [['ping: ping', 'radar: radar'], 0])
  await panel.press(panel.findAll({ type: 'ListItem' })[0]!)
  assert.deepEqual(buttons(), ['on', 'on', 'on', 'on', 'on'])
  assert.deepEqual([panel.errors, panel.warnings], [[], []])
})

type Drawn = ReturnType<TestPanel['tree']>
/** From the whole tree, because `findAll` leaves out a box that holds other boxes. */
const boxes = (drawn: Drawn, wanted: (props: Record<string, unknown>) => boolean): Exclude<Drawn, string | null>[] =>
  drawn === null || typeof drawn === 'string'
    ? []
    : [
        ...(drawn.type === 'Box' && wanted(drawn.props ?? {}) ? [drawn] : []),
        ...(drawn.children ?? []).flatMap((child) => boxes(child, wanted))
      ]

test('ideas look different while being built and when ready, and only a ready one can be marked done', async () => {
  let answer = ready('dish', 'radar', 'sonar')
  answer.ideas[1]!.state = 'building'
  answer.ideas[2]!.state = 'ready'
  const finished: unknown[] = []
  const host = mockHost({
    requests: {
      'ideas.list': () => answer,
      'ideas.finish': (input) => {
        finished.push(input)
        answer = ready('dish', 'radar')
        return { status: 'finished', file: 'sonar.md' }
      }
    }
  })
  panel = await mount(panelModule, { host })
  const looks = () => {
    const borders = boxes(panel!.tree(), ({ radius }) => radius === 'md').map(({ props }) => props?.border ?? false)
    return panel!.findAll({ type: 'ListItem' }).map(({ props }, index) => [props.icon, borders[index]])
  }
  assert.deepEqual(looks(), [['lightbulb', false], ['hammer', 'warning'], ['check', 'accent']])

  for (const [index, buttons] of [[0, 0], [1, 0], [2, 1]] as const) {
    await panel.press(panel.findAll({ type: 'ListItem' })[index]!)
    assert.equal(panel.findAll({ type: 'Button', text: 'Done' }).length, buttons)
  }
  // The color stays while the idea is open.
  assert.deepEqual(looks()[2], ['check', 'accent'])

  await panel.press({ type: 'Button', text: 'Done' })
  assert.deepEqual(finished, [{ workspaceId: 'w1', file: 'sonar.md' }])
  assert.deepEqual(titles(), ['dish: dish', 'radar: radar'])
  assert.deepEqual([panel.errors, panel.warnings, panel.refusals], [[], [], []])
})

/** The chunks of the bar: how many ideas, in what color, how wide. */
const chunks = () => {
  const counts = panel!.findAll({ type: 'Text' })
  return boxes(panel!.tree(), ({ minWidth }) => minWidth === 24).map((chunk, index) => {
    const lines = boxes(chunk, ({ height }) => height === 2).map(({ props }) => props?.border)
    return [counts[index]?.text, [...new Set(lines)].join(), chunk.props?.width]
  })
}

test('the bar has a chunk per state, as wide as its share, counts new ideas as normal, and needs ideas to show', async () => {
  const worker = slowWorker(ready())
  panel = await mount(panelModule, { host: worker.host })
  assert.deepEqual(chunks(), [])

  await addWithoutWaiting('a')
  assert.deepEqual(chunks(), [['1', 'neutral', '100%']])

  const view = ready('a', 'dish', 'radar', 'sonar', 'ping', 'pong')
  view.ideas[1]!.state = 'building'
  for (const index of [2, 3]) view.ideas[index]!.state = 'ready'
  worker.view = view
  worker.added[0]!.save('a.md')
  await panel.settled()
  assert.deepEqual(chunks(), [['3', 'neutral', '50%'], ['1', 'warning', '17%'], ['2', 'accent', '33%']])
  assert.deepEqual([panel.errors, panel.warnings], [[], []])
})

test('pressing an expanded idea goes to its agent while it is being built, and shrinks it otherwise', async () => {
  const answer = ready('dish', 'radar', 'sonar')
  answer.ideas[1]!.state = 'building'
  answer.ideas[2]!.state = 'ready'
  const shown: unknown[] = []
  const host = mockHost({
    requests: {
      'ideas.list': () => answer,
      'ideas.showAgent': (input) => {
        shown.push(input)
        return { status: 'shown' }
      }
    }
  })
  panel = await mount(panelModule, { host })
  const press = (index: number) => panel!.press(panel!.findAll({ type: 'ListItem' })[index]!)
  const open = () => panel!.findAll({ type: 'IconButton', label: 'Archive' }).length
  for (const index of [0, 2]) {
    await press(index)
    assert.equal(open(), 1)
    assert.equal(panel.find({ label: 'Collapse' }), null)
    await press(index)
    assert.equal(open(), 0)
  }

  await press(1)
  assert.deepEqual(shown, [])
  await press(1)
  await press(1)
  assert.deepEqual(shown, [{ workspaceId: 'w1', file: 'radar.md' }, { workspaceId: 'w1', file: 'radar.md' }])
  assert.equal(open(), 1)
  await panel.press({ type: 'IconButton', label: 'Collapse' })
  assert.equal(open(), 0)
  assert.equal(shown.length, 2)
  assert.deepEqual([panel.errors, panel.warnings, panel.refusals], [[], [], []])
})

test("when an agent's pane is gone, the panel says so until the next press, and shows the idea as it is now", async () => {
  let answer = ready('radar')
  answer.ideas[0]!.state = 'building'
  const host = mockHost({
    requests: {
      'ideas.list': () => answer,
      'ideas.showAgent': () => {
        answer = ready('radar')
        throw hostError('action_failed', 'its pane is gone')
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.press({ type: 'ListItem' })
  await panel.press({ type: 'ListItem' })
  assert.ok(panel.find({ type: 'Text', text: /^Could not go to the agent working on radar\.md: .*its pane is gone/ }))
  assert.equal(panel.find({ type: 'ListItem' })!.props.icon, 'lightbulb')

  // The worker reports the change of state too, which must not wipe the message.
  await panel.post('ideas.changed', { workspaceId: 'w1' })
  assert.ok(panel.find({ type: 'Callout' }))
  await panel.press({ type: 'ListItem' })
  assert.equal(panel.find({ type: 'Callout' }), null)
})

// Runs in Node with the same runtime and checks Orca uses.
import { afterEach, assert, hostError, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panelModule from './panel'
import type { IdeasView } from './protocol'

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

const ready = (...titles: string[]): IdeasView => ({
  status: 'ready',
  workspaceId: 'w1',
  workspace: 'demo',
  ideas: titles.map((title) => ({ file: `${title}.md`, title, summary: '', modifiedAt: 0 }))
})

test('lists ideas, refreshes when the worker reports a change, and opens one', async () => {
  let answer = ready('sonar')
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

  await panel.press(items[0]!)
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
      'ideas.add': (input) => {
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

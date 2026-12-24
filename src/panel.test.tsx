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
  answer = { status: 'missing-folder', workspace: 'other' }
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

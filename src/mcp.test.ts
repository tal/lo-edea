// Runs src/mcp.ts as agents do: a separate process, started inside the project.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, assert, beforeEach, test } from 'orca/testing'

const SERVER = fileURLToPath(new URL('./mcp.ts', import.meta.url))
let checkout = ''

beforeEach(async () => {
  checkout = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-')))
  await mkdir(join(checkout, '.git'))
  await mkdir(join(checkout, 'src/deep'), { recursive: true })
})
afterEach(() => rm(checkout, { recursive: true, force: true }))

async function talk(...messages: object[]): Promise<any[]> {
  const server = spawn('node', [SERVER], { cwd: join(checkout, 'src/deep'), stdio: ['pipe', 'pipe', 'inherit'] })
  let output = ''
  server.stdout.on('data', (chunk) => (output += chunk))
  server.stdin.end(messages.map((message) => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`).join(''))
  const [code] = await once(server, 'close')
  assert.equal(code, 0)
  return output.trim().split('\n').map((line) => JSON.parse(line))
}

const add = (id: number, input: object) => ({
  id,
  method: 'tools/call',
  params: { name: 'add_idea', arguments: input }
})

test('an agent finds the tool and adds an idea to the root of its project', async () => {
  const [hello, list, added] = await talk(
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    add(3, { idea: 'Have sonar', details: 'It should:\n\n- ping\n- pong' })
  )
  assert.equal(hello.result.protocolVersion, '2025-06-18')
  assert.deepEqual(list.result.tools.map((tool: { name: string }) => tool.name), ['add_idea'])
  assert.deepEqual(added.result, {
    content: [{ type: 'text', text: 'Saved docs/ideas/have-sonar.md' }],
    isError: false
  })
  assert.match(
    await readFile(join(checkout, 'docs/ideas/have-sonar.md'), 'utf8'),
    /^# Have sonar\n\nIt should:\n\n- ping\n- pong\n\n_Captured .+ via Lo-Edea \(agent\)\._\n$/
  )
})

test('tells the agent what was wrong instead of writing a file', async () => {
  const answers = await talk(add(1, { idea: '  ' }), add(2, {}), { id: 3, method: 'nope' })
  assert.equal(answers[0].result.isError, true)
  assert.equal(answers[1].result.isError, true)
  assert.equal(answers[2].error.code, -32601)
  assert.ok(!(await readdir(checkout)).includes('docs'))
})

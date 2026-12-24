// MCP server that lets agents add ideas. Orca lists it for the agents it launches; each agent starts
// its own copy with plain `node`, in its own project, so this imports nothing Orca-specific.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { addIdea, IDEAS_FOLDER } from './ideas.ts'

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

const ADD_IDEA = {
  name: 'add_idea',
  title: 'Add idea',
  description:
    `Save an idea for the current project as a new Markdown file in its ${IDEAS_FOLDER}/ folder, where the user ` +
    'sees it in the Ideas panel. Use it when the user asks to save, note or remember an idea for this project. ' +
    'It only records the idea; it does not start any work.',
  inputSchema: {
    type: 'object',
    properties: {
      idea: { type: 'string', description: 'The idea in one line. Becomes the heading and the file name.' },
      details: { type: 'string', description: 'Optional Markdown with anything more worth keeping.' }
    },
    required: ['idea'],
    additionalProperties: false
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
}

type Request = { id?: string | number | null; method?: string; params?: Record<string, unknown> }

/** The checkout the agent works in: the closest folder up from where it started that Git knows. */
function findCheckout(start: string): string {
  for (let folder = start; ; folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) return folder
    if (dirname(folder) === folder) return start
  }
}

const say = (text: string, outcome: 'done' | 'failed') => ({
  content: [{ type: 'text', text }],
  isError: outcome === 'failed'
})

async function callAddIdea(input: unknown) {
  const { idea, details } = (input ?? {}) as { idea?: unknown; details?: unknown }
  if (typeof idea !== 'string') return say('`idea` must be a string.', 'failed')
  if (details !== undefined && typeof details !== 'string') return say('`details` must be a string.', 'failed')
  try {
    const file = await addIdea(findCheckout(process.cwd()), idea, { details, via: 'Lo-Edea (agent)' })
    return say(`Saved ${IDEAS_FOLDER}/${file}`, 'done')
  } catch (error) {
    return say(`Could not save the idea: ${error instanceof Error ? error.message : String(error)}`, 'failed')
  }
}

const rpcError = (code: number, message: string) => ({ error: { code, message } })

async function answer({ method, params }: Request): Promise<{ result: unknown } | ReturnType<typeof rpcError>> {
  switch (method) {
    case 'initialize': {
      const asked = String(params?.protocolVersion)
      return {
        result: {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'lo-edea', version: '0.1.0' }
        }
      }
    }
    case 'ping':
      return { result: {} }
    case 'tools/list':
      return { result: { tools: [ADD_IDEA] } }
    case 'tools/call':
      return params?.name === ADD_IDEA.name
        ? { result: await callAddIdea(params.arguments) }
        : rpcError(-32602, `Unknown tool: ${String(params?.name)}`)
    default:
      return rpcError(-32601, `Unknown method: ${String(method)}`)
  }
}

const send = (message: object): void => void process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue
  let request: Request | null
  try {
    request = JSON.parse(line)
  } catch {
    send({ id: null, ...rpcError(-32700, 'Not JSON') })
    continue
  }
  if (request === null || typeof request !== 'object' || Array.isArray(request)) {
    send({ id: null, ...rpcError(-32600, 'Not a request') })
    continue
  }
  // Without an id it is a notification, which gets no answer.
  if (request.id === undefined) continue
  send({ id: request.id, ...(await answer(request)) })
}

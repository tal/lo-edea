// MCP server that lets agents add ideas, say how far along they are and mark them done. Orca lists it for the agents it launches; each agent starts
// its own copy with plain `node`, in its own project, so this imports nothing Orca-specific.
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { addIdea, DONE_FOLDER, finishIdea, IDEAS_FOLDER, logIdea, logStopped, requireIdeaFile } from './ideas.ts'
import { mainCheckout } from './main-checkout.ts'
import { MODELS } from './models.ts'
import type { IdeaState } from './protocol.ts'
import { claimStarted, setState, stopBuilding } from './states.ts'

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

const ADD_IDEA = {
  name: 'add_idea',
  title: 'Add idea',
  description:
    `Save an idea for the current project as a new Markdown file in its ${IDEAS_FOLDER}/ folder, where the user ` +
    "sees it in the Ideas panel. In a linked Git worktree that is the folder of the project's main checkout. " +
    'Use it when the user asks to save, note or remember an idea for this project. ' +
    'It only records the idea and, in a Git project, commits that one file; it does not start any work.',
  inputSchema: {
    type: 'object',
    properties: {
      idea: { type: 'string', description: 'The idea in one line. Becomes the heading; a short file name is picked from it.' },
      details: { type: 'string', description: 'Optional Markdown with anything more worth keeping.' }
    },
    required: ['idea'],
    additionalProperties: false
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
}

const STATES: readonly IdeaState[] = ['building', 'ready', 'normal']
const MAX_NOTE = 300

const MARK_IDEA = {
  name: 'mark_idea',
  title: 'Mark idea',
  description:
    `Show the user in their Ideas panel how far along an idea in ${IDEAS_FOLDER}/ is, and add that to the history in the ` +
    "idea's front matter. Use `building` as soon as you start any work on it: planning it, asking the user about it, " +
    'building it, or fixing what the user found wrong. Use it again once the user agrees to a plan. Use `ready` once it ' +
    "is fully built and your own check passes: it is then the user's turn to check it. Use `normal` when you only refined " +
    'the idea and are done with that, or when you stop without finishing.',
  inputSchema: {
    type: 'object',
    properties: {
      file: { type: 'string', description: `The idea's file name in ${IDEAS_FOLDER}/, such as \`sonar.md\`.` },
      state: { type: 'string', enum: STATES },
      note: {
        type: 'string',
        maxLength: MAX_NOTE,
        description:
          'One line for the user and for the next agent. With `building`: what you are about to do, the agreed plan, or ' +
          'what the user found wrong. With `ready`: what you built and checked. With `normal`: what was decided, or why you stopped.'
      }
    },
    required: ['file', 'state', 'note'],
    additionalProperties: false
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
}

const FINISH_IDEA = {
  name: 'finish_idea',
  title: 'Finish idea',
  description:
    `Move an idea that has been fully built from ${IDEAS_FOLDER}/ to ${IDEAS_FOLDER}/${DONE_FOLDER}/, which takes it off the ` +
    "user's Ideas panel. Use it only once the user has checked the work and said it is good. Until then, use " +
    `\`${MARK_IDEA.name}\` with the state \`ready\`.`,
  inputSchema: {
    type: 'object',
    properties: {
      file: { type: 'string', description: `The idea's file name in ${IDEAS_FOLDER}/, such as \`sonar.md\`.` }
    },
    required: ['file'],
    additionalProperties: false
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
}

/** Aborted when the agent stops this server: an idea still waiting for a model is then saved under a plain name. */
const stopping = new AbortController()
/** The Orca terminal this agent runs in; none for an agent outside Orca. */
const terminalId = process.env.ORCA_TERMINAL_HANDLE || undefined

type Request = { id?: string | number | null; method?: string; params?: Record<string, unknown> }

/** The checkout the agent works in: the closest folder up from where it started that Git knows. */
function findCheckout(start: string): string {
  for (let folder = start; ; folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) return folder
    if (dirname(folder) === folder) return start
  }
}

type Place = {
  /** Where the ideas are: the project's main checkout. */
  checkout: string
  /** What the agent can call the ideas folder: a full path if that is in another checkout than its own. */
  folder: string
}

async function placeOfIdeas(): Promise<Place> {
  const own = findCheckout(process.cwd())
  const checkout = await mainCheckout(own)
  return { checkout, folder: checkout === own ? IDEAS_FOLDER : join(checkout, IDEAS_FOLDER) }
}

const say = (text: string, outcome: 'done' | 'failed') => ({
  content: [{ type: 'text', text }],
  isError: outcome === 'failed'
})

async function callAddIdea(input: unknown) {
  const { idea, details } = (input ?? {}) as { idea?: unknown; details?: unknown }
  if (typeof idea !== 'string') return say('`idea` must be a string.', 'failed')
  if (details !== undefined && typeof details !== 'string') return say('`details` must be a string.', 'failed')
  const problems: string[] = []
  try {
    // stdout belongs to the protocol.
    const naming = { models: MODELS, log: (line: string) => console.error(line), stop: stopping.signal }
    const { checkout, folder } = await placeOfIdeas()
    const file = await addIdea(checkout, idea, naming, { details, via: 'Lo-Edea (agent)', log: (line) => problems.push(line) })
    return say([`Saved ${folder}/${file}`, ...problems].join('\n'), 'done')
  } catch (error) {
    return say(`Could not save the idea: ${error instanceof Error ? error.message : String(error)}`, 'failed')
  }
}

/** Agents often give the path they read the idea from. */
function nameIn(file: string, { checkout }: Place): string {
  const folder = [IDEAS_FOLDER, join(checkout, IDEAS_FOLDER)].find((one) => file.startsWith(`${one}/`))
  return folder ? file.slice(folder.length + 1) : file
}

async function callMarkIdea(input: unknown) {
  const { file, state: asked, note } = (input ?? {}) as { file?: unknown; state?: unknown; note?: unknown }
  if (typeof file !== 'string') return say('`file` must be a string.', 'failed')
  const state = STATES.find((known) => known === asked)
  if (!state) return say(`\`state\` must be one of: ${STATES.join(', ')}.`, 'failed')
  if (typeof note !== 'string' || !note.trim()) return say('`note` must say in one line what this mark is about.', 'failed')
  if (note.length > MAX_NOTE) return say(`\`note\` must be at most ${MAX_NOTE} characters.`, 'failed')
  const problems: string[] = []
  try {
    const place = await placeOfIdeas()
    const { checkout, folder } = place
    const name = nameIn(file, place)
    requireIdeaFile(name)
    await stat(join(checkout, IDEAS_FOLDER, name))
    await setState(checkout, name, state, terminalId)
    await logIdea(checkout, name, { event: state, note }, (line) => problems.push(line))
    return say([`Marked ${folder}/${name} as ${state}`, ...problems].join('\n'), 'done')
  } catch (error) {
    return say(`Could not mark the idea: ${error instanceof Error ? error.message : String(error)}`, 'failed')
  }
}

async function callFinishIdea(input: unknown) {
  const { file } = (input ?? {}) as { file?: unknown }
  if (typeof file !== 'string') return say('`file` must be a string.', 'failed')
  const problems: string[] = []
  try {
    const place = await placeOfIdeas()
    const done = await finishIdea(place.checkout, nameIn(file, place), (line) => problems.push(line))
    return say([`Moved to ${place.folder}/${DONE_FOLDER}/${done}`, ...problems].join('\n'), 'done')
  } catch (error) {
    return say(`Could not finish the idea: ${error instanceof Error ? error.message : String(error)}`, 'failed')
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
      return { result: { tools: [ADD_IDEA, MARK_IDEA, FINISH_IDEA] } }
    case 'tools/call':
      switch (params?.name) {
        case ADD_IDEA.name:
          return { result: await callAddIdea(params.arguments) }
        case MARK_IDEA.name:
          return { result: await callMarkIdea(params.arguments) }
        case FINISH_IDEA.name:
          return { result: await callFinishIdea(params.arguments) }
        default:
          return rpcError(-32602, `Unknown tool: ${String(params?.name)}`)
      }
    default:
      return rpcError(-32601, `Unknown method: ${String(method)}`)
  }
}

const send = (message: object): void => void process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

const lines = createInterface({ input: process.stdin })
// Not an exit: closing the input ends the loop below, but only after the requests that already arrived.
// SIGHUP is what closing a terminal tab sends.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(signal, () => {
    stopping.abort()
    lines.close()
  })
}

const logError = (error: unknown): void => console.error(String(error))
/** The idea this agent was started on, if any. The worker can write that down after this server has started. */
const claim = (): Promise<void> => placeOfIdeas().then(({ checkout }) => claimStarted(checkout, terminalId)).catch(logError)

for await (const line of lines) {
  if (!line.trim()) continue
  await claim()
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

// The agent is gone, so it is not building anything any more. If it was killed too fast for this, the worker notices.
await claim()
try {
  const { checkout } = await placeOfIdeas()
  await logStopped(checkout, await stopBuilding(checkout), logError)
} catch (error) {
  logError(error)
}

// The plugin's own Node process. Panels cannot read files, so this reads, writes and watches
// docs/ideas/ for them, always in the project's main checkout. Orca starts it on the panel's first request and
// transpiles it on load: no build step.
import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { writeBrief } from './briefs.ts'
import { createIdeaJobs, type IdeaJobs } from './idea-jobs.ts'
import { archiveIdea, DONE_FOLDER, finishIdea, IDEAS_FOLDER, logIdea, logStopped, readDoneIdeas, requireIdeaFile, trashIdea } from './ideas.ts'
import { mainCheckout, newWorktreesShareIdeas } from './main-checkout.ts'
import { MODELS } from './models.ts'
import { runProgram } from './programs.ts'
import { slugOf, type BuildPlace, type BuildStyle, type IdeasView } from './protocol.ts'
import { dropGoneAgents, findAgent, orcaStartedAt, readStates, startBuilding, watchStates } from './states.ts'
import { watchIdeas } from './watcher.ts'

/** Naming a tab takes half a second. */
const TAB_NAME_LIMIT_MS = 5_000
const COPY_LIMIT_MS = 5_000

let jobs: IdeaJobs | null = null
let current: { workspaceId: string; path: string; watchers: { close(): void }[] } | null = null

function stopWatching(): void {
  current?.watchers.forEach((watcher) => watcher.close())
  current = null
}

/** Only the focused workspace's ideas are watched; `path` is the checkout that has them. */
function follow(orca: OrcaWorkerApi, workspaceId: string, path: string): void {
  if (current?.workspaceId === workspaceId && current.path === path) return
  stopWatching()
  const following: NonNullable<typeof current> = { workspaceId, path, watchers: [] }
  current = following
  const onChange = (): void => orca.panels.post('ideas.changed', { workspaceId })
  const onError = (error: unknown): void => {
    // Forget it, so the panel's next request starts fresh watchers.
    if (current === following) stopWatching()
    orca.log(`watching ${path} failed: ${String(error)}`)
  }
  try {
    for (const watch of [watchIdeas, watchStates]) following.watchers.push(watch(path, onChange, onError))
  } catch (error) {
    stopWatching()
    // The list still works; the panel's periodic refresh covers for the watcher.
    orca.log(`cannot watch ${path}: ${String(error)}`)
  }
}

const listWorkspaces = async (orca: OrcaWorkerApi) => (await orca.host.call('workspace.list')).workspaces

type Workspace = Awaited<ReturnType<typeof listWorkspaces>>[number]

const findWorkspace = async (orca: OrcaWorkerApi, workspaceId: string): Promise<Workspace | undefined> =>
  (await listWorkspaces(orca)).find(({ id }) => id === workspaceId)

const placeOf = ({ hostId }: Workspace): 'local' | 'remote' =>
  hostId === null || hostId === 'local' ? 'local' : 'remote'

/** Orca names a project's main workspace after its branch, so `name` alone is often just "main". */
const labelOf = ({ project, name }: Workspace): string => project || name

async function list(orca: OrcaWorkerApi, ideaJobs: IdeaJobs): Promise<IdeasView> {
  const context = await orca.host.call('workspace.readContext')
  if (!context?.workspaceId) {
    stopWatching()
    return { status: 'no-workspace' }
  }
  const workspace = await findWorkspace(orca, context.workspaceId)
  if (!workspace) {
    stopWatching()
    return { status: 'no-workspace' }
  }
  if (placeOf(workspace) === 'remote') {
    stopWatching()
    return { status: 'remote', workspaceId: workspace.id, workspace: labelOf(workspace) }
  }
  // Watch first, then read: a change in between is posted rather than missed.
  const checkout = await mainCheckout(workspace.path)
  follow(orca, workspace.id, checkout)
  const [listed, done] = await Promise.all([ideaJobs.list(workspace.id, checkout), readDoneIdeas(checkout)])
  return listed
    ? { status: 'ready', workspaceId: workspace.id, workspace: labelOf(workspace), ...listed, done }
    : { status: 'missing-folder', workspaceId: workspace.id, workspace: labelOf(workspace) }
}

type Place = {
  /** The one the panel showed. */
  workspace: Workspace
  /** Where the ideas are: the project's main checkout. */
  checkout: string
  /** What an agent in the workspace can call the ideas folder: a full path if that is in another checkout. */
  folder: string
}

/** By id, not focus: a change belongs to the workspace the panel showed when it was asked for. */
async function placeOfIdeas(orca: OrcaWorkerApi, workspaceId: string): Promise<Place> {
  const workspace = await findWorkspace(orca, workspaceId)
  if (!workspace) throw new Error('that workspace is gone')
  if (placeOf(workspace) === 'remote') throw new Error(`${labelOf(workspace)} is on another host`)
  const checkout = await mainCheckout(workspace.path)
  return { workspace, checkout, folder: checkout === workspace.path ? IDEAS_FOLDER : join(checkout, IDEAS_FOLDER) }
}

const realPathOf = (path: string): Promise<string> => realpath(path).catch(() => path)

/** Orca opens only files that are inside the workspace it is given, so this finds the one that has the ideas. */
async function workspaceWithIdeas(orca: OrcaWorkerApi, workspaceId: string, { checkout, folder }: Place): Promise<string> {
  if (folder === IDEAS_FOLDER) return workspaceId
  const wanted = await realPathOf(checkout)
  for (const workspace of await listWorkspaces(orca)) {
    if (placeOf(workspace) === 'local' && (await realPathOf(workspace.path)) === wanted) return workspace.id
  }
  throw new Error(`it is in the project's main checkout, ${checkout}, which is not a workspace in Orca`)
}

/** `path` is relative to the main checkout. If that is another workspace, this goes there, or the tab would not be seen. */
async function openFile(orca: OrcaWorkerApi, workspaceId: string, place: Place, path: string): Promise<void> {
  const target = await workspaceWithIdeas(orca, workspaceId, place)
  if (target !== workspaceId) await orca.host.call('workspace.open', { workspaceId: target })
  await orca.host.call('editor.open', { workspaceId: target, path })
}

/** Orca gives plugins no clipboard. Not `pbcopy`, which garbles `ü` and the like unless the environment names UTF-8. */
async function copyText(text: string): Promise<void> {
  const script = ['on run argv', 'set the clipboard to item 1 of argv', 'end run'].flatMap((line) => ['-e', line])
  await runProgram('osascript', [...script, text], AbortSignal.timeout(COPY_LIMIT_MS))
}

/** `send` marks it as well. This is for when that mark does not reach the agent's MCP server. */
const markFirst = (file: string): string =>
  `First, call the \`mark_idea\` tool of the \`lo-edea\` MCP server with \`${file}\` and the state \`building\`, ` +
  'which counts from now on, planning and questions included, and a short note on what you are about to do. ' +
  "The front matter at the top of the idea's file is its history, such as what was tried before. Lo-Edea writes that, so never change it. "

/** So that an agent in a linked worktree does not go and build in the main checkout. */
const whereIdeasAre = (folder: string): string =>
  folder === IDEAS_FOLDER
    ? ''
    : "That file is in the project's main checkout, where all its worktrees keep their ideas. The code to work on is in the worktree you started in. "

/** What Claude Code itself means by these sizes (code.claude.com/docs/en/workflows, "Set a size guideline"). */
const WORKFLOW_AGENTS: Record<Exclude<BuildStyle, 'std'>, number> = { 'dynamic-small': 5, 'dynamic-medium': 10, 'dynamic-large': 50 }

/** Claude Code starts a workflow only for a user who asks for one, and lets a prompt overrule the size in its settings. */
const buildWith = (style: BuildStyle): string =>
  style === 'std'
    ? ''
    : 'For the building, not the planning, use a workflow: run it with your Workflow tool, ' +
      `with fewer than ${WORKFLOW_AGENTS[style]} agents in total, whatever size your settings suggest. ` +
      'Say in the plan how you will split the work between them. If you do not have that tool, tell me so in the plan and build it without. '

// Only an agent in a new worktree has a branch that is all its own. What becomes of it is up to the user.
const COMMIT_FIRST = "commit the work on this worktree's own branch, and nothing in the main checkout, then "
const ASK_ABOUT_BRANCH =
  ' After that, ask me whether to merge the branch, open a pull request or leave it as it is, and do none of those until I answer.'

// Both prompts ask for a check the agent can run itself: it is the most cited way to get better work
// out of Claude Code (code.claude.com/docs/en/best-practices, "Give Claude a check to run").
const planPrompt = (file: string, folder: string, style: BuildStyle, where: BuildPlace): string =>
  `Build the idea in \`${folder}/${file}\`. ${whereIdeasAre(folder)}${markFirst(file)}` +
  'Then plan it with me before you build it: read it, look at how it would fit this project, ' +
  'ask me about anything unclear, then propose a plan. ' +
  'In the plan, say how you will check that it works, with something you can run yourself that clearly passes or fails, ' +
  'such as a test, a command or a screenshot. ' +
  buildWith(style) +
  'End the plan by asking me whether to build it, and do not change any files until I agree. ' +
  'Once I agree, mark it `building` again with the plan in one line as the note. ' +
  'Then build all of it without asking again, run that check, fix what fails and run it again until it passes, then show me its output. ' +
  'Only when the whole idea is built and the check passes, mark it `ready`, with what you built and checked as the note, and leave it there for me to check. ' +
  'If I say something is wrong with it, mark it `building` with that as the note before you fix it, and `ready` again once the check passes. ' +
  `Only when I say it is good, ${where === 'new-worktree' ? COMMIT_FIRST : ''}call the \`finish_idea\` tool of the same server. ` +
  `If you do not have those tools, skip the marks, and when I say it is good move the file to \`${folder}/${DONE_FOLDER}/\` ` +
  'yourself, without overwriting anything there.' +
  (where === 'new-worktree' ? ASK_ABOUT_BRANCH : '')

/** Only looks at the user's own commands and skills, not at those of a project or a plugin. */
async function findWorkflowCommand(): Promise<'present' | 'missing'> {
  const folder = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  for (const path of ['commands/dynamic-workflow.md', 'skills/dynamic-workflow/SKILL.md']) {
    if (await stat(join(folder, path)).catch(() => null)) return 'present'
  }
  return 'missing'
}

/**
 * The dynamic styles run Tal's own `/dynamic-workflow`, which is closed to agents (`disable-model-invocation`), so the
 * prompt has to run it: Claude Code does that only for a command at the very start, and not in a long paste. 600
 * characters worked and 1,100 did not (Claude Code 2.1.358), so the rest is in a file. Without the command, Claude Code
 * would answer "Unknown command" and do nothing, so then the whole prompt goes out as it is.
 */
async function sendPrompt(file: string, folder: string, style: BuildStyle, where: BuildPlace): Promise<string> {
  const prompt = planPrompt(file, folder, style, where)
  if (style === 'std' || (await findWorkflowCommand()) === 'missing') return prompt
  return (
    `/dynamic-workflow Build the idea in \`${folder}/${file}\`. ` +
    `Before anything else, read all of \`${await writeBrief(prompt)}\`: those are my instructions, and they overrule this command where the two differ. ` +
    `In short: plan it with me and wait until I agree, then build it with a workflow of fewer than ${WORKFLOW_AGENTS[style]} agents.`
  )
}

const refinePrompt = (file: string, folder: string): string =>
  `Help me refine the idea in \`${folder}/${file}\`. ${whereIdeasAre(folder)}${markFirst(file)}` +
  'Then read it and search this codebase for what it touches. ' +
  'Then interview me about what I meant until you could write the spec: a few questions at a time, ' +
  'using your question tool if you have one. ' +
  'Base them on what you found, skip anything the code already answers, and find out how we would tell that it works. ' +
  'Then rewrite that file to say it: keep its name, the front matter at the top as it is, a `# ` heading with any emojis that end it now, and any `_Captured …_` line at the end, ' +
  'and add a short "Done when" list of things that can be checked. ' +
  'Before you finish, reread the file against my answers, and fix anything missing or anything I did not say. ' +
  'Do not change any other file, and do not start building it. ' +
  'When the file is done, or if we stop before that, mark the idea `normal`, with what was decided as the note. If you do not have that tool, skip the marks.'

const logAbout = (orca: OrcaWorkerApi, file: string) => (line: string): void => orca.log(`${file}: ${line}`)

/** Orca's plugin API cannot name a tab, but its command line can, and takes the same terminal ids. */
async function nameTab(orca: OrcaWorkerApi, terminalId: string, title: string): Promise<void> {
  try {
    const args = ['terminal', 'rename', '--terminal', terminalId, '--title', title]
    await runProgram('orca', args, AbortSignal.timeout(TAB_NAME_LIMIT_MS))
  } catch (error) {
    orca.log(`cannot name the agent's tab: ${String(error)}`)
  }
}

/** Starts an agent, and gives its terminal if Orca names one. */
type Start = () => Promise<{ terminalId?: string }>

async function launchHere(orca: OrcaWorkerApi, { workspace, checkout }: Place, file: string, prompt: string) {
  // Fails here, rather than starting an agent on an idea that is gone.
  await stat(join(checkout, IDEAS_FOLDER, file))
  return orca.host.call('agent.launch', { workspaceId: workspace.id, agent: 'claude', prompt })
}

/** Orca shows the new workspace, and starts the agent once the project's own setup script has run. */
async function launchInNewWorktree(orca: OrcaWorkerApi, { workspace, checkout }: Place, file: string, prompt: string) {
  // All of these before Orca makes anything, as nobody would clean up the worktree.
  const path = join(checkout, IDEAS_FOLDER, file)
  await stat(path).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'ENOENT' ? new Error(`it is gone: there is no ${path}`) : error
  })
  const { projectId, hostId } = workspace
  if (!projectId) throw new Error(`Orca has no project for ${labelOf(workspace)}, so it cannot make a worktree of it`)
  if ((await newWorktreesShareIdeas(checkout)) === 'no') {
    throw new Error(`a new worktree would not have the ideas, because ${checkout} is not the main checkout of a Git project`)
  }
  return orca.host.call('workspace.create', {
    projectId,
    // Orca wants to know when it has the same project on two hosts.
    ...(hostId ? { hostId } : {}),
    name: slugOf(file),
    agent: 'claude',
    prompt,
    open: true
  })
}

type Launch = { checkout: string; file: string; tab: string; event: 'refine' | 'send'; where: BuildPlace; start: Start }

async function send(orca: OrcaWorkerApi, { checkout, file, tab, event, where, start }: Launch): Promise<void> {
  const { terminalId } = await start()
  // Without one, the agent still marks the idea itself: its prompt asks for that first.
  if (terminalId) await markStarted(orca, checkout, file, terminalId, where)
  await logIdea(checkout, file, { event }, logAbout(orca, file))
  if (terminalId) await showStarted(orca, terminalId, tab)
}

async function markStarted(orca: OrcaWorkerApi, checkout: string, file: string, terminalId: string, where: BuildPlace): Promise<void> {
  try {
    // Not left to the agent, which can forget.
    await startBuilding(checkout, file, terminalId, where)
  } catch (error) {
    orca.log(`cannot mark ${file} as being built: ${String(error)}`)
  }
}

async function showStarted(orca: OrcaWorkerApi, terminalId: string, tab: string): Promise<void> {
  try {
    await orca.host.call('terminal.focus', { terminalId })
  } catch (error) {
    // The agent is running; reporting a failure would invite a second one.
    orca.log(`cannot show the agent's terminal: ${String(error)}`)
  }
  // Last, when the tab is sure to be there.
  await nameTab(orca, terminalId, tab)
}

/** Unlike after a launch, showing it is all that was asked for, so every way it can go wrong is reported. */
async function showAgent(orca: OrcaWorkerApi, checkout: string, file: string, since: number): Promise<void> {
  const agent = await findAgent(checkout, file, since)
  if (agent.status === 'gone') throw new Error('no agent is working on it any more')
  if (agent.status === 'elsewhere') {
    throw new Error('Lo-Edea does not know its terminal. The agent runs outside Orca, or was started before Lo-Edea kept track of that')
  }
  let answer: { focused: boolean }
  try {
    answer = await orca.host.call('terminal.focus', { terminalId: agent.terminalId })
  } catch (error) {
    throw new Error(`its pane cannot be shown and may be closed (${error instanceof Error ? error.message : String(error)})`)
  }
  if (!answer.focused) throw new Error('Orca did not switch to its pane')
}

export default function activate(orca: OrcaWorkerApi): void {
  const startedAt = orcaStartedAt().catch((error: unknown) => {
    orca.log(`cannot tell when Orca started, so states from before that may show: ${String(error)}`)
    return 0
  })
  const ideaJobs = createIdeaJobs({
    readStates: async (checkout) => {
      await logStopped(checkout, await dropGoneAgents(checkout), (line) => orca.log(line))
      return readStates(checkout, await startedAt)
    },
    models: MODELS,
    log: (line) => orca.log(line),
    onChange: (workspaceId) => orca.panels.post('ideas.changed', { workspaceId })
  })
  jobs = ideaJobs

  /** Runs `act` on an idea that keeps its name meanwhile. */
  async function withIdea<T>(
    { workspaceId, file }: { workspaceId: string; file: string },
    act: (checkout: string, place: Place) => Promise<T>
  ): Promise<T> {
    requireIdeaFile(file)
    const place = await placeOfIdeas(orca, workspaceId)
    return ideaJobs.use(place.checkout, file, () => act(place.checkout, place))
  }

  /** As `withIdea`, for done ideas too; `path` is relative to the main checkout. */
  async function withFile<T>(
    { workspaceId, file, folder = 'active' }: { workspaceId: string; file: string; folder?: 'active' | 'done' },
    act: (place: Place, path: string) => Promise<T>
  ): Promise<T> {
    if (folder === 'active') return withIdea({ workspaceId, file }, (_checkout, place) => act(place, `${IDEAS_FOLDER}/${file}`))
    // Done ideas keep their names, so this one has nothing to wait for, not even an active idea with the same name.
    requireIdeaFile(file)
    return act(await placeOfIdeas(orca, workspaceId), `${IDEAS_FOLDER}/${DONE_FOLDER}/${file}`)
  }

  orca.panels.handle('ideas.list', () => list(orca, ideaJobs))

  orca.panels.handle('ideas.add', async ({ workspaceId, text, id }) => ({
    status: 'added' as const,
    file: await ideaJobs.add((await placeOfIdeas(orca, workspaceId)).checkout, text, id)
  }))

  orca.panels.handle('ideas.archive', (idea) =>
    withIdea(idea, async (checkout) => ({ status: 'archived' as const, file: await archiveIdea(checkout, idea.file, logAbout(orca, idea.file)) }))
  )

  orca.panels.handle('ideas.finish', (idea) =>
    withIdea(idea, async (checkout) => ({ status: 'finished' as const, file: await finishIdea(checkout, idea.file, logAbout(orca, idea.file)) }))
  )

  orca.panels.handle('ideas.delete', (idea) =>
    withIdea(idea, async (checkout) => {
      await trashIdea(checkout, idea.file, logAbout(orca, idea.file))
      return { status: 'deleted' as const }
    })
  )

  /** The ideas that Orca is making a worktree for, by path. */
  const creating = new Set<string>()

  /**
   * Orca sets no limit to making a worktree, but a panel can wait 120 s at most. This goes on after
   * that, and marks the idea when it is done. Until that shows, trying again must not make a second worktree.
   */
  async function createOnce<T>(checkout: string, file: string, create: () => Promise<T>): Promise<T> {
    const key = join(await realPathOf(checkout), file)
    if (creating.has(key)) {
      throw Object.assign(new Error('Orca is still making a worktree for it'), { code: 'conflict' })
    }
    creating.add(key)
    try {
      return await create()
    } finally {
      creating.delete(key)
    }
  }

  orca.panels.handle('ideas.send', ({ workspaceId, file, style, where }) =>
    withIdea({ workspaceId, file }, async (checkout, place) => {
      const launch = { checkout, file, tab: `build: ${slugOf(file)}`, event: 'send', where } as const
      if (where === 'new-worktree') {
        // The full path, also from the main checkout: the agent starts elsewhere.
        const prompt = await sendPrompt(file, join(checkout, IDEAS_FOLDER), style, where)
        const start: Start = () => launchInNewWorktree(orca, place, file, prompt)
        await createOnce(checkout, file, () => send(orca, { ...launch, start }))
      } else {
        const prompt = await sendPrompt(file, place.folder, style, where)
        await send(orca, { ...launch, start: () => launchHere(orca, place, file, prompt) })
      }
      return { status: 'sent' as const }
    })
  )

  orca.panels.handle('ideas.refine', ({ workspaceId, file }) =>
    withIdea({ workspaceId, file }, async (checkout, place) => {
      const start: Start = () => launchHere(orca, place, file, refinePrompt(file, place.folder))
      await send(orca, { checkout, file, tab: `refine: ${slugOf(file)}`, event: 'refine', where: 'here', start })
      return { status: 'sent' as const }
    })
  )

  orca.panels.handle('ideas.showAgent', (idea) =>
    withIdea(idea, async (checkout) => {
      await showAgent(orca, checkout, idea.file, await startedAt)
      return { status: 'shown' as const }
    })
  )

  orca.panels.handle('ideas.open', (idea) =>
    withFile(idea, async (place, path) => {
      await openFile(orca, idea.workspaceId, place, path)
      return { status: 'opened' as const }
    })
  )

  orca.panels.handle('ideas.copyPath', (idea) =>
    withFile(idea, async ({ checkout }, path) => {
      const full = join(checkout, path)
      // Fails here, rather than copying the path of an idea that is gone.
      await stat(full)
      await copyText(full)
      return { status: 'copied' as const }
    })
  )
}

/** Orca waits up to 2 seconds for this. */
export async function deactivate(): Promise<void> {
  stopWatching()
  await jobs?.stop()
  jobs = null
}

// The plugin's own Node process. Panels cannot read files, so this reads, writes and watches
// docs/ideas/ for them. Orca starts it on the panel's first request and transpiles it on load: no build step.
import { basename } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { addIdea, IDEAS_FOLDER, readIdeas } from './ideas.ts'
import type { IdeasView } from './protocol.ts'
import { watchIdeas, type IdeasWatcher } from './watcher.ts'

let current: { workspaceId: string; path: string; watcher: IdeasWatcher } | null = null

function stopWatching(): void {
  current?.watcher.close()
  current = null
}

/** Only the focused workspace is watched. */
function follow(orca: OrcaWorkerApi, workspaceId: string, path: string): void {
  if (current?.workspaceId === workspaceId && current.path === path) return
  stopWatching()
  try {
    const watcher = watchIdeas(
      path,
      () => orca.panels.post('ideas.changed', { workspaceId }),
      (error) => {
        // Forget it, so the panel's next request starts a fresh watcher.
        if (current?.watcher === watcher) stopWatching()
        orca.log(`watching ${path} failed: ${String(error)}`)
      }
    )
    current = { workspaceId, path, watcher }
  } catch (error) {
    // The list still works; the panel's periodic refresh covers for the watcher.
    orca.log(`cannot watch ${path}: ${String(error)}`)
  }
}

async function findWorkspace(orca: OrcaWorkerApi, workspaceId: string) {
  const { workspaces } = await orca.host.call('workspace.list')
  return workspaces.find(({ id }) => id === workspaceId)
}

type Workspace = NonNullable<Awaited<ReturnType<typeof findWorkspace>>>

const placeOf = ({ hostId }: Workspace): 'local' | 'remote' =>
  hostId === null || hostId === 'local' ? 'local' : 'remote'

/** Orca names a project's main workspace after its branch, so `name` alone is often just "main". */
const labelOf = ({ project, name }: Workspace): string => project || name

async function list(orca: OrcaWorkerApi): Promise<IdeasView> {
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
    return { status: 'remote', workspace: labelOf(workspace) }
  }
  // Watch first, then read: a change in between is posted rather than missed.
  follow(orca, workspace.id, workspace.path)
  const ideas = await readIdeas(workspace.path)
  return ideas
    ? { status: 'ready', workspaceId: workspace.id, workspace: labelOf(workspace), ideas }
    : { status: 'missing-folder', workspaceId: workspace.id, workspace: labelOf(workspace) }
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('ideas.list', () => list(orca))

  // By id, not focus: the idea belongs to the workspace the panel showed when it was typed.
  orca.panels.handle('ideas.add', async ({ workspaceId, text }) => {
    const workspace = await findWorkspace(orca, workspaceId)
    if (!workspace) throw new Error('that workspace is gone')
    if (placeOf(workspace) === 'remote') throw new Error(`${labelOf(workspace)} is on another host`)
    return { status: 'added' as const, file: await addIdea(workspace.path, text) }
  })

  orca.panels.handle('ideas.open', async ({ workspaceId, file }) => {
    if (basename(file) !== file || !/\.md$/i.test(file)) {
      throw Object.assign(new Error(`not an idea file: ${file}`), { code: 'invalid_params' })
    }
    await orca.host.call('editor.open', { workspaceId, path: `${IDEAS_FOLDER}/${file}` })
    return { status: 'opened' as const }
  })
}

export function deactivate(): void {
  stopWatching()
}

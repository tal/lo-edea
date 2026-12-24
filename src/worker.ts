// The plugin's own Node process. Panels cannot read files, so this reads and watches docs/ideas/
// for them. Orca starts it on the panel's first request and transpiles it on load: no build step.
import { basename } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { IDEAS_FOLDER, readIdeas } from './ideas.ts'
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

async function list(orca: OrcaWorkerApi): Promise<IdeasView> {
  const context = await orca.host.call('workspace.readContext')
  if (!context?.workspaceId) {
    stopWatching()
    return { status: 'no-workspace' }
  }
  const { workspaces } = await orca.host.call('workspace.list')
  const workspace = workspaces.find(({ id }) => id === context.workspaceId)
  if (!workspace) {
    stopWatching()
    return { status: 'no-workspace' }
  }
  if (workspace.hostId !== null && workspace.hostId !== 'local') {
    stopWatching()
    return { status: 'remote', workspace: workspace.name }
  }
  // Watch first, then read: a change in between is posted rather than missed.
  follow(orca, workspace.id, workspace.path)
  const ideas = await readIdeas(workspace.path)
  return ideas
    ? { status: 'ready', workspaceId: workspace.id, workspace: workspace.name, ideas }
    : { status: 'missing-folder', workspace: workspace.name }
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('ideas.list', () => list(orca))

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

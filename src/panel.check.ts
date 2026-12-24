// `orca plugin check` renders the panel once per scenario, with the real worker reading fixtures/.
import { defineCheck, hostError } from 'orca/testing'

const focused = (name: string, hostId: string | null = null) => ({
  results: {
    'workspace.readContext': { workspaceId: `w-${name}`, branch: 'main', displayName: name, terminals: [] },
    'workspace.list': {
      workspaces: [
        {
          id: `w-${name}`,
          kind: 'worktree',
          name,
          path: new URL(`../fixtures/${name}`, import.meta.url).pathname,
          branch: 'main',
          hostId
        }
      ],
      truncated: false
    }
  }
})

export default defineCheck({
  busy: focused('busy'),
  missingFolder: focused('bare'),
  remote: focused('busy', 'ssh:somewhere'),
  noWorkspace: { results: { 'workspace.readContext': null } },
  failed: { requests: { 'ideas.list': () => { throw hostError('unavailable', 'The worker is not running') } } }
})

// `orca plugin check` renders the panel once per scenario, with the real worker reading fixtures/.
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineCheck, hostError, stored } from 'orca/testing'

// A fixture with a long name would otherwise be renamed for real, by a real model.
process.env.LO_EDEA_PROGRAMS = ''
// Keeps the worker from making folders among the real states.
process.env.LO_EDEA_STATES = join(tmpdir(), 'lo-edea-check-states')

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
  // Answered here, not by the worker, which would be done naming before the picture is taken.
  naming: {
    requests: {
      'ideas.list': () => ({
        status: 'ready',
        workspaceId: 'w-busy',
        workspace: 'busy',
        ideas: [
          {
            file: 'show-the-depth-under-the-boat-as-a-graph.md',
            title: 'Show the depth under the boat as a graph',
            emoji: '',
            summary: 'With the last hour in it, so a slope is easy to see.',
            modifiedAt: 2,
            naming: 'running',
            state: 'normal'
          },
          { file: 'radar-sonar.md', title: 'have radar and sonar', emoji: '📡🚢', summary: '', modifiedAt: 1, naming: 'idle', state: 'normal' }
        ],
        done: [],
        added: []
      })
    }
  },
  // Answered here too: the worker takes these from what agents report.
  states: {
    requests: {
      'ideas.list': () => ({
        status: 'ready',
        workspaceId: 'w-busy',
        workspace: 'busy',
        ideas: [
          { file: 'depth-graph.md', title: 'Show the depth as a graph', emoji: '📉🌊', summary: '', modifiedAt: 3, naming: 'idle', state: 'normal' },
          { file: 'rain-drop-icon.md', title: 'An icon with a rain drop', emoji: '🌧️💧🎨', summary: '', modifiedAt: 2, naming: 'idle', state: 'building' },
          { file: 'radar-sonar.md', title: 'have radar and sonar', emoji: '📡🚢', summary: '', modifiedAt: 1, naming: 'idle', state: 'ready' }
        ],
        done: [],
        added: []
      })
    }
  },
  // Answered here too, as files would get older than the days in the filter.
  done: {
    persisted: { plugin: { filters: stored({ 'w-busy': { shown: ['building', 'done'], days: 7 } }, 2) } },
    requests: {
      'ideas.list': () => ({
        status: 'ready',
        workspaceId: 'w-busy',
        workspace: 'busy',
        ideas: [
          { file: 'depth-graph.md', title: 'Show the depth as a graph', emoji: '📉🌊', summary: '', modifiedAt: 3, naming: 'idle', state: 'normal' },
          { file: 'rain-drop-icon.md', title: 'An icon with a rain drop', emoji: '🌧️💧🎨', summary: '', modifiedAt: 2, naming: 'idle', state: 'building' }
        ],
        done: [
          { file: 'radar-sonar.md', title: 'have radar and sonar', emoji: '📡🚢', summary: 'Both on one screen, with a switch for each.', modifiedAt: 1, doneAt: Date.now() - 3 * 3_600_000 },
          { file: 'anchor-alarm.md', title: 'Warn when the anchor drags', emoji: '⚓🚨', summary: '', modifiedAt: 1, doneAt: Date.now() - 6 * 86_400_000 },
          { file: 'tide-table.md', title: 'Too old for this filter', emoji: '🌊📅', summary: '', modifiedAt: 1, doneAt: Date.now() - 8 * 86_400_000 }
        ],
        added: []
      })
    }
  },
  missingFolder: focused('bare'),
  remote: focused('busy', 'ssh:somewhere'),
  noWorkspace: { results: { 'workspace.readContext': null } },
  failed: { requests: { 'ideas.list': () => { throw hostError('unavailable', 'The worker is not running') } } }
})

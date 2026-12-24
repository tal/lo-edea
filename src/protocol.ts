// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.

export type Idea = {
  /** File name inside docs/ideas/, such as `have-radar-and-sonar.md`. */
  file: string
  title: string
  /** First paragraph that says more than the title; empty when there is none. */
  summary: string
  modifiedAt: number
}

/** `workspace` is what to call it on screen: the project's name when Orca knows it. */
export type IdeasView =
  | { status: 'ready'; workspaceId: string; workspace: string; ideas: Idea[] }
  /** The workspace has no docs/ideas/ folder (yet: the worker watches for it). */
  | { status: 'missing-folder'; workspaceId: string; workspace: string }
  /** The workspace is on another host, where the worker cannot read files. */
  | { status: 'remote'; workspace: string }
  | { status: 'no-workspace' }

declare module 'orca' {
  interface PluginRequests {
    /** The focused workspace's ideas. Also points the watcher at that workspace. */
    'ideas.list': { output: IdeasView }
    /** Writes a new idea file, creating docs/ideas/ if needed. */
    'ideas.add': { input: { workspaceId: string; text: string }; output: { status: 'added'; file: string } }
    /** Opens one idea in an Orca editor tab. */
    'ideas.open': { input: { workspaceId: string; file: string }; output: { status: 'opened' } }
  }
  interface PluginPanelEvents {
    /** Something under docs/ideas/ changed: ask for `ideas.list` again. */
    'ideas.changed': { workspaceId: string }
  }
}

// Watches one checkout's docs/ideas/. While the folder does not exist it watches the closest
// parent that does, so creating docs/ideas/ is noticed too.
import { statSync, watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'

const DEBOUNCE_MS = 150

export type IdeasWatcher = { close(): void }

/** The deepest folder that exists; the inode tells a recreated folder from the one watched. */
function closestFolder(checkout: string): { path: string; inode: number } | null {
  for (const path of [join(checkout, 'docs', 'ideas'), join(checkout, 'docs'), checkout]) {
    const stats = statSync(path, { throwIfNoEntry: false })
    if (stats?.isDirectory()) return { path, inode: stats.ino }
  }
  return null
}

export function watchIdeas(
  checkout: string,
  onChange: () => void,
  onError: (error: unknown) => void
): IdeasWatcher {
  let watcher: FSWatcher | null = null
  let watched = ''
  let timer: ReturnType<typeof setTimeout> | undefined

  const stop = (): void => {
    watcher?.close()
    watcher = null
    watched = ''
  }

  const arm = (): void => {
    const folder = closestFolder(checkout)
    const next = folder ? `${folder.inode}:${folder.path}` : ''
    if (next === watched) return
    stop()
    if (!folder) return
    watcher = watch(folder.path, () => {
      clearTimeout(timer)
      timer = setTimeout(settle, DEBOUNCE_MS)
    })
    watcher.on('error', (error) => {
      stop()
      onError(error)
    })
    watched = next
  }

  const settle = (): void => {
    try {
      arm()
    } catch (error) {
      onError(error)
    }
    onChange()
  }

  arm()
  return {
    close() {
      clearTimeout(timer)
      stop()
    }
  }
}

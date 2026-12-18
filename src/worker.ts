// The plugin worker: answers the panel's `items.snapshot` request by running the local `orca`
// CLI. It keeps a short in-memory cache and dedupes concurrent requests so auto-refresh never
// piles up CLI processes.
import type { OrcaWorkerApi } from 'orca/worker'
import { collectBoard, type CollectOptions } from './board'
import { createRunOrca, type RunOrca } from './orca-cli'
import type { BoardSnapshot } from './protocol'

export interface WorkerDeps {
  run: RunOrca
  now?: () => number
  cacheTtlMs?: number
  collect?: Omit<CollectOptions, 'now'>
}

const DEFAULT_CACHE_TTL_MS = 15_000

/** Builds the worker's activate function with an injectable CLI runner (used by tests). */
export function createWorker(deps: WorkerDeps): (orca: OrcaWorkerApi) => void {
  const now = deps.now ?? Date.now
  const cacheTtlMs = deps.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
  let cache: { snapshot: BoardSnapshot; at: number } | null = null
  let inFlight: Promise<BoardSnapshot> | null = null

  return function activate(orca: OrcaWorkerApi): void {
    orca.panels.handle('items.snapshot', async (input) => {
      const force = input?.force === true
      if (!force && cache && now() - cache.at < cacheTtlMs) return cache.snapshot
      if (inFlight) return inFlight

      const task = (async (): Promise<BoardSnapshot> => {
        try {
          const snapshot = await collectBoard(deps.run, { ...deps.collect, now })
          cache = { snapshot, at: now() }
          if (snapshot.partialErrors.length > 0) {
            orca.log(
              `items.snapshot: ${snapshot.partialErrors.length} bot(s) failed: ${snapshot.partialErrors
                .map((entry) => entry.bot)
                .join(', ')}`
            )
          }
          return snapshot
        } finally {
          inFlight = null
        }
      })()
      inFlight = task
      return task
    })
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  createWorker({ run: createRunOrca() })(orca)
}

// `orca plugin check` renders the panel once per scenario against a stand-in host.
// Every request is stubbed with fake demo data, so check never runs the real orca CLI.
import { defineCheck, hostError } from 'orca/testing'
import { demoSnapshot } from './mock'
import type { BoardSnapshot } from './protocol'

const emptySnapshot: BoardSnapshot = {
  items: [],
  bots: [],
  fetchedAt: Date.now() - 5_000,
  durationMs: 12,
  pages: 1,
  partialErrors: [],
  warnings: []
}

export default defineCheck({
  populated: {
    requests: { 'items.snapshot': () => demoSnapshot() }
  },
  empty: {
    requests: { 'items.snapshot': () => emptySnapshot }
  },
  closedShown: {
    persisted: { plugin: { showClosed: true } },
    requests: { 'items.snapshot': () => demoSnapshot() }
  },
  dark: {
    theme: 'dark',
    requests: { 'items.snapshot': () => demoSnapshot() }
  },
  partial: {
    requests: {
      'items.snapshot': () => ({
        ...demoSnapshot(),
        partialErrors: [{ bot: 'Cinder', message: 'No bot named Cinder' }],
        warnings: ['Cinder 的工单超过 20 页上限，只取了前 20 页']
      })
    }
  },
  error: {
    requests: {
      'items.snapshot': () => {
        throw hostError('unavailable', '找不到 orca 命令（演示错误）')
      }
    }
  }
})

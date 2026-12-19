// `orca plugin check` renders the panel once per scenario against a stand-in host.
// Every request is stubbed with fake demo data, so check never runs the real orca CLI.
import { defineCheck, hostError } from 'orca/testing'
import { demoDetail, demoLongDetail, demoLongSnapshot, demoSnapshot } from './mock'
import type { BoardSnapshot, MutationResult } from './protocol'

const emptySnapshot: BoardSnapshot = {
  items: [],
  bots: [],
  fetchedAt: Date.now() - 5_000,
  durationMs: 12,
  pages: 1,
  partialErrors: [],
  warnings: []
}

function ok(message: string, itemNumber?: number): MutationResult {
  return itemNumber === undefined ? { ok: true, message } : { ok: true, message, itemNumber }
}

const demoRequests = () => ({
  'items.snapshot': () => demoSnapshot(),
  'items.detail': (input: { number: number }) => demoDetail(input.number),
  'items.comment': () => ok('已评论 #12'),
  'items.setStatus': () => ok('已把 #12 改为 进行中'),
  'items.update': () => ok('已保存 #12 的修改'),
  'items.reassign': () => ok('已把 #12 转派给主人'),
  'items.add': () => ok('已在 Ada 新建工单 #26', 26)
})

export default defineCheck({
  populated: {
    requests: demoRequests()
  },
  empty: {
    requests: {
      ...demoRequests(),
      'items.snapshot': () => emptySnapshot
    }
  },
  closedShown: {
    persisted: { plugin: { showClosed: true } },
    requests: demoRequests()
  },
  detail: {
    persisted: { plugin: { selectedItem: 12 } },
    requests: demoRequests()
  },
  detailWaiting: {
    persisted: { plugin: { selectedItem: 7 } },
    requests: demoRequests()
  },
  detailLong: {
    persisted: { plugin: { selectedItem: 171 } },
    requests: {
      ...demoRequests(),
      'items.snapshot': () => demoLongSnapshot(),
      'items.detail': (input: { number: number }) =>
        input.number === 171 ? demoLongDetail() : demoDetail(input.number)
    }
  },
  detailClosed: {
    persisted: { plugin: { selectedItem: 3, showClosed: true } },
    requests: demoRequests()
  },
  detailCanceled: {
    persisted: { plugin: { selectedItem: 4, showClosed: true } },
    requests: demoRequests()
  },
  detailError: {
    persisted: { plugin: { selectedItem: 12 } },
    requests: {
      ...demoRequests(),
      'items.detail': () => {
        throw hostError('unavailable', '找不到工单（演示错误）')
      }
    }
  },
  dark: {
    theme: 'dark',
    requests: demoRequests()
  },
  partial: {
    requests: {
      ...demoRequests(),
      'items.snapshot': () => ({
        ...demoSnapshot(),
        partialErrors: [{ bot: 'Cinder', message: 'No bot named Cinder' }],
        warnings: ['Cinder 的工单超过 20 页上限，只取了前 20 页']
      })
    }
  },
  error: {
    requests: {
      ...demoRequests(),
      'items.snapshot': () => {
        throw hostError('unavailable', '找不到 orca 命令（演示错误）')
      }
    }
  }
})

import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createWorker } from './worker'

const BOT_LIST = JSON.stringify({
  ok: true,
  result: { bots: [{ id: 'b1', name: 'Ada', agent: 'pi', paused: false }] }
})

const ITEM_PAGE = JSON.stringify({
  ok: true,
  result: {
    botName: 'Ada',
    items: [
      {
        uid: 'u1',
        number: 1,
        title: 'Demo item',
        status: 'waiting',
        wait: { text: '等回复', at: 5 },
        updatedAt: 5
      }
    ]
  }
})

function makeRunner() {
  let botListCalls = 0
  let itemCalls = 0
  let delay: Promise<void> | null = null
  const run = async (args: string[]): Promise<string> => {
    if (args[0] === 'bot' && args[1] === 'list') {
      botListCalls += 1
      if (delay) await delay
      return BOT_LIST
    }
    if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
      itemCalls += 1
      if (delay) await delay
      return ITEM_PAGE
    }
    throw new Error(`unexpected args ${args.join(' ')}`)
  }
  return {
    run,
    counts: () => ({ botListCalls, itemCalls }),
    setDelay(promise: Promise<void> | null) {
      delay = promise
    }
  }
}

test('caches a snapshot, bypasses it on force and notifies nothing else', async () => {
  let now = 1_000
  const runner = makeRunner()
  const factory = createWorker({ run: runner.run, now: () => now, cacheTtlMs: 10_000 })
  const worker = await mountWorker({ default: factory }, { host: mockHost() })

  const first = await worker.request('items.snapshot', { force: false })
  assert.equal(first.items.length, 1)
  assert.equal(first.items[0].waitText, '等回复')
  assert.equal(runner.counts().botListCalls, 1)
  assert.equal(runner.counts().itemCalls, 1)

  // Inside the TTL: served from the worker's memory, no CLI calls.
  await worker.request('items.snapshot', { force: false })
  assert.equal(runner.counts().botListCalls, 1)

  // Force bypasses the cache (manual refresh).
  await worker.request('items.snapshot', { force: true })
  assert.equal(runner.counts().botListCalls, 2)

  // After the TTL expires a normal request fetches again.
  now += 11_000
  await worker.request('items.snapshot', { force: false })
  assert.equal(runner.counts().botListCalls, 3)

  assert.deepEqual(worker.refusals, [])
  assert.deepEqual(worker.posts, [])
  await worker.deactivate()
})

test('dedupes concurrent requests into one CLI run', async () => {
  const runner = makeRunner()
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  runner.setDelay(gate)
  const factory = createWorker({ run: runner.run, now: () => 1_000 })
  const worker = await mountWorker({ default: factory }, { host: mockHost() })

  const p1 = worker.request('items.snapshot', { force: true })
  const p2 = worker.request('items.snapshot', { force: true })
  release()
  const [a, b] = await Promise.all([p1, p2])
  assert.equal(runner.counts().botListCalls, 1)
  assert.deepEqual(a.items, b.items)
  await worker.deactivate()
})

test('reports partial bot failures in the snapshot and logs them', async () => {
  const run = async (args: string[]): Promise<string> => {
    if (args[0] === 'bot' && args[1] === 'list') {
      return JSON.stringify({
        ok: true,
        result: {
          bots: [
            { id: 'b1', name: 'Good', agent: 'pi', paused: false },
            { id: 'b2', name: 'Bad', agent: 'pi', paused: false }
          ]
        }
      })
    }
    const bot = args[args.indexOf('--bot') + 1]
    if (bot === 'Bad') throw new Error('No bot named Bad')
    return JSON.stringify({
      ok: true,
      result: { botName: 'Good', items: [{ uid: 'u1', number: 1, title: 'OK', status: 'planned', updatedAt: 1 }] }
    })
  }
  const factory = createWorker({ run, now: () => 1_000 })
  const worker = await mountWorker({ default: factory }, { host: mockHost() })
  const snapshot = await worker.request('items.snapshot', { force: true })
  assert.equal(snapshot.items.length, 1)
  assert.deepEqual(snapshot.partialErrors, [{ bot: 'Bad', message: 'No bot named Bad' }])
  assert.ok(worker.logs.some((line) => line.includes('Bad')))
  await worker.deactivate()
})

test('propagates a total failure when the bot list cannot be read', async () => {
  const run = async (): Promise<string> => {
    throw new Error('orca CLI 调用超时（20 秒）')
  }
  const factory = createWorker({ run, now: () => 1_000 })
  const worker = await mountWorker({ default: factory }, { host: mockHost() })
  let failed: unknown
  try {
    await worker.request('items.snapshot', { force: true })
  } catch (error) {
    failed = error
  }
  assert.ok(failed instanceof Error)
  assert.ok(failed.message.includes('超时'))
  // A failure is not cached: the next request retries.
  let secondFailed = false
  try {
    await worker.request('items.snapshot', { force: false })
  } catch {
    secondFailed = true
  }
  assert.equal(secondFailed, true)
  await worker.deactivate()
})

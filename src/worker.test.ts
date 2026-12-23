import type { JsonValue } from 'orca/host'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createWorker, decodePersistedSnapshot, encodePersistedSnapshot, readItemsDbStamp, SNAPSHOT_STORAGE_KEY } from './worker'
import type { RunOrca } from './orca-cli'
import type { BoardBot, BoardSnapshot } from './protocol'

const ADA: BoardBot = { id: 'b1', name: 'Ada', agent: 'pi', paused: false }

const BOT_LIST = JSON.stringify({
  ok: true,
  result: { bots: [{ id: 'b1', name: 'Ada', agent: 'pi', paused: false }] }
})

function demoItem(title = 'Demo item') {
  return {
    uid: 'u1',
    number: 1,
    title,
    status: 'waiting',
    wait: { text: '等回复', at: 5 },
    updatedAt: 5
  }
}

function envelope(result: unknown): string {
  return JSON.stringify({ ok: true, result })
}

function storedSnapshot(title: string): BoardSnapshot {
  return {
    items: [
      {
        key: 'Ada:u1',
        uid: 'u1',
        number: 1,
        title,
        status: 'waiting',
        botName: 'Ada',
        ownerName: 'Ada',
        assigneeName: 'Ada',
        description: null,
        doneMeans: null,
        waitText: '等回复',
        waitAt: 5,
        questionText: null,
        closeNote: null,
        chatTitle: null,
        linkCount: 0,
        version: 0,
        chatId: null,
        updatedAt: 5,
        createdAt: null,
        closedAt: null,
        lastActivityAt: null
      }
    ],
    bots: [ADA],
    fetchedAt: 500,
    durationMs: 5,
    pages: 1,
    partialErrors: [],
    warnings: []
  }
}

function makeRunner(initialItems?: unknown[]) {
  let botListCalls = 0
  let itemCalls = 0
  let delay: Promise<void> | null = null
  let items: unknown[] = initialItems ?? [demoItem()]
  const run: RunOrca = async (args) => {
    if (args[0] === 'bot' && args[1] === 'list') {
      botListCalls += 1
      if (delay) await delay
      return BOT_LIST
    }
    if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
      itemCalls += 1
      if (delay) await delay
      return JSON.stringify({ ok: true, result: { botName: 'Ada', items } })
    }
    throw new Error(`unexpected args ${args.join(' ')}`)
  }
  return {
    run,
    counts: () => ({ botListCalls, itemCalls }),
    setDelay(promise: Promise<void> | null) {
      delay = promise
    },
    setItems(next: unknown[]) {
      items = next
    }
  }
}

test('serves a fresh snapshot, caches it briefly, persists it and revalidates stale cache', async () => {
  let now = 1_000
  const runner = makeRunner()
  const factory = createWorker({
    run: runner.run,
    now: () => now,
    cacheTtlMs: 10_000,
    dbStamp: () => null,
    collect: { readBots: () => [ADA] }
  })
  const host = mockHost()
  const worker = await mountWorker({ default: factory }, { host })

  const first = await worker.request('items.snapshot', { force: false })
  assert.equal(first.items.length, 1)
  assert.equal(first.items[0].waitText, '等回复')
  assert.equal(first.stale, undefined)
  assert.equal(runner.counts().botListCalls, 0)
  assert.equal(runner.counts().itemCalls, 1)
  const rawStored = host.data().storage[SNAPSHOT_STORAGE_KEY]
  assert.equal(typeof rawStored, 'string')
  const persisted = decodePersistedSnapshot(rawStored)
  assert.ok(persisted)
  assert.equal(persisted.items[0].title, 'Demo item')
  assert.equal(persisted.stale, undefined)

  // Inside the TTL: served from the worker's memory, no CLI calls.
  await worker.request('items.snapshot', { force: false })
  assert.equal(runner.counts().itemCalls, 1)

  // Force bypasses the cache and waits for fresh data (manual refresh).
  const forced = await worker.request('items.snapshot', { force: true })
  assert.equal(forced.stale, undefined)
  assert.equal(runner.counts().itemCalls, 2)

  // After the TTL: answer with the cached snapshot marked stale, refresh once in background.
  now += 11_000
  const stale = await worker.request('items.snapshot', { force: false })
  assert.equal(stale.stale, true)
  assert.equal(stale.items[0].waitText, '等回复')
  const fresh = await worker.request('items.snapshot', { force: false, acceptStale: false })
  assert.equal(fresh.stale, undefined)
  assert.equal(runner.counts().itemCalls, 3)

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
  const factory = createWorker({
    run: runner.run,
    now: () => 1_000,
    collect: { readBots: () => [ADA] }
  })
  const worker = await mountWorker({ default: factory }, { host: mockHost() })

  const p1 = worker.request('items.snapshot', { force: true })
  const p2 = worker.request('items.snapshot', { force: true })
  const p3 = worker.request('items.snapshot', { force: false, acceptStale: false })
  release()
  const [a, b, c] = await Promise.all([p1, p2, p3])
  assert.equal(runner.counts().itemCalls, 1)
  assert.equal(runner.counts().botListCalls, 0)
  assert.deepEqual(a.items, b.items)
  assert.deepEqual(b.items, c.items)
  await worker.deactivate()
})

test('serves the persisted snapshot right after a worker restart, then swaps in fresh data', async () => {
  const host = mockHost()
  const runner1 = makeRunner()
  const worker1 = await mountWorker(
    {
      default: createWorker({
        run: runner1.run,
        now: () => 1_000,
        collect: { readBots: () => [ADA] }
      })
    },
    { host }
  )
  const first = await worker1.request('items.snapshot', { force: false })
  assert.equal(first.items[0].title, 'Demo item')
  assert.equal(runner1.counts().itemCalls, 1)
  assert.ok(host.data().storage[SNAPSHOT_STORAGE_KEY])
  await worker1.deactivate()

  // New worker process: storage survives, in-memory cache does not.
  const runner2 = makeRunner()
  runner2.setItems([demoItem('Fresh after restart')])
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  runner2.setDelay(gate)
  const worker2 = await mountWorker(
    {
      default: createWorker({
        run: runner2.run,
        now: () => 2_000,
        collect: { readBots: () => [ADA] }
      })
    },
    { host }
  )

  // Resolves immediately with cached data even though the fresh fetch is still blocked.
  const cached = await worker2.request('items.snapshot', { force: false })
  assert.equal(cached.stale, true)
  assert.equal(cached.items[0].title, 'Demo item')

  // Asking to wait joins the background refresh instead of starting a second one.
  const waiting = worker2.request('items.snapshot', { force: false, acceptStale: false })
  release()
  const fresh = await waiting
  assert.equal(fresh.stale, undefined)
  assert.equal(fresh.items[0].title, 'Fresh after restart')
  assert.equal(runner2.counts().itemCalls, 1)
  assert.equal(runner2.counts().botListCalls, 0)
  assert.deepEqual(worker2.logs, [])

  const stored = decodePersistedSnapshot(host.data().storage[SNAPSHOT_STORAGE_KEY])
  assert.ok(stored)
  assert.equal(stored.items[0].title, 'Fresh after restart')
  assert.equal(stored.stale, undefined)
  await worker2.deactivate()
})

test('stale answers and waiting requests share one background refresh', async () => {
  const host = mockHost({
    storage: { [SNAPSHOT_STORAGE_KEY]: storedSnapshot('Cached') as unknown as JsonValue }
  })
  const runner = makeRunner([demoItem('Fresh')])
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  runner.setDelay(gate)
  const worker = await mountWorker(
    {
      default: createWorker({
        run: runner.run,
        now: () => 1_000,
        collect: { readBots: () => [ADA] }
      })
    },
    { host }
  )

  const pStale1 = worker.request('items.snapshot', { force: false })
  const pStale2 = worker.request('items.snapshot', { force: false })
  const pWait1 = worker.request('items.snapshot', { force: false, acceptStale: false })
  const pWait2 = worker.request('items.snapshot', { force: false, acceptStale: false })
  const [s1, s2] = await Promise.all([pStale1, pStale2])
  assert.equal(s1.stale, true)
  assert.equal(s2.stale, true)
  assert.equal(s1.items[0].title, 'Cached')
  release()
  const [f1, f2] = await Promise.all([pWait1, pWait2])
  assert.equal(f1.stale, undefined)
  assert.equal(f2.stale, undefined)
  assert.equal(f1.items[0].title, 'Fresh')
  assert.equal(runner.counts().itemCalls, 1)
  await worker.deactivate()
})

test('ignores a malformed persisted snapshot and waits for a fresh one', async () => {
  const host = mockHost({ storage: { [SNAPSHOT_STORAGE_KEY]: { bad: true } } })
  const runner = makeRunner()
  const worker = await mountWorker(
    {
      default: createWorker({
        run: runner.run,
        now: () => 1_000,
        collect: { readBots: () => [ADA] }
      })
    },
    { host }
  )
  const snapshot = await worker.request('items.snapshot', { force: false })
  assert.equal(snapshot.stale, undefined)
  assert.equal(snapshot.items[0].title, 'Demo item')
  assert.equal(runner.counts().itemCalls, 1)
  await worker.deactivate()
})

test('still returns a snapshot when persisting the cache fails', async () => {
  const host = mockHost({
    results: {
      'storage.set': () => {
        throw new Error('disk full')
      }
    }
  })
  const runner = makeRunner()
  const worker = await mountWorker(
    {
      default: createWorker({
        run: runner.run,
        now: () => 1_000,
        collect: { readBots: () => [ADA] }
      })
    },
    { host }
  )
  const snapshot = await worker.request('items.snapshot', { force: false })
  assert.equal(snapshot.items.length, 1)
  assert.ok(worker.logs.some((line) => line.includes('写入本地缓存失败')))
  await worker.deactivate()
})

test('reports partial bot failures in the snapshot and logs them', async () => {
  const run: RunOrca = async (args) => {
    if (args[0] === 'bot' && args[1] === 'list') throw new Error('bot list must not be called')
    const bot = args[args.indexOf('--bot') + 1]
    if (bot === 'Bad') throw new Error('No bot named Bad')
    return JSON.stringify({
      ok: true,
      result: { botName: 'Good', items: [{ uid: 'u1', number: 1, title: 'OK', status: 'planned', updatedAt: 1 }] }
    })
  }
  const factory = createWorker({
    run,
    now: () => 1_000,
    collect: {
      readBots: () => [
        { id: 'b1', name: 'Good', agent: 'pi', paused: false },
        { id: 'b2', name: 'Bad', agent: 'pi', paused: false }
      ]
    }
  })
  const worker = await mountWorker({ default: factory }, { host: mockHost() })
  const snapshot = await worker.request('items.snapshot', { force: true })
  assert.equal(snapshot.items.length, 1)
  assert.deepEqual(snapshot.partialErrors, [{ bot: 'Bad', message: 'No bot named Bad' }])
  assert.ok(worker.logs.some((line) => line.includes('Bad')))
  await worker.deactivate()
})

test('falls back to orca bot list when the bots folder is unreadable', async () => {
  const runner = makeRunner()
  const factory = createWorker({
    run: runner.run,
    now: () => 1_000,
    collect: { readBots: () => null }
  })
  const worker = await mountWorker({ default: factory }, { host: mockHost() })
  const snapshot = await worker.request('items.snapshot', { force: true })
  assert.equal(snapshot.items.length, 1)
  assert.equal(runner.counts().botListCalls, 1)
  assert.equal(runner.counts().itemCalls, 1)
  await worker.deactivate()
})

test('propagates a total failure when the bot list cannot be read', async () => {
  let calls = 0
  const run: RunOrca = async () => {
    calls += 1
    throw new Error('orca CLI 调用超时（20 秒）')
  }
  const factory = createWorker({
    run,
    now: () => 1_000,
    collect: { readBots: () => null }
  })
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
  assert.equal(calls, 2)
  // Nothing was persisted from a failed run.
  assert.equal(worker.host.data().storage[SNAPSHOT_STORAGE_KEY], undefined)
  await worker.deactivate()
})

test('supports item detail and write handlers with bot-chat env and CLI flags', async () => {
  const calls: { args: string[]; env?: NodeJS.ProcessEnv }[] = []
  const run: RunOrca = async (args, options) => {
    calls.push({ args, env: options?.env })
    if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'show') {
      return envelope({
        item: {
          uid: 'u1',
          number: 1,
          title: 'Demo item',
          status: 'in_progress',
          owner: { name: 'Ada' },
          chat: { id: 'chat-1', title: 'Demo chat' },
          question: null,
          links: [],
          version: 2,
          updatedAt: 5
        },
        events: []
      })
    }
    return envelope({ item: { uid: 'u1', number: 1, title: 'Demo item', status: 'in_progress', owner: { name: 'Ada' }, chat: { id: 'chat-1' }, version: 3, updatedAt: 6 } })
  }
  const worker = await mountWorker({ default: createWorker({ run, now: () => 1_000 }) }, { host: mockHost() })

  const detail = await worker.request('items.detail', { number: 1 })
  assert.equal(detail.item.chatId, 'chat-1')
  assert.equal(detail.item.version, 2)
  assert.deepEqual(calls[0].args, ['bot', 'item', 'show', '1', '--json'])

  await worker.request('items.comment', { number: 1, chatId: 'chat-1', text: 'hello' })
  const commentCall = calls[1]
  assert.deepEqual(commentCall.args, ['bot', 'item', 'comment', '1', '--text', 'hello', '--json'])
  assert.equal(commentCall.env?.ORCA_AGENT_SESSION_ID, 'chat-1')
  assert.equal(commentCall.env?.ORCA_AGENT_SESSION_SPAWN_TOKEN, undefined)
  assert.equal(commentCall.env?.ORCA_AGENT_SESSION_TOOL_TOKEN, undefined)
  assert.equal(commentCall.env?.ORCA_ENVIRONMENT, undefined)
  assert.equal(commentCall.env?.ORCA_PAIRING_CODE, undefined)
  assert.equal(commentCall.env?.ORCA_REMOTE_PAIRING, undefined)

  await worker.request('items.setStatus', {
    number: 1,
    chatId: 'chat-1',
    status: 'waiting',
    expectedVersion: 3,
    note: '等回复'
  })
  const waitingCall = calls[calls.length - 1]
  assert.ok(waitingCall.args.includes('--expected-version'))
  assert.equal(waitingCall.args[waitingCall.args.indexOf('--expected-version') + 1], '3')
  assert.equal(waitingCall.args[waitingCall.args.indexOf('--status') + 1], 'waiting')
  assert.equal(waitingCall.args[waitingCall.args.indexOf('--note') + 1], '等回复')
  assert.equal(waitingCall.args.includes('--force'), false)

  await worker.request('items.setStatus', {
    number: 1,
    chatId: 'chat-1',
    status: 'needs_you',
    expectedVersion: 3,
    comment: '背景说明',
    ask: '选 A 还是 B？'
  })
  const needsCall = calls[calls.length - 1]
  assert.equal(needsCall.args[needsCall.args.indexOf('--status') + 1], 'needs-you')
  assert.equal(needsCall.args[needsCall.args.indexOf('--comment') + 1], '背景说明')
  assert.equal(needsCall.args[needsCall.args.indexOf('--ask') + 1], '选 A 还是 B？')

  await worker.request('items.setStatus', {
    number: 1,
    chatId: 'chat-1',
    status: 'canceled',
    expectedVersion: 3,
    reason: '方向调整'
  })
  const cancelCall = calls[calls.length - 1]
  assert.equal(cancelCall.args[cancelCall.args.indexOf('--status') + 1], 'canceled')
  assert.equal(cancelCall.args[cancelCall.args.indexOf('--reason') + 1], '方向调整')

  await worker.request('items.setStatus', {
    number: 1,
    chatId: 'chat-1',
    status: 'done',
    expectedVersion: 3,
    note: '完成'
  })
  const doneCall = calls[calls.length - 1]
  assert.equal(doneCall.args[doneCall.args.indexOf('--status') + 1], 'done')
  assert.equal(doneCall.args[doneCall.args.indexOf('--note') + 1], '完成')

  await worker.request('items.update', {
    number: 1,
    chatId: 'chat-1',
    expectedVersion: 3,
    title: 'New title',
    description: 'New description',
    doneMeans: 'New done means'
  })
  const updateCall = calls[calls.length - 1]
  assert.deepEqual(updateCall.args, [
    'bot',
    'item',
    'set',
    '1',
    '--expected-version',
    '3',
    '--title',
    'New title',
    '--description',
    'New description',
    '--done-means',
    'New done means',
    '--json'
  ])

  await worker.request('items.reassign', {
    number: 1,
    chatId: 'chat-1',
    expectedVersion: 3,
    to: 'bot:Ada',
    note: '交接'
  })
  const reassignCall = calls[calls.length - 1]
  assert.deepEqual(reassignCall.args, [
    'bot',
    'item',
    'reassign',
    '1',
    '--to',
    'bot:Ada',
    '--expected-version',
    '3',
    '--note',
    '交接',
    '--json'
  ])

  await assert.rejects(
    worker.request('items.comment', { number: 1, chatId: '', text: 'x' }),
    /chatId/
  )
  await assert.rejects(
    worker.request('items.setStatus', { number: 1, chatId: 'chat-1', status: 'waiting', expectedVersion: 3 }),
    /等待说明/
  )
  await assert.rejects(
    worker.request('items.setStatus', { number: 1, chatId: 'chat-1', status: 'waiting', expectedVersion: 3, note: 'a\nb' }),
    /一行/
  )
  await assert.rejects(
    worker.request('items.setStatus', { number: 1, chatId: 'chat-1', status: 'needs_you', expectedVersion: 3, comment: '背景', ask: '没有问号' }),
    /结尾/
  )
  await assert.rejects(
    worker.request('items.setStatus', { number: 1, chatId: 'chat-1', status: 'canceled', expectedVersion: 3 }),
    /取消原因/
  )
  await assert.rejects(
    worker.request('items.update', { number: 1, chatId: 'chat-1', expectedVersion: 3 }),
    /没有要修改的字段/
  )
  await assert.rejects(
    worker.request('items.reassign', { number: 1, chatId: 'chat-1', expectedVersion: 3, to: 'someone' }),
    /转派目标/
  )
  await worker.deactivate()
})

test('adds an item with a cached bot chat, preferring an open home chat and reporting no-chat errors', async () => {
  const calls: { args: string[]; env?: NodeJS.ProcessEnv }[] = []
  const run: RunOrca = async (args, options) => {
    calls.push({ args, env: options?.env })
    if (args[0] === 'bot' && args[1] === 'chats') {
      const bot = args[args.indexOf('--bot') + 1]
      if (bot === 'Empty') return envelope({ bot, chats: [] })
      return envelope({
        bot,
        chats: [
          { id: 'closed-home', home: true, closed: true, lastActivityAt: 999 },
          { id: 'open-home', home: true, closed: false, lastActivityAt: 10 },
          { id: 'recent-open', home: false, closed: false, lastActivityAt: 900 },
          { id: 'closed-old', home: false, closed: true, lastActivityAt: 950 }
        ]
      })
    }
    if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'add') {
      return envelope({
        item: { uid: 'u-new', number: 42, title: 'New item', status: 'planned', owner: { name: 'Ada' }, chat: { id: 'open-home' }, version: 1 }
      })
    }
    throw new Error(`unexpected args ${args.join(' ')}`)
  }
  const worker = await mountWorker(
    { default: createWorker({ run, now: () => 1_000, chatCacheTtlMs: 60_000 }) },
    { host: mockHost() }
  )
  const added = await worker.request('items.add', {
    botName: 'Ada',
    title: 'New item',
    description: 'Details',
    doneMeans: 'Done',
    status: 'in_progress'
  })
  assert.equal(added.itemNumber, 42)
  assert.ok(added.message.includes('#42'))
  assert.equal(calls[0].args[0], 'bot')
  assert.equal(calls[0].args[1], 'chats')
  const addCall = calls[1]
  assert.deepEqual(addCall.args, [
    'bot',
    'item',
    'add',
    '--title',
    'New item',
    '--description',
    'Details',
    '--done-means',
    'Done',
    '--status',
    'in-progress',
    '--json'
  ])
  assert.equal(addCall.env?.ORCA_AGENT_SESSION_ID, 'open-home')

  // Chat lookup is cached briefly.
  await worker.request('items.add', { botName: 'Ada', title: 'Second' })
  assert.equal(calls.filter((call) => call.args[1] === 'chats').length, 1)

  await assert.rejects(
    worker.request('items.add', { botName: 'Empty', title: 'No chat' }),
    /没有可用的聊天会话/
  )
  await worker.deactivate()
})

test('invalidates the snapshot cache after a successful mutation', async () => {
  const runner = makeRunner()
  const run: RunOrca = async (args) => {
    if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'comment') {
      return envelope({ item: { number: 1 } })
    }
    return runner.run(args)
  }
  const worker = await mountWorker(
    {
      default: createWorker({
        run,
        now: () => 1_000,
        cacheTtlMs: 60_000,
        dbStamp: () => 'stamp-same',
        collect: { readBots: () => [ADA] }
      })
    },
    { host: mockHost() }
  )
  await worker.request('items.snapshot', { force: false })
  assert.equal(runner.counts().itemCalls, 1)
  await worker.request('items.snapshot', { force: false })
  assert.equal(runner.counts().itemCalls, 1)
  await worker.request('items.comment', { number: 1, chatId: 'chat-1', text: 'update' })
  await worker.request('items.snapshot', { force: true })
  assert.equal(runner.counts().itemCalls, 2)
  await worker.deactivate()
})

test('sends answer comments with in-progress status and needs-you quick-reply options', async () => {
  const calls: string[][] = []
  const run: RunOrca = async (args) => {
    calls.push(args)
    return envelope({ item: { number: 1, status: 'in_progress', version: 6 } })
  }
  const worker = await mountWorker(
    { default: createWorker({ run, now: () => 1_000 }) },
    { host: mockHost() }
  )

  await worker.request('items.setStatus', {
    number: 1,
    chatId: 'chat-1',
    status: 'in_progress',
    expectedVersion: 5,
    comment: '运费条款按 A 版还是 B 版走？：B 版：单价高 2%、月结'
  })
  const answerCall = calls[calls.length - 1]
  assert.deepEqual(answerCall, [
    'bot',
    'item',
    'set',
    '1',
    '--expected-version',
    '5',
    '--status',
    'in-progress',
    '--comment',
    '运费条款按 A 版还是 B 版走？：B 版：单价高 2%、月结',
    '--json'
  ])

  await worker.request('items.setStatus', {
    number: 1,
    chatId: 'chat-1',
    status: 'planned',
    expectedVersion: 5,
    comment: '先放回计划'
  })
  const plannedCall = calls[calls.length - 1]
  assert.equal(plannedCall[plannedCall.indexOf('--status') + 1], 'planned')
  assert.equal(plannedCall[plannedCall.indexOf('--comment') + 1], '先放回计划')

  await worker.request('items.setStatus', {
    number: 1,
    chatId: 'chat-1',
    status: 'needs_you',
    expectedVersion: 5,
    comment: '背景说明',
    ask: '选哪版？',
    options: ['A 版 | 便宜', 'B 版 | 月结']
  })
  const askCall = calls[calls.length - 1]
  assert.equal(askCall[askCall.indexOf('--comment') + 1], '背景说明')
  assert.equal(askCall[askCall.indexOf('--ask') + 1], '选哪版？')
  const optionValues = askCall
    .map((arg, index) => (arg === '--option' ? askCall[index + 1] : null))
    .filter((value): value is string => value !== null)
  assert.deepEqual(optionValues, ['A 版 | 便宜', 'B 版 | 月结'])

  await worker.request('items.update', {
    number: 1,
    chatId: 'chat-1',
    expectedVersion: 5,
    description: '只改描述'
  })
  const updateCall = calls[calls.length - 1]
  assert.deepEqual(updateCall, [
    'bot',
    'item',
    'set',
    '1',
    '--expected-version',
    '5',
    '--description',
    '只改描述',
    '--json'
  ])

  await assert.rejects(
    worker.request('items.setStatus', {
      number: 1,
      chatId: 'chat-1',
      status: 'needs_you',
      expectedVersion: 5,
      comment: '背景',
      options: ['A 版']
    }),
    /填写问题/
  )
  await assert.rejects(
    worker.request('items.setStatus', {
      number: 1,
      chatId: 'chat-1',
      status: 'needs_you',
      expectedVersion: 5,
      comment: '背景',
      ask: '选哪版？',
      options: ['A 版\nB 版']
    }),
    /一行/
  )
  await worker.deactivate()
})

test('skips CLI calls while the Items DB stamp is unchanged, even past the TTL', async () => {
  let now = 1_000
  let stamp = 's1'
  const runner = makeRunner([demoItem('First')])
  const worker = await mountWorker(
    {
      default: createWorker({
        run: runner.run,
        now: () => now,
        cacheTtlMs: 10_000,
        dbStamp: () => stamp,
        collect: { readBots: () => [ADA] }
      })
    },
    { host: mockHost() }
  )

  const first = await worker.request('items.snapshot', { force: false })
  assert.equal(first.items[0].title, 'First')
  assert.equal(runner.counts().itemCalls, 1)

  // Well past the old TTL, but the DB stamp did not move: answer from memory, no CLI.
  now += 120_000
  const cached = await worker.request('items.snapshot', { force: false })
  assert.equal(cached.items[0].title, 'First')
  assert.equal(cached.stale, undefined)
  assert.equal(runner.counts().itemCalls, 1)

  // An item changes elsewhere: the stamp moves, so the next poll recollects and waits fresh.
  stamp = 's2'
  runner.setItems([demoItem('Changed elsewhere')])
  const fresh = await worker.request('items.snapshot', { force: false })
  assert.equal(fresh.items[0].title, 'Changed elsewhere')
  assert.equal(fresh.stale, undefined)
  assert.equal(runner.counts().itemCalls, 2)
  await worker.deactivate()
})

test('reads DB stamps from sqlite and -wal and tolerates missing files', async () => {
  const { mkdtempSync, rmSync, writeFileSync, utimesSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'orca-items-stamp-'))
  try {
    const db = join(dir, 'bot-items.sqlite')
    assert.equal(readItemsDbStamp(db, `${db}-wal`), null)

    writeFileSync(db, 'abc')
    const first = readItemsDbStamp(db, `${db}-wal`)
    assert.ok(first && first.includes('main='))

    // Touching the -wal file changes the stamp without touching the main DB.
    writeFileSync(`${db}-wal`, 'wal-1')
    const withWal = readItemsDbStamp(db, `${db}-wal`)
    assert.ok(withWal && withWal !== first)
    const later = new Date(Date.now() + 5_000)
    utimesSync(`${db}-wal`, later, later)
    const touched = readItemsDbStamp(db, `${db}-wal`)
    assert.ok(touched && touched !== withWal)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('persists a large snapshot compressed under the 256 KiB storage cap and loads it back', async () => {
  const big = storedSnapshot('Large item')
  big.items = Array.from({ length: 900 }, (_, index) => ({
    ...big.items[0],
    key: `Ada:u${index}`,
    uid: `u${index}`,
    number: index + 1,
    title: `工单标题 ${index + 1}：检查库存、回复邮件并更新记录`,
    updatedAt: 5 + index
  }))
  const raw = JSON.stringify(big)
  assert.ok(raw.length > 262_144, 'test fixture should exceed the old cap')
  const encoded = encodePersistedSnapshot(big)
  assert.ok(encoded.length < 262_144, 'compressed cache should fit under the cap')
  assert.ok(encoded.length < raw.length)

  const decoded = decodePersistedSnapshot(encoded)
  assert.ok(decoded)
  assert.equal(decoded.items.length, 900)
  assert.equal(decoded.items[899].title, big.items[899].title)

  const host = mockHost({ storage: { [SNAPSHOT_STORAGE_KEY]: encoded } })
  const runner = makeRunner()
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  runner.setDelay(gate)
  const worker = await mountWorker(
    { default: createWorker({ run: runner.run, now: () => 2_000, collect: { readBots: () => [ADA] } }) },
    { host }
  )
  const cached = await worker.request('items.snapshot', { force: false })
  assert.equal(cached.stale, true)
  assert.equal(cached.items.length, 900)
  release()
  const fresh = await worker.request('items.snapshot', { force: false, acceptStale: false })
  assert.equal(fresh.stale, undefined)
  assert.equal(fresh.items[0].title, 'Demo item')
  await worker.deactivate()

  // Corrupt compressed data is ignored rather than crashing the panel.
  assert.equal(decodePersistedSnapshot('orca-items-board:snapshot:v2:gz:not-gzip'), null)
})

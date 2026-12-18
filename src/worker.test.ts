import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createWorker } from './worker'
import type { RunOrca } from './orca-cli'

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


function envelope(result: unknown): string {
  return JSON.stringify({ ok: true, result })
}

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
  const run: RunOrca = async (args, options) => {
    if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'comment') {
      return envelope({ item: { number: 1 } })
    }
    return runner.run(args)
  }
  const worker = await mountWorker(
    { default: createWorker({ run, now: () => 1_000, cacheTtlMs: 60_000 }) },
    { host: mockHost() }
  )
  await worker.request('items.snapshot', { force: false })
  assert.equal(runner.counts().botListCalls, 1)
  await worker.request('items.snapshot', { force: false })
  assert.equal(runner.counts().botListCalls, 1)
  await worker.request('items.comment', { number: 1, chatId: 'chat-1', text: 'update' })
  await worker.request('items.snapshot', { force: false })
  assert.equal(runner.counts().botListCalls, 2)
  await worker.deactivate()
})

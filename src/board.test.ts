import { assert, test } from 'orca/testing'
import { collectBoard, mapPool, type CollectOptions } from './board'
import type { RunOrca } from './orca-cli'

interface FakeBot {
  name: string
  id?: string
  pages: Record<string, { items: unknown[]; nextCursor?: string; botName?: string }>
  fail?: string
}

function envelope(result: unknown): string {
  return JSON.stringify({ ok: true, result })
}

function fakeRunner(bots: FakeBot[], log?: string[][]): RunOrca {
  const byName = new Map(bots.map((bot) => [bot.name, bot]))
  return async (args) => {
    log?.push(args)
    if (args[0] === 'bot' && args[1] === 'list') {
      return envelope({
        bots: bots.map((bot) => ({
          id: bot.id ?? `id-${bot.name}`,
          name: bot.name,
          agent: 'pi',
          paused: false
        }))
      })
    }
    if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
      const botName = args[args.indexOf('--bot') + 1]
      const bot = byName.get(botName)
      if (!bot) throw new Error(`unexpected bot ${botName}`)
      if (bot.fail) throw new Error(bot.fail)
      const cursorIndex = args.indexOf('--cursor')
      const cursor = cursorIndex >= 0 ? args[cursorIndex + 1] : 'start'
      const page = bot.pages[cursor]
      if (!page) return envelope({ botName, items: [], counts: {} })
      return envelope({
        botName: page.botName ?? botName,
        items: page.items,
        nextCursor: page.nextCursor
      })
    }
    throw new Error(`unexpected args: ${args.join(' ')}`)
  }
}

function rawItem(number: number, status: string, extra: Record<string, unknown> = {}) {
  return {
    uid: `uid-${number}`,
    number,
    title: `Item ${number}`,
    status,
    owner: { name: 'Owner' },
    wait: null,
    question: null,
    links: [],
    updatedAt: 1_000 + number,
    ...extra
  }
}

test('collects items across bots, follows cursors and keeps partial failures', async () => {
  const argsLog: string[][] = []
  const run = fakeRunner(
    [
      {
        name: 'Alpha',
        pages: {
          start: {
            items: [
              rawItem(1, 'in_progress', { updatedAt: 300 }),
              rawItem(2, 'waiting', {
                updatedAt: 100,
                wait: { text: '等 Alpha 回复', at: 90 }
              })
            ],
            nextCursor: '1'
          },
          '1': {
            items: [
              rawItem(3, 'needs_you', {
                updatedAt: 400,
                question: { gist: '你选哪个？' }
              })
            ]
          }
        }
      },
      {
        name: 'Beta Bot',
        pages: {
          start: {
            items: [rawItem(4, 'done', { updatedAt: 200, closedAt: 190 })],
            botName: 'Beta Bot'
          }
        }
      },
      { name: 'Broken', pages: {}, fail: 'No bot named Broken' }
    ],
    argsLog
  )

  const snapshot = await collectBoard(run, { now: () => 10_000 })
  assert.equal(snapshot.bots.length, 3)
  assert.equal(snapshot.pages, 3) // Alpha 2 + Beta 1; Broken failed before a page
  assert.deepEqual(
    snapshot.items.map((item) => item.number),
    [3, 1, 4, 2]
  )
  assert.equal(snapshot.items[0].questionText, '你选哪个？')
  assert.equal(snapshot.items[3].waitText, '等 Alpha 回复')
  assert.deepEqual(snapshot.partialErrors, [{ bot: 'Broken', message: 'No bot named Broken' }])
  assert.deepEqual(snapshot.warnings, [])
  assert.equal(snapshot.fetchedAt, 10_000)

  // Cursor is passed on the second page; bot names with spaces stay one argv item.
  const alphaPageTwo = argsLog.find((args) => args.includes('--cursor'))
  assert.ok(alphaPageTwo)
  assert.equal(alphaPageTwo[alphaPageTwo.indexOf('--bot') + 1], 'Alpha')
  assert.equal(alphaPageTwo[alphaPageTwo.indexOf('--cursor') + 1], '1')
  assert.ok(alphaPageTwo.includes('--all'))
  assert.equal(alphaPageTwo[alphaPageTwo.indexOf('--limit') + 1], '100')
  const betaCall = argsLog.find(
    (args) => args[0] === 'bot' && args[1] === 'item' && args.includes('Beta Bot')
  )
  assert.ok(betaCall)
})

test('bounds concurrency, pages and total items', async () => {
  let active = 0
  let maxActive = 0
  let calls = 0
  const run: RunOrca = async (args) => {
    calls += 1
    if (args[0] === 'bot' && args[1] === 'list') {
      return envelope({
        bots: Array.from({ length: 6 }, (_, index) => ({
          id: `b${index}`,
          name: `Bot ${index}`,
          agent: 'pi',
          paused: false
        }))
      })
    }
    active += 1
    maxActive = Math.max(maxActive, active)
    await new Promise((resolve) => setTimeout(resolve, 5))
    active -= 1
    const botName = args[args.indexOf('--bot') + 1]
    return envelope({
      botName,
      items: [rawItem(Number(botName.split(' ')[1]), 'planned')],
      nextCursor: 'more'
    })
  }

  const options: CollectOptions = { concurrency: 2, maxPagesPerBot: 1, now: () => 5_000 }
  const snapshot = await collectBoard(run, options)
  assert.ok(maxActive <= 2, `expected at most 2 concurrent item calls, saw ${maxActive}`)
  assert.equal(snapshot.items.length, 6)
  assert.equal(snapshot.warnings.length, 6)
  assert.ok(snapshot.warnings[0].includes('1 页上限'))
  assert.ok(calls >= 7)

  // Concurrency pool keeps all results in order.
  const pooled = await mapPool([1, 2, 3, 4, 5], 2, async (n) => n * 10)
  assert.deepEqual(pooled, [10, 20, 30, 40, 50])
})

test('caps total items to the newest ones and reports a warning', async () => {
  const run = fakeRunner([
    {
      name: 'Alpha',
      pages: {
        start: {
          items: [
            rawItem(1, 'planned', { updatedAt: 100 }),
            rawItem(2, 'planned', { updatedAt: 300 }),
            rawItem(3, 'planned', { updatedAt: 200 })
          ]
        }
      }
    }
  ])
  const snapshot = await collectBoard(run, { now: () => 1_000, maxItems: 2 })
  assert.deepEqual(
    snapshot.items.map((item) => item.number),
    [2, 3]
  )
  assert.equal(snapshot.warnings.length, 1)
  assert.ok(snapshot.warnings[0].includes('只保留最近更新的 2 条'))
})

test('handles a bot list with no bots', async () => {
  const run = fakeRunner([])
  const snapshot = await collectBoard(run, { now: () => 42 })
  assert.deepEqual(snapshot.items, [])
  assert.deepEqual(snapshot.bots, [])
  assert.deepEqual(snapshot.partialErrors, [])
  assert.equal(snapshot.fetchedAt, 42)
})

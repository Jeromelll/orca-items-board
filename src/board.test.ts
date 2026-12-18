import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import {
  BOTS_CONCURRENCY,
  collectBoard,
  ITEM_CALL_TIMEOUT_MS,
  mapPool,
  readBotsFromDisk,
  type CollectOptions
} from './board'
import type { RunOrca, RunOptions } from './orca-cli'
import type { BoardBot } from './protocol'

interface FakeBot {
  name: string
  id?: string
  agent?: string
  paused?: boolean
  pages: Record<string, { items: unknown[]; nextCursor?: string; botName?: string }>
  fail?: string
}

function envelope(result: unknown): string {
  return JSON.stringify({ ok: true, result })
}

function botsFromFake(bots: FakeBot[]): BoardBot[] {
  return bots.map((bot) => ({
    id: bot.id ?? `id-${bot.name}`,
    name: bot.name,
    agent: bot.agent ?? 'pi',
    paused: bot.paused === true
  }))
}

function fakeRunner(
  bots: FakeBot[],
  log?: { args: string[]; options?: RunOptions }[]
): RunOrca {
  const byName = new Map(bots.map((bot) => [bot.name, bot]))
  return async (args, options) => {
    log?.push({ args, options })
    if (args[0] === 'bot' && args[1] === 'list') {
      return envelope({
        bots: bots.map((bot) => ({
          id: bot.id ?? `id-${bot.name}`,
          name: bot.name,
          agent: bot.agent ?? 'pi',
          paused: bot.paused ?? false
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
  const argsLog: { args: string[]; options?: RunOptions }[] = []
  const fakeBots: FakeBot[] = [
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
  ]
  const run = fakeRunner(fakeBots, argsLog)

  const snapshot = await collectBoard(run, {
    now: () => 10_000,
    readBots: () => botsFromFake(fakeBots)
  })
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

  // Bot discovery used the injected bot source, never `orca bot list`.
  assert.equal(argsLog.some(({ args }) => args[0] === 'bot' && args[1] === 'list'), false)

  // Cursor is passed on the second page; bot names with spaces stay one argv item.
  const alphaPageTwo = argsLog.find(({ args }) => args.includes('--cursor'))
  assert.ok(alphaPageTwo)
  assert.equal(alphaPageTwo.args[alphaPageTwo.args.indexOf('--bot') + 1], 'Alpha')
  assert.equal(alphaPageTwo.args[alphaPageTwo.args.indexOf('--cursor') + 1], '1')
  assert.ok(alphaPageTwo.args.includes('--all'))
  assert.equal(alphaPageTwo.args[alphaPageTwo.args.indexOf('--limit') + 1], '100')
  const betaCall = argsLog.find(
    ({ args }) => args[0] === 'bot' && args[1] === 'item' && args.includes('Beta Bot')
  )
  assert.ok(betaCall)
})

test('bounds concurrency, pages and total items', async () => {
  let active = 0
  let maxActive = 0
  let calls = 0
  const timeouts: (number | undefined)[] = []
  const fakeBots: FakeBot[] = Array.from({ length: 6 }, (_, index) => ({
    name: `Bot ${index}`,
    pages: {
      start: {
        items: [rawItem(index, 'planned')],
        nextCursor: 'more'
      }
    }
  }))
  const run: RunOrca = async (args, options) => {
    calls += 1
    if (args[0] === 'bot' && args[1] === 'list') {
      throw new Error('bot list should not be called when bots are injected')
    }
    active += 1
    maxActive = Math.max(maxActive, active)
    if (args[2] === 'list') timeouts.push(options?.timeoutMs)
    await new Promise((resolve) => setTimeout(resolve, 5))
    active -= 1
    const botName = args[args.indexOf('--bot') + 1]
    return envelope({
      botName,
      items: [rawItem(Number(botName.split(' ')[1]), 'planned')],
      nextCursor: 'more'
    })
  }

  const options: CollectOptions = {
    concurrency: 2,
    maxPagesPerBot: 1,
    now: () => 5_000,
    itemTimeoutMs: 4_321,
    readBots: () => botsFromFake(fakeBots)
  }
  const snapshot = await collectBoard(run, options)
  assert.ok(maxActive <= 2, `expected at most 2 concurrent item calls, saw ${maxActive}`)
  assert.equal(snapshot.items.length, 6)
  assert.equal(snapshot.warnings.length, 6)
  assert.ok(snapshot.warnings[0].includes('1 页上限'))
  assert.equal(calls, 6)
  assert.deepEqual(timeouts, Array.from({ length: 6 }, () => 4_321))

  // Concurrency pool keeps all results in order.
  const pooled = await mapPool([1, 2, 3, 4, 5], 2, async (n) => n * 10)
  assert.deepEqual(pooled, [10, 20, 30, 40, 50])
})

test('runs up to BOTS_CONCURRENCY bots in parallel by default', async () => {
  assert.equal(BOTS_CONCURRENCY, 16)
  assert.equal(ITEM_CALL_TIMEOUT_MS, 10_000)
  let active = 0
  let maxActive = 0
  const fakeBots: FakeBot[] = Array.from({ length: 20 }, (_, index) => ({
    name: `Bot ${index}`,
    pages: { start: { items: [rawItem(index, 'planned')] } }
  }))
  const run: RunOrca = async (args, options) => {
    if (args[0] === 'bot' && args[1] === 'list') {
      throw new Error('bot list should not be called when bots are injected')
    }
    active += 1
    maxActive = Math.max(maxActive, active)
    await new Promise((resolve) => setTimeout(resolve, 10))
    active -= 1
    assert.equal(options?.timeoutMs, ITEM_CALL_TIMEOUT_MS)
    const botName = args[args.indexOf('--bot') + 1]
    return envelope({ botName, items: [rawItem(Number(botName.split(' ')[1]), 'planned')] })
  }
  const snapshot = await collectBoard(run, {
    now: () => 1_000,
    readBots: () => botsFromFake(fakeBots)
  })
  assert.equal(snapshot.items.length, 20)
  assert.ok(maxActive > 8, `expected concurrency above 8, saw ${maxActive}`)
  assert.equal(maxActive, 16)
})

test('caps per-bot calls by the per-call timeout and the remaining total budget', async () => {
  const timeouts: (number | undefined)[] = []
  const run: RunOrca = async (args, options) => {
    timeouts.push(options?.timeoutMs)
    const botName = args[args.indexOf('--bot') + 1]
    return envelope({ botName, items: [] })
  }
  await collectBoard(run, {
    now: () => 1_000,
    budgetMs: 500,
    itemTimeoutMs: 10_000,
    readBots: () => [{ id: 'b1', name: 'Ada', agent: 'pi', paused: false }]
  })
  assert.deepEqual(timeouts, [500])

  timeouts.length = 0
  await collectBoard(run, {
    now: () => 1_000,
    budgetMs: 75_000,
    readBots: () => [{ id: 'b1', name: 'Ada', agent: 'pi', paused: false }]
  })
  assert.deepEqual(timeouts, [ITEM_CALL_TIMEOUT_MS])
})

test('caps total items to the newest ones and reports a warning', async () => {
  const fakeBots: FakeBot[] = [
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
  ]
  const snapshot = await collectBoard(fakeRunner(fakeBots), {
    now: () => 1_000,
    maxItems: 2,
    readBots: () => botsFromFake(fakeBots)
  })
  assert.deepEqual(
    snapshot.items.map((item) => item.number),
    [2, 3]
  )
  assert.equal(snapshot.warnings.length, 1)
  assert.ok(snapshot.warnings[0].includes('只保留最近更新的 2 条'))
})

test('reads bots from ~/.orca/bots/*/bot.json without invoking orca bot list', async () => {
  const home = mkdtempSync(join(tmpdir(), 'orca-items-board-home-'))
  try {
    const botsDir = join(home, '.orca', 'bots')
    const writeBot = (dir: string, content: string) => {
      mkdirSync(join(botsDir, dir), { recursive: true })
      writeFileSync(join(botsDir, dir, 'bot.json'), content)
    }
    writeBot('ada', JSON.stringify({ id: 'b1', name: 'Ada', agent: 'pi', avatar: 'mascot:A1', members: [] }))
    writeBot('bolt', JSON.stringify({ id: 'b2', name: 'Bolt', agent: 'claude', paused: true }))
    writeBot('ada-duplicate', JSON.stringify({ id: 'b3', name: 'Ada', agent: 'pi' }))
    writeBot('broken', '{ not json')
    writeBot('nameless', JSON.stringify({ id: 'b4', agent: 'pi' }))
    writeFileSync(join(botsDir, 'README.txt'), 'not a bot folder')

    const argsLog: { args: string[]; options?: RunOptions }[] = []
    const run: RunOrca = async (args, options) => {
      argsLog.push({ args, options })
      if (args[0] === 'bot' && args[1] === 'list') throw new Error('bot list must not be called')
      const botName = args[args.indexOf('--bot') + 1]
      return envelope({ botName, items: [rawItem(botName === 'Ada' ? 1 : 2, 'planned')] })
    }

    const snapshot = await collectBoard(run, { home, now: () => 2_000 })
    assert.deepEqual(
      snapshot.bots.map((bot) => bot.name),
      ['Ada', 'Bolt']
    )
    const ada = snapshot.bots.find((bot) => bot.name === 'Ada')
    const bolt = snapshot.bots.find((bot) => bot.name === 'Bolt')
    assert.deepEqual(ada, { id: 'b1', name: 'Ada', agent: 'pi', paused: false })
    assert.deepEqual(bolt, { id: 'b2', name: 'Bolt', agent: 'claude', paused: true })
    assert.equal(snapshot.items.length, 2)
    assert.equal(argsLog.some(({ args }) => args[0] === 'bot' && args[1] === 'list'), false)
    assert.deepEqual(
      argsLog.map(({ args }) => args[args.indexOf('--bot') + 1]).filter(Boolean),
      ['Ada', 'Bolt']
    )

    // Direct reader: missing folder returns null so the caller falls back.
    assert.equal(readBotsFromDisk(join(home, 'missing')), null)
    assert.equal(readBotsFromDisk(home)?.length, 2)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('falls back to orca bot list when the bots folder is missing or has no valid bots', async () => {
  const home = mkdtempSync(join(tmpdir(), 'orca-items-board-empty-home-'))
  try {
    const calls: string[][] = []
    const run: RunOrca = async (args) => {
      calls.push(args)
      if (args[0] === 'bot' && args[1] === 'list') {
        return envelope({
          bots: [
            { id: 'c1', name: 'Fallback', agent: 'pi', paused: false },
            { id: 'c2', name: 'Second', agent: 'claude', paused: true }
          ]
        })
      }
      const botName = args[args.indexOf('--bot') + 1]
      return envelope({ botName, items: [rawItem(7, 'planned')] })
    }

    // Missing ~/.orca/bots folder -> CLI fallback.
    const missing = await collectBoard(run, { home, now: () => 3_000 })
    assert.deepEqual(
      missing.bots.map((bot) => bot.name),
      ['Fallback', 'Second']
    )
    assert.deepEqual(missing.bots[1], {
      id: 'c2',
      name: 'Second',
      agent: 'claude',
      paused: true
    })
    assert.equal(calls.filter((args) => args[0] === 'bot' && args[1] === 'list').length, 1)

    // Folder exists but has no valid named bot -> CLI fallback again.
    mkdirSync(join(home, '.orca', 'bots', 'broken'), { recursive: true })
    writeFileSync(join(home, '.orca', 'bots', 'broken', 'bot.json'), 'not json')
    const invalid = await collectBoard(run, { home, now: () => 4_000 })
    assert.equal(invalid.bots.length, 2)
    assert.equal(calls.filter((args) => args[0] === 'bot' && args[1] === 'list').length, 2)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('handles a bot list with no bots', async () => {
  const calls: string[][] = []
  const run: RunOrca = async (args) => {
    calls.push(args)
    return envelope({ bots: [] })
  }
  const snapshot = await collectBoard(run, { now: () => 42, readBots: () => null })
  assert.deepEqual(snapshot.items, [])
  assert.deepEqual(snapshot.bots, [])
  assert.deepEqual(snapshot.partialErrors, [])
  assert.equal(snapshot.fetchedAt, 42)
  assert.deepEqual(calls, [['bot', 'list', '--json']])
})

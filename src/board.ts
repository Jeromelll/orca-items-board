// Aggregates Orca Items across every bot: `orca bot list` + one paginated
// `orca bot item list --bot <name> --all --limit 100` per bot, with bounded concurrency.
import { OrcaCliError, parseOrcaJson, type RunOrca } from './orca-cli'
import type { BoardBot, BoardError, BoardItem, BoardSnapshot } from './protocol'

export const BOTS_CONCURRENCY = 8
export const PAGE_LIMIT = 100
export const MAX_PAGES_PER_BOT = 20
export const MAX_ITEMS_TOTAL = 1000
export const TOTAL_BUDGET_MS = 75_000

interface RawOwner {
  name?: unknown
}

interface RawItem {
  uid?: unknown
  number?: unknown
  title?: unknown
  status?: unknown
  description?: unknown
  doneMeans?: unknown
  closeNote?: unknown
  wait?: unknown
  question?: unknown
  owner?: RawOwner | null
  assignee?: { kind?: unknown; name?: unknown } | null
  chat?: { title?: unknown } | null
  links?: unknown
  updatedAt?: unknown
  createdAt?: unknown
  closedAt?: unknown
  lastActivityAt?: unknown
}

interface RawBot {
  id?: unknown
  name?: unknown
  agent?: unknown
  paused?: unknown
}

interface RawBotList {
  bots?: unknown
}

interface RawItemList {
  botName?: unknown
  items?: unknown
  nextCursor?: unknown
}

export interface CollectOptions {
  now?: () => number
  concurrency?: number
  maxPagesPerBot?: number
  maxItems?: number
  budgetMs?: number
}

function asText(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? trimmed : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function asTime(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function clampText(value: string | null, max: number): string | null {
  if (value === null) return null
  return value.length > max ? `${value.slice(0, max)}…` : value
}

/** Reads the text of a wait field: actual CLI JSON is `{ text, at }`; accept `note` too. */
export function extractWait(value: unknown): { text: string; at: number | null } | null {
  if (typeof value === 'string') {
    const text = value.trim()
    return text ? { text, at: null } : null
  }
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  for (const field of ['text', 'note', 'message', 'reason', 'summary']) {
    const text = asText(record[field])
    if (text) {
      const at = asTime(record.at) ?? asTime(record.updatedAt)
      return { text, at }
    }
  }
  return null
}

/** Reads the text of a question field (`text` or `gist` in the CLI JSON). */
export function extractQuestion(value: unknown): string | null {
  if (typeof value === 'string') return asText(value)
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  for (const field of ['text', 'gist', 'note', 'question']) {
    const text = asText(record[field])
    if (text) return text
  }
  return null
}

export function normalizeItem(
  raw: RawItem | null | undefined,
  fallbackBotName: string,
  botNameFromResult?: unknown
): BoardItem | null {
  if (!raw || typeof raw !== 'object') return null
  const number = typeof raw.number === 'number' ? raw.number : Number(raw.number)
  if (!Number.isFinite(number)) return null
  const uid = asText(raw.uid) ?? `${fallbackBotName}:${number}`
  const title = asText(raw.title) ?? '(无标题)'
  const status = asText(raw.status) ?? 'planned'
  const botName = asText(botNameFromResult) ?? asText(raw.owner?.name) ?? fallbackBotName
  const wait = extractWait(raw.wait)
  const questionText = extractQuestion(raw.question)
  const assignee = raw.assignee
  const assigneeName =
    asText(assignee?.name) ?? (assignee?.kind === 'owner' ? '主人' : null)
  const updatedAt =
    asTime(raw.updatedAt) ?? asTime(raw.lastActivityAt) ?? asTime(raw.createdAt) ?? 0

  return {
    key: `${botName}:${uid}`,
    uid,
    number,
    title: clampText(title, 600) ?? '(无标题)',
    status,
    botName,
    ownerName: asText(raw.owner?.name),
    assigneeName,
    description: clampText(asText(raw.description), 4000),
    doneMeans: clampText(asText(raw.doneMeans), 2000),
    waitText: clampText(wait?.text ?? null, 2000),
    waitAt: wait?.at ?? null,
    questionText: clampText(questionText, 2000),
    closeNote: clampText(asText(raw.closeNote), 1000),
    chatTitle: clampText(asText(raw.chat?.title), 300),
    linkCount: Array.isArray(raw.links) ? raw.links.length : 0,
    updatedAt,
    createdAt: asTime(raw.createdAt),
    closedAt: asTime(raw.closedAt),
    lastActivityAt: asTime(raw.lastActivityAt)
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  return '未知错误'
}

/** Runs `fn` over items with at most `limit` promises in flight. */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const width = Math.max(1, Math.min(limit, items.length))
  const workers = Array.from({ length: width }, async () => {
    for (;;) {
      const index = next
      next += 1
      if (index >= items.length) return
      results[index] = await fn(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

interface BotFetchResult {
  items: BoardItem[]
  pages: number
  truncated: boolean
  error?: string
}

async function fetchBotItems(
  run: RunOrca,
  botName: string,
  maxPages: number,
  deadline: number,
  now: () => number
): Promise<BotFetchResult> {
  const collected: BoardItem[] = []
  let pages = 0
  let cursor: string | null = null
  let truncated = false
  const seenCursors = new Set<string>()

  for (;;) {
    if (pages >= maxPages) {
      truncated = true
      break
    }
    if (now() > deadline) {
      throw new OrcaCliError(
        'orca_cli_timeout',
        `汇总超时（${Math.round((deadline - now()) / 1000)} 秒余量已用尽）`
      )
    }
    const args = [
      'bot',
      'item',
      'list',
      '--bot',
      botName,
      '--all',
      '--limit',
      String(PAGE_LIMIT),
      '--json'
    ]
    if (cursor) args.push('--cursor', cursor)
    const stdout = await run(args)
    const result = parseOrcaJson<RawItemList>(stdout)
    pages += 1
    const rawItems = Array.isArray(result?.items) ? (result.items as RawItem[]) : []
    for (const raw of rawItems) {
      const item = normalizeItem(raw, botName, result?.botName)
      if (item) collected.push(item)
    }
    const nextCursor = asText(result?.nextCursor)
    if (!nextCursor || rawItems.length === 0) break
    if (seenCursors.has(nextCursor)) break
    seenCursors.add(nextCursor)
    cursor = nextCursor
  }

  return { items: collected, pages, truncated }
}

export async function collectBoard(run: RunOrca, options: CollectOptions = {}): Promise<BoardSnapshot> {
  const now = options.now ?? Date.now
  const startedAt = now()
  const concurrency = options.concurrency ?? BOTS_CONCURRENCY
  const maxPages = options.maxPagesPerBot ?? MAX_PAGES_PER_BOT
  const maxItems = options.maxItems ?? MAX_ITEMS_TOTAL
  const budgetMs = options.budgetMs ?? TOTAL_BUDGET_MS
  const deadline = startedAt + budgetMs

  const listStdout = await run(['bot', 'list', '--json'])
  const listing = parseOrcaJson<RawBotList>(listStdout)
  const rawBots = Array.isArray(listing?.bots) ? (listing.bots as RawBot[]) : []

  const seenNames = new Set<string>()
  const bots: BoardBot[] = []
  for (const raw of rawBots) {
    if (!raw || typeof raw !== 'object') continue
    const name = asText(raw.name)
    if (!name || seenNames.has(name)) continue
    seenNames.add(name)
    bots.push({
      id: asText(raw.id) ?? name,
      name,
      agent: asText(raw.agent),
      paused: raw.paused === true
    })
  }

  const results = await mapPool(bots, concurrency, async (bot): Promise<BotFetchResult> => {
    try {
      return await fetchBotItems(run, bot.name, maxPages, deadline, now)
    } catch (error) {
      return { items: [], pages: 0, truncated: false, error: messageOf(error) }
    }
  })

  const partialErrors: BoardError[] = []
  const warnings: string[] = []
  const items: BoardItem[] = []
  let pages = 0
  results.forEach((result, index) => {
    const bot = bots[index]
    pages += result.pages
    if (result.error) partialErrors.push({ bot: bot.name, message: result.error })
    if (result.truncated) {
      warnings.push(`${bot.name} 的工单超过 ${maxPages} 页上限，只取了前 ${maxPages} 页`)
    }
    for (const item of result.items) items.push(item)
  })

  items.sort((a, b) => b.updatedAt - a.updatedAt || a.number - b.number || a.botName.localeCompare(b.botName))
  let kept = items
  if (items.length > maxItems) {
    kept = items.slice(0, maxItems)
    warnings.push(`工单总数超过 ${maxItems}，只保留最近更新的 ${maxItems} 条；请用搜索或 bot 筛选缩小范围`)
  }

  return {
    items: kept,
    bots,
    fetchedAt: now(),
    durationMs: Math.max(0, now() - startedAt),
    pages,
    partialErrors,
    warnings
  }
}

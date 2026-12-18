// Aggregates Orca Items across every bot: bot metadata comes from `~/.orca/bots/*/bot.json`
// (with `orca bot list` only as a fallback), then one paginated
// `orca bot item list --bot <name> --all --limit 100` per bot, with bounded concurrency.
import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { OrcaCliError, parseOrcaJson, tryParseJson, type RunOrca } from './orca-cli'
import type {
  BoardBot,
  BoardError,
  BoardEvent,
  BoardItem,
  BoardItemDetail,
  BoardLink,
  BoardQuestionDecision,
  BoardQuestionDetail,
  BoardQuestionOption,
  BoardSnapshot
} from './protocol'

export const BOTS_CONCURRENCY = 16
export const ITEM_CALL_TIMEOUT_MS = 10_000
export const PAGE_LIMIT = 100
export const MAX_PAGES_PER_BOT = 20
export const MAX_ITEMS_TOTAL = 1000
export const TOTAL_BUDGET_MS = 75_000

interface RawOwner {
  name?: unknown
  botId?: unknown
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
  chat?: { id?: unknown; title?: unknown } | null
  links?: unknown
  version?: unknown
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

interface RawLink {
  kind?: unknown
  ref?: unknown
  title?: unknown
  state?: unknown
  pr?: { state?: unknown; title?: unknown } | null
  issue?: { state?: unknown; title?: unknown } | null
  name?: unknown
  active?: unknown
}

interface RawAskOption {
  label?: unknown
  detail?: unknown
}

interface RawAskQuestion {
  prompt?: unknown
  options?: unknown
  recommended?: unknown
  multi?: unknown
}

interface RawAsk {
  context?: unknown
  questions?: unknown
}

interface RawEvent {
  id?: unknown
  kind?: unknown
  actor?: { kind?: unknown; person?: { name?: unknown } | null } | null
  data?: Record<string, unknown> | null
  at?: unknown
}

interface RawShow {
  item?: RawItem | null
  events?: unknown
}

export interface CollectOptions {
  now?: () => number
  concurrency?: number
  maxPagesPerBot?: number
  maxItems?: number
  budgetMs?: number
  /** Home directory holding `.orca/bots`; defaults to `homedir()`. */
  home?: string
  /** Overrides reading `~/.orca/bots/<dir>/bot.json` (tests). Return null to fall back to `orca bot list`. */
  readBots?: (home: string) => BoardBot[] | null
  /** Per-call CLI timeout for item list pages; defaults to `ITEM_CALL_TIMEOUT_MS`. */
  itemTimeoutMs?: number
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

function asPositiveInteger(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : fallback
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
    version: asPositiveInteger(raw.version, 0),
    chatId: asText(raw.chat?.id),
    updatedAt,
    createdAt: asTime(raw.createdAt),
    closedAt: asTime(raw.closedAt),
    lastActivityAt: asTime(raw.lastActivityAt)
  }
}


function normalizeLink(raw: RawLink): BoardLink | null {
  if (!raw || typeof raw !== 'object') return null
  const kind = asText(raw.kind) ?? 'link'
  const ref = asText(raw.ref)
  const title =
    asText(raw.title) ??
    asText(raw.pr?.title) ??
    asText(raw.issue?.title) ??
    asText(raw.name)
  let state = asText(raw.state) ?? asText(raw.pr?.state) ?? asText(raw.issue?.state)
  if (state === null && kind === 'automation' && typeof raw.active === 'boolean') {
    state = raw.active ? 'active' : 'inactive'
  }
  return { kind, ref, title, state }
}

function normalizeLinks(value: unknown): BoardLink[] {
  if (!Array.isArray(value)) return []
  const links: BoardLink[] = []
  for (const entry of value) {
    const link = normalizeLink(entry as RawLink)
    if (link) links.push(link)
  }
  return links
}

function normalizeAsk(raw: unknown): BoardQuestionDecision[] {
  if (!raw || typeof raw !== 'object') return []
  const ask = raw as RawAsk
  if (!Array.isArray(ask.questions)) return []
  const decisions: BoardQuestionDecision[] = []
  for (const entry of ask.questions as RawAskQuestion[]) {
    if (!entry || typeof entry !== 'object') continue
    const prompt = asText(entry.prompt)
    if (!prompt) continue
    const options: BoardQuestionOption[] = []
    if (Array.isArray(entry.options)) {
      for (const option of entry.options as RawAskOption[]) {
        if (!option || typeof option !== 'object') continue
        const label = asText(option.label)
        if (!label) continue
        options.push({ label, detail: asText(option.detail), recommended: false })
      }
    }
    const recommended =
      typeof entry.recommended === 'number' && Number.isInteger(entry.recommended)
        ? entry.recommended
        : -1
    options.forEach((option, index) => {
      option.recommended = index === recommended
    })
    decisions.push({ prompt, options, multi: entry.multi === true })
  }
  return decisions
}

function normalizeQuestion(rawItem: RawItem, rawEvents: RawEvent[]): BoardQuestionDetail | null {
  const question = rawItem.question
  if (!question || typeof question !== 'object') return null
  const record = question as { eventId?: unknown; text?: unknown }
  const text = asText(record.text)
  if (!text) return null
  const eventId = asText(record.eventId)
  let ask: RawAsk | null = null
  if (eventId) {
    const match = rawEvents.find((event) => asText(event.id) === eventId)
    const dataAsk = match?.data && typeof match.data === 'object' ? match.data.ask : undefined
    if (dataAsk && typeof dataAsk === 'object') ask = dataAsk as RawAsk
  }
  if (!ask) {
    for (let index = rawEvents.length - 1; index >= 0; index -= 1) {
      const data = rawEvents[index]?.data
      const dataAsk = data && typeof data === 'object' ? data.ask : undefined
      if (dataAsk && typeof dataAsk === 'object') {
        ask = dataAsk as RawAsk
        break
      }
    }
  }
  const context = ask ? asText(ask.context) : null
  const decisions = ask ? normalizeAsk(ask) : []
  return { text, context, decisions }
}

function actorOf(actor: RawEvent['actor']): { label: string; kind: string } {
  const kind = asText(actor?.kind) ?? 'orca'
  if (kind === 'bot') return { label: 'Bot', kind }
  if (kind === 'owner') {
    const name = asText(actor?.person?.name)
    return { label: name ?? '主人', kind }
  }
  return { label: 'Orca', kind }
}

function eventText(kind: string, data: Record<string, unknown>): string {
  const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
  switch (kind) {
    case 'made':
      return '创建了工单'
    case 'edited': {
      const fields = Array.isArray(data.fields)
        ? data.fields.filter((field): field is string => typeof field === 'string')
        : []
      const note = text(data.note)
      return `编辑了 ${fields.join(', ') || '字段'}${note ? `：${note}` : ''}`
    }
    case 'status': {
      const from = text(data.from)
      const to = text(data.to)
      const note = text(data.note)
      return `${from || '?'} → ${to || '?'}${note ? `：${note}` : ''}`
    }
    case 'commented':
      return text(data.text) || '(空评论)'
    case 'linked': {
      const links = Array.isArray(data.links)
        ? data.links.filter((entry): entry is string => typeof entry === 'string')
        : []
      return `关联了 ${links.join(', ') || '链接'}`
    }
    case 'reassigned': {
      const from = data.from && typeof data.from === 'object' ? asText((data.from as { name?: unknown }).name) : null
      const to = data.to && typeof data.to === 'object' ? asText((data.to as { name?: unknown }).name) : null
      const toOwner =
        data.to && typeof data.to === 'object' && (data.to as { kind?: unknown }).kind === 'owner'
      const note = text(data.note)
      return `转派 ${from ?? '?'} → ${toOwner ? '主人' : to ?? '?'}${note ? `：${note}` : ''}`
    }
    case 'snoozed':
      return '暂停提醒'
    case 'unsnoozed':
      return '恢复提醒'
    case 'wait_ended':
      return '等待结束'
    default:
      return kind
  }
}

function normalizeEvent(raw: RawEvent): BoardEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const id = asText(raw.id)
  if (!id) return null
  const kind = asText(raw.kind) ?? 'event'
  const actor = actorOf(raw.actor)
  const data = raw.data && typeof raw.data === 'object' ? raw.data : {}
  return {
    id,
    kind,
    actor: actor.label,
    actorKind: actor.kind,
    at: asTime(raw.at) ?? 0,
    text: eventText(kind, data)
  }
}

/** Normalizes the `orca bot item show <number> --json` result into the detail view shape. */
export function normalizeDetail(raw: RawShow | null | undefined): BoardItemDetail {
  const rawItem = raw?.item
  if (!rawItem || typeof rawItem !== 'object') {
    throw new OrcaCliError('orca_cli_bad_json', 'orca bot item show 没有返回工单数据')
  }
  const rawEvents = Array.isArray(raw?.events) ? (raw.events as RawEvent[]) : []
  const item = normalizeItem(rawItem, asText(rawItem.owner?.name) ?? '未知 bot')
  if (!item) {
    throw new OrcaCliError('orca_cli_bad_json', 'orca bot item show 返回的工单编号无效')
  }
  const events: BoardEvent[] = []
  for (const rawEvent of rawEvents) {
    const event = normalizeEvent(rawEvent)
    if (event) events.push(event)
  }
  return {
    item,
    links: normalizeLinks(rawItem.links),
    question: normalizeQuestion(rawItem, rawEvents),
    events
  }
}

/** Normalizes an `orca bot item add/show/set` result item when present. */
export function itemFromCommandResult(result: unknown): BoardItem | null {
  if (!result || typeof result !== 'object') return null
  const record = result as { item?: RawItem | null }
  if (!record.item || typeof record.item !== 'object') return null
  return normalizeItem(record.item, asText(record.item.owner?.name) ?? '未知 bot')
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
  now: () => number,
  timeoutMs: number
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
    const remainingMs = deadline - now()
    if (remainingMs <= 0) {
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
    const stdout = await run(args, { timeoutMs: Math.min(timeoutMs, remainingMs) })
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

/**
 * Reads bot metadata from `~/.orca/bots/<dir>/bot.json` with plain fs reads (no CLI call).
 * Returns null when the folder is unreadable or contains no valid named bot, so the caller can
 * fall back to `orca bot list --json`.
 */
export function readBotsFromDisk(home: string = homedir()): BoardBot[] | null {
  const botsDir = join(home, '.orca', 'bots')
  let entries: string[]
  try {
    entries = readdirSync(botsDir)
  } catch {
    return null
  }
  const seen = new Set<string>()
  const bots: BoardBot[] = []
  for (const entry of entries) {
    let text: string
    try {
      text = readFileSync(join(botsDir, entry, 'bot.json'), 'utf8')
    } catch {
      continue
    }
    const raw = tryParseJson(text)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const record = raw as RawBot
    const name = asText(record.name)
    if (!name || seen.has(name)) continue
    seen.add(name)
    bots.push({
      id: asText(record.id) ?? name,
      name,
      agent: asText(record.agent),
      paused: record.paused === true
    })
  }
  if (bots.length === 0) return null
  bots.sort((a, b) => a.name.localeCompare(b.name))
  return bots
}

function botsFromCli(run: RunOrca): Promise<BoardBot[]> {
  return run(['bot', 'list', '--json']).then((listStdout) => {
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
    return bots
  })
}

export async function collectBoard(run: RunOrca, options: CollectOptions = {}): Promise<BoardSnapshot> {
  const now = options.now ?? Date.now
  const startedAt = now()
  const concurrency = options.concurrency ?? BOTS_CONCURRENCY
  const maxPages = options.maxPagesPerBot ?? MAX_PAGES_PER_BOT
  const maxItems = options.maxItems ?? MAX_ITEMS_TOTAL
  const budgetMs = options.budgetMs ?? TOTAL_BUDGET_MS
  const deadline = startedAt + budgetMs
  const itemTimeoutMs = options.itemTimeoutMs ?? ITEM_CALL_TIMEOUT_MS
  const home = options.home ?? homedir()
  const readBots = options.readBots ?? readBotsFromDisk

  let bots: BoardBot[] | null = null
  try {
    bots = readBots(home)
  } catch {
    bots = null
  }
  if (!bots) bots = await botsFromCli(run)

  const results = await mapPool(bots, concurrency, async (bot): Promise<BotFetchResult> => {
    try {
      return await fetchBotItems(run, bot.name, maxPages, deadline, now, itemTimeoutMs)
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

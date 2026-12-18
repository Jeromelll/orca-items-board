// Aggregates Orca Items across every bot: bot metadata comes from `~/.orca/bots/*/bot.json`
// (with `orca bot list` only as a fallback), then one paginated
// `orca bot item list --bot <name> --all --limit 100` per bot, with bounded concurrency.
import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { statusLabel } from './board-view'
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
  const record = question as {
    eventId?: unknown
    text?: unknown
    gist?: unknown
    decisions?: unknown
  }
  const text = asText(record.text) ?? asText(record.gist)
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
  let context = ask ? asText(ask.context) : null
  let decisions = ask ? normalizeAsk(ask) : []
  if (decisions.length === 0 && Array.isArray(record.decisions)) {
    // Newer CLI output carries the decisions directly on item.question too; use it as a fallback
    // (and accept the { question, replies } shape).
    for (const entry of record.decisions as unknown[]) {
      if (!entry || typeof entry !== 'object') continue
      const rec = entry as {
        question?: unknown
        prompt?: unknown
        replies?: unknown
        options?: unknown
        multi?: unknown
      }
      const prompt = asText(rec.question) ?? asText(rec.prompt)
      if (!prompt) continue
      const rawOptions = Array.isArray(rec.replies)
        ? rec.replies
        : Array.isArray(rec.options)
          ? rec.options
          : []
      const options: BoardQuestionOption[] = []
      for (const option of rawOptions as unknown[]) {
        if (!option || typeof option !== 'object') continue
        const recOption = option as { label?: unknown; detail?: unknown; recommended?: unknown }
        const label = asText(recOption.label)
        if (!label) continue
        options.push({
          label,
          detail: asText(recOption.detail),
          recommended: recOption.recommended === true
        })
      }
      decisions.push({ prompt, options, multi: rec.multi === true })
    }
  }
  if (context === null && decisions.length === 0) {
    context = asText(record.gist)
  }
  return { text, context, decisions, eventId }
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

function freeText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function personLabel(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (record.kind === 'owner') return '主人'
  const name = freeText(record.name) || freeText(record.botName) || freeText(record.ref)
  if (name) return name
  return freeText(record.botId) || null
}

const EDITED_FIELD_LABELS: Record<string, string> = {
  title: '标题',
  description: '描述',
  doneMeans: '完成标准',
  done_means: '完成标准'
}

function editedFieldNames(data: Record<string, unknown>): string[] {
  const fields = data.fields
  if (Array.isArray(fields)) {
    return fields.filter((field): field is string => typeof field === 'string' && field.trim() !== '')
  }
  if (fields && typeof fields === 'object') {
    return Object.keys(fields as Record<string, unknown>)
  }
  const single = freeText(fields)
  if (single) return [single]
  // Older events might only record the new values as top-level fields.
  return Object.keys(EDITED_FIELD_LABELS).filter((key) => key in data && key !== 'fields')
}

function linkedLabels(data: Record<string, unknown>): string[] {
  const raw = Array.isArray(data.links)
    ? data.links
    : data.link !== undefined
      ? [data.link]
      : []
  const labels: string[] = []
  for (const entry of raw as unknown[]) {
    if (typeof entry === 'string' && entry.trim()) {
      labels.push(entry.trim())
      continue
    }
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const label = freeText(record.title) || freeText(record.ref) || freeText(record.kind)
    if (label) labels.push(label)
  }
  return labels
}

function workerEventText(kind: string): string {
  const lower = kind.toLowerCase()
  if (/(start|spawn|launch|begin)/.test(lower)) return '工作者已启动'
  if (/(complete|finish|done|success|settle)/.test(lower)) return '工作者已完成'
  if (/(stop|fail|cancel|kill|end|abort)/.test(lower)) return '工作者已停止'
  return '工作者状态更新'
}

/** Native-like readable Chinese sentence for a non-comment item event. */
export function eventText(kindRaw: string, data: Record<string, unknown>): string {
  const kind = kindRaw.trim()
  const lower = kind.toLowerCase()
  const note = freeText(data.note)
  switch (kind) {
    case 'made': {
      const status = freeText(data.status)
      return status === 'needs_you' || status === 'needs-you' || data.ask
        ? '添加了此事项，并标记为“需要你”'
        : '添加了此事项'
    }
    case 'edited': {
      const names = editedFieldNames(data)
      const labels = names.map((name) => EDITED_FIELD_LABELS[name] ?? name)
      const suffix = note ? `：${note}` : ''
      return labels.length > 0 ? `更改了“${labels.join('、')}”${suffix}` : `更改了事项${suffix}`
    }
    case 'status': {
      const from = freeText(data.from)
      const to = freeText(data.to)
      if (to === 'done') return '将此事项标记为已完成'
      if (to === 'canceled' || to === 'cancelled') return '取消了此事项'
      const label = statusLabel(to || '?')
      const wasClosed = from === 'done' || from === 'canceled' || from === 'cancelled'
      const isClosed = to === 'done' || to === 'canceled' || to === 'cancelled'
      if (wasClosed && !isClosed) return `重新打开了此事项，移至 ${label}`
      return `将此事项移至 ${label}`
    }
    case 'commented':
      return freeText(data.text) || '(空评论)'
    case 'linked': {
      const labels = linkedLabels(data)
      return `关联了 ${labels.length > 0 ? labels.join('、') : '链接'}`
    }
    case 'reassigned': {
      const toLabel = personLabel(data.to) ?? '?'
      return `将负责人改为 ${toLabel}${note ? `：${note}` : ''}`
    }
    case 'snoozed':
    case 'snooze':
      return `暂缓了提醒${note ? `：${note}` : ''}`
    case 'unsnoozed':
    case 'unsnooze':
      return '恢复了提醒'
    case 'wait':
    case 'waiting': {
      const waitData = data.wait
      const why =
        freeText(data.text) ||
        freeText(data.reason) ||
        note ||
        freeText(data.summary) ||
        (waitData && typeof waitData === 'object'
          ? extractWait(waitData)?.text ?? ''
          : freeText(waitData))
      return why ? `正在等待 ${why}` : '正在等待'
    }
    case 'wait_ended':
      return '等待结束'
    case 'closed':
    case 'completed':
      return '将此事项标记为已完成'
    case 'canceled':
    case 'cancelled':
      return '取消了此事项'
    case 'reopened':
      return '重新打开了此事项'
    default:
      break
  }
  if (lower.startsWith('worker') || lower.includes('worker_')) return workerEventText(kind)
  const fallback =
    freeText(data.text) ||
    freeText(data.message) ||
    note ||
    freeText(data.reason) ||
    freeText(data.summary)
  if (fallback) return fallback
  return `其他动态（${kind || '未知'}）`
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

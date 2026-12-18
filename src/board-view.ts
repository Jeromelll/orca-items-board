// Pure view helpers used by the panel (moved here so they can be unit-tested without JSX).
import type { BoardItem, BoardQuestionDecision } from './protocol'

export type ColumnKey = 'needs_you' | 'in_progress' | 'waiting' | 'planned' | 'closed'
export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export interface ColumnDef {
  key: ColumnKey
  title: string
  tone: BadgeTone
}

export const OPEN_COLUMNS: readonly ColumnDef[] = [
  { key: 'needs_you', title: '需要你', tone: 'warning' },
  { key: 'in_progress', title: '进行中', tone: 'accent' },
  { key: 'waiting', title: '等待中', tone: 'neutral' },
  { key: 'planned', title: '已计划', tone: 'neutral' }
]

export const CLOSED_COLUMN: ColumnDef = { key: 'closed', title: '已关闭', tone: 'neutral' }

export const ALL_COLUMNS: readonly ColumnDef[] = [...OPEN_COLUMNS, CLOSED_COLUMN]

const STATUS_LABELS: Record<string, string> = {
  needs_you: '需要你',
  in_progress: '进行中',
  waiting: '等待中',
  planned: '已计划',
  done: '已完成',
  canceled: '已取消',
  cancelled: '已取消'
}

/** Chinese label used by Orca's native Items UI for an item status. */
export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status
}

/** Native-like badge tone for an item status; closed statuses are muted. */
export function statusTone(status: string): BadgeTone {
  switch (status) {
    case 'needs_you':
      return 'warning'
    case 'in_progress':
      return 'accent'
    case 'done':
      return 'success'
    default:
      return 'neutral'
  }
}

/** Maps an Orca item status onto one of the five board columns. */
export function columnOf(status: string): ColumnKey {
  switch (status) {
    case 'needs_you':
      return 'needs_you'
    case 'in_progress':
      return 'in_progress'
    case 'waiting':
      return 'waiting'
    case 'done':
    case 'canceled':
    case 'cancelled':
      return 'closed'
    case 'planned':
    default:
      return 'planned'
  }
}

export function isClosedStatus(status: string): boolean {
  return columnOf(status) === 'closed'
}

/** Filters items by bot name and whitespace-separated full-text query tokens (AND). */
export function filterItems(
  items: readonly BoardItem[],
  botFilter: string,
  query: string
): BoardItem[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  return items.filter((item) => {
    if (botFilter !== 'all' && item.botName !== botFilter) return false
    if (tokens.length === 0) return true
    const haystack = [
      item.title,
      `#${item.number}`,
      String(item.number),
      item.botName,
      item.description ?? '',
      item.doneMeans ?? '',
      item.waitText ?? '',
      item.questionText ?? '',
      item.closeNote ?? '',
      item.assigneeName ?? ''
    ]
      .join(' ')
      .toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

/**
 * The current filtered board list used by detail navigation: bot filter + search, closed items
 * only when the closed column is shown, ordered newest activity first like the board columns.
 */
export function boardListItems(
  items: readonly BoardItem[],
  botFilter: string,
  query: string,
  showClosed: boolean
): BoardItem[] {
  const filtered = filterItems(items, botFilter, query)
  const visible = showClosed ? filtered : filtered.filter((item) => !isClosedStatus(item.status))
  return [...visible].sort(
    (a, b) => b.updatedAt - a.updatedAt || b.number - a.number || a.botName.localeCompare(b.botName)
  )
}

export interface DetailPosition {
  /** Zero-based index in the current list, or -1 when the item is not in it. */
  index: number
  total: number
  prev: BoardItem | null
  next: BoardItem | null
}

/** Locates the current item in a list and returns its immediate neighbors for 上一个/下一个. */
export function detailPosition(items: readonly BoardItem[], number: number): DetailPosition {
  const total = items.length
  const index = items.findIndex((item) => item.number === number)
  if (index < 0) return { index: -1, total, prev: null, next: null }
  return {
    index,
    total,
    prev: items[index - 1] ?? null,
    next: items[index + 1] ?? null
  }
}

/** Composes the single comment that answers one or more needs-you decisions. */
export function composeAnswerText(
  decisions: readonly BoardQuestionDecision[],
  choices: Readonly<Record<string, readonly string[]>>,
  other: string
): string {
  const lines: string[] = []
  decisions.forEach((decision, index) => {
    const selected = (choices[String(index)] ?? []).map((label) => label.trim()).filter(Boolean)
    if (selected.length > 0) {
      lines.push(`${decision.prompt}：${selected.join('、')}`)
    }
  })
  const free = other.trim()
  if (free) {
    if (lines.length === 0) return free
    lines.push(`补充：${free}`)
  }
  return lines.join('\n')
}

/** Parses the needs-you option textarea: one option per line, optional `label | detail`. */
export function parseOptionLines(raw: string): string[] {
  const options: string[] = []
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const pipe = line.indexOf('|')
    if (pipe < 0) {
      options.push(line)
      continue
    }
    const label = line.slice(0, pipe).trim()
    const detail = line.slice(pipe + 1).trim()
    if (!label) continue
    options.push(detail ? `${label} | ${detail}` : label)
  }
  return options
}

export interface ColumnBucket {
  def: ColumnDef
  items: BoardItem[]
}

export interface BoardBuckets {
  columns: ColumnBucket[]
  counts: Record<ColumnKey, number>
  total: number
}

/** Groups filtered items into the five columns, newest updated first inside each column. */
export function bucketItems(items: readonly BoardItem[]): BoardBuckets {
  const counts: Record<ColumnKey, number> = {
    needs_you: 0,
    in_progress: 0,
    waiting: 0,
    planned: 0,
    closed: 0
  }
  const grouped: Record<ColumnKey, BoardItem[]> = {
    needs_you: [],
    in_progress: [],
    waiting: [],
    planned: [],
    closed: []
  }
  for (const item of items) {
    const key = columnOf(item.status)
    counts[key] += 1
    grouped[key].push(item)
  }
  for (const key of Object.keys(grouped) as ColumnKey[]) {
    grouped[key].sort((a, b) => b.updatedAt - a.updatedAt || b.number - a.number)
  }
  return {
    columns: ALL_COLUMNS.map((def) => ({ def, items: grouped[def.key] })),
    counts,
    total: items.length
  }
}

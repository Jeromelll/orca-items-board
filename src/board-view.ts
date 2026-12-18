// Pure view helpers used by the panel (moved here so they can be unit-tested without JSX).
import type { BoardItem } from './protocol'

export type ColumnKey = 'needs_you' | 'in_progress' | 'waiting' | 'planned' | 'closed'
export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export interface ColumnDef {
  key: ColumnKey
  title: string
  tone: BadgeTone
}

export const OPEN_COLUMNS: readonly ColumnDef[] = [
  { key: 'needs_you', title: 'Needs you', tone: 'warning' },
  { key: 'in_progress', title: 'In progress', tone: 'accent' },
  { key: 'waiting', title: 'Waiting', tone: 'neutral' },
  { key: 'planned', title: 'Planned', tone: 'neutral' }
]

export const CLOSED_COLUMN: ColumnDef = { key: 'closed', title: 'Closed', tone: 'neutral' }

export const ALL_COLUMNS: readonly ColumnDef[] = [...OPEN_COLUMNS, CLOSED_COLUMN]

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

// The panel <-> worker contract and the normalized board data shapes, shared by both sides.
export type BoardStatus = 'needs_you' | 'in_progress' | 'waiting' | 'planned' | 'done' | 'canceled'

export interface BoardItem {
  /** Stable key for rendering: bot name + item uid. */
  key: string
  uid: string
  number: number
  title: string
  status: string
  botName: string
  ownerName: string | null
  assigneeName: string | null
  description: string | null
  doneMeans: string | null
  /** Text of `wait` (accepts `text` or `note` in the CLI JSON), null when absent. */
  waitText: string | null
  waitAt: number | null
  /** Text of `question` for items that need the owner, null when absent. */
  questionText: string | null
  closeNote: string | null
  chatTitle: string | null
  linkCount: number
  updatedAt: number
  createdAt: number | null
  closedAt: number | null
  lastActivityAt: number | null
}

export interface BoardBot {
  id: string
  name: string
  agent: string | null
  paused: boolean
}

export interface BoardError {
  bot: string
  message: string
}

export interface BoardSnapshot {
  items: BoardItem[]
  bots: BoardBot[]
  fetchedAt: number
  durationMs: number
  pages: number
  partialErrors: BoardError[]
  warnings: string[]
}

export interface SnapshotInput {
  /** Bypass the worker's short in-memory cache (manual refresh). */
  force?: boolean
}

export {}

declare module 'orca' {
  interface PluginRequests {
    'items.snapshot': { input: SnapshotInput; output: BoardSnapshot }
  }
  interface PluginPanelEvents {}
}

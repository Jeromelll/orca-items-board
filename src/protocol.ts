// The panel <-> worker contract and the normalized board data shapes, shared by both sides.
export type BoardStatus = 'needs_you' | 'in_progress' | 'waiting' | 'planned' | 'done' | 'canceled'

/** Statuses an operator can move an open item to from the detail view. */
export type ItemStatusAction = BoardStatus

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
  /** Current item version, for optimistic concurrency (`--expected-version`). */
  version: number
  /** Owning chat session id; bot-owned writes run as this chat. */
  chatId: string | null
  updatedAt: number
  createdAt: number | null
  closedAt: number | null
  lastActivityAt: number | null
}

export interface BoardLink {
  kind: string
  ref: string | null
  title: string | null
  state: string | null
}

export interface BoardQuestionOption {
  label: string
  detail: string | null
  recommended: boolean
}

export interface BoardQuestionDecision {
  prompt: string
  options: BoardQuestionOption[]
  multi: boolean
}

export interface BoardQuestionDetail {
  text: string
  context: string | null
  decisions: BoardQuestionDecision[]
  /** Event id of the ask comment, when the ask lives in the activity feed. */
  eventId?: string | null
}

export interface BoardEvent {
  id: string
  kind: string
  actor: string
  actorKind: string
  at: number
  text: string
}

export interface BoardItemDetail {
  item: BoardItem
  links: BoardLink[]
  question: BoardQuestionDetail | null
  events: BoardEvent[]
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
  /**
   * Set by the worker when it answers with the last persisted or in-memory snapshot so the panel
   * can paint immediately; a fresh snapshot is already loading in the background.
   */
  stale?: boolean
}

export interface SnapshotInput {
  /** Bypass the worker's short in-memory cache and wait for a fresh snapshot (manual refresh). */
  force?: boolean
  /**
   * When true (the default), the worker may answer immediately with the cached snapshot marked
   * `stale: true` while it refreshes in the background. Set false to wait for a fresh snapshot.
   */
  acceptStale?: boolean
}

export interface ItemRefInput {
  number: number
  chatId: string
}

export interface DetailInput {
  number: number
}

export interface CommentInput extends ItemRefInput {
  text: string
}

export interface SetStatusInput extends ItemRefInput {
  status: ItemStatusAction
  expectedVersion: number
  /** Waiting: what wakes the bot, one line, up to 200 characters. */
  note?: string
  /** Canceled: why it was dropped. */
  reason?: string
  /** Comment recorded with the move; required when status is needs_you, optional otherwise. */
  comment?: string
  /** Needs you: optional one-line question ending in `?`, under 140 characters. */
  ask?: string
  /** Needs you: quick-reply options (`label` or `label | detail`), one `--option` each. */
  options?: string[]
}

export interface UpdateItemInput extends ItemRefInput {
  expectedVersion: number
  title?: string
  description?: string
  doneMeans?: string
}

export interface ReassignInput extends ItemRefInput {
  expectedVersion: number
  /** `owner` or `bot:<name>`. */
  to: string
  note?: string
}

export interface AddItemInput {
  botName: string
  title: string
  description?: string
  doneMeans?: string
  status?: 'planned' | 'in_progress'
}

export interface MutationResult {
  ok: true
  message: string
  itemNumber?: number
}

export {}

declare module 'orca' {
  interface PluginRequests {
    'items.snapshot': { input: SnapshotInput; output: BoardSnapshot }
    'items.detail': { input: DetailInput; output: BoardItemDetail }
    'items.comment': { input: CommentInput; output: MutationResult }
    'items.setStatus': { input: SetStatusInput; output: MutationResult }
    'items.update': { input: UpdateItemInput; output: MutationResult }
    'items.reassign': { input: ReassignInput; output: MutationResult }
    'items.add': { input: AddItemInput; output: MutationResult }
  }
  interface PluginPanelEvents {}
}

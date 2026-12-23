// The plugin worker: answers the panel's requests by running the local `orca` CLI. Snapshots are
// cached briefly; writes run as the owning bot chat (ORCA_AGENT_SESSION_ID) and invalidate the cache.
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { JsonValue } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import { collectBoard, itemFromCommandResult, normalizeDetail, type CollectOptions } from './board'
import { statusLabel } from './board-view'
import {
  botChatEnv,
  createRunOrca,
  OrcaCliError,
  parseOrcaJson,
  type RunOrca
} from './orca-cli'
import type {
  AddItemInput,
  BoardItemDetail,
  BoardSnapshot,
  CommentInput,
  ItemStatusAction,
  MutationResult,
  ReassignInput,
  SetStatusInput,
  UpdateItemInput
} from './protocol'

export interface WorkerDeps {
  run: RunOrca
  now?: () => number
  cacheTtlMs?: number
  chatCacheTtlMs?: number
  collect?: Omit<CollectOptions, 'now'>
  /** Reads the Orca Items SQLite change stamp; null when the DB files are unreadable/missing. */
  dbStamp?: () => string | null
  /** Overrides the Items DB path; tests can point it at a temp folder. */
  dbPath?: string
}

const DEFAULT_CACHE_TTL_MS = 15_000
const DEFAULT_CHAT_CACHE_TTL_MS = 60_000
/** Plugin-storage key for the last successful snapshot (survives worker reaping). */
export const SNAPSHOT_STORAGE_KEY = 'snapshot.v1'
const SNAPSHOT_FORMAT_PREFIX = 'orca-items-board:snapshot:v2:gz:'

/** Default location of Orca's Items SQLite database on macOS (home-relative for tests/other OSes). */
export function defaultItemsDbPath(home: string = homedir()): string {
  return join(home, 'Library', 'Application Support', 'orca', 'bot-items.sqlite')
}

function fileStamp(path: string): string | null {
  try {
    const stat = statSync(path)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return null
  }
}

/**
 * Cheap change stamp over `bot-items.sqlite` and its `-wal` sidecar. Returns null when neither
 * file can be statted, so the worker can fall back to its TTL cache instead of trusting a fake
 * "unchanged" stamp.
 */
export function readItemsDbStamp(
  dbPath: string = defaultItemsDbPath(),
  walPath: string = `${dbPath}-wal`
): string | null {
  const main = fileStamp(dbPath)
  const wal = fileStamp(walPath)
  if (main === null && wal === null) return null
  return `main=${main ?? '-'};wal=${wal ?? '-'}`
}

/** Compresses the snapshot into a string so it fits Orca's 256 KiB plugin-storage value cap. */
export function encodePersistedSnapshot(snapshot: BoardSnapshot): string {
  const clean = withoutStale(snapshot)
  const compressed = gzipSync(Buffer.from(JSON.stringify(clean), 'utf8')).toString('base64')
  return `${SNAPSHOT_FORMAT_PREFIX}${compressed}`
}

/** Reads the current compressed format, the older plain-object format, or returns null. */
export function decodePersistedSnapshot(raw: unknown): BoardSnapshot | null {
  if (isStoredSnapshot(raw)) return withoutStale(raw)
  if (typeof raw !== 'string' || !raw.startsWith(SNAPSHOT_FORMAT_PREFIX)) return null
  try {
    const json = gunzipSync(
      Buffer.from(raw.slice(SNAPSHOT_FORMAT_PREFIX.length), 'base64')
    ).toString('utf8')
    const parsed = JSON.parse(json) as unknown
    if (isStoredSnapshot(parsed)) return withoutStale(parsed)
  } catch {
    // Corrupt or truncated cache: ignore it and wait for a fresh snapshot.
  }
  return null
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

function withoutStale(snapshot: BoardSnapshot): BoardSnapshot {
  if (snapshot.stale === undefined) return snapshot
  const copy: BoardSnapshot = { ...snapshot }
  delete copy.stale
  return copy
}

function isStoredSnapshot(value: unknown): value is BoardSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (!Array.isArray(record.items) || !Array.isArray(record.bots)) return false
  if (!Array.isArray(record.partialErrors) || !Array.isArray(record.warnings)) return false
  if (typeof record.fetchedAt !== 'number' || !Number.isFinite(record.fetchedAt)) return false
  if (typeof record.durationMs !== 'number' || !Number.isFinite(record.durationMs)) return false
  if (typeof record.pages !== 'number' || !Number.isFinite(record.pages)) return false
  for (const rawItem of record.items as unknown[]) {
    if (!rawItem || typeof rawItem !== 'object') return false
    const item = rawItem as Record<string, unknown>
    if (
      typeof item.key !== 'string' ||
      typeof item.uid !== 'string' ||
      typeof item.number !== 'number' ||
      typeof item.title !== 'string' ||
      typeof item.status !== 'string' ||
      typeof item.botName !== 'string' ||
      typeof item.updatedAt !== 'number'
    ) {
      return false
    }
  }
  for (const rawBot of record.bots as unknown[]) {
    if (!rawBot || typeof rawBot !== 'object') return false
    const bot = rawBot as Record<string, unknown>
    if (typeof bot.id !== 'string' || typeof bot.name !== 'string') return false
  }
  return true
}

const STATUS_FLAGS: Record<ItemStatusAction, string> = {
  planned: 'planned',
  in_progress: 'in-progress',
  waiting: 'waiting',
  needs_you: 'needs-you',
  done: 'done',
  canceled: 'canceled'
}

function invalid(message: string): OrcaCliError {
  return new OrcaCliError('invalid_argument', message)
}

function requireText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw invalid(`${label}不能为空`)
  return value.trim()
}

function optionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  return value
}

function requireNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw invalid('工单编号无效')
  }
  return value
}

function requireVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw invalid('缺少有效的 expectedVersion')
  }
  return value
}

function requireItemRef(input: { number?: unknown; chatId?: unknown } | null | undefined): {
  number: number
  chatId: string
} {
  const number = requireNumber(input?.number)
  const chatId = typeof input?.chatId === 'string' ? input.chatId.trim() : ''
  if (!chatId) {
    throw invalid(`工单 #${number} 缺少所属会话 chatId，无法以 bot 身份写入；请刷新看板后重试`)
  }
  return { number, chatId }
}

function oneLineText(value: string, label: string, max: number): string {
  if (/[\r\n]/.test(value)) throw invalid(`${label}必须是一行文本`)
  if (value.length > max) throw invalid(`${label}不能超过 ${max} 个字符`)
  return value
}

interface RawChat {
  id?: unknown
  home?: unknown
  closed?: unknown
  lastActivityAt?: unknown
}

interface RawChatList {
  chats?: unknown
}

/** Builds the worker's activate function with an injectable CLI runner (used by tests). */
export function createWorker(deps: WorkerDeps): (orca: OrcaWorkerApi) => void {
  const now = deps.now ?? Date.now
  const cacheTtlMs = deps.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
  const chatCacheTtlMs = deps.chatCacheTtlMs ?? DEFAULT_CHAT_CACHE_TTL_MS
  const dbPath = deps.dbPath ?? defaultItemsDbPath()
  const readStamp = deps.dbStamp ?? (() => readItemsDbStamp(dbPath))
  let cache: { snapshot: BoardSnapshot; at: number; stamp: string | null } | null = null
  let inFlight: Promise<BoardSnapshot> | null = null
  let persisted: BoardSnapshot | null = null
  let persistedLoad: Promise<void> | null = null
  const chatCache = new Map<string, { chatId: string; at: number }>()

  function invalidate(): void {
    cache = null
  }

  function safeStamp(): string | null {
    try {
      return readStamp() ?? null
    } catch {
      return null
    }
  }

  function ensurePersistedLoaded(orca: OrcaWorkerApi): Promise<void> {
    if (!persistedLoad) {
      persistedLoad = (async () => {
        try {
          const raw = await orca.storage.get(SNAPSHOT_STORAGE_KEY)
          const decoded = decodePersistedSnapshot(raw)
          if (decoded) persisted = decoded
        } catch (error) {
          orca.log(`items.snapshot: 读取本地缓存失败：${errorMessage(error)}`)
        }
      })()
    }
    return persistedLoad
  }

  async function savePersisted(orca: OrcaWorkerApi, snapshot: BoardSnapshot): Promise<void> {
    const clean = withoutStale(snapshot)
    persisted = clean
    try {
      await orca.storage.set(
        SNAPSHOT_STORAGE_KEY,
        encodePersistedSnapshot(clean) as unknown as JsonValue
      )
    } catch (error) {
      orca.log(`items.snapshot: 写入本地缓存失败：${errorMessage(error)}`)
    }
  }

  function startRefresh(orca: OrcaWorkerApi): Promise<BoardSnapshot> {
    if (inFlight) return inFlight
    // Capture the stamp before collecting: a write during collection bumps the stamp, so the
    // next poll sees the mismatch and refreshes again instead of pinning a stale snapshot.
    const stampAtStart = safeStamp()
    const task = (async (): Promise<BoardSnapshot> => {
      try {
        const snapshot = await collectBoard(deps.run, { ...deps.collect, now })
        cache = { snapshot, at: now(), stamp: stampAtStart }
        await savePersisted(orca, snapshot)
        if (snapshot.partialErrors.length > 0) {
          orca.log(
            `items.snapshot: ${snapshot.partialErrors.length} bot(s) failed: ${snapshot.partialErrors
              .map((entry) => entry.bot)
              .join(', ')}`
          )
        }
        return snapshot
      } finally {
        inFlight = null
      }
    })()
    inFlight = task
    return task
  }

  async function runAsBot(chatId: string, args: string[]): Promise<string> {
    return deps.run(args, { env: botChatEnv(chatId) })
  }

  async function resolveBotChat(botName: string): Promise<string> {
    const cached = chatCache.get(botName)
    if (cached && now() - cached.at < chatCacheTtlMs) return cached.chatId
    const stdout = await deps.run(['bot', 'chats', '--bot', botName, '--json'])
    const listing = parseOrcaJson<RawChatList>(stdout)
    const rawChats = Array.isArray(listing?.chats) ? (listing.chats as RawChat[]) : []
    const chats = rawChats
      .map((raw) => ({
        id: typeof raw?.id === 'string' ? raw.id.trim() : '',
        home: raw?.home === true,
        closed: raw?.closed === true,
        lastActivityAt:
          typeof raw?.lastActivityAt === 'number' && Number.isFinite(raw.lastActivityAt)
            ? raw.lastActivityAt
            : 0
      }))
      .filter((chat) => chat.id)
    const byRecent = (a: { lastActivityAt: number }, b: { lastActivityAt: number }): number =>
      b.lastActivityAt - a.lastActivityAt
    const open = chats.filter((chat) => !chat.closed).sort(byRecent)
    const openHome = open.find((chat) => chat.home)
    const home = chats.find((chat) => chat.home)
    const chosen = openHome ?? open[0] ?? home ?? [...chats].sort(byRecent)[0]
    if (!chosen) {
      throw new OrcaCliError(
        'bot_no_chat',
        `bot「${botName}」没有可用的聊天会话，无法以它的身份新建工单。请先在 Orca 里给这个 bot 发一条消息，或换一个 bot。`
      )
    }
    chatCache.set(botName, { chatId: chosen.id, at: now() })
    return chosen.id
  }

  function mutation(args: string[], chatId: string, message: string, itemNumber?: number): Promise<MutationResult> {
    return runAsBot(chatId, args).then(() => {
      invalidate()
      return itemNumber === undefined
        ? { ok: true as const, message }
        : { ok: true as const, message, itemNumber }
    })
  }

  return function activate(orca: OrcaWorkerApi): void {
    orca.panels.handle('items.snapshot', async (input) => {
      const force = input?.force === true
      const acceptStale = input?.acceptStale !== false
      await ensurePersistedLoaded(orca)
      if (!force) {
        const stamp = safeStamp()
        if (cache) {
          if (stamp !== null) {
            // Unchanged Items DB: the in-memory snapshot is still current, even past its TTL.
            if (cache.stamp === stamp) return cache.snapshot
            // The DB changed (or the cache has no stamp yet): wait for a fresh collection.
            return startRefresh(orca)
          }
          // DB files unreadable: keep the old TTL + stale-while-revalidate behavior.
          if (now() - cache.at < cacheTtlMs) return cache.snapshot
          if (acceptStale) {
            void startRefresh(orca).catch((error) => {
              orca.log(`items.snapshot: 后台刷新失败：${errorMessage(error)}`)
            })
            return { ...cache.snapshot, stale: true }
          }
          return startRefresh(orca)
        }
        if (acceptStale && persisted) {
          // First paint after worker idle-reap: answer from storage immediately, refresh behind it.
          void startRefresh(orca).catch((error) => {
            orca.log(`items.snapshot: 后台刷新失败：${errorMessage(error)}`)
          })
          return { ...persisted, stale: true }
        }
      }
      return startRefresh(orca)
    })

    orca.panels.handle('items.detail', async (input): Promise<BoardItemDetail> => {
      const number = requireNumber(input?.number)
      const stdout = await deps.run(['bot', 'item', 'show', String(number), '--json'])
      const raw = parseOrcaJson<Parameters<typeof normalizeDetail>[0]>(stdout)
      return normalizeDetail(raw)
    })

    orca.panels.handle('items.comment', async (input): Promise<MutationResult> => {
      const ref = requireItemRef(input as CommentInput)
      const text = requireText(input?.text, '评论内容')
      return mutation(
        ['bot', 'item', 'comment', String(ref.number), '--text', text, '--json'],
        ref.chatId,
        `已评论 #${ref.number}`
      )
    })

    orca.panels.handle('items.setStatus', async (input): Promise<MutationResult> => {
      const payload = input as SetStatusInput
      const ref = requireItemRef(payload)
      const expectedVersion = requireVersion(payload?.expectedVersion)
      const status = payload?.status
      if (!status || !(status in STATUS_FLAGS)) throw invalid('目标状态无效')
      const args = [
        'bot',
        'item',
        'set',
        String(ref.number),
        '--expected-version',
        String(expectedVersion),
        '--status',
        STATUS_FLAGS[status]
      ]
      const rawComment = typeof payload.comment === 'string' ? payload.comment.trim() : ''
      if (status === 'needs_you') {
        if (!rawComment) throw invalid('需要你说明不能为空')
        args.push('--comment', rawComment)
        const ask = typeof payload.ask === 'string' ? payload.ask.trim() : ''
        if (ask) {
          oneLineText(ask, '问题', 139)
          if (!/[?？]$/.test(ask)) throw invalid('问题必须以 ? 结尾')
          args.push('--ask', ask)
        }
        if (payload.options !== undefined) {
          if (!Array.isArray(payload.options)) throw invalid('选项必须逐行提供')
          const options = payload.options
            .map((option) => (typeof option === 'string' ? option.trim() : ''))
            .filter((option) => option.length > 0)
          if (options.length > 0 && !ask) throw invalid('添加选项时还需要填写问题')
          for (const option of options) {
            oneLineText(option, '选项', 240)
            args.push('--option', option)
          }
        }
      } else {
        if (rawComment) args.push('--comment', rawComment)
      }
      if (status === 'waiting') {
        const note = requireText(payload.note, '等待说明')
        oneLineText(note, '等待说明', 200)
        args.push('--note', note)
      } else if (status === 'done') {
        if (typeof payload.note === 'string' && payload.note.trim()) {
          args.push('--note', payload.note.trim())
        }
      } else if (status === 'canceled') {
        const reason = requireText(payload.reason, '取消原因')
        args.push('--reason', reason)
      }
      args.push('--json')
      return mutation(args, ref.chatId, `已把 #${ref.number} 改为 ${statusLabel(status)}`)
    })

    orca.panels.handle('items.update', async (input): Promise<MutationResult> => {
      const payload = input as UpdateItemInput
      const ref = requireItemRef(payload)
      const expectedVersion = requireVersion(payload?.expectedVersion)
      const title = optionalText(payload?.title)
      const description = optionalText(payload?.description)
      const doneMeans = optionalText(payload?.doneMeans)
      if (title === undefined && description === undefined && doneMeans === undefined) {
        throw invalid('没有要修改的字段')
      }
      const args = [
        'bot',
        'item',
        'set',
        String(ref.number),
        '--expected-version',
        String(expectedVersion)
      ]
      if (title !== undefined) {
        const clean = title.trim()
        if (!clean) throw invalid('标题不能为空')
        args.push('--title', clean)
      }
      if (description !== undefined) args.push('--description', description)
      if (doneMeans !== undefined) args.push('--done-means', doneMeans)
      args.push('--json')
      return mutation(args, ref.chatId, `已保存 #${ref.number} 的修改`)
    })

    orca.panels.handle('items.reassign', async (input): Promise<MutationResult> => {
      const payload = input as ReassignInput
      const ref = requireItemRef(payload)
      const expectedVersion = requireVersion(payload?.expectedVersion)
      const to = requireText(payload?.to, '转派目标')
      if (to !== 'owner' && !/^bot:.+$/.test(to)) throw invalid('转派目标必须是 owner 或 bot:<名称>')
      const args = [
        'bot',
        'item',
        'reassign',
        String(ref.number),
        '--to',
        to,
        '--expected-version',
        String(expectedVersion)
      ]
      if (typeof payload.note === 'string' && payload.note.trim()) {
        args.push('--note', payload.note.trim())
      }
      args.push('--json')
      return mutation(args, ref.chatId, `已把 #${ref.number} 转派给 ${to === 'owner' ? '主人' : to.slice(4)}`)
    })

    orca.panels.handle('items.add', async (input): Promise<MutationResult> => {
      const payload = input as AddItemInput
      const botName = requireText(payload?.botName, '目标 bot')
      const title = requireText(payload?.title, '标题')
      const status = payload?.status === 'in_progress' ? 'in-progress' : 'planned'
      if (payload?.status !== undefined && payload.status !== 'planned' && payload.status !== 'in_progress') {
        throw invalid('初始状态只能是 planned 或 in_progress')
      }
      const chatId = await resolveBotChat(botName)
      const args = ['bot', 'item', 'add', '--title', title]
      if (typeof payload.description === 'string' && payload.description.trim()) {
        args.push('--description', payload.description.trim())
      }
      if (typeof payload.doneMeans === 'string' && payload.doneMeans.trim()) {
        args.push('--done-means', payload.doneMeans.trim())
      }
      args.push('--status', status, '--json')
      const stdout = await runAsBot(chatId, args)
      const result = parseOrcaJson<unknown>(stdout)
      const item = itemFromCommandResult(result)
      invalidate()
      const itemNumber = item?.number
      return itemNumber === undefined
        ? { ok: true, message: `已在 ${botName} 新建工单` }
        : { ok: true, message: `已在 ${botName} 新建工单 #${itemNumber}`, itemNumber }
    })
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  createWorker({ run: createRunOrca() })(orca)
}

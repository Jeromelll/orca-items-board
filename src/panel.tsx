// Cross-bot Orca Items board. Orca compiles the TSX when the panel loads: no build step.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  EmptyState,
  Heading,
  IconButton,
  Input,
  Link,
  List,
  ListItem,
  Markdown,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  Separator,
  set,
  shell,
  Spinner,
  Stack,
  Switch,
  Text,
  Textarea,
  update,
  type PanelContext
} from 'orca'
import {
  boardListItems,
  bucketItems,
  composeAnswerText,
  detailPosition,
  filterItems,
  isClosedStatus,
  OPEN_COLUMNS,
  parseOptionLines,
  statusLabel,
  statusTone,
  type ColumnBucket
} from './board-view'
import type {
  BoardItem,
  BoardItemDetail,
  BoardLink,
  BoardQuestionDecision,
  BoardSnapshot,
  ItemStatusAction,
  MutationResult,
  SetStatusInput,
  UpdateItemInput
} from './protocol'

export const AUTO_REFRESH_MS = 2_000
export const MAX_CARDS_PER_COLUMN = 60
const REQUEST_TIMEOUT_MS = 30_000

const snapshot = atom<BoardSnapshot | null>(null)
const loading = atom(false)
const lastError = atom<string | null>(null)
const query = atom('')
const botFilter = atom('all')
const showClosed = atom('showClosed', false, { persist: 'plugin' })
const collapsedSections = atom<Record<string, boolean>>({})

const selectedItem = atom<number | null>('selectedItem', null, { persist: 'plugin' })
const detail = atom<BoardItemDetail | null>(null)
const detailLoading = atom(false)
const detailError = atom<string | null>(null)

const actionBusy = atom(false)
const actionError = atom<string | null>(null)
const actionNotice = atom<string | null>(null)

type InlinePanel = null | 'cancel' | 'waiting' | 'needs_you' | 'reassign'
type EditField = 'title' | 'description' | 'doneMeans'

const inlinePanel = atom<InlinePanel>(null)
const editField = atom<EditField | null>(null)
const editDraft = atom('')
const cancelReason = atom('')
const waitingNote = atom('')
const needsContext = atom('')
const needsAsk = atom('')
const needsOptions = atom('')
const reassignTo = atom('owner')
const reassignNote = atom('')
const commentDraft = atom('')
const answerChoices = atom<Record<string, string[]>>({})
const answerOther = atom('')
const feedLimit = atom(20)

const showNew = atom(false)
const newBot = atom('')
const newTitle = atom('')
const newDescription = atom('')
const newDoneMeans = atom('')
const newStatus = atom<'planned' | 'in_progress'>('planned')

const OPEN_STATUS_OPTIONS: readonly { value: ItemStatusAction; label: string }[] = [
  { value: 'needs_you', label: '需要你' },
  { value: 'in_progress', label: '进行中' },
  { value: 'waiting', label: '等待中' },
  { value: 'planned', label: '已计划' }
]

function isHttpUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim())
}

function breakableText(value: string): string {
  // Link accepts only plain text and has no overflow-wrap; add zero-width breaks so long URLs
  // and hashes wrap inside the narrow sidebar instead of widening the panel.
  const withBreaks = value.replace(/([/\-_.:?&=#])/g, '$1\u200B')
  return withBreaks.replace(/[^\u200B]{24,}/g, (run) => run.replace(/(.{24})/g, '$1\u200B'))
}

function linkDescriptor(link: BoardLink): { label: string; href: string | null } {
  const ref = link.ref?.trim() ?? ''
  const title = link.title?.trim() ?? ''
  const kind = link.kind.toLowerCase()
  const numberRef = ref.match(/#(\d+)$/)?.[1]
  let label: string
  switch (kind) {
    case 'pr':
      label = numberRef ? `PR #${numberRef}` : ref ? `PR ${ref}` : 'PR'
      if (title) label = `${label} · ${title}`
      break
    case 'issue':
      label = numberRef ? `议题 #${numberRef}` : ref ? `议题 ${ref}` : '议题'
      if (title) label = `${label} · ${title}`
      break
    case 'automation':
      label = `自动化 · ${title || ref || '（无标题）'}`
      break
    case 'file':
      label = `文件 · ${title || ref || '（无标题）'}`
      break
    case 'dispatch':
      label = `任务 · ${title || ref || '（无标题）'}`
      break
    case 'url':
      label = title || ref || '链接'
      break
    default:
      label = title || ref || kind || '链接'
  }
  const href = isHttpUrl(ref) ? ref.trim() : isHttpUrl(title) ? title.trim() : null
  return { label, href }
}

let inFlight = false
let activeSignal: AbortSignal | undefined
let panelCtx: PanelContext | null = null
let lastVisible = true
let detailRequestSeq = 0

function describeError(error: unknown): string {
  if (error && typeof error === 'object') {
    const record = error as { code?: unknown; message?: unknown }
    const message =
      typeof record.message === 'string' && record.message ? record.message : String(error)
    if (typeof record.code === 'string' && record.code && record.code !== 'action_failed') {
      return `${record.code}: ${message}`
    }
    return message
  }
  return String(error)
}

function errorCode(error: unknown): string {
  return error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
    ? String((error as { code?: unknown }).code)
    : ''
}

function fetchSnapshot(force: boolean, acceptStale: boolean): Promise<BoardSnapshot> {
  return plugin.request(
    'items.snapshot',
    { force, acceptStale },
    { signal: activeSignal, timeoutMs: REQUEST_TIMEOUT_MS }
  )
}

async function refresh(force: boolean): Promise<void> {
  if (inFlight) return
  inFlight = true
  set(loading, true)
  try {
    const answer = await fetchSnapshot(force, !force)
    if (answer.stale === true) {
      // Stale-while-revalidate: paint the persisted snapshot at once, then wait for the fresh one.
      set(snapshot, answer)
      set(loading, true)
      const fresh = await fetchSnapshot(false, false)
      set(snapshot, fresh)
    } else {
      set(snapshot, answer)
    }
    set(lastError, null)
  } catch (error) {
    const code = errorCode(error)
    if (code !== 'cancelled') set(lastError, describeError(error))
  } finally {
    inFlight = false
    set(loading, false)
  }
}

function resetDetailState(): void {
  set(inlinePanel, null)
  set(editField, null)
  set(editDraft, '')
  set(cancelReason, '')
  set(waitingNote, '')
  set(needsContext, '')
  set(needsAsk, '')
  set(needsOptions, '')
  set(reassignTo, 'owner')
  set(reassignNote, '')
  set(commentDraft, '')
  set(answerChoices, {})
  set(answerOther, '')
  set(feedLimit, 20)
}

async function loadDetail(
  number: number,
  options: { background?: boolean } = {}
): Promise<void> {
  const background = options.background === true
  const seq = ++detailRequestSeq
  if (!background) {
    set(detailLoading, true)
    set(detailError, null)
  }
  try {
    const answer = await plugin.request(
      'items.detail',
      { number },
      { signal: activeSignal, timeoutMs: REQUEST_TIMEOUT_MS }
    )
    if (seq !== detailRequestSeq || read(selectedItem) !== number) return
    set(detail, answer)
    set(detailError, null)
  } catch (error) {
    const code = errorCode(error)
    if (
      code !== 'cancelled' &&
      seq === detailRequestSeq &&
      read(selectedItem) === number
    ) {
      set(detailError, describeError(error))
    }
  } finally {
    if (!background) set(detailLoading, false)
  }
}

async function openItem(number: number): Promise<void> {
  set(selectedItem, number)
  set(detail, null)
  set(detailError, null)
  set(actionError, null)
  set(actionNotice, null)
  resetDetailState()
  await loadDetail(number)
}

function closeDetail(): void {
  set(selectedItem, null)
  set(detail, null)
  set(detailError, null)
  set(actionError, null)
  set(actionNotice, null)
  set(actionBusy, false)
  resetDetailState()
}

async function runAction(
  request: () => Promise<MutationResult>,
  onSuccess?: () => void
): Promise<void> {
  if (read(actionBusy)) return
  set(actionBusy, true)
  set(actionError, null)
  set(actionNotice, null)
  try {
    const result = await request()
    onSuccess?.()
    set(actionNotice, result.message || '操作成功')
    await refresh(true)
    const number = read(selectedItem)
    if (number !== null) await loadDetail(number)
  } catch (error) {
    const message = describeError(error)
    set(actionError, message)
    const code = errorCode(error)
    const conflict =
      code === 'item_changed' ||
      /item_changed|version|conflict|already changed/i.test(message)
    if (conflict) {
      try {
        await refresh(true)
        const number = read(selectedItem)
        if (number !== null) await loadDetail(number)
      } catch {
        // The inline error above is the actionable one; refresh errors stay in lastError/detailError.
      }
    }
  } finally {
    set(actionBusy, false)
  }
}

/**
 * Auto-refresh tick shared by the interval timer and the "visible again" wake-up. Skips while
 * hidden, while a snapshot request is in flight, or while a mutation is running; when the detail
 * view is open it reloads detail only after a fresh snapshot arrives, without touching drafts.
 */
async function pollRefresh(): Promise<void> {
  if (!panelCtx || !read(panelCtx.visible)) return
  if (inFlight || read(actionBusy)) return
  const before = read(snapshot)
  await refresh(false)
  const after = read(snapshot)
  if (!after) return
  const number = read(selectedItem)
  if (number === null) return
  const beforeItem = before?.items.find((item) => item.number === number)
  const afterItem = after.items.find((item) => item.number === number)
  const fresh = !before || after.fetchedAt !== before.fetchedAt
  const itemChanged =
    (beforeItem !== undefined || afterItem !== undefined) &&
    (!beforeItem ||
      !afterItem ||
      beforeItem.version !== afterItem.version ||
      beforeItem.status !== afterItem.status ||
      beforeItem.updatedAt !== afterItem.updatedAt)
  if (fresh || itemChanged) await loadDetail(number, { background: true })
}

function noteVisibility(visible: boolean): void {
  if (visible === lastVisible) return
  lastVisible = visible
  if (visible) {
    queueMicrotask(() => {
      void pollRefresh()
    })
  }
}

/** Runs once before the first render; timers and listeners end with the panel. */
export function setup(ctx: PanelContext): void {
  activeSignal = ctx.signal
  panelCtx = ctx
  lastVisible = read(ctx.visible)
  const timer = setInterval(() => {
    void pollRefresh()
  }, AUTO_REFRESH_MS)
  ctx.subscriptions.push({
    dispose: () => {
      clearInterval(timer)
      if (panelCtx === ctx) panelCtx = null
      if (activeSignal === ctx.signal) activeSignal = undefined
    }
  })
  void refresh(false)
  const initialItem = read(selectedItem)
  if (initialItem !== null) void loadDetail(initialItem)
}

function clockTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })
  } catch {
    return ''
  }
}

function updatedIndicator(fetchedAt: number): string {
  const age = Date.now() - fetchedAt
  if (age >= 0 && age < 60_000) return '刚刚更新 · 自动更新'
  return `更新于 ${clockTime(fetchedAt)} · 自动更新`
}

function rowSnippet(item: BoardItem): string | null {
  if (item.status === 'waiting') {
    return `等待：${item.waitText?.trim() || '等待中（未填写等待说明）'}`
  }
  if (item.status === 'needs_you' && item.questionText) {
    return `需要你：${item.questionText}`
  }
  return null
}

function renderRow(item: BoardItem) {
  const snippet = rowSnippet(item)
  return (
    <ListItem key={item.key} onPress={() => void openItem(item.number)}>
      <Stack gap="xs">
        <Text weight="semibold" size="sm">{`#${item.number} ${item.title}`}</Text>
        <Text muted size="xs">
          {`${item.botName} · `}
          <RelativeTime at={item.updatedAt} format="short" />
          {isClosedStatus(item.status) ? ` · ${statusLabel(item.status)}` : ''}
        </Text>
        {snippet ? (
          <Text
            size="xs"
            truncate
            tone={item.status === 'needs_you' ? 'warning' : undefined}
            muted={item.status !== 'needs_you'}
          >
            {snippet}
          </Text>
        ) : null}
      </Stack>
    </ListItem>
  )
}

function renderSection(bucket: ColumnBucket) {
  const { def, items } = bucket
  const collapsed = read(collapsedSections)[def.key] === true
  const shown = items.slice(0, MAX_CARDS_PER_COLUMN)
  const hidden = items.length - shown.length
  return (
    <List key={def.key} label={`${def.title} ${items.length}`}>
      <ListItem
        key={`section:${def.key}`}
        onPress={() =>
          update(collapsedSections, (previous) => ({
            ...previous,
            [def.key]: !previous[def.key]
          }))
        }
      >
        <Row gap="xs" align="center" justify="between">
          <Row gap="xs" align="center">
            <Text muted size="sm">
              {collapsed ? '▸' : '▾'}
            </Text>
            <Text muted size="xs" weight="semibold">{`${def.title} ${items.length}`}</Text>
          </Row>
        </Row>
      </ListItem>
      {!collapsed ? shown.map(renderRow) : null}
      {!collapsed && hidden > 0 ? (
        <ListItem key={`hidden:${def.key}`} disabled>
          <Text muted size="xs">
            {`另有 ${hidden} 条未显示；用搜索或 bot 筛选缩小范围。`}
          </Text>
        </ListItem>
      ) : null}
    </List>
  )
}

function renderDetail() {
  const number = read(selectedItem)
  const current = read(detail)
  const loading = read(detailLoading)
  const loadError = read(detailError)
  const busy = read(actionBusy)
  const actError = read(actionError)
  const notice = read(actionNotice)
  const snap = read(snapshot)
  const activeBot = read(botFilter)
  const q = read(query)
  const closedShown = read(showClosed)
  const qDraft = read(commentDraft)
  const panel = read(inlinePanel)
  const eField = read(editField)
  const eDraft = read(editDraft)
  const reasonDraft = read(cancelReason)
  const noteDraft = read(waitingNote)
  const ctxDraft = read(needsContext)
  const askDraft = read(needsAsk)
  const optionsDraft = read(needsOptions)
  const to = read(reassignTo)
  const toNote = read(reassignNote)
  const choices = read(answerChoices)
  const other = read(answerOther)
  const limit = read(feedLimit)

  const item = current?.item ?? null
  const closed = item ? isClosedStatus(item.status) : false

  const botOptions = [
    { value: 'owner', label: '主人' },
    ...(snap?.bots ?? []).map((bot) => ({ value: `bot:${bot.name}`, label: bot.name }))
  ]
  const uniqueBotOptions = botOptions.filter(
    (option, index) => botOptions.findIndex((entry) => entry.value === option.value) === index
  )

  // Navigation follows the current filtered board list (bot filter + search + closed visibility).
  let sequence = snap ? boardListItems(snap.items, activeBot, q, closedShown) : []
  if (item && snap && !sequence.some((entry) => entry.number === item.number)) {
    const fallback = boardListItems(snap.items, activeBot, q, true)
    if (fallback.some((entry) => entry.number === item.number)) sequence = fallback
  }
  const position = item
    ? detailPosition(sequence, item.number)
    : { index: -1, total: 0, prev: null, next: null }

  const assigneeName = item?.assigneeName ?? item?.ownerName ?? item?.botName ?? '—'

  const applyStatus = (
    status: ItemStatusAction,
    extra: Partial<Pick<SetStatusInput, 'note' | 'reason' | 'comment' | 'ask' | 'options'>>,
    onSuccess?: () => void
  ): void => {
    if (!item || !item.chatId) return
    const payload: SetStatusInput = {
      number: item.number,
      chatId: item.chatId,
      status,
      expectedVersion: item.version,
      ...extra
    }
    void runAction(
      () =>
        plugin.request('items.setStatus', payload, {
          signal: activeSignal,
          timeoutMs: REQUEST_TIMEOUT_MS
        }),
      onSuccess
    )
  }

  const startEdit = (field: EditField, value: string): void => {
    set(inlinePanel, null)
    set(editField, field)
    set(editDraft, value)
  }

  const cancelEdit = (): void => {
    set(editField, null)
    set(editDraft, '')
  }

  const openInline = (next: InlinePanel): void => {
    set(editField, null)
    set(editDraft, '')
    set(inlinePanel, panel === next ? null : next)
  }

  const saveEdit = (): void => {
    if (!item || !item.chatId || eField === null) return
    const patch: Partial<UpdateItemInput> = {}
    if (eField === 'title') {
      const title = eDraft.trim()
      if (!title || title === item.title) return
      patch.title = title
    } else if (eField === 'description') {
      if (eDraft === (item.description ?? '')) return
      patch.description = eDraft
    } else {
      if (eDraft === (item.doneMeans ?? '')) return
      patch.doneMeans = eDraft
    }
    const payload: UpdateItemInput = {
      number: item.number,
      chatId: item.chatId,
      expectedVersion: item.version,
      ...patch
    }
    void runAction(
      () =>
        plugin.request('items.update', payload, {
          signal: activeSignal,
          timeoutMs: REQUEST_TIMEOUT_MS
        }),
      () => cancelEdit()
    )
  }

  const submitComment = (): void => {
    if (!item || !item.chatId) return
    const text = qDraft.trim()
    if (!text) return
    void runAction(
      () =>
        plugin.request(
          'items.comment',
          { number: item.number, chatId: item.chatId ?? '', text },
          { signal: activeSignal, timeoutMs: REQUEST_TIMEOUT_MS }
        ),
      () => set(commentDraft, '')
    )
  }

  const submitReassign = (): void => {
    if (!item || !item.chatId) return
    const payload = {
      number: item.number,
      chatId: item.chatId,
      expectedVersion: item.version,
      to,
      ...(toNote.trim() ? { note: toNote.trim() } : {})
    }
    void runAction(
      () =>
        plugin.request('items.reassign', payload, {
          signal: activeSignal,
          timeoutMs: REQUEST_TIMEOUT_MS
        }),
      () => {
        set(reassignNote, '')
        set(inlinePanel, null)
      }
    )
  }

  const submitAnswer = (
    chosen: Record<string, string[]> = choices,
    freeAnswer: string = other
  ): void => {
    if (!item || !item.chatId || !current?.question) return
    const text = composeAnswerText(current.question.decisions, chosen, freeAnswer)
    if (!text.trim()) return
    applyStatus('in_progress', { comment: text }, () => {
      set(answerChoices, {})
      set(answerOther, '')
    })
  }

  const toggleOption = (dIndex: number, decision: BoardQuestionDecision, label: string): void => {
    if (!item || !item.chatId || !current?.question || busy) return
    const key = String(dIndex)
    if (decision.multi) {
      const selected = choices[key] ?? []
      const next = selected.includes(label)
        ? selected.filter((entry) => entry !== label)
        : [...selected, label]
      set(answerChoices, { ...choices, [key]: next })
      return
    }
    const merged = { ...choices, [key]: [label] }
    set(answerChoices, merged)
    if (current.question.decisions.length === 1) submitAnswer(merged, other)
  }

  const startReassign = (): void => {
    if (!item) return
    const currentName = item.assigneeName
    const currentValue =
      currentName && currentName !== '主人' && uniqueBotOptions.some((option) => option.value === `bot:${currentName}`)
        ? `bot:${currentName}`
        : 'owner'
    set(reassignTo, currentValue)
    set(reassignNote, '')
    openInline('reassign')
  }

  const openExternal = (url: string): void => {
    void shell
      .openExternal(url)
      .then((result) => {
        if (!result.opened) {
          set(actionError, result.reason === 'cancelled' ? '已取消打开链接' : '无法打开链接')
        }
      })
      .catch((error) => set(actionError, describeError(error)))
  }

  const parsedOptions = parseOptionLines(optionsDraft)
  const askTrimmed = askDraft.trim()
  const askInvalid = askTrimmed !== '' && !/[?？]$/.test(askTrimmed)
  const optionsNeedAsk = parsedOptions.length > 0 && askTrimmed === ''

  // Event feed: chronological, oldest first; the ask comment is shown in the 需要你 card instead.
  const sortedEvents = current
    ? [...current.events].sort((a, b) => a.at - b.at)
    : []
  const feedEvents = sortedEvents.filter((event) => {
    if (!current?.question || item?.status !== 'needs_you') return true
    return !(
      event.kind === 'commented' &&
      current.question.eventId &&
      event.id === current.question.eventId
    )
  })
  const visibleEvents = feedEvents.slice(-Math.max(1, limit))
  const hiddenEvents = feedEvents.length - visibleEvents.length

  const answerText = current?.question
    ? composeAnswerText(current.question.decisions, choices, other)
    : other.trim()

  const renderBodyField = (
    field: 'description' | 'doneMeans',
    title: string,
    editLabel: string,
    value: string | null,
    placeholder: string
  ) => (
    <Stack gap="xs">
      <Row justify="between" align="center" gap="xs">
        <Text muted size="xs">
          {title}
        </Text>
        {!closed && eField !== field ? (
          <IconButton
            icon="edit"
            label={editLabel}
            variant="ghost"
            size="sm"
            disabled={busy}
            onPress={() => startEdit(field, value ?? '')}
          />
        ) : null}
      </Row>
      {eField === field ? (
        <Stack gap="xs">
          <Textarea
            label={title}
            labelHidden
            rows={field === 'description' ? 4 : 2}
            maxLength={field === 'description' ? 4000 : 2000}
            value={eDraft}
            disabled={busy}
            onChange={(next) => set(editDraft, next)}
          />
          <Row gap="xs" wrap>
            <Button
              size="sm"
              icon="check"
              disabled={busy || eDraft === (value ?? '')}
              onPress={saveEdit}
            >
              {busy ? '提交中…' : '保存'}
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onPress={cancelEdit}>
              取消
            </Button>
          </Row>
        </Stack>
      ) : value ? (
        <Markdown content={value} />
      ) : (
        <Text muted size="xs">
          {placeholder}
        </Text>
      )}
    </Stack>
  )

  return (
    <Stack gap="md">
      <Row justify="between" align="center" gap="xs" wrap>
        <Button variant="ghost" size="sm" icon="close" onPress={closeDetail}>
          返回看板
        </Button>
        <Row gap="xs" align="center" wrap>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || loading || !position.prev}
            onPress={() => {
              if (position.prev) void openItem(position.prev.number)
            }}
          >
            上一个事项
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || loading || !position.next}
            onPress={() => {
              if (position.next) void openItem(position.next.number)
            }}
          >
            下一个事项
          </Button>
          <IconButton
            icon="refresh"
            label="刷新详情"
            tooltip="刷新详情"
            variant="ghost"
            size="sm"
            disabled={loading || busy || number === null}
            onPress={() => number !== null && void loadDetail(number)}
          />
        </Row>
      </Row>

      {notice ? (
        <Callout tone="success" title="操作成功" icon="check">
          <Text size="xs">{notice}</Text>
        </Callout>
      ) : null}
      {actError ? (
        <Callout tone="danger" title="操作失败" icon="error">
          <Text size="xs">{actError}</Text>
        </Callout>
      ) : null}

      {loading && !current ? (
        <Stack gap="sm" align="center">
          <Spinner label="正在加载事项…" />
        </Stack>
      ) : null}

      {loadError && !current ? (
        <Callout tone="danger" title="详情加载失败" icon="error">
          <Stack gap="xs">
            <Text size="xs">{loadError}</Text>
            <Row>
              <Button
                size="sm"
                variant="outline"
                icon="refresh"
                onPress={() => number !== null && void loadDetail(number)}
              >
                重试
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}

      {loadError && current ? (
        <Callout tone="warning" title="详情刷新失败，下面是上次的数据" icon="warning">
          <Text size="xs">{loadError}</Text>
        </Callout>
      ) : null}

      {item && current ? (
        <Stack gap="md">
          <Stack gap="xs">
            <Text muted size="xs">
              {`事项 #${item.number}${item.chatTitle ? ` · ${item.chatTitle}` : ''}`}
            </Text>
            {eField === 'title' ? (
              <Stack gap="xs">
                <Input
                  label="标题"
                  maxLength={200}
                  value={eDraft}
                  disabled={busy}
                  onChange={(value) => set(editDraft, value)}
                />
                <Row gap="xs" wrap>
                  <Button
                    size="sm"
                    icon="check"
                    disabled={busy || !eDraft.trim() || eDraft.trim() === item.title}
                    onPress={saveEdit}
                  >
                    {busy ? '提交中…' : '保存'}
                  </Button>
                  <Button variant="outline" size="sm" disabled={busy} onPress={cancelEdit}>
                    取消
                  </Button>
                </Row>
              </Stack>
            ) : (
              <Row gap="xs" align="start">
                <Box grow>
                  <Text size="md" weight="semibold">
                    {item.title}
                  </Text>
                </Box>
                {!closed ? (
                  <IconButton
                    icon="edit"
                    label="编辑标题"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onPress={() => startEdit('title', item.title)}
                  />
                ) : null}
              </Row>
            )}
            <Row gap="xs" wrap align="center">
              <Badge tone={statusTone(item.status)}>{statusLabel(item.status)}</Badge>
              <Badge tone="neutral">{item.botName}</Badge>
              <Text muted size="xs">{`版本 v${item.version}`}</Text>
              <Text muted size="xs">{`· 更新于 ${clockTime(item.updatedAt)}`}</Text>
            </Row>
            <Row gap="xs" wrap align="center">
              <Text muted size="xs">
                {position.index >= 0
                  ? `第 ${position.index + 1} 项，共 ${position.total} 项`
                  : `不在当前筛选结果中（共 ${position.total} 项）`}
              </Text>
              <Text muted size="xs">{`负责人：${assigneeName}`}</Text>
            </Row>
          </Stack>

          {closed ? (
            <Stack gap="xs">
              <Row gap="xs" align="center" wrap>
                <Button
                  size="sm"
                  icon="refresh"
                  disabled={busy || !item.chatId}
                  onPress={() => applyStatus('in_progress', {})}
                >
                  {busy ? '提交中…' : '重新打开'}
                </Button>
              </Row>
              <Text muted size="xs">
                已关闭工单可重新打开或评论；字段编辑已隐藏。
              </Text>
            </Stack>
          ) : (
            <Stack gap="sm">
              <Row gap="xs" align="center" wrap>
                <Button
                  size="sm"
                  icon="check"
                  disabled={busy || !item.chatId}
                  onPress={() => applyStatus('done', {})}
                >
                  完成
                </Button>
                <Select
                  label="更多"
                  labelHidden
                  value={
                    OPEN_STATUS_OPTIONS.some((option) => option.value === item.status)
                      ? item.status
                      : undefined
                  }
                  options={OPEN_STATUS_OPTIONS}
                  disabled={busy || !item.chatId}
                  onChange={(value) => {
                    const next = value as ItemStatusAction
                    if (next === 'waiting') {
                      set(waitingNote, '')
                      openInline('waiting')
                    } else if (next === 'needs_you') {
                      set(needsContext, '')
                      set(needsAsk, '')
                      set(needsOptions, '')
                      openInline('needs_you')
                    } else if (next === 'in_progress' || next === 'planned') {
                      applyStatus(next, {}, () => set(inlinePanel, null))
                    }
                  }}
                />
                <Button
                  variant="outline"
                  tone="danger"
                  size="sm"
                  icon="close"
                  disabled={busy || !item.chatId}
                  onPress={() => openInline('cancel')}
                >
                  取消事项
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="edit"
                  disabled={busy || !item.chatId}
                  onPress={startReassign}
                >
                  转派
                </Button>
              </Row>

              {panel === 'cancel' ? (
                <Box background="muted" radius="md" padding="sm">
                  <Stack gap="xs">
                    <Text weight="semibold" size="sm">
                      取消事项
                    </Text>
                    <Input
                      label="取消原因"
                      placeholder="为什么取消"
                      value={reasonDraft}
                      disabled={busy}
                      onChange={(value) => set(cancelReason, value)}
                    />
                    <Row gap="xs" wrap>
                      <Button
                        size="sm"
                        tone="danger"
                        disabled={busy || !reasonDraft.trim() || !item.chatId}
                        onPress={() =>
                          applyStatus(
                            'canceled',
                            { reason: reasonDraft.trim() },
                            () => {
                              set(cancelReason, '')
                              set(inlinePanel, null)
                            }
                          )
                        }
                      >
                        {busy ? '提交中…' : '确认取消'}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onPress={() => openInline(null)}
                      >
                        取消
                      </Button>
                    </Row>
                  </Stack>
                </Box>
              ) : null}

              {panel === 'waiting' ? (
                <Box background="muted" radius="md" padding="sm">
                  <Stack gap="xs">
                    <Text weight="semibold" size="sm">
                      {`${item.title} 在等待什么？`}
                    </Text>
                    <Input
                      label="等待说明"
                      maxLength={200}
                      placeholder="在等待…"
                      value={noteDraft}
                      disabled={busy}
                      onChange={(value) => set(waitingNote, value)}
                    />
                    <Row gap="xs" wrap>
                      <Button
                        size="sm"
                        disabled={busy || !noteDraft.trim() || !item.chatId}
                        onPress={() =>
                          applyStatus(
                            'waiting',
                            { note: noteDraft.trim() },
                            () => {
                              set(waitingNote, '')
                              set(inlinePanel, null)
                            }
                          )
                        }
                      >
                        {busy ? '提交中…' : '设为等待中'}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onPress={() => openInline(null)}
                      >
                        取消
                      </Button>
                    </Row>
                  </Stack>
                </Box>
              ) : null}

              {panel === 'needs_you' ? (
                <Box background="muted" radius="md" padding="sm">
                  <Stack gap="xs">
                    <Text weight="semibold" size="sm">
                      向主人提问
                    </Text>
                    <Textarea
                      label="背景说明"
                      rows={2}
                      maxLength={8000}
                      placeholder="给主人的背景说明（必填）"
                      value={ctxDraft}
                      disabled={busy}
                      onChange={(value) => set(needsContext, value)}
                    />
                    <Input
                      label="问题"
                      maxLength={139}
                      placeholder="要问主人的问题（可选，以 ? 结尾）"
                      value={askDraft}
                      invalid={askInvalid || optionsNeedAsk}
                      disabled={busy}
                      onChange={(value) => set(needsAsk, value)}
                    />
                    <Textarea
                      label="选项"
                      rows={2}
                      placeholder="每行一个选项，可写 选项 | 说明"
                      value={optionsDraft}
                      invalid={optionsNeedAsk}
                      disabled={busy}
                      onChange={(value) => set(needsOptions, value)}
                    />
                    {askInvalid ? (
                      <Text tone="warning" size="xs">
                        问题必须以 ? 结尾。
                      </Text>
                    ) : null}
                    {optionsNeedAsk ? (
                      <Text tone="warning" size="xs">
                        填写问题后才能添加选项。
                      </Text>
                    ) : null}
                    <Row gap="xs" wrap>
                      <Button
                        size="sm"
                        disabled={
                          busy ||
                          !ctxDraft.trim() ||
                          !item.chatId ||
                          askInvalid ||
                          optionsNeedAsk
                        }
                        onPress={() =>
                          applyStatus(
                            'needs_you',
                            {
                              comment: ctxDraft.trim(),
                              ...(askTrimmed ? { ask: askTrimmed } : {}),
                              ...(parsedOptions.length > 0 ? { options: parsedOptions } : {})
                            },
                            () => {
                              set(needsContext, '')
                              set(needsAsk, '')
                              set(needsOptions, '')
                              set(inlinePanel, null)
                            }
                          )
                        }
                      >
                        {busy ? '提交中…' : '设为需要你'}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onPress={() => openInline(null)}
                      >
                        取消
                      </Button>
                    </Row>
                  </Stack>
                </Box>
              ) : null}

              {panel === 'reassign' ? (
                <Box background="muted" radius="md" padding="sm">
                  <Stack gap="xs">
                    <Select
                      label="转派给"
                      value={to}
                      disabled={busy || uniqueBotOptions.length === 0}
                      options={uniqueBotOptions}
                      onChange={(value) => set(reassignTo, value)}
                    />
                    <Input
                      label="转派备注"
                      placeholder="可选"
                      value={toNote}
                      disabled={busy}
                      onChange={(value) => set(reassignNote, value)}
                    />
                    <Text tone="warning" size="xs">
                      转派给另一个 bot 会唤醒它；转派给主人不会唤醒 bot。
                    </Text>
                    <Row gap="xs" wrap>
                      <Button
                        size="sm"
                        disabled={busy || !item.chatId}
                        onPress={submitReassign}
                      >
                        {busy ? '提交中…' : '确认'}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onPress={() => openInline(null)}
                      >
                        取消
                      </Button>
                    </Row>
                  </Stack>
                </Box>
              ) : null}
            </Stack>
          )}

          {item.status === 'needs_you' && current.question ? (
            <Box background="muted" radius="md" padding="sm">
              <Stack gap="sm">
                <Row gap="xs" align="center" wrap>
                  <Badge tone="warning">需要你</Badge>
                  <Text weight="semibold" size="sm">
                    需要你拍板
                  </Text>
                </Row>
                {current.question.context ? (
                  <Markdown content={current.question.context} />
                ) : null}
                {!current.question.context ||
                (current.question.decisions.length === 0 &&
                  current.question.text !== current.question.context) ? (
                  <Markdown content={current.question.text} />
                ) : null}
                {current.question.decisions.map((decision, dIndex) => {
                  const selected = choices[String(dIndex)] ?? []
                  return (
                    <Stack key={`${dIndex}:${decision.prompt}`} gap="xs">
                      <Row gap="xs" align="center" wrap>
                        <Text weight="semibold" size="sm">
                          {decision.prompt}
                        </Text>
                        {decision.multi ? (
                          <Text muted size="xs">
                            可多选
                          </Text>
                        ) : null}
                      </Row>
                      <Box border radius="md" background="card" padding="xs">
                        <List label={decision.prompt}>
                          {decision.options.map((option, oIndex) => (
                            <ListItem
                              key={`${oIndex}:${option.label}`}
                              current={selected.includes(option.label)}
                              disabled={busy || !item.chatId}
                              onPress={() => toggleOption(dIndex, decision, option.label)}
                            >
                              <Row gap="xs" align="center" wrap>
                                <Text size="sm" weight="medium">
                                  {option.label}
                                </Text>
                                {option.recommended ? <Badge tone="accent">推荐</Badge> : null}
                              </Row>
                              {option.detail ? (
                                <Text muted size="xs">
                                  {option.detail}
                                </Text>
                              ) : null}
                            </ListItem>
                          ))}
                        </List>
                      </Box>
                    </Stack>
                  )
                })}
                <Stack gap="xs">
                  <Textarea
                    label="其他…"
                    rows={2}
                    maxLength={8000}
                    placeholder="你的回答…"
                    value={other}
                    disabled={busy || !item.chatId}
                    onChange={(value) => set(answerOther, value)}
                  />
                  <Row gap="xs" align="center" wrap>
                    <Button
                      size="sm"
                      icon="check"
                      disabled={busy || !item.chatId || !answerText.trim()}
                      onPress={() => submitAnswer()}
                    >
                      {busy ? '提交中…' : '发送回答'}
                    </Button>
                    <Text muted size="xs">
                      发送后事项会移到「进行中」。
                    </Text>
                  </Row>
                </Stack>
              </Stack>
            </Box>
          ) : null}

          {item.status === 'needs_you' && !current.question ? (
            <Box background="muted" radius="md" padding="sm">
              <Stack gap="xs">
                <Row gap="xs" align="center" wrap>
                  <Badge tone="warning">需要你</Badge>
                </Row>
                {item.questionText ? (
                  <Markdown content={item.questionText} />
                ) : (
                  <Text muted size="xs">
                    这个事项正在等你处理；可以在下方回复或评论。
                  </Text>
                )}
              </Stack>
            </Box>
          ) : null}

          {renderBodyField('description', '描述', '编辑描述', item.description, '暂无描述')}
          {renderBodyField('doneMeans', '完成标准', '编辑完成标准', item.doneMeans, '暂无完成标准')}

          {item.status === 'waiting' ? (
            <Stack gap="xs">
              <Row gap="xs" align="center" wrap>
                <Text muted size="xs">
                  等待中
                </Text>
                {item.waitAt ? (
                  <Text muted size="xs">
                    <RelativeTime at={item.waitAt} format="short" />
                  </Text>
                ) : null}
              </Row>
              <Text size="sm">{item.waitText ?? '等待中（未填写等待说明）'}</Text>
            </Stack>
          ) : null}

          {closed ? (
            <Text size="sm">
              {`${item.status === 'done' ? '已完成' : '已取消'}${item.closeNote ? `：${item.closeNote}` : ''}`}
            </Text>
          ) : null}

          {current.links.length > 0 ? (
            <Stack gap="sm">
              <Text muted size="xs">
                链接
              </Text>
              <Stack gap="sm">
                {current.links.map((link, index) => {
                  const { label, href } = linkDescriptor(link)
                  return (
                    <Stack key={`${index}:${link.kind}:${link.ref ?? ''}`} gap="xs">
                      {href ? (
                        <Link onPress={() => openExternal(href)}>
                          {breakableText(label)}
                        </Link>
                      ) : (
                        <Text size="sm" weight="medium">
                          {label}
                        </Text>
                      )}
                      {link.state ? <Badge tone="neutral">{link.state}</Badge> : null}
                    </Stack>
                  )
                })}
              </Stack>
            </Stack>
          ) : null}

          <Separator />

          <Stack gap="sm">
            <Row justify="between" align="center" gap="xs">
              <Text muted size="xs">
                动态
              </Text>
              {feedEvents.length > 0 ? (
                <Text muted size="xs">{`${feedEvents.length} 条`}</Text>
              ) : null}
            </Row>
            {feedEvents.length === 0 ? (
              <Text muted size="xs">
                暂无动态
              </Text>
            ) : (
              <Stack gap="sm">
                {hiddenEvents > 0 ? (
                  <Row justify="center">
                    <Button
                      variant="ghost"
                      size="sm"
                      onPress={() => set(feedLimit, feedEvents.length)}
                    >
                      显示更早的
                    </Button>
                  </Row>
                ) : null}
                {visibleEvents.map((event, index) => (
                  <Stack key={event.id} gap="sm">
                    {event.kind === 'commented' ? (
                      <Stack gap="xs">
                        <Row justify="between" align="center" gap="xs" wrap>
                          <Text weight="semibold" size="xs">
                            {event.actor}
                          </Text>
                          <Text muted size="xs">
                            <RelativeTime at={event.at} format="short" />
                          </Text>
                        </Row>
                        <Markdown content={event.text || '（空评论）'} />
                      </Stack>
                    ) : (
                      <Row gap="xs" align="center" wrap>
                        <Text muted size="xs">
                          {event.text}
                        </Text>
                        <Text muted size="xs">
                          <RelativeTime at={event.at} format="short" />
                        </Text>
                      </Row>
                    )}
                    {index < visibleEvents.length - 1 ? <Separator /> : null}
                  </Stack>
                ))}
              </Stack>
            )}

            <Separator />

            <Stack gap="xs">
              <Textarea
                label="添加评论"
                labelHidden
                rows={3}
                maxLength={8000}
                placeholder={item.status === 'needs_you' ? '回复或选择一个选项' : '添加评论…'}
                value={qDraft}
                disabled={busy}
                onChange={(value) => set(commentDraft, value)}
              />
              <Row gap="xs" align="center" wrap>
                <Button
                  size="sm"
                  icon="edit"
                  disabled={busy || !qDraft.trim() || !item.chatId}
                  onPress={submitComment}
                >
                  {busy ? '提交中…' : '评论'}
                </Button>
              </Row>
              {!item.chatId ? (
                <Text tone="warning" size="xs">
                  该工单缺少所属会话 chatId，无法写入；请刷新看板。
                </Text>
              ) : null}
            </Stack>
          </Stack>
        </Stack>
      ) : null}
    </Stack>
  )
}

function renderBoard(snap: BoardSnapshot | null) {
  const busy = read(loading)
  const error = read(lastError)
  const q = read(query)
  const selectedBot = read(botFilter)
  const closed = read(showClosed)
  const newOpen = read(showNew)
  const targetBot = read(newBot)
  const nTitle = read(newTitle)
  const nDescription = read(newDescription)
  const nDoneMeans = read(newDoneMeans)
  const nStatus = read(newStatus)
  const actBusy = read(actionBusy)
  const actNotice = read(actionNotice)
  const actError = read(actionError)

  const itemCountByBot = new Map<string, number>()
  const botNames = new Set<string>()
  if (snap) {
    for (const bot of snap.bots) botNames.add(bot.name)
    for (const item of snap.items) {
      botNames.add(item.botName)
      itemCountByBot.set(item.botName, (itemCountByBot.get(item.botName) ?? 0) + 1)
    }
  }
  if (selectedBot !== 'all') botNames.add(selectedBot)
  const activeBot = selectedBot === 'all' || botNames.has(selectedBot) ? selectedBot : 'all'
  const orderedBotNames = [...botNames].sort(
    (a, b) => (itemCountByBot.get(b) ?? 0) - (itemCountByBot.get(a) ?? 0) || a.localeCompare(b, 'zh-CN')
  )
  const botOptions = snap
    ? [
        {
          value: 'all',
          label: `全部 bot（${snap.bots.length} 个，${snap.items.length} 条）`
        },
        ...orderedBotNames.map((name) => ({
          value: name,
          label: `${name}（${itemCountByBot.get(name) ?? 0}）`
        }))
      ]
    : []

  const newBotOptions = orderedBotNames.map((name) => ({ value: name, label: name }))
  const defaultNewBot =
    targetBot && orderedBotNames.includes(targetBot)
      ? targetBot
      : activeBot !== 'all' && orderedBotNames.includes(activeBot)
        ? activeBot
        : orderedBotNames[0] ?? ''
  const effectiveNewBot = defaultNewBot

  const filtered = snap ? filterItems(snap.items, activeBot, q) : []
  const buckets = bucketItems(filtered)
  const isFiltered = activeBot !== 'all' || q.trim() !== ''
  const visibleSections = buckets.columns.filter(
    (bucket) => bucket.def.key === 'closed' ? closed : OPEN_COLUMNS.includes(bucket.def)
  )

  const submitNew = () => {
    if (!effectiveNewBot || !nTitle.trim()) return
    const payload: {
      botName: string
      title: string
      description?: string
      doneMeans?: string
      status: 'planned' | 'in_progress'
    } = { botName: effectiveNewBot, title: nTitle.trim(), status: nStatus }
    if (nDescription.trim()) payload.description = nDescription.trim()
    if (nDoneMeans.trim()) payload.doneMeans = nDoneMeans.trim()
    void runAction(
      () =>
        plugin.request('items.add', payload, {
          signal: activeSignal,
          timeoutMs: REQUEST_TIMEOUT_MS
        }),
      () => {
        set(newTitle, '')
        set(newDescription, '')
        set(newDoneMeans, '')
        set(newStatus, 'planned')
        set(showNew, false)
      }
    )
  }

  return (
    <Stack gap="md">
      <Stack gap="sm">
        <Row justify="between" align="center" gap="xs" wrap>
          <Row gap="xs" align="center" wrap>
            <Heading level={2}>工单看板</Heading>
            {snap ? <Text muted size="xs">{`共 ${buckets.total} 条`}</Text> : null}
            {snap && isFiltered ? (
              <Text muted size="xs">{`· 已筛选，全部 ${snap.items.length} 条`}</Text>
            ) : null}
          </Row>
          <Row gap="xs" align="center" wrap>
            <Button
              variant="outline"
              size="sm"
              icon="add"
              disabled={actBusy || !snap}
              onPress={() => set(showNew, !newOpen)}
            >
              新建工单
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon="refresh"
              disabled={busy}
              onPress={() => void refresh(true)}
            >
              {busy ? '刷新中' : '刷新'}
            </Button>
          </Row>
        </Row>
        {snap ? (
          <Row gap="xs" align="center" wrap>
            <Text muted size="xs">{updatedIndicator(snap.fetchedAt)}</Text>
            {busy ? <Text muted size="xs">· 正在刷新…</Text> : null}
          </Row>
        ) : null}
      </Stack>

      {actNotice ? (
        <Callout tone="success" title="操作成功" icon="check">
          <Text size="xs">{actNotice}</Text>
        </Callout>
      ) : null}
      {actError ? (
        <Callout tone="danger" title="操作失败" icon="error">
          <Text size="xs">{actError}</Text>
        </Callout>
      ) : null}

      {snap && newOpen ? (
        <Box border radius="md" background="card" padding="sm">
          <Stack gap="xs">
            <Text weight="semibold" size="sm">新建工单</Text>
            <Select
              label="目标 bot"
              value={effectiveNewBot}
              disabled={actBusy || newBotOptions.length === 0}
              options={newBotOptions}
              onChange={(value) => set(newBot, value)}
            />
            <Input
              label="标题"
              maxLength={200}
              placeholder="要交付或决定的事"
              value={nTitle}
              disabled={actBusy}
              onChange={(value) => set(newTitle, value)}
            />
            <Textarea
              label="描述"
              rows={2}
              value={nDescription}
              disabled={actBusy}
              onChange={(value) => set(newDescription, value)}
            />
            <Input
              label="完成标准"
              value={nDoneMeans}
              disabled={actBusy}
              onChange={(value) => set(newDoneMeans, value)}
            />
            <Select
              label="状态"
              value={nStatus}
              disabled={actBusy}
              options={[
                { value: 'planned', label: '已计划' },
                { value: 'in_progress', label: '进行中' }
              ]}
              onChange={(value) => set(newStatus, value as 'planned' | 'in_progress')}
            />
            <Row gap="xs">
              <Button
                size="sm"
                icon="add"
                disabled={actBusy || !effectiveNewBot || !nTitle.trim()}
                onPress={submitNew}
              >
                {actBusy ? '创建中…' : '创建'}
              </Button>
              <Button variant="outline" size="sm" onPress={() => set(showNew, false)}>
                取消
              </Button>
            </Row>
            {newBotOptions.length === 0 ? (
              <Text tone="warning" size="xs">
                还没有可选的 bot；请确认看板已读到 bot 列表。
              </Text>
            ) : null}
          </Stack>
        </Box>
      ) : null}

      {snap ? (
        <Stack gap="xs">
          <Input
            label="搜索工单"
            labelHidden
            type="search"
            placeholder="搜索编号、标题、bot、等待内容…"
            value={q}
            onChange={(value) => set(query, value)}
          />
          <Select
            label="筛选 bot"
            labelHidden
            value={activeBot}
            options={botOptions}
            onChange={(value) => set(botFilter, value)}
          />
          <Switch
            label="显示已关闭列"
            checked={closed}
            onChange={(checked) => set(showClosed, checked)}
          />
        </Stack>
      ) : null}

      {!snap && busy ? (
        <Stack gap="sm" align="center">
          <Spinner label="正在读取各 bot 的工单…" />
          <Text muted size="xs">
            正在并行读取每个 bot 的 Items；之后会先显示上次缓存，再在后台刷新。
          </Text>
        </Stack>
      ) : null}

      {error && !snap && !busy ? (
        <Callout tone="danger" title="加载失败" icon="error">
          <Stack gap="xs">
            <Text size="xs">{error}</Text>
            <Row>
              <Button
                size="sm"
                variant="outline"
                icon="refresh"
                onPress={() => void refresh(true)}
              >
                重试
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}

      {error && snap ? (
        <Callout tone="warning" title="刷新失败，下面是上次的数据" icon="warning">
          <Stack gap="xs">
            <Text size="xs">{error}</Text>
            <Row>
              <Button
                size="sm"
                variant="outline"
                icon="refresh"
                onPress={() => void refresh(true)}
              >
                重试
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}

      {snap && snap.partialErrors.length > 0 ? (
        <Callout
          tone="warning"
          title={`部分 bot 读取失败（${snap.partialErrors.length}）`}
          icon="warning"
        >
          <Stack gap="xs">
            {snap.partialErrors.slice(0, 6).map((entry) => (
              <Text key={entry.bot} size="xs">{`${entry.bot}：${entry.message}`}</Text>
            ))}
            {snap.partialErrors.length > 6 ? (
              <Text muted size="xs">{`另有 ${snap.partialErrors.length - 6} 个 bot 失败`}</Text>
            ) : null}
          </Stack>
        </Callout>
      ) : null}

      {snap && snap.warnings.length > 0 ? (
        <Callout tone="warning" title="数据不完整" icon="info">
          <Stack gap="xs">
            {snap.warnings.map((warning, index) => (
              <Text key={`${index}:${warning}`} size="xs">
                {warning}
              </Text>
            ))}
          </Stack>
        </Callout>
      ) : null}

      {snap && filtered.length === 0 ? (
        snap.items.length === 0 ? (
          <EmptyState
            icon="file-text"
            title="还没有工单"
            description="没有从任何 bot 读到工单。等 bot 创建 Item 后点「刷新」即可。"
          />
        ) : (
          <EmptyState
            icon="search"
            title="没有匹配的工单"
            description="换一个关键词，或把 bot 筛选切回「全部 bot」。"
          />
        )
      ) : null}

      {snap && filtered.length > 0 ? (
        <Stack gap="md">
          {visibleSections.map(renderSection)}
        </Stack>
      ) : null}
    </Stack>
  )
}

export default function Panel() {
  const snap = read(snapshot)
  const selected = read(selectedItem)
  if (panelCtx) noteVisibility(read(panelCtx.visible))
  return selected !== null ? renderDetail() : renderBoard(snap)
}

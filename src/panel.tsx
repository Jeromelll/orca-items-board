// Cross-bot Orca Items board. Orca compiles the TSX when the panel loads: no build step.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  EmptyState,
  Heading,
  Input,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Switch,
  Text,
  Textarea,
  type PanelContext
} from 'orca'
import {
  ALL_COLUMNS,
  bucketItems,
  filterItems,
  isClosedStatus,
  OPEN_COLUMNS,
  type BadgeTone,
  type ColumnBucket
} from './board-view'
import type {
  BoardItem,
  BoardItemDetail,
  BoardSnapshot,
  ItemStatusAction,
  MutationResult
} from './protocol'

export const AUTO_REFRESH_MS = 45_000
export const MAX_CARDS_PER_COLUMN = 60
const REQUEST_TIMEOUT_MS = 30_000

const snapshot = atom<BoardSnapshot | null>(null)
const loading = atom(false)
const lastError = atom<string | null>(null)
const query = atom('')
const botFilter = atom('all')
const showClosed = atom('showClosed', false, { persist: 'plugin' })

const selectedItem = atom<number | null>('selectedItem', null, { persist: 'plugin' })
const detail = atom<BoardItemDetail | null>(null)
const detailLoading = atom(false)
const detailError = atom<string | null>(null)

const actionBusy = atom(false)
const actionError = atom<string | null>(null)
const actionNotice = atom<string | null>(null)

const commentDraft = atom('')
const statusChoice = atom<ItemStatusAction>('in_progress')
const statusNote = atom('')
const statusReason = atom('')
const statusComment = atom('')
const statusAsk = atom('')

const editTitle = atom('')
const editDescription = atom('')
const editDoneMeans = atom('')

const reassignTo = atom('owner')
const reassignNote = atom('')

const showNew = atom(false)
const newBot = atom('')
const newTitle = atom('')
const newDescription = atom('')
const newDoneMeans = atom('')
const newStatus = atom<'planned' | 'in_progress'>('planned')

const STATUS_OPTIONS: readonly { value: ItemStatusAction; label: string }[] = [
  { value: 'planned', label: '计划中 planned' },
  { value: 'in_progress', label: '进行中 in_progress' },
  { value: 'waiting', label: '等待 waiting' },
  { value: 'needs_you', label: '需要你 needs_you' },
  { value: 'done', label: '完成 done' },
  { value: 'canceled', label: '取消 canceled' }
]

function statusLabel(status: string): string {
  switch (status) {
    case 'needs_you':
      return 'Needs you'
    case 'in_progress':
      return 'In progress'
    case 'waiting':
      return 'Waiting'
    case 'planned':
      return 'Planned'
    case 'done':
      return 'Done'
    case 'canceled':
    case 'cancelled':
      return 'Canceled'
    default:
      return status
  }
}

let inFlight = false
let activeSignal: AbortSignal | undefined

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

function seedEditDrafts(item: BoardItem): void {
  set(editTitle, item.title)
  set(editDescription, item.description ?? '')
  set(editDoneMeans, item.doneMeans ?? '')
}

function clearActionDrafts(): void {
  set(commentDraft, '')
  set(statusChoice, 'in_progress')
  set(statusNote, '')
  set(statusReason, '')
  set(statusComment, '')
  set(statusAsk, '')
  set(reassignNote, '')
}

async function loadDetail(number: number): Promise<void> {
  set(detailLoading, true)
  set(detailError, null)
  try {
    const answer = await plugin.request(
      'items.detail',
      { number },
      { signal: activeSignal, timeoutMs: REQUEST_TIMEOUT_MS }
    )
    if (read(selectedItem) !== number) return
    set(detail, answer)
    seedEditDrafts(answer.item)
  } catch (error) {
    const code = errorCode(error)
    if (code !== 'cancelled' && read(selectedItem) === number) {
      set(detailError, describeError(error))
    }
  } finally {
    set(detailLoading, false)
  }
}

async function openItem(number: number): Promise<void> {
  set(selectedItem, number)
  set(detail, null)
  set(detailError, null)
  set(actionError, null)
  set(actionNotice, null)
  clearActionDrafts()
  await loadDetail(number)
}

function closeDetail(): void {
  set(selectedItem, null)
  set(detail, null)
  set(detailError, null)
  set(actionError, null)
  set(actionNotice, null)
  set(actionBusy, false)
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

/** Runs once before the first render; timers and listeners end with the panel. */
export function setup(ctx: PanelContext): void {
  activeSignal = ctx.signal
  const timer = setInterval(() => {
    if (!read(ctx.visible)) return
    void refresh(false)
  }, AUTO_REFRESH_MS)
  ctx.subscriptions.push({
    dispose: () => {
      clearInterval(timer)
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

function statusBadgeLabel(status: string): string | null {
  if (!isClosedStatus(status) && ['needs_you', 'in_progress', 'waiting', 'planned'].includes(status)) {
    return null
  }
  switch (status) {
    case 'done':
      return 'Done'
    case 'canceled':
    case 'cancelled':
      return 'Canceled'
    default:
      return status
  }
}

function cardDescription(item: BoardItem): string {
  const parts = [item.botName, `更新 ${clockTime(item.updatedAt)}`]
  const badge = statusBadgeLabel(item.status)
  if (badge) parts.push(badge)
  if (item.status === 'waiting') {
    parts.push(item.waitText ? `等待：${item.waitText}` : '等待中（未填写等待说明）')
  }
  if (item.status === 'needs_you' && item.questionText) {
    parts.push(`需要你：${item.questionText}`)
  }
  return parts.join(' · ')
}

function renderCard(item: BoardItem) {
  return (
    <Box key={item.key} border radius="md" background="card" padding="xs">
      <List label={`工单 #${item.number}`}>
        <ListItem
          icon={item.status === 'needs_you' ? 'flag' : 'file-text'}
          title={`#${item.number} ${item.title}`}
          description={cardDescription(item)}
          onPress={() => void openItem(item.number)}
        />
      </List>
    </Box>
  )
}

function renderColumn(bucket: ColumnBucket) {
  const { def, items } = bucket
  const shown = items.slice(0, MAX_CARDS_PER_COLUMN)
  const hidden = items.length - shown.length
  return (
    <Box
      key={def.key}
      width={256}
      minWidth={256}
      shrink={false}
      background="muted"
      radius="lg"
      padding="sm"
    >
      <Stack gap="sm">
        <Row justify="between" align="center" gap="xs">
          <Text weight="semibold" size="sm">
            {def.title}
          </Text>
          <Badge tone={def.tone as BadgeTone}>{items.length}</Badge>
        </Row>
        <Box scroll="y" height={520}>
          <Stack gap="xs">
            {shown.length === 0 ? (
              <Text muted size="xs">
                暂无工单
              </Text>
            ) : (
              shown.map(renderCard)
            )}
            {hidden > 0 ? (
              <Text muted size="xs">
                {`另有 ${hidden} 条未显示；用搜索或 bot 筛选缩小范围，或加宽侧边栏。`}
              </Text>
            ) : null}
          </Stack>
        </Box>
      </Stack>
    </Box>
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
  const q = read(commentDraft)
  const statusValue = read(statusChoice)
  const note = read(statusNote)
  const reason = read(statusReason)
  const comment = read(statusComment)
  const ask = read(statusAsk)
  const eTitle = read(editTitle)
  const eDescription = read(editDescription)
  const eDoneMeans = read(editDoneMeans)
  const to = read(reassignTo)
  const toNote = read(reassignNote)

  const item = current?.item ?? null
  const closed = item ? isClosedStatus(item.status) : false

  const botOptions = [
    { value: 'owner', label: '主人（不唤醒 bot）' },
    ...(snap?.bots ?? []).map((bot) => ({ value: `bot:${bot.name}`, label: `bot:${bot.name}` }))
  ]
  const uniqueBotOptions = botOptions.filter(
    (option, index) => botOptions.findIndex((entry) => entry.value === option.value) === index
  )

  const submitComment = () => {
    if (!item || !item.chatId) return
    const text = q.trim()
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

  const submitStatus = () => {
    if (!item || !item.chatId) return
    const payload: {
      number: number
      chatId: string
      status: ItemStatusAction
      expectedVersion: number
      note?: string
      reason?: string
      comment?: string
      ask?: string
    } = {
      number: item.number,
      chatId: item.chatId,
      status: statusValue,
      expectedVersion: item.version
    }
    if (statusValue === 'waiting') payload.note = note.trim()
    if (statusValue === 'canceled') payload.reason = reason.trim()
    if (statusValue === 'needs_you') {
      payload.comment = comment.trim()
      if (ask.trim()) payload.ask = ask.trim()
    }
    if (statusValue === 'done' && note.trim()) payload.note = note.trim()
    void runAction(
      () =>
        plugin.request('items.setStatus', payload, {
          signal: activeSignal,
          timeoutMs: REQUEST_TIMEOUT_MS
        }),
      () => {
        set(statusNote, '')
        set(statusReason, '')
        set(statusComment, '')
        set(statusAsk, '')
      }
    )
  }

  const submitEdit = () => {
    if (!item || !item.chatId) return
    void runAction(() =>
      plugin.request(
        'items.update',
        {
          number: item.number,
          chatId: item.chatId ?? '',
          expectedVersion: item.version,
          title: eTitle,
          description: eDescription,
          doneMeans: eDoneMeans
        },
        { signal: activeSignal, timeoutMs: REQUEST_TIMEOUT_MS }
      )
    )
  }

  const submitReassign = () => {
    if (!item || !item.chatId) return
    const payload: {
      number: number
      chatId: string
      expectedVersion: number
      to: string
      note?: string
    } = {
      number: item.number,
      chatId: item.chatId,
      expectedVersion: item.version,
      to
    }
    if (toNote.trim()) payload.note = toNote.trim()
    void runAction(
      () =>
        plugin.request('items.reassign', payload, {
          signal: activeSignal,
          timeoutMs: REQUEST_TIMEOUT_MS
        }),
      () => set(reassignNote, '')
    )
  }

  return (
    <Stack gap="md">
      <Row justify="between" align="center" gap="sm" wrap>
        <Row gap="xs" align="center">
          <Button variant="outline" size="sm" icon="close" onPress={closeDetail}>
            返回看板
          </Button>
          <Heading level={3}>{number === null ? '工单详情' : `工单 #${number}`}</Heading>
        </Row>
        <Button
          variant="outline"
          size="sm"
          icon="refresh"
          disabled={loading || busy || number === null}
          onPress={() => number !== null && void loadDetail(number)}
        >
          {loading ? '刷新中' : '刷新详情'}
        </Button>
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
          <Spinner label="正在读取工单详情…" />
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
            <Text weight="semibold" size="md">
              {item.title}
            </Text>
            <Row gap="xs" wrap align="center">
              <Badge tone="accent">{item.botName}</Badge>
              <Badge tone={closed ? 'neutral' : item.status === 'needs_you' ? 'warning' : 'accent'}>
                {statusLabel(item.status)}
              </Badge>
              <Text muted size="xs">{`版本 v${item.version}`}</Text>
              <Text muted size="xs">{`· 更新于 ${clockTime(item.updatedAt)}`}</Text>
            </Row>
            <Stack gap="xs">
              <Text size="xs">{`负责人 / 指派：${item.assigneeName ?? item.ownerName ?? item.botName}`}</Text>
              <Text size="xs">{`所属会话：${item.chatTitle ?? '（无标题）'}`}</Text>
              <Text size="xs">{`所属 bot：${item.botName}`}</Text>
            </Stack>
          </Stack>

          {item.description ? (
            <Stack gap="xs">
              <Text weight="semibold" size="xs">描述</Text>
              <Box background="muted" radius="sm" padding="sm">
                <Text size="xs">{item.description}</Text>
              </Box>
            </Stack>
          ) : null}

          {item.doneMeans ? (
            <Stack gap="xs">
              <Text weight="semibold" size="xs">完成标准</Text>
              <Text size="xs">{item.doneMeans}</Text>
            </Stack>
          ) : null}

          {item.waitText ? (
            <Box background="muted" border radius="sm" padding="sm">
              <Text size="xs">{`等待：${item.waitText}`}</Text>
            </Box>
          ) : null}

          {current.question ? (
            <Stack gap="xs">
              <Text weight="semibold" size="xs">需要你</Text>
              <Box background="warning" radius="sm" padding="sm">
                <Stack gap="xs">
                  {current.question.context ? (
                    <Text size="xs">{current.question.context}</Text>
                  ) : null}
                  <Text size="xs">{current.question.text}</Text>
                  {current.question.decisions.map((decision, dIndex) => (
                    <Stack key={`${dIndex}:${decision.prompt}`} gap="xs">
                      <Text weight="medium" size="xs">{decision.prompt}</Text>
                      {decision.options.map((option, oIndex) => (
                        <Box key={`${oIndex}:${option.label}`} background="card" radius="sm" padding="xs">
                          <Text size="xs">
                            {`${option.label}${option.recommended ? '（推荐）' : ''}${option.detail ? ` — ${option.detail}` : ''}`}
                          </Text>
                        </Box>
                      ))}
                      {decision.multi ? (
                        <Text muted size="xs">可多选</Text>
                      ) : null}
                    </Stack>
                  ))}
                </Stack>
              </Box>
            </Stack>
          ) : null}

          {item.closeNote ? (
            <Stack gap="xs">
              <Text weight="semibold" size="xs">关闭说明</Text>
              <Text size="xs">{item.closeNote}</Text>
            </Stack>
          ) : null}

          {current.links.length > 0 ? (
            <Stack gap="xs">
              <Text weight="semibold" size="xs">{`链接（${current.links.length}）`}</Text>
              {current.links.map((link, index) => (
                <Box key={`${index}:${link.kind}:${link.ref ?? ''}`} background="muted" radius="sm" padding="xs">
                  <Text size="xs">
                    {`${link.kind} · ${link.title ?? link.ref ?? '（无标题）'}${link.state ? ` · ${link.state}` : ''}`}
                  </Text>
                </Box>
              ))}
            </Stack>
          ) : null}

          <Stack gap="xs">
            <Text weight="semibold" size="xs">{`最近动态（${current.events.length}）`}</Text>
            {current.events.length === 0 ? (
              <Text muted size="xs">暂无动态</Text>
            ) : (
              <Box scroll="y" maxHeight={360}>
                <Stack gap="xs">
                  {current.events.map((event) => (
                    <Box key={event.id} background="muted" radius="sm" padding="xs">
                      <Stack gap="xs">
                        <Row justify="between" align="center" gap="xs">
                          <Text muted size="xs">{`${event.actor} · ${event.kind}`}</Text>
                          <Text muted size="xs">
                            <RelativeTime at={event.at} format="short" />
                          </Text>
                        </Row>
                        <Text size="xs">{event.text}</Text>
                      </Stack>
                    </Box>
                  ))}
                </Stack>
              </Box>
            )}
          </Stack>

          <Stack gap="xs">
            <Text weight="semibold" size="sm">评论</Text>
            <Textarea
              label="添加评论"
              rows={3}
              maxLength={8000}
              placeholder="写一条给这个工单的评论…"
              value={q}
              disabled={busy}
              onChange={(value) => set(commentDraft, value)}
            />
            <Row>
              <Button
                size="sm"
                icon="edit"
                disabled={busy || !q.trim() || !item.chatId}
                onPress={submitComment}
              >
                {busy ? '提交中…' : '发表评论'}
              </Button>
            </Row>
            {!item.chatId ? (
              <Text tone="warning" size="xs">
                该工单缺少所属会话 chatId，无法写入；请刷新看板。
              </Text>
            ) : null}
          </Stack>

          {closed ? (
            <Callout tone="neutral" title="已关闭工单" icon="info">
              <Text size="xs">已关闭工单只能评论；状态修改与字段编辑已禁用。</Text>
            </Callout>
          ) : (
            <Stack gap="md">
              <Stack gap="xs">
                <Text weight="semibold" size="sm">改状态</Text>
                <Select
                  label="目标状态"
                  value={statusValue}
                  disabled={busy}
                  options={STATUS_OPTIONS}
                  onChange={(value) => set(statusChoice, value as ItemStatusAction)}
                />
                {statusValue === 'waiting' ? (
                  <Input
                    label="等待说明（必填，一行，≤200 字）"
                    maxLength={200}
                    placeholder="写清什么会唤醒它，例如：等渠道回信 / 等 CI 通过"
                    value={note}
                    disabled={busy}
                    onChange={(value) => set(statusNote, value)}
                  />
                ) : null}
                {statusValue === 'needs_you' ? (
                  <Stack gap="xs">
                    <Textarea
                      label="需要你上下文（必填）"
                      rows={2}
                      maxLength={8000}
                      placeholder="给主人的背景说明"
                      value={comment}
                      disabled={busy}
                      onChange={(value) => set(statusComment, value)}
                    />
                    <Input
                      label="问题（可选，一行，<140 字，以 ? 结尾）"
                      maxLength={139}
                      placeholder="运费条款按 A 版还是 B 版走？"
                      value={ask}
                      disabled={busy}
                      onChange={(value) => set(statusAsk, value)}
                    />
                  </Stack>
                ) : null}
                {statusValue === 'done' ? (
                  <Input
                    label="完成说明（可选）"
                    placeholder="怎么算完成"
                    value={note}
                    disabled={busy}
                    onChange={(value) => set(statusNote, value)}
                  />
                ) : null}
                {statusValue === 'canceled' ? (
                  <Input
                    label="取消原因（必填）"
                    placeholder="为什么取消"
                    value={reason}
                    disabled={busy}
                    onChange={(value) => set(statusReason, value)}
                  />
                ) : null}
                <Row>
                  <Button size="sm" icon="check" disabled={busy} onPress={submitStatus}>
                    {busy ? '提交中…' : '更新状态'}
                  </Button>
                </Row>
              </Stack>

              <Stack gap="xs">
                <Text weight="semibold" size="sm">编辑字段</Text>
                <Input
                  label="标题"
                  maxLength={200}
                  value={eTitle}
                  disabled={busy}
                  onChange={(value) => set(editTitle, value)}
                />
                <Textarea
                  label="描述"
                  rows={3}
                  value={eDescription}
                  disabled={busy}
                  onChange={(value) => set(editDescription, value)}
                />
                <Input
                  label="完成标准"
                  value={eDoneMeans}
                  disabled={busy}
                  onChange={(value) => set(editDoneMeans, value)}
                />
                <Row>
                  <Button size="sm" icon="edit" disabled={busy} onPress={submitEdit}>
                    {busy ? '提交中…' : '保存修改'}
                  </Button>
                </Row>
              </Stack>

              <Stack gap="xs">
                <Text weight="semibold" size="sm">转派</Text>
                <Select
                  label="转派给"
                  value={to}
                  disabled={busy || uniqueBotOptions.length === 0}
                  options={uniqueBotOptions}
                  onChange={(value) => set(reassignTo, value)}
                />
                <Input
                  label="转派备注（可选）"
                  value={toNote}
                  disabled={busy}
                  onChange={(value) => set(reassignNote, value)}
                />
                <Text tone="warning" size="xs">
                  转派给另一个 bot 会唤醒它；转派给主人不会唤醒 bot。
                </Text>
                <Row>
                  <Button size="sm" icon="next" disabled={busy} onPress={submitReassign}>
                    {busy ? '提交中…' : '转派工单'}
                  </Button>
                </Row>
              </Stack>
            </Stack>
          )}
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
  const visibleColumns = buckets.columns.filter(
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
      <Stack gap="xs">
        <Row justify="between" align="center" gap="sm">
          <Heading level={3}>工单看板</Heading>
          <Row gap="xs" align="center">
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
              variant="outline"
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
          <Stack gap="xs">
            <Row gap="xs" wrap align="center">
              <Text muted size="xs">{`共 ${buckets.total} 条`}</Text>
              {isFiltered ? (
                <Text muted size="xs">{`· 已筛选，全部 ${snap.items.length} 条`}</Text>
              ) : null}
              <Text muted size="xs">{`· 更新于 ${clockTime(snap.fetchedAt)}`}</Text>
              <Text muted size="xs">· 点击卡片查看并操作</Text>
              {busy ? <Text muted size="xs">· 正在刷新…</Text> : null}
            </Row>
            <Row gap="xs" wrap>
              {ALL_COLUMNS.map((def) => (
                <Badge key={def.key} tone={def.tone as BadgeTone}>
                  {`${def.title} ${buckets.counts[def.key]}`}
                </Badge>
              ))}
            </Row>
          </Stack>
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
              label="新建标题"
              maxLength={200}
              placeholder="要交付或决定的事"
              value={nTitle}
              disabled={actBusy}
              onChange={(value) => set(newTitle, value)}
            />
            <Textarea
              label="新建描述"
              rows={2}
              value={nDescription}
              disabled={actBusy}
              onChange={(value) => set(newDescription, value)}
            />
            <Input
              label="新建完成标准"
              value={nDoneMeans}
              disabled={actBusy}
              onChange={(value) => set(newDoneMeans, value)}
            />
            <Select
              label="初始状态"
              value={nStatus}
              disabled={actBusy}
              options={[
                { value: 'planned', label: '计划中 planned' },
                { value: 'in_progress', label: '进行中 in_progress' }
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
                {actBusy ? '创建中…' : '创建工单'}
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
          <Row justify="between" align="center" gap="xs" wrap>
            <Switch
              label="显示已关闭列"
              checked={closed}
              onChange={(checked) => set(showClosed, checked)}
            />
            <Text muted size="xs">{`每 ${AUTO_REFRESH_MS / 1000} 秒自动刷新`}</Text>
          </Row>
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
        <Box direction="row" gap="sm" align="start" scroll="x" width="100%">
          {visibleColumns.map(renderColumn)}
        </Box>
      ) : null}
    </Stack>
  )
}

export default function Panel() {
  const snap = read(snapshot)
  const selected = read(selectedItem)
  return selected !== null ? renderDetail() : renderBoard(snap)
}

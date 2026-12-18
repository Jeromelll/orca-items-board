// Cross-bot Orca Items board (read-only). Orca compiles the TSX when the panel loads: no build step.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  EmptyState,
  Heading,
  Input,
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
import type { BoardItem, BoardSnapshot } from './protocol'

export const AUTO_REFRESH_MS = 45_000
export const MAX_CARDS_PER_COLUMN = 60
const REQUEST_TIMEOUT_MS = 90_000

const snapshot = atom<BoardSnapshot | null>(null)
const loading = atom(false)
const lastError = atom<string | null>(null)
const query = atom('')
const botFilter = atom('all')
const showClosed = atom('showClosed', false, { persist: 'plugin' })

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

async function refresh(force: boolean): Promise<void> {
  if (inFlight) return
  inFlight = true
  set(loading, true)
  try {
    const answer = await plugin.request(
      'items.snapshot',
      { force },
      { signal: activeSignal, timeoutMs: REQUEST_TIMEOUT_MS }
    )
    set(snapshot, answer)
    set(lastError, null)
  } catch (error) {
    const code =
      error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
    if (code !== 'cancelled') set(lastError, describeError(error))
  } finally {
    inFlight = false
    set(loading, false)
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

function renderCard(item: BoardItem) {
  const badge = statusBadgeLabel(item.status)
  return (
    <Box key={item.key} border radius="md" background="card" padding="sm">
      <Stack gap="xs">
        <Row justify="between" align="center" gap="xs" wrap>
          <Row gap="xs" align="center" wrap>
            <Text weight="semibold" size="xs">{`#${item.number}`}</Text>
            {badge ? (
              <Badge tone={item.status === 'done' ? 'success' : 'neutral'}>{badge}</Badge>
            ) : null}
          </Row>
          <Badge tone="neutral">{item.botName}</Badge>
        </Row>

        <Text weight="medium" size="sm">
          {item.title}
        </Text>

        {item.status === 'waiting' ? (
          <Box background="muted" border radius="sm" padding="xs">
            <Text size="xs">
              {item.waitText ? `等待：${item.waitText}` : '等待中（未填写等待说明）'}
            </Text>
          </Box>
        ) : null}

        {item.status === 'needs_you' && item.questionText ? (
          <Box background="warning" radius="sm" padding="xs">
            <Text size="xs">{`需要你：${item.questionText}`}</Text>
          </Box>
        ) : null}

        <Row justify="between" align="center" gap="xs">
          <Text muted size="xs">
            更新 <RelativeTime at={item.updatedAt} format="short" />
          </Text>
        </Row>
      </Stack>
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

export default function Panel() {
  const snap = read(snapshot)
  const busy = read(loading)
  const error = read(lastError)
  const q = read(query)
  const selectedBot = read(botFilter)
  const closed = read(showClosed)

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
  const botOptions = snap
    ? [
        {
          value: 'all',
          label: `全部 bot（${snap.bots.length} 个，${snap.items.length} 条）`
        },
        ...[...botNames]
          .map((name) => ({ name, count: itemCountByBot.get(name) ?? 0 }))
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))
          .map((entry) => ({
            value: entry.name,
            label: `${entry.name}（${entry.count}）`
          }))
      ]
    : []

  const filtered = snap ? filterItems(snap.items, activeBot, q) : []
  const buckets = bucketItems(filtered)
  const isFiltered = activeBot !== 'all' || q.trim() !== ''
  const visibleColumns = buckets.columns.filter(
    (bucket) => bucket.def.key === 'closed' ? closed : OPEN_COLUMNS.includes(bucket.def)
  )

  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Row justify="between" align="center" gap="sm">
          <Heading level={3}>工单看板</Heading>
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
        {snap ? (
          <Stack gap="xs">
            <Row gap="xs" wrap align="center">
              <Text muted size="xs">{`共 ${buckets.total} 条`}</Text>
              {isFiltered ? (
                <Text muted size="xs">{`· 已筛选，全部 ${snap.items.length} 条`}</Text>
              ) : null}
              <Text muted size="xs">{`· 更新于 ${clockTime(snap.fetchedAt)}`}</Text>
              <Text muted size="xs">· 左右滑动看各列</Text>
              {busy ? <Text muted size="xs">· 刷新中…</Text> : null}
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
            正在逐个读取每个 bot 的 Items，首次加载通常需要几秒。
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

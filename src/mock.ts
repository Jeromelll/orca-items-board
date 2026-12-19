// Fake demo data for tests, `plugin check` and screenshots. No real Orca items or personal data.
import { statusLabel } from './board-view'
import type {
  BoardBot,
  BoardItem,
  BoardItemDetail,
  BoardQuestionDetail,
  BoardSnapshot
} from './protocol'

export const DEMO_BOTS: BoardBot[] = [
  { id: 'demo-ada', name: 'Ada', agent: 'pi', paused: false },
  { id: 'demo-bolt', name: 'Bolt', agent: 'claude', paused: false },
  { id: 'demo-cinder', name: 'Cinder', agent: 'pi', paused: false }
]

export function demoSnapshot(
  now: number = Date.now(),
  options: { stale?: boolean } = {}
): BoardSnapshot {
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  const items: BoardItem[] = [
    {
      key: 'Ada:demo-1',
      uid: 'demo-1',
      number: 12,
      title: '确认 Q3 供应商报价单',
      status: 'needs_you',
      botName: 'Ada',
      ownerName: 'Ada',
      assigneeName: 'Ada',
      description: '报价单里有两版运费条款，需要圈定一版再回复供应商。',
      doneMeans: '选定运费条款并回信供应商',
      waitText: null,
      waitAt: null,
      questionText: '运费条款按 A 版还是 B 版走？你圈一下我就回信。',
      closeNote: null,
      chatTitle: '供应商报价核对',
      linkCount: 2,
      version: 3,
      chatId: 'demo-chat-ada-home',
      updatedAt: now - 3 * minute,
      createdAt: now - 2 * day,
      closedAt: null,
      lastActivityAt: now - 3 * minute
    },
    {
      key: 'Ada:demo-2',
      uid: 'demo-2',
      number: 18,
      title: '整理季度研究纪要',
      status: 'in_progress',
      botName: 'Ada',
      ownerName: 'Ada',
      assigneeName: 'Ada',
      description: '把本季度四份纪要合并成一页摘要，附来源链接。',
      doneMeans: '一页摘要发布到知识库并回读确认',
      waitText: null,
      waitAt: null,
      questionText: null,
      closeNote: null,
      chatTitle: '季度纪要',
      linkCount: 1,
      version: 5,
      chatId: 'demo-chat-ada-home',
      updatedAt: now - 8 * minute,
      createdAt: now - 3 * day,
      closedAt: null,
      lastActivityAt: now - 8 * minute
    },
    {
      key: 'Ada:demo-3',
      uid: 'demo-3',
      number: 7,
      title: '等待渠道回复库存',
      status: 'waiting',
      botName: 'Ada',
      ownerName: 'Ada',
      assigneeName: 'Ada',
      description: '已发邮件问渠道现货库存，等对方回信。',
      doneMeans: '拿到书面库存数字',
      waitText: '已发邮件问渠道库存，等对方回信（预计周五前）。',
      waitAt: now - 26 * hour,
      questionText: null,
      closeNote: null,
      chatTitle: '渠道库存',
      linkCount: 0,
      version: 2,
      chatId: 'demo-chat-ada-home',
      updatedAt: now - 26 * hour,
      createdAt: now - 5 * day,
      closedAt: null,
      lastActivityAt: now - 26 * hour
    },
    {
      key: 'Ada:demo-4',
      uid: 'demo-4',
      number: 25,
      title: '评估新市场进入方案',
      status: 'planned',
      botName: 'Ada',
      ownerName: 'Ada',
      assigneeName: 'Ada',
      description: null,
      doneMeans: '给出进入或放弃的书面结论',
      waitText: null,
      waitAt: null,
      questionText: null,
      closeNote: null,
      chatTitle: '新市场评估',
      linkCount: 0,
      version: 1,
      chatId: 'demo-chat-ada-home',
      updatedAt: now - 4 * hour,
      createdAt: now - 6 * day,
      closedAt: null,
      lastActivityAt: now - 4 * hour
    },
    {
      key: 'Bolt:demo-5',
      uid: 'demo-5',
      number: 2,
      title: '更新定价对比表',
      status: 'in_progress',
      botName: 'Bolt',
      ownerName: 'Bolt',
      assigneeName: 'Bolt',
      description: '把三家竞品的新价格补进对比表。',
      doneMeans: '对比表更新并附来源',
      waitText: null,
      waitAt: null,
      questionText: null,
      closeNote: null,
      chatTitle: '定价跟踪',
      linkCount: 1,
      version: 4,
      chatId: 'demo-chat-bolt-home',
      updatedAt: now - 25 * minute,
      createdAt: now - 1 * day,
      closedAt: null,
      lastActivityAt: now - 25 * minute
    },
    {
      key: 'Bolt:demo-6',
      uid: 'demo-6',
      number: 5,
      title: '补充竞品价格跟踪',
      status: 'planned',
      botName: 'Bolt',
      ownerName: 'Bolt',
      assigneeName: 'Bolt',
      description: null,
      doneMeans: '每周更新一次竞品价格',
      waitText: null,
      waitAt: null,
      questionText: null,
      closeNote: null,
      chatTitle: '定价跟踪',
      linkCount: 0,
      version: 1,
      chatId: 'demo-chat-bolt-home',
      updatedAt: now - 2 * day,
      createdAt: now - 2 * day,
      closedAt: null,
      lastActivityAt: now - 2 * day
    },
    {
      key: 'Cinder:demo-7',
      uid: 'demo-7',
      number: 9,
      title: '等下周例会确认排期',
      status: 'waiting',
      botName: 'Cinder',
      ownerName: 'Cinder',
      assigneeName: 'Cinder',
      description: '排期要等例会拍板。',
      doneMeans: '例会确认排期并写入日历',
      waitText: '等下周例会确认发布排期。',
      waitAt: now - 5 * hour,
      questionText: null,
      closeNote: null,
      chatTitle: '发布排期',
      linkCount: 0,
      version: 2,
      chatId: 'demo-chat-cinder-home',
      updatedAt: now - 5 * hour,
      createdAt: now - 4 * day,
      closedAt: null,
      lastActivityAt: now - 5 * hour
    },
    {
      key: 'Cinder:demo-8',
      uid: 'demo-8',
      number: 3,
      title: '归档上月会议记录',
      status: 'done',
      botName: 'Cinder',
      ownerName: 'Cinder',
      assigneeName: 'Cinder',
      description: null,
      doneMeans: '记录归档到知识库',
      waitText: null,
      waitAt: null,
      questionText: null,
      closeNote: null,
      chatTitle: '会议记录',
      linkCount: 1,
      version: 6,
      chatId: 'demo-chat-cinder-home',
      updatedAt: now - 3 * day,
      createdAt: now - 9 * day,
      closedAt: now - 3 * day,
      lastActivityAt: now - 3 * day
    },
    {
      key: 'Cinder:demo-9',
      uid: 'demo-9',
      number: 4,
      title: '旧版首页改版',
      status: 'canceled',
      botName: 'Cinder',
      ownerName: 'Cinder',
      assigneeName: 'Cinder',
      description: null,
      doneMeans: null,
      waitText: null,
      waitAt: null,
      questionText: null,
      closeNote: '方向调整，已决定不做。',
      chatTitle: '首页改版',
      linkCount: 0,
      version: 4,
      chatId: 'demo-chat-cinder-home',
      updatedAt: now - 12 * day,
      createdAt: now - 20 * day,
      closedAt: now - 12 * day,
      lastActivityAt: now - 12 * day
    }
  ]

  return {
    items,
    bots: DEMO_BOTS,
    fetchedAt: now - 15_000,
    durationMs: 1200,
    pages: 4,
    partialErrors: [],
    warnings: [],
    ...(options.stale === true ? { stale: true } : {})
  }
}

const DEMO_QUESTION: BoardQuestionDetail = {
  text: '运费条款按 A 版还是 B 版走？你圈一下我就回信。',
  eventId: 'e106',
  context: '报价单里有两版运费条款，需要圈定一版再回复供应商。A 版单价低但账期短，B 版单价高 2% 但可月结。',
  decisions: [
    {
      prompt: '运费条款按 A 版还是 B 版走？',
      options: [
        { label: 'A 版：单价低、账期短', detail: '每票便宜 3%，发货后 7 天内付清', recommended: false },
        { label: 'B 版：单价高 2%、月结', detail: '现金流更稳，适合本季度集中发货', recommended: true }
      ],
      multi: false
    }
  ]
}

/** Demo detail for a demo item number, with links, question decisions and activity events. */
export function demoDetail(number: number, now: number = Date.now()): BoardItemDetail {
  const snapshot = demoSnapshot(now)
  const item = snapshot.items.find((entry) => entry.number === number) ?? snapshot.items[0]
  const minute = 60_000
  const hour = 60 * minute
  const links = item.linkCount > 0
    ? [
        {
          kind: 'url',
          ref: `https://example.com/items/${item.number}`,
          title: `${item.title} 参考资料`,
          state: 'open'
        },
        ...(item.linkCount > 1
          ? [{ kind: 'file', ref: '报价单_v2.xlsx', title: null, state: null }]
          : [])
      ]
    : []
  const finalMove =
    item.status === 'done'
      ? '将此事项标记为已完成'
      : item.status === 'canceled'
        ? '取消了此事项'
        : `将此事项移至 ${statusLabel(item.status)}`
  const events: BoardItemDetail['events'] = [
    {
      id: 'e101',
      kind: 'made',
      actor: 'Bot',
      actorKind: 'bot',
      at: item.createdAt ?? now - hour,
      text: '添加了此事项'
    },
    {
      id: 'e102',
      kind: 'linked',
      actor: 'Bot',
      actorKind: 'bot',
      at: (item.createdAt ?? now - hour) + 5 * minute,
      text: '关联了 dispatch:ctx_demo'
    },
    {
      id: 'e103',
      kind: 'status',
      actor: 'Bot',
      actorKind: 'bot',
      at: now - 2 * hour,
      text: '将此事项移至 进行中'
    },
    {
      id: 'e104',
      kind: 'commented',
      actor: 'Bot',
      actorKind: 'bot',
      at: now - 30 * minute,
      text: '已经核对完两版运费条款，等你确认走哪一版。'
    }
  ]
  if (item.status === 'needs_you') {
    // The ask comment itself: the panel shows it in the 需要你 card, not twice in the feed.
    events.push({
      id: 'e106',
      kind: 'commented',
      actor: 'Bot',
      actorKind: 'bot',
      at: now - 6 * minute,
      text: DEMO_QUESTION.context ?? DEMO_QUESTION.text
    })
  }
  events.push({
    id: 'e105',
    kind: 'status',
    actor: '主人',
    actorKind: 'owner',
    at: now - 5 * minute,
    text: finalMove
  })
  return {
    item,
    links,
    question: item.status === 'needs_you' ? DEMO_QUESTION : null,
    events
  }
}

export const LONG_URL =
  'https://app.notion.com/p/MU-FY27Q1-FUNDA-12-18-MU-FY27Q1-FUNDA-12-18-43a49afb88cd818cb6fecdeb9b42391b'
export const LONG_TOKEN =
  'Discord_fundaai_channel_sync_2026_12_18_FundaAI_GeoScope_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

/** Long, unbroken strings and long option labels for width checks. */
export function demoLongSnapshot(now: number = Date.now()): BoardSnapshot {
  const base = demoSnapshot(now)
  const minute = 60_000
  const item: BoardItem = {
    key: 'Ada:demo-long',
    uid: 'demo-long',
    number: 171,
    title: `FundaAI/GeoScope 文章采集提频与推送方式拍板 ${LONG_TOKEN}`,
    status: 'needs_you',
    botName: 'Ada',
    ownerName: 'Ada',
    assigneeName: 'Ada',
    description: `现状：GeoScope/FundaAI 付费源由 ~/bin/geoscope-watch.py 每 2 小时（08:00–22:00）轮询，写入 Notion 动态数据库（来源 FUNDA），无邮件推送；Discord #fundaai 由 Finance Circle Bot 2 在发文时即时推送。参考 ${LONG_URL} 与 ${LONG_TOKEN}。`,
    doneMeans: `主人选定轮询频率与推送方式，Orca 自动化与采集口径按选定的方案更新并演练一次，参考 ${LONG_TOKEN}`,
    waitText: null,
    waitAt: null,
    questionText: 'FundaAI 的采集和推送要改到多及时？',
    closeNote: null,
    chatTitle: '[Discord信源推送时效] 他们Discord群里边一旦有信息源有更新 也会推送的 不知道我们现在的方式是否足够及时呢 好像我也没看到最新的MU的这',
    linkCount: 2,
    version: 7,
    chatId: 'demo-chat-ada-home',
    updatedAt: now - 4 * minute,
    createdAt: now - 2 * minute,
    closedAt: null,
    lastActivityAt: now - 4 * minute
  }
  return { ...base, items: [item, ...base.items] }
}

export function demoLongDetail(now: number = Date.now()): BoardItemDetail {
  const item = demoLongSnapshot(now).items[0]
  const minute = 60_000
  const question: BoardQuestionDetail = {
    text: `能做 webhook，但即时触发要上游在发文那一刻主动 POST 过来；核对下来上游没有这个口子。参考 ${LONG_URL}。请选用哪种方式做到接近即时？`,
    eventId: 'e206',
    context: `现状：GeoScope/FundaAI 付费源由 Orca 自动化「GeoScope FundaAI 文章更新」每 2 小时（08:00–22:00）轮询，写入 Notion 动态数据库（来源 FUNDA），无邮件推送；Discord #fundaai 由 Finance Circle Bot 2 在发文时即时推送。已补采 22 块正文已写入 Notion：${LONG_URL}，另有长串标识 ${LONG_TOKEN}。`,
    decisions: [
      {
        prompt: 'FundaAI 的采集和推送要改到多及时？',
        options: [
          {
            label: '轮询改每 30 分钟：07:30–24:00，另补 00:30 一班（延迟 ≤30 分钟）',
            detail: `写入 Notion 动态数据库 ${LONG_URL}，并保留 2 小时轮询兜底`,
            recommended: true
          },
          {
            label: `保留 2 小时轮询，只在 23:00、00:30 加两班，参考 ${LONG_TOKEN}`,
            detail: null,
            recommended: false
          },
          { label: '加密轮询，并另加邮件推送（email-hub）', detail: null, recommended: false },
          { label: '先不动，维持现状', detail: null, recommended: false }
        ],
        multi: false
      },
      {
        prompt: '要同步哪些人和渠道？',
        options: [
          { label: 'Discord #fundaai 与 Notion 动态库', detail: null, recommended: false },
          { label: `邮件推送 ${LONG_URL}`, detail: null, recommended: false }
        ],
        multi: true
      }
    ]
  }
  const events: BoardItemDetail['events'] = [
    {
      id: 'e201',
      kind: 'made',
      actor: 'Bot',
      actorKind: 'bot',
      at: now - 20 * minute,
      text: '添加了此事项'
    },
    {
      id: 'e202',
      kind: 'commented',
      actor: 'Bot',
      actorKind: 'bot',
      at: now - 12 * minute,
      text: `已补采 22 块正文写入 Notion：${LONG_URL}。${LONG_TOKEN}`
    },
    {
      id: 'e203',
      kind: 'commented',
      actor: 'Bot',
      actorKind: 'bot',
      at: now - 6 * minute,
      text: question.context ?? question.text
    },
    {
      id: 'e204',
      kind: 'status',
      actor: 'Bot',
      actorKind: 'bot',
      at: now - 4 * minute,
      text: `将此事项移至 需要你（${LONG_TOKEN}）`
    }
  ]
  return {
    item,
    links: [
      {
        kind: 'url',
        ref: LONG_URL,
        title: `Notion 动态数据库 · ${LONG_URL}`,
        state: 'open'
      },
      {
        kind: 'file',
        ref: `/Users/jerome/very/long/path/without/spaces/${LONG_TOKEN}.pdf`,
        title: null,
        state: null
      }
    ],
    question,
    events
  }
}

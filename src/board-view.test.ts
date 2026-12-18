import { assert, test } from 'orca/testing'
import { eventText, extractQuestion, extractWait, itemFromCommandResult, normalizeDetail, normalizeItem } from './board'
import {
  boardListItems,
  bucketItems,
  columnOf,
  composeAnswerText,
  detailPosition,
  filterItems,
  isClosedStatus,
  parseOptionLines,
  statusLabel,
  statusTone
} from './board-view'
import { demoSnapshot } from './mock'

test('reads wait text from text or note and question from text or gist', () => {
  assert.deepEqual(extractWait({ text: '等回复', at: 123 }), { text: '等回复', at: 123 })
  assert.deepEqual(extractWait({ note: '旧版字段' }), { text: '旧版字段', at: null })
  assert.deepEqual(extractWait('纯字符串等待'), { text: '纯字符串等待', at: null })
  assert.equal(extractWait({ at: 1 }), null)
  assert.equal(extractWait(null), null)
  assert.equal(extractQuestion({ eventId: 'e1', text: '选哪版？', gist: '摘要' }), '选哪版？')
  assert.equal(extractQuestion({ gist: '只用摘要' }), '只用摘要')
  assert.equal(extractQuestion(null), null)
})

test('normalizes raw CLI items safely', () => {
  const item = normalizeItem(
    {
      uid: 'u-1',
      number: 42,
      title: '  一个标题  ',
      status: 'needs_you',
      owner: { name: 'Ada' },
      assignee: { kind: 'owner' },
      wait: { text: '等确认', at: 111 },
      question: { gist: '你来定' },
      links: [{ kind: 'url' }, { kind: 'file' }],
      updatedAt: 500,
      createdAt: 100,
      closedAt: null,
      lastActivityAt: 400
    },
    'Fallback'
  )
  assert.ok(item)
  assert.equal(item.key, 'Ada:u-1')
  assert.equal(item.title, '一个标题')
  assert.equal(item.botName, 'Ada')
  assert.equal(item.assigneeName, '主人')
  assert.equal(item.waitText, '等确认')
  assert.equal(item.waitAt, 111)
  assert.equal(item.questionText, '你来定')
  assert.equal(item.linkCount, 2)
  assert.equal(item.updatedAt, 500)

  assert.equal(normalizeItem(null, 'X'), null)
  assert.equal(normalizeItem({ number: 'not-a-number' }, 'X'), null)
  const minimal = normalizeItem({ number: 1, status: 'planned' }, 'Solo', 'Solo')
  assert.ok(minimal)
  assert.equal(minimal.title, '(无标题)')
  assert.equal(minimal.botName, 'Solo')
})

test('maps statuses to columns and filters by bot and search tokens', () => {
  assert.equal(columnOf('needs_you'), 'needs_you')
  assert.equal(columnOf('in_progress'), 'in_progress')
  assert.equal(columnOf('waiting'), 'waiting')
  assert.equal(columnOf('planned'), 'planned')
  assert.equal(columnOf('done'), 'closed')
  assert.equal(columnOf('canceled'), 'closed')
  assert.equal(columnOf('whatever'), 'planned')

  const snapshot = demoSnapshot(1_700_000_000_000)
  assert.equal(filterItems(snapshot.items, 'all', '').length, 9)
  assert.equal(filterItems(snapshot.items, 'Bolt', '').length, 2)
  assert.equal(filterItems(snapshot.items, 'all', '等待').length, 1)
  assert.equal(filterItems(snapshot.items, 'all', '等下周例会').length, 1)
  assert.equal(filterItems(snapshot.items, 'all', '#7').length, 1)
  assert.equal(filterItems(snapshot.items, 'all', '7').length, 1)
  assert.equal(filterItems(snapshot.items, 'Bolt', '库存').length, 0)
  assert.equal(filterItems(snapshot.items, 'all', 'Cinder 会议').length, 1)

  const buckets = bucketItems(snapshot.items)
  assert.equal(buckets.total, 9)
  assert.deepEqual(buckets.counts, {
    needs_you: 1,
    in_progress: 2,
    waiting: 2,
    planned: 2,
    closed: 2
  })
  assert.deepEqual(
    buckets.columns.map((bucket) => bucket.def.key),
    ['needs_you', 'in_progress', 'waiting', 'planned', 'closed']
  )
  // Newest updated first inside each column.
  const planned = buckets.columns.find((bucket) => bucket.def.key === 'planned')
  assert.ok(planned)
  assert.equal(planned.items[0].number, 25)
})


test('normalizes detail links, question decisions and activity events', () => {
  const detail = normalizeDetail({
    item: {
      uid: 'u-2',
      number: 12,
      title: '确认报价',
      status: 'needs_you',
      owner: { botId: 'b1', name: 'Ada' },
      assignee: { kind: 'bot', name: 'Ada' },
      chat: { id: 'chat-12', title: '报价核对' },
      question: { eventId: 'e2', text: '选 A 还是 B？' },
      links: [
        { kind: 'url', ref: 'https://example.com', title: '报价单', state: null },
        { kind: 'dispatch', ref: 'ctx_1', title: '核对', state: 'working' },
        { kind: 'pr', ref: 'o/r#1', pr: { state: 'open', title: 'Fix' } },
        { kind: 'automation', ref: 'a1', name: '等回信', active: true }
      ],
      version: 3,
      updatedAt: 500
    },
    events: [
      {
        id: 'e1',
        kind: 'commented',
        actor: { kind: 'bot', botId: 'b1', chatId: 'chat-12' },
        data: { text: '背景说明' },
        at: 100
      },
      {
        id: 'e2',
        kind: 'commented',
        actor: { kind: 'owner', person: { name: 'Jerome' } },
        data: {
          text: '选 A 还是 B？',
          ask: {
            context: '两版运费条款',
            questions: [
              {
                prompt: '选 A 还是 B？',
                options: [
                  { label: 'A 版', detail: '便宜' },
                  { label: 'B 版', detail: '月结' }
                ],
                recommended: 1,
                multi: false
              }
            ]
          }
        },
        at: 200
      },
      { id: 'e3', kind: 'status', actor: { kind: 'bot' }, data: { from: 'planned', to: 'in_progress' }, at: 300 }
    ]
  })
  assert.equal(detail.item.version, 3)
  assert.equal(detail.item.chatId, 'chat-12')
  assert.equal(detail.item.botName, 'Ada')
  assert.deepEqual(detail.links, [
    { kind: 'url', ref: 'https://example.com', title: '报价单', state: null },
    { kind: 'dispatch', ref: 'ctx_1', title: '核对', state: 'working' },
    { kind: 'pr', ref: 'o/r#1', title: 'Fix', state: 'open' },
    { kind: 'automation', ref: 'a1', title: '等回信', state: 'active' }
  ])
  assert.ok(detail.question)
  assert.equal(detail.question.context, '两版运费条款')
  assert.equal(detail.question.decisions.length, 1)
  assert.equal(detail.question.decisions[0].prompt, '选 A 还是 B？')
  assert.equal(detail.question.decisions[0].options[1].recommended, true)
  assert.equal(detail.question.decisions[0].options[0].recommended, false)
  assert.equal(detail.events.length, 3)
  assert.equal(detail.events[0].actor, 'Bot')
  assert.equal(detail.events[0].text, '背景说明')
  assert.equal(detail.events[1].actor, 'Jerome')
  assert.equal(detail.events[2].text, '将此事项移至 进行中')
  assert.equal(detail.question.eventId, 'e2')

  const parsedItem = itemFromCommandResult({
    item: { uid: 'u-9', number: 9, title: 'X', status: 'planned', owner: { name: 'Bolt' }, chat: { id: 'c9' }, version: 1 }
  })
  assert.ok(parsedItem)
  assert.equal(parsedItem.number, 9)
  assert.equal(parsedItem.chatId, 'c9')
  assert.equal(parsedItem.version, 1)
  assert.equal(itemFromCommandResult(null), null)
})


test('uses Chinese native column and status labels with native-like tones', () => {
  const snapshot = demoSnapshot(1_700_000_000_000)
  const buckets = bucketItems(snapshot.items)
  assert.deepEqual(
    buckets.columns.map((bucket) => bucket.def.title),
    ['需要你', '进行中', '等待中', '已计划', '已关闭']
  )
  assert.equal(statusLabel('needs_you'), '需要你')
  assert.equal(statusLabel('in_progress'), '进行中')
  assert.equal(statusLabel('waiting'), '等待中')
  assert.equal(statusLabel('planned'), '已计划')
  assert.equal(statusLabel('done'), '已完成')
  assert.equal(statusLabel('canceled'), '已取消')
  assert.equal(statusLabel('cancelled'), '已取消')
  assert.equal(statusLabel('mystery'), 'mystery')
  assert.equal(statusTone('needs_you'), 'warning')
  assert.equal(statusTone('in_progress'), 'accent')
  assert.equal(statusTone('done'), 'success')
  assert.equal(statusTone('canceled'), 'neutral')
  assert.equal(isClosedStatus('done'), true)
  assert.equal(isClosedStatus('in_progress'), false)
})

test('builds the filtered detail list in newest-first order and finds prev/next', () => {
  const snapshot = demoSnapshot(1_700_000_000_000)
  assert.deepEqual(
    boardListItems(snapshot.items, 'all', '', false).map((item) => item.number),
    [12, 18, 2, 25, 9, 7, 5]
  )
  assert.deepEqual(
    boardListItems(snapshot.items, 'all', '', true).map((item) => item.number),
    [12, 18, 2, 25, 9, 7, 5, 3, 4]
  )
  // Bot filter and search keep the same ordering and narrow the neighbors.
  const ada = boardListItems(snapshot.items, 'Ada', '', false)
  assert.deepEqual(
    ada.map((item) => item.number),
    [12, 18, 25, 7]
  )
  const middle = detailPosition(ada, 18)
  assert.equal(middle.index, 1)
  assert.equal(middle.total, 4)
  assert.equal(middle.prev?.number, 12)
  assert.equal(middle.next?.number, 25)
  const first = detailPosition(ada, 12)
  assert.equal(first.prev, null)
  assert.equal(first.next?.number, 18)
  const last = detailPosition(ada, 7)
  assert.equal(last.next, null)
  assert.equal(last.prev?.number, 25)

  const searched = boardListItems(snapshot.items, 'all', '等待渠道', false)
  assert.deepEqual(searched.map((item) => item.number), [7])
  const only = detailPosition(searched, 7)
  assert.equal(only.index, 0)
  assert.equal(only.total, 1)
  assert.equal(only.prev, null)
  assert.equal(only.next, null)

  const missing = detailPosition(ada, 999)
  assert.equal(missing.index, -1)
  assert.equal(missing.total, 4)
  assert.equal(missing.prev, null)
  assert.equal(missing.next, null)
})

test('composes one readable comment from needs-you selections and free text', () => {
  const decisions = [
    {
      prompt: '运费条款按 A 版还是 B 版走？',
      options: [],
      multi: false
    },
    {
      prompt: '要同步哪些人？',
      options: [],
      multi: true
    }
  ]
  assert.equal(
    composeAnswerText(decisions, { '0': ['B 版'], '1': ['财务', '采购'] }, ''),
    '运费条款按 A 版还是 B 版走？：B 版\n要同步哪些人？：财务、采购'
  )
  assert.equal(
    composeAnswerText(decisions, { '0': ['B 版'] }, '本周内确认'),
    '运费条款按 A 版还是 B 版走？：B 版\n补充：本周内确认'
  )
  assert.equal(composeAnswerText(decisions, {}, '  我稍后补  '), '我稍后补')
  assert.equal(composeAnswerText(decisions, {}, '   '), '')
})

test('parses needs-you option lines and keeps label | detail', () => {
  assert.deepEqual(
    parseOptionLines('A 版 | 每票便宜 3%\n\nB 版：月结\n | 无效\nC |   '),
    ['A 版 | 每票便宜 3%', 'B 版：月结', 'C']
  )
})
test('maps activity events to native-like Chinese sentences', () => {
  assert.equal(eventText('made', { status: 'planned' }), '添加了此事项')
  assert.equal(
    eventText('made', { status: 'needs_you' }),
    '添加了此事项，并标记为“需要你”'
  )
  assert.equal(eventText('status', { from: 'planned', to: 'in_progress' }), '将此事项移至 进行中')
  assert.equal(eventText('status', { from: 'in_progress', to: 'needs_you' }), '将此事项移至 需要你')
  assert.equal(eventText('status', { from: 'in_progress', to: 'waiting' }), '将此事项移至 等待中')
  assert.equal(eventText('status', { from: 'in_progress', to: 'done' }), '将此事项标记为已完成')
  assert.equal(eventText('status', { from: 'planned', to: 'canceled' }), '取消了此事项')
  assert.equal(
    eventText('status', { from: 'done', to: 'in_progress', cause: 'answer' }),
    '重新打开了此事项，移至 进行中'
  )
  assert.equal(
    eventText('edited', {
      fields: { title: { from: 'a', to: 'b' }, doneMeans: { from: '', to: 'x' } }
    }),
    '更改了“标题、完成标准”'
  )
  assert.equal(eventText('edited', { fields: ['description'] }), '更改了“描述”')
  assert.equal(eventText('linked', { links: ['dispatch:ctx_1', 'pr:o/r#2'] }), '关联了 dispatch:ctx_1、pr:o/r#2')
  assert.equal(
    eventText('reassigned', { from: { kind: 'bot', name: 'Ada' }, to: { kind: 'owner' } }),
    '将负责人改为 主人'
  )
  assert.equal(
    eventText('reassigned', { to: { kind: 'bot', name: 'Bolt' }, note: '换手' }),
    '将负责人改为 Bolt：换手'
  )
  assert.equal(eventText('wait', { note: '等渠道回信' }), '正在等待 等渠道回信')
  assert.equal(eventText('wait_ended', {}), '等待结束')
  assert.equal(eventText('snoozed', {}), '暂缓了提醒')
  assert.equal(eventText('unsnoozed', {}), '恢复了提醒')
  assert.equal(eventText('closed', {}), '将此事项标记为已完成')
  assert.equal(eventText('canceled', {}), '取消了此事项')
  assert.equal(eventText('worker_started', {}), '工作者已启动')
  assert.equal(eventText('worker_completed', {}), '工作者已完成')
  assert.equal(eventText('worker_stopped', {}), '工作者已停止')
  assert.equal(eventText('mystery_kind', { text: '发生了点事' }), '发生了点事')
  assert.equal(eventText('mystery_kind', {}), '其他动态（mystery_kind）')
})

test('normalizes a needs-you question from item.question decisions when no ask event exists', () => {
  const detail = normalizeDetail({
    item: {
      number: 160,
      title: '系统会话哨兵',
      status: 'needs_you',
      owner: { name: '哨兵' },
      question: {
        eventId: 'missing-event',
        text: '失败的会话怎么处理？\n   - 全部重试一次 (recommended)\n   - 只保留记录',
        gist: '失败的会话摘要',
        decisions: [
          {
            question: '这个失败的会话怎么处理？',
            replies: [
              { label: '全部重试一次', recommended: true },
              { label: '只保留记录，不重试', recommended: false }
            ]
          },
          {
            question: '要通知谁？',
            multi: true,
            options: [{ label: '主人' }, { label: '值班', detail: '仅工作日' }]
          }
        ]
      },
      links: [],
      version: 2,
      updatedAt: 500
    },
    events: []
  })
  assert.ok(detail.question)
  assert.equal(detail.question.eventId, 'missing-event')
  assert.equal(detail.question.context, null)
  assert.equal(detail.question.decisions.length, 2)
  assert.equal(detail.question.decisions[0].prompt, '这个失败的会话怎么处理？')
  assert.equal(detail.question.decisions[0].options[0].recommended, true)
  assert.equal(detail.question.decisions[0].options[1].recommended, false)
  assert.equal(detail.question.decisions[1].multi, true)
  assert.equal(detail.question.decisions[1].options[1].detail, '仅工作日')
  assert.equal(detail.item.questionText, '失败的会话怎么处理？\n   - 全部重试一次 (recommended)\n   - 只保留记录')
})

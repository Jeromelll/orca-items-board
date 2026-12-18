import { assert, test } from 'orca/testing'
import { extractQuestion, extractWait, itemFromCommandResult, normalizeDetail, normalizeItem } from './board'
import { bucketItems, columnOf, filterItems } from './board-view'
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
  assert.equal(detail.events[2].text, 'planned → in_progress')

  const parsedItem = itemFromCommandResult({
    item: { uid: 'u-9', number: 9, title: 'X', status: 'planned', owner: { name: 'Bolt' }, chat: { id: 'c9' }, version: 1 }
  })
  assert.ok(parsedItem)
  assert.equal(parsedItem.number, 9)
  assert.equal(parsedItem.chatId, 'c9')
  assert.equal(parsedItem.version, 1)
  assert.equal(itemFromCommandResult(null), null)
})

import { assert, test } from 'orca/testing'
import { extractQuestion, extractWait, normalizeItem } from './board'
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

import { afterEach, assert, hostError, mockHost, mount, test, type TestPanel } from 'orca/testing'
import { demoSnapshot } from './mock'
import * as panel from './panel'
import type { BoardSnapshot } from './protocol'

let view: TestPanel | undefined

afterEach(async () => {
  await view?.unmount()
  view = undefined
})

function assertClean(current: TestPanel): void {
  assert.deepEqual(current.errors, [])
  assert.deepEqual(current.warnings, [])
  assert.deepEqual(current.refusals, [])
}

test('renders columns, counts, cards, waiting text and question text', async () => {
  const host = mockHost({ requests: { 'items.snapshot': () => demoSnapshot() } })
  view = await mount(panel, { host })
  await view.settled()

  assert.ok(view.find({ text: '工单看板' }))
  assert.ok(view.find({ text: 'Needs you 1' }))
  assert.ok(view.find({ text: 'In progress 2' }))
  assert.ok(view.find({ text: 'Waiting 2' }))
  assert.ok(view.find({ text: 'Planned 2' }))
  assert.ok(view.find({ text: 'Closed 2' }))
  assert.ok(view.find({ text: '共 9 条' }))
  assert.ok(view.find({ text: /更新于 \d{2}:\d{2}/ }))

  // Card fields: number, title, bot and relative time.
  assert.ok(view.find({ text: '#12' }))
  assert.ok(view.find({ text: '确认 Q3 供应商报价单' }))
  assert.ok(view.find({ text: /等待：已发邮件问渠道库存/ }))
  assert.ok(view.find({ text: /需要你：运费条款按 A 版还是 B 版走/ }))
  assert.ok(view.findAll({ text: 'Ada' }).length >= 1)

  // Closed items are hidden until the fifth column is toggled on.
  assert.equal(view.find({ text: '归档上月会议记录' }), null)
  assertClean(view)
})

test('toggles the closed column (Done / Canceled)', async () => {
  const host = mockHost({ requests: { 'items.snapshot': () => demoSnapshot() } })
  view = await mount(panel, { host })
  await view.settled()

  await view.toggle({ label: '显示已关闭列' })
  assert.ok(view.find({ text: '归档上月会议记录' }))
  assert.ok(view.find({ text: '旧版首页改版' }))
  assert.ok(view.find({ text: 'Done' }))
  assert.ok(view.find({ text: 'Canceled' }))
  assertClean(view)
})

test('filters by bot, searches full text and resets cleanly', async () => {
  const host = mockHost({ requests: { 'items.snapshot': () => demoSnapshot() } })
  view = await mount(panel, { host })
  await view.settled()

  await view.select({ label: '筛选 bot' }, 'Bolt')
  assert.ok(view.find({ text: '更新定价对比表' }))
  assert.equal(view.find({ text: '整理季度研究纪要' }), null)
  assert.ok(view.find({ text: 'In progress 1' }))
  assert.ok(view.find({ text: '共 2 条' }))
  assert.ok(view.find({ text: /已筛选/ }))
  assert.ok(view.find({ text: /全部 9 条/ }))

  await view.select({ label: '筛选 bot' }, 'all')
  await view.type({ label: '搜索工单' }, '等待渠道')
  assert.ok(view.find({ text: '等待渠道回复库存' }))
  assert.equal(view.find({ text: '更新定价对比表' }), null)
  assert.ok(view.find({ text: '共 1 条' }))

  // Number search works with or without '#'.
  await view.type({ label: '搜索工单' }, '#7', { replace: true })
  assert.ok(view.find({ text: '等待渠道回复库存' }))

  // A query with no matches shows an explicit empty state, not a blank panel.
  await view.type({ label: '搜索工单' }, '绝对不存在的关键词', { replace: true })
  assert.equal(view.find({ type: 'EmptyState' })?.props.title, '没有匹配的工单')
  assertClean(view)
})

test('manual refresh asks the worker to bypass its cache', async () => {
  const inputs: unknown[] = []
  const host = mockHost({
    requests: {
      'items.snapshot': (input) => {
        inputs.push(input)
        return demoSnapshot()
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  assert.deepEqual(inputs, [{ force: false }])

  await view.press({ text: '刷新' })
  assert.deepEqual(inputs, [{ force: false }, { force: true }])
  assertClean(view)
})

test('shows an explicit error and recovers on retry', async () => {
  let attempts = 0
  const host = mockHost({
    requests: {
      'items.snapshot': () => {
        attempts += 1
        if (attempts === 1) throw hostError('unavailable', '找不到 orca 命令（测试）')
        return demoSnapshot()
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()

  assert.equal(view.find({ type: 'Callout' })?.props.title, '加载失败')
  assert.ok(view.find({ text: /找不到 orca 命令/ }))
  assert.equal(view.find({ text: '确认 Q3 供应商报价单' }), null)

  await view.press({ text: '重试' })
  assert.ok(view.find({ text: '确认 Q3 供应商报价单' }))
  assert.equal(view.find({ type: 'Callout' }), null)
  assertClean(view)
})

test('shows partial failures, warnings and the empty state', async () => {
  const snapshot: BoardSnapshot = {
    ...demoSnapshot(),
    partialErrors: [{ bot: 'Cinder', message: 'No bot named Cinder' }],
    warnings: ['工单总数超过 1000，只保留最近更新的 1000 条']
  }
  const host = mockHost({ requests: { 'items.snapshot': () => snapshot } })
  view = await mount(panel, { host })
  await view.settled()

  const titles = view.findAll({ type: 'Callout' }).map((callout) => callout.props.title)
  assert.ok(titles.includes('部分 bot 读取失败（1）'))
  assert.ok(titles.includes('数据不完整'))
  assert.ok(view.find({ text: /Cinder：No bot named Cinder/ }))
  assert.ok(view.find({ text: /只保留最近更新的 1000 条/ }))

  await view.unmount()
  const empty = mockHost({
    requests: {
      'items.snapshot': () => ({
        items: [],
        bots: [],
        fetchedAt: Date.now(),
        durationMs: 1,
        pages: 1,
        partialErrors: [],
        warnings: []
      })
    }
  })
  view = await mount(panel, { host: empty })
  await view.settled()
  assert.equal(view.find({ type: 'EmptyState' })?.props.title, '还没有工单')
  assertClean(view)
})

test('restores the persisted closed-column preference', async () => {
  const host = mockHost({ requests: { 'items.snapshot': () => demoSnapshot() } })
  view = await mount(panel, { host, persisted: { plugin: { showClosed: true } } })
  await view.settled()
  assert.ok(view.find({ text: '归档上月会议记录' }))
  assertClean(view)
})

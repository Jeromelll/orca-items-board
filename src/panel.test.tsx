import { afterEach, assert, hostError, mockHost, mount, test, type TestPanel } from 'orca/testing'
import { demoDetail, demoSnapshot } from './mock'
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
  assert.ok(view.find({ text: /^#12 / }))
  assert.ok(view.find({ text: /确认 Q3 供应商报价单/ }))
  assert.ok(view.find({ text: /等待：已发邮件问渠道库存/ }))
  assert.ok(view.find({ text: /需要你：运费条款按 A 版还是 B 版走/ }))
  assert.ok(view.findAll({ text: /Ada/ }).length >= 1)

  // Closed items are hidden until the fifth column is toggled on.
  assert.equal(view.find({ text: /归档上月会议记录/ }), null)
  assertClean(view)
})

test('toggles the closed column (Done / Canceled)', async () => {
  const host = mockHost({ requests: { 'items.snapshot': () => demoSnapshot() } })
  view = await mount(panel, { host })
  await view.settled()

  await view.toggle({ label: '显示已关闭列' })
  assert.ok(view.find({ text: /归档上月会议记录/ }))
  assert.ok(view.find({ text: /旧版首页改版/ }))
  assert.ok(view.find({ text: /Done/ }))
  assert.ok(view.find({ text: /Canceled/ }))
  assertClean(view)
})

test('filters by bot, searches full text and resets cleanly', async () => {
  const host = mockHost({ requests: { 'items.snapshot': () => demoSnapshot() } })
  view = await mount(panel, { host })
  await view.settled()

  await view.select({ label: '筛选 bot' }, 'Bolt')
  assert.ok(view.find({ text: /更新定价对比表/ }))
  assert.equal(view.find({ text: /整理季度研究纪要/ }), null)
  assert.ok(view.find({ text: 'In progress 1' }))
  assert.ok(view.find({ text: '共 2 条' }))
  assert.ok(view.find({ text: /已筛选/ }))
  assert.ok(view.find({ text: /全部 9 条/ }))

  await view.select({ label: '筛选 bot' }, 'all')
  await view.type({ label: '搜索工单' }, '等待渠道')
  assert.ok(view.find({ text: /等待渠道回复库存/ }))
  assert.equal(view.find({ text: /更新定价对比表/ }), null)
  assert.ok(view.find({ text: '共 1 条' }))

  // Number search works with or without '#'.
  await view.type({ label: '搜索工单' }, '#7', { replace: true })
  assert.ok(view.find({ text: /等待渠道回复库存/ }))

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
  assert.deepEqual(inputs, [{ force: false, acceptStale: true }])

  await view.press({ text: '刷新' })
  assert.deepEqual(inputs, [
    { force: false, acceptStale: true },
    { force: true, acceptStale: false }
  ])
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
  assert.equal(view.find({ text: /确认 Q3 供应商报价单/ }), null)

  await view.press({ text: '重试' })
  assert.ok(view.find({ text: /确认 Q3 供应商报价单/ }))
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
  assert.ok(view.find({ text: /归档上月会议记录/ }))
  assertClean(view)
})


test('opens item detail with full fields, question options, links and activity, and goes back', async () => {
  const host = mockHost({
    requests: {
      'items.snapshot': () => demoSnapshot(),
      'items.detail': (input: { number: number }) => demoDetail(input.number)
    }
  })
  view = await mount(panel, { host })
  await view.settled()

  await view.press({ label: /^#12 确认 Q3 供应商报价单$/ })
  await view.settled()

  assert.ok(view.find({ text: '工单 #12' }))
  assert.ok(view.find({ text: '报价单里有两版运费条款，需要圈定一版再回复供应商。' }))
  assert.ok(view.find({ text: '选定运费条款并回信供应商' }))
  assert.ok(view.find({ text: /运费条款按 A 版还是 B 版走/ }))
  assert.ok(view.find({ text: /A 版：单价低、账期短/ }))
  assert.ok(view.find({ text: /B 版：单价高 2%、月结/ }))
  assert.ok(view.find({ text: /url · 确认 Q3 供应商报价单 参考资料/ }))
  assert.ok(view.find({ text: /已经核对完两版运费条款/ }))
  assert.ok(view.find({ label: '添加评论' }))
  assert.ok(view.find({ label: '目标状态' }))
  assert.ok(view.find({ text: /转派给另一个 bot 会唤醒它/ }))

  await view.press({ text: '返回看板' })
  assert.ok(view.find({ text: /共 9 条/ }))
  assertClean(view)
})

test('posts a comment, refreshes snapshot and detail, and clears the draft', async () => {
  const snapshotInputs: unknown[] = []
  let detailCalls = 0
  const commentInputs: unknown[] = []
  const base = demoSnapshot()
  const host = mockHost({
    requests: {
      'items.snapshot': (input) => {
        snapshotInputs.push(input)
        return base
      },
      'items.detail': (input: { number: number }) => {
        detailCalls += 1
        return demoDetail(input.number)
      },
      'items.comment': (input) => {
        commentInputs.push(input)
        return { ok: true, message: '已评论 #12' }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await view.press({ label: /^#12 / })
  await view.settled()

  await view.type({ label: '添加评论' }, '我看 B 版，月结更稳。')
  await view.press({ text: '发表评论' })
  await view.settled()

  assert.deepEqual(commentInputs, [
    {
      number: 12,
      chatId: base.items[0].chatId,
      text: '我看 B 版，月结更稳。'
    }
  ])
  assert.equal(view.valueOf({ label: '添加评论' }), '')
  assert.ok(view.find({ text: '已评论 #12' }))
  assert.deepEqual(snapshotInputs, [
    { force: false, acceptStale: true },
    { force: true, acceptStale: false }
  ])
  assert.equal(detailCalls, 2)
  assertClean(view)
})

test('changes status with validation, expected version and conflict refresh', async () => {
  const statusInputs: unknown[] = []
  let detailCalls = 0
  let snapshotCalls = 0
  let failNext = false
  const base = demoSnapshot()
  const host = mockHost({
    requests: {
      'items.snapshot': () => {
        snapshotCalls += 1
        return base
      },
      'items.detail': (input: { number: number }) => {
        detailCalls += 1
        return demoDetail(input.number)
      },
      'items.setStatus': (input) => {
        statusInputs.push(input)
        if (failNext) throw hostError('item_changed', '工单已被其他人修改，请刷新后重试')
        return { ok: true, message: '已把 #12 改为 waiting' }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await view.press({ label: /^#12 / })
  await view.settled()

  await view.select({ label: '目标状态' }, 'waiting')
  await view.type({ label: /等待说明/ }, '等渠道周五前回信')
  await view.press({ text: '更新状态' })
  await view.settled()

  assert.deepEqual(statusInputs[0], {
    number: 12,
    chatId: base.items[0].chatId,
    status: 'waiting',
    expectedVersion: base.items[0].version,
    note: '等渠道周五前回信'
  })
  assert.ok(view.find({ text: '已把 #12 改为 waiting' }))
  assert.equal(detailCalls, 2)

  failNext = true
  await view.type({ label: /等待说明/ }, '再等一天', { replace: true })
  const beforeDetail = detailCalls
  const beforeSnapshot = snapshotCalls
  await view.press({ text: '更新状态' })
  await view.settled()
  assert.ok(view.find({ text: /item_changed: 工单已被其他人修改/ }))
  assert.ok(detailCalls > beforeDetail)
  assert.ok(snapshotCalls > beforeSnapshot)
  assertClean(view)
})

test('edits fields and reassigns with expected version; closed items stay comment-only', async () => {
  const updateInputs: unknown[] = []
  const reassignInputs: unknown[] = []
  const base = demoSnapshot()
  const host = mockHost({
    requests: {
      'items.snapshot': () => base,
      'items.detail': (input: { number: number }) => demoDetail(input.number),
      'items.update': (input) => {
        updateInputs.push(input)
        return { ok: true, message: '已保存 #12 的修改' }
      },
      'items.reassign': (input) => {
        reassignInputs.push(input)
        return { ok: true, message: '已把 #12 转派给主人' }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await view.press({ label: /^#12 / })
  await view.settled()

  await view.type({ label: '标题' }, '新标题', { replace: true })
  await view.type({ label: '完成标准' }, '新完成标准', { replace: true })
  await view.press({ text: '保存修改' })
  await view.settled()
  assert.deepEqual(updateInputs[0], {
    number: 12,
    chatId: base.items[0].chatId,
    expectedVersion: base.items[0].version,
    title: '新标题',
    description: base.items[0].description,
    doneMeans: '新完成标准'
  })

  await view.select({ label: '转派给' }, 'owner')
  await view.press({ text: '转派工单' })
  await view.settled()
  assert.deepEqual(reassignInputs[0], {
    number: 12,
    chatId: base.items[0].chatId,
    expectedVersion: base.items[0].version,
    to: 'owner'
  })

  await view.press({ text: '返回看板' })
  await view.toggle({ label: '显示已关闭列' })
  await view.press({ label: /^#3 归档上月会议记录$/ })
  await view.settled()
  assert.ok(view.find({ text: /已关闭工单只能评论/ }))
  assert.equal(view.find({ label: '目标状态' }), null)
  assert.ok(view.find({ label: '添加评论' }))
  assertClean(view)
})

test('creates a new item for the selected bot and refreshes', async () => {
  const addInputs: unknown[] = []
  const snapshotInputs: unknown[] = []
  const host = mockHost({
    requests: {
      'items.snapshot': (input) => {
        snapshotInputs.push(input)
        return demoSnapshot()
      },
      'items.add': (input) => {
        addInputs.push(input)
        return { ok: true, message: '已在 Ada 新建工单 #26', itemNumber: 26 }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()

  await view.press({ text: '新建工单' })
  await view.type({ label: '新建标题' }, '整理周报')
  await view.type({ label: '新建描述' }, '把本周进展汇总')
  await view.type({ label: '新建完成标准' }, '周报发出')
  await view.press({ text: '创建工单' })
  await view.settled()

  assert.deepEqual(addInputs, [
    {
      botName: 'Ada',
      title: '整理周报',
      description: '把本周进展汇总',
      doneMeans: '周报发出',
      status: 'planned'
    }
  ])
  assert.ok(view.find({ text: /已在 Ada 新建工单 #26/ }))
  assert.deepEqual(snapshotInputs, [
    { force: false, acceptStale: true },
    { force: true, acceptStale: false }
  ])
  assert.equal(view.find({ label: '新建标题' }), null)
  assertClean(view)
})

test('shows a stale cached snapshot, then swaps in fresh data', async () => {
  const inputs: unknown[] = []
  const cached = demoSnapshot(Date.now(), { stale: true })
  const base = demoSnapshot()
  const fresh: BoardSnapshot = {
    ...base,
    items: base.items.map((item, index) =>
      index === 0 ? { ...item, title: '刷新后的报价单标题' } : item
    )
  }
  const host = mockHost({
    requests: {
      'items.snapshot': (input) => {
        inputs.push(input)
        return (input as { acceptStale?: boolean })?.acceptStale === false ? fresh : cached
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()

  assert.deepEqual(inputs, [
    { force: false, acceptStale: true },
    { force: false, acceptStale: false }
  ])
  assert.ok(view.find({ text: /刷新后的报价单标题/ }))
  assert.equal(view.find({ text: /确认 Q3 供应商报价单/ }), null)
  assert.equal(view.find({ type: 'Callout' }), null)
  assertClean(view)
})

test('keeps the cached snapshot with a warning when the background refresh fails and recovers on retry', async () => {
  const inputs: unknown[] = []
  let calls = 0
  const host = mockHost({
    requests: {
      'items.snapshot': (input) => {
        inputs.push(input)
        calls += 1
        if (calls === 1) return demoSnapshot(Date.now(), { stale: true })
        if (calls === 2) throw hostError('unavailable', '刷新超时（测试）')
        return demoSnapshot()
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()

  assert.deepEqual(inputs, [
    { force: false, acceptStale: true },
    { force: false, acceptStale: false }
  ])
  // Cached data stays on screen; the failure is an inline warning, not a blank error state.
  assert.ok(view.find({ text: /确认 Q3 供应商报价单/ }))
  assert.ok(view.find({ text: /共 9 条/ }))
  assert.equal(view.find({ type: 'Callout' })?.props.title, '刷新失败，下面是上次的数据')
  assert.ok(view.find({ text: /刷新超时（测试）/ }))
  assert.equal(view.find({ text: '加载失败' }), null)

  await view.press({ text: '重试' })
  await view.settled()
  assert.deepEqual(inputs[2], { force: true, acceptStale: false })
  assert.ok(view.find({ text: /确认 Q3 供应商报价单/ }))
  assert.equal(view.find({ type: 'Callout' }), null)
  assertClean(view)
})

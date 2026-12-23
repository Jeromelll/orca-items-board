import { afterEach, assert, hostError, mockHost, mount, test, type TestPanel } from 'orca/testing'
import { demoDetail, demoLongDetail, demoLongSnapshot, demoSnapshot, LONG_TOKEN, LONG_URL } from './mock'
import * as panel from './panel'
import type { BoardItemDetail, BoardSnapshot } from './protocol'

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

async function openRow(current: TestPanel, pattern: RegExp): Promise<void> {
  const row = current.find({ type: 'ListItem', text: pattern })
  assert.ok(row, `expected a row matching ${pattern}`)
  await current.press(row)
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve: (value: T) => void = () => {}
  let reject: (error: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('renders Chinese columns, counts, cards, waiting text and question text', async () => {
  const host = mockHost({ requests: { 'items.snapshot': () => demoSnapshot() } })
  view = await mount(panel, { host })
  await view.settled()

  assert.ok(view.find({ text: '工单看板' }))
  assert.ok(view.find({ text: '需要你 1' }))
  assert.ok(view.find({ text: '进行中 2' }))
  assert.ok(view.find({ text: '等待中 2' }))
  assert.ok(view.find({ text: '已计划 2' }))
  assert.ok(view.find({ text: '共 9 条' }))
  assert.ok(view.find({ text: /刚刚更新 · 自动更新/ }))
  assert.ok(view.findAll({ type: 'List' }).length >= 4)
  assert.ok(view.find({ type: 'RelativeTime' }))

  // Rows: number + title, bot · relative time and status snippets, no per-item card boxes.
  assert.ok(view.find({ text: /^#12 确认 Q3 供应商报价单$/ }))
  assert.ok(view.find({ text: /等待：已发邮件问渠道库存/ }))
  assert.ok(view.find({ text: /需要你：运费条款按 A 版还是 B 版走/ }))
  assert.ok(view.findAll({ text: /Ada/ }).length >= 1)
  assert.equal(view.findAll({ type: 'Box' }).some((box) => box.props.width === 256), false)

  // Closed items are hidden by default behind the 显示已关闭列 toggle.
  assert.equal(view.find({ text: '已关闭 2' }), null)
  assert.equal(view.find({ text: /归档上月会议记录/ }), null)
  assertClean(view)
})

test('collapses and expands grouped sections from their header', async () => {
  const host = mockHost({ requests: { 'items.snapshot': () => demoSnapshot() } })
  view = await mount(panel, { host })
  await view.settled()

  await view.press({ type: 'ListItem', text: /需要你 1/ })
  assert.equal(view.find({ text: /确认 Q3 供应商报价单/ }), null)
  assert.ok(view.find({ text: '需要你 1' }))
  assert.ok(view.find({ text: /整理季度研究纪要/ }))

  await view.press({ type: 'ListItem', text: /需要你 1/ })
  assert.ok(view.find({ text: /确认 Q3 供应商报价单/ }))
  assertClean(view)
})

test('toggles the closed column with Chinese done/canceled badges', async () => {
  const host = mockHost({ requests: { 'items.snapshot': () => demoSnapshot() } })
  view = await mount(panel, { host })
  await view.settled()

  await view.toggle({ label: '显示已关闭列' })
  assert.ok(view.find({ text: /归档上月会议记录/ }))
  assert.ok(view.find({ text: /旧版首页改版/ }))
  assert.ok(view.find({ text: /已完成/ }))
  assert.ok(view.find({ text: /已取消/ }))
  assert.ok(view.find({ text: '已关闭 2' }))
  assertClean(view)
})

test('filters by bot, searches full text and resets cleanly', async () => {
  const host = mockHost({ requests: { 'items.snapshot': () => demoSnapshot() } })
  view = await mount(panel, { host })
  await view.settled()

  await view.select({ label: '筛选 bot' }, 'Bolt')
  assert.ok(view.find({ text: /更新定价对比表/ }))
  assert.equal(view.find({ text: /整理季度研究纪要/ }), null)
  assert.ok(view.find({ text: '进行中 1' }))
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

test('opens the native-like detail view with markdown body, needs-you buttons, links and feed', async () => {
  const host = mockHost({
    requests: {
      'items.snapshot': () => demoSnapshot(),
      'items.detail': (input: { number: number }) => demoDetail(input.number)
    },
    results: { 'shell.openExternal': () => ({ opened: true }) }
  })
  view = await mount(panel, { host })
  await view.settled()

  await openRow(view, /确认 Q3 供应商报价单/)
  await view.settled()

  // Header: native subtitle, title with edit pencil, status badge, chat and position.
  assert.ok(view.find({ text: '事项 #12 · 供应商报价核对' }))
  assert.ok(view.find({ text: '确认 Q3 供应商报价单' }))
  assert.ok(view.find({ text: '需要你' }))
  assert.ok(view.find({ text: '第 1 项，共 7 项' }))
  assert.equal(view.find({ text: '上一个事项' })?.disabled, true)
  assert.equal(view.find({ text: '下一个事项' })?.disabled, false)
  assert.ok(view.find({ label: '编辑标题' }))
  assert.ok(view.find({ label: '刷新详情' }))

  // Body Markdown sections and the 需要你 card with real option buttons.
  const markdowns = view.findAll({ type: 'Markdown' }).map((entry) => entry.props.content)
  assert.ok(markdowns.some((content) => String(content).includes('报价单里有两版运费条款，需要圈定一版再回复供应商。')))
  assert.ok(markdowns.some((content) => String(content).includes('选定运费条款并回信供应商')))
  assert.ok(markdowns.some((content) => String(content).includes('A 版单价低但账期短')))
  assert.ok(view.find({ text: /A 版：单价低、账期短/ }))
  assert.ok(view.find({ text: /B 版：单价高 2%、月结/ }))
  assert.ok(view.find({ text: '推荐' }))
  assert.ok(view.find({ text: /每票便宜 3%/ }))
  assert.ok(view.find({ label: '其他…' }))
  assert.ok(view.find({ text: '发送回答' }))
  assert.equal(view.find({ label: '添加评论' })?.props.placeholder, '回复或选择一个选项')
  assert.equal(view.find({ text: '评论' })?.disabled, true)

  // The ask comment is shown in the 需要你 card only, not duplicated in the feed: the
  // description and the longer ask context both start with the same sentence, but the
  // long context should appear once (in the card, not as a second comment card).
  const longContext = view.findAll({ text: /A 版单价低但账期短，B 版单价高 2% 但可月结/ })
  assert.equal(longContext.length, 1)

  // Links section opens http(s) links through shell.openExternal on press.
  assert.ok(view.find({ text: '链接' }))
  const linkLabel = '确认 Q3 供应商报价单 参考资料'
  assert.ok(view.find({ text: linkLabel }))
  await view.press({ text: linkLabel })
  await view.settled()
  assert.deepEqual(host.callsOf('shell.openExternal'), [
    { url: 'https://example.com/items/12' }
  ])

  // Feed: comments are Markdown cards, events are readable Chinese one-liners, oldest first.
  assert.ok(view.find({ text: '添加了此事项' }))
  assert.ok(view.find({ text: '关联了 dispatch:ctx_demo' }))
  assert.ok(view.find({ text: '将此事项移至 需要你' }))
  const commentCards = view.findAll({ type: 'Markdown' }).map((entry) => entry.props.content)
  assert.ok(commentCards.some((content) => String(content).includes('已经核对完两版运费条款')))
  assert.equal(view.find({ text: /编辑字段/ }), null)
  assert.equal(view.find({ text: '更新状态' }), null)

  await view.press({ text: '返回看板' })
  assert.ok(view.find({ text: /共 9 条/ }))
  assertClean(view)
})

test('posts a comment with the 评论 button, clears the draft on success and keeps it on error', async () => {
  const snapshotInputs: unknown[] = []
  let detailCalls = 0
  const commentInputs: unknown[] = []
  let failComment = false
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
        if (failComment) throw hostError('action_failed', '评论写入失败（测试）')
        return { ok: true, message: '已评论 #12' }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await openRow(view, /确认 Q3 供应商报价单/)
  await view.settled()

  await view.type({ label: '添加评论' }, '我看 B 版，月结更稳。')
  await view.press({ text: '评论' })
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

  // Error keeps the draft for retry and shows the message inline.
  failComment = true
  await view.type({ label: '添加评论' }, '保留草稿')
  await view.press({ text: '评论' })
  await view.settled()
  assert.ok(view.find({ text: /评论写入失败（测试）/ }))
  assert.equal(view.valueOf({ label: '添加评论' }), '保留草稿')
  assertClean(view)
})

test('waiting status opens the inline wait prompt and handles conflicts with a refresh', async () => {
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
        return { ok: true, message: '已把 #12 改为 等待中' }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await openRow(view, /确认 Q3 供应商报价单/)
  await view.settled()

  await view.select({ label: '更多' }, 'waiting')
  assert.ok(view.find({ text: '确认 Q3 供应商报价单 在等待什么？' }))
  assert.equal(view.find({ label: '等待说明' })?.props.placeholder, '在等待…')
  await view.type({ label: '等待说明' }, '等渠道周五前回信')
  await view.press({ text: '设为等待中' })
  await view.settled()

  assert.deepEqual(statusInputs[0], {
    number: 12,
    chatId: base.items[0].chatId,
    status: 'waiting',
    expectedVersion: base.items[0].version,
    note: '等渠道周五前回信'
  })
  assert.ok(view.find({ text: '已把 #12 改为 等待中' }))
  assert.equal(detailCalls, 2)

  // Conflict: show the CLI error inline and reload snapshot + detail.
  failNext = true
  await view.select({ label: '更多' }, 'waiting')
  await view.type({ label: '等待说明' }, '再等一天', { replace: true })
  const beforeDetail = detailCalls
  const beforeSnapshot = snapshotCalls
  await view.press({ text: '设为等待中' })
  await view.settled()
  assert.ok(view.find({ text: /item_changed: 工单已被其他人修改/ }))
  assert.equal(detailCalls, beforeDetail + 1)
  assert.equal(snapshotCalls, beforeSnapshot + 1)
  assert.ok(view.find({ label: '等待说明' }))
  assertClean(view)
})

test('one-click done, cancel with reason, inline needs-you form and status direct moves', async () => {
  const statusInputs: unknown[] = []
  const base = demoSnapshot()
  const host = mockHost({
    requests: {
      'items.snapshot': () => base,
      'items.detail': (input: { number: number }) => demoDetail(input.number),
      'items.setStatus': (input) => {
        statusInputs.push(input)
        return { ok: true, message: '已更新状态' }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await openRow(view, /确认 Q3 供应商报价单/)
  await view.settled()

  // 完成 applies directly with expectedVersion and no extra note.
  await view.press({ text: '完成' })
  await view.settled()
  assert.deepEqual(statusInputs[0], {
    number: 12,
    chatId: base.items[0].chatId,
    status: 'done',
    expectedVersion: base.items[0].version
  })

  // 取消事项 requires an inline reason.
  await view.press({ text: '取消事项' })
  assert.equal(view.find({ text: '确认取消' })?.disabled, true)
  await view.type({ label: '取消原因' }, '方向调整')
  await view.press({ text: '确认取消' })
  await view.settled()
  assert.deepEqual(statusInputs[1], {
    number: 12,
    chatId: base.items[0].chatId,
    status: 'canceled',
    expectedVersion: base.items[0].version,
    reason: '方向调整'
  })

  // 已计划 / 进行中 apply directly from 更多.
  await view.select({ label: '更多' }, 'planned')
  await view.settled()
  assert.deepEqual(statusInputs[2], {
    number: 12,
    chatId: base.items[0].chatId,
    status: 'planned',
    expectedVersion: base.items[0].version
  })
  await view.select({ label: '更多' }, 'in_progress')
  await view.settled()
  assert.deepEqual(statusInputs[3], {
    number: 12,
    chatId: base.items[0].chatId,
    status: 'in_progress',
    expectedVersion: base.items[0].version
  })

  // 需要你 opens an inline form with context, question and option validation.
  await view.select({ label: '更多' }, 'needs_you')
  assert.ok(view.find({ label: '背景说明' }))
  await view.type({ label: '背景说明' }, '背景说明文本')
  await view.type({ label: '问题' }, '没有问号')
  assert.ok(view.find({ text: '问题必须以 ? 结尾。' }))
  assert.equal(view.find({ text: '设为需要你' })?.disabled, true)
  await view.type({ label: '问题' }, '选 A 还是 B？', { replace: true })
  await view.type({ label: '选项' }, 'A 版 | 便宜\nB 版 | 月结')
  await view.press({ text: '设为需要你' })
  await view.settled()
  assert.deepEqual(statusInputs[4], {
    number: 12,
    chatId: base.items[0].chatId,
    status: 'needs_you',
    expectedVersion: base.items[0].version,
    comment: '背景说明文本',
    ask: '选 A 还是 B？',
    options: ['A 版 | 便宜', 'B 版 | 月结']
  })
  assertClean(view)
})

test('answers a single-select needs-you question with one click and moves it to 进行中', async () => {
  const statusInputs: unknown[] = []
  const base = demoSnapshot()
  let answered = false
  const host = mockHost({
    requests: {
      'items.snapshot': () => base,
      'items.detail': (input: { number: number }) => {
        const detail = demoDetail(input.number)
        if (answered && input.number === 12) {
          return {
            ...detail,
            item: { ...detail.item, status: 'in_progress', questionText: null, version: 4 },
            question: null
          }
        }
        return detail
      },
      'items.setStatus': (input) => {
        statusInputs.push(input)
        answered = true
        return { ok: true, message: '已把 #12 改为 进行中' }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await openRow(view, /确认 Q3 供应商报价单/)
  await view.settled()

  await view.press({ type: 'ListItem', text: /B 版：单价高 2%、月结/ })
  await view.settled()

  assert.deepEqual(statusInputs, [
    {
      number: 12,
      chatId: base.items[0].chatId,
      status: 'in_progress',
      expectedVersion: base.items[0].version,
      comment: '运费条款按 A 版还是 B 版走？：B 版：单价高 2%、月结'
    }
  ])
  assert.ok(view.find({ text: '已把 #12 改为 进行中' }))
  // After refresh the needs-you card is gone and the item reads 进行中.
  assert.equal(view.find({ text: '发送回答' }), null)
  assert.ok(view.find({ text: '进行中' }))
  assertClean(view)
})

test('answers a multi-question needs-you ask in one comment with selections and 其他…', async () => {
  const statusInputs: unknown[] = []
  const base = demoSnapshot()
  const customDetail = (): BoardItemDetail => {
    const detail = demoDetail(12)
    return {
      ...detail,
      question: {
        text: '请确认同步范围和优先级',
        context: '发送前需要确认两件事。',
        decisions: [
          {
            prompt: '要同步哪些人？',
            options: [
              { label: '财务', detail: null, recommended: false },
              { label: '采购', detail: null, recommended: false }
            ],
            multi: true
          },
          {
            prompt: '优先级？',
            options: [{ label: '高', detail: '本周处理', recommended: true }],
            multi: false
          }
        ]
      }
    }
  }
  const host = mockHost({
    requests: {
      'items.snapshot': () => base,
      'items.detail': () => customDetail(),
      'items.setStatus': (input) => {
        statusInputs.push(input)
        return { ok: true, message: '已提交回答' }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await openRow(view, /确认 Q3 供应商报价单/)
  await view.settled()

  assert.ok(view.find({ text: '可多选' }))
  await view.press({ type: 'ListItem', text: '财务' })
  await view.press({ type: 'ListItem', text: '采购' })
  await view.press({ type: 'ListItem', text: /^高/ })
  await view.type({ label: '其他…' }, '尽量本周')
  assert.equal(view.find({ text: '发送回答' })?.disabled, false)
  await view.press({ text: '发送回答' })
  await view.settled()

  assert.deepEqual(statusInputs, [
    {
      number: 12,
      chatId: base.items[0].chatId,
      status: 'in_progress',
      expectedVersion: base.items[0].version,
      comment: '要同步哪些人？：财务、采购\n优先级？：高\n补充：尽量本周'
    }
  ])
  assertClean(view)
})

test('edits title, description and doneMeans in place and sends only changed fields', async () => {
  const updateInputs: unknown[] = []
  const base = demoSnapshot()
  const host = mockHost({
    requests: {
      'items.snapshot': () => base,
      'items.detail': (input: { number: number }) => demoDetail(input.number),
      'items.update': (input) => {
        updateInputs.push(input)
        return { ok: true, message: '已保存修改' }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await openRow(view, /整理季度研究纪要/)
  await view.settled()

  assert.ok(view.find({ label: '编辑标题' }))
  assert.ok(view.find({ label: '编辑描述' }))
  assert.ok(view.find({ label: '编辑完成标准' }))
  await view.press({ label: '编辑标题' })
  await view.type({ label: '标题' }, '新标题', { replace: true })
  await view.press({ text: '保存' })
  await view.settled()
  assert.deepEqual(updateInputs[0], {
    number: 18,
    chatId: base.items[1].chatId,
    expectedVersion: base.items[1].version,
    title: '新标题'
  })

  await view.press({ label: '编辑描述' })
  await view.type({ label: '描述' }, '新的描述', { replace: true })
  await view.press({ text: '保存' })
  await view.settled()
  assert.deepEqual(updateInputs[1], {
    number: 18,
    chatId: base.items[1].chatId,
    expectedVersion: base.items[1].version,
    description: '新的描述'
  })

  await view.press({ label: '编辑完成标准' })
  await view.type({ label: '完成标准' }, '新的完成标准', { replace: true })
  await view.press({ text: '保存' })
  await view.settled()
  assert.deepEqual(updateInputs[2], {
    number: 18,
    chatId: base.items[1].chatId,
    expectedVersion: base.items[1].version,
    doneMeans: '新的完成标准'
  })

  // Empty fields show subtle placeholders.
  await view.press({ text: '返回看板' })
  await openRow(view, /评估新市场进入方案/)
  await view.settled()
  assert.ok(view.find({ text: '暂无描述' }))
  assertClean(view)
})

test('reassigns with a bot picker, optional note and wake-up warning', async () => {
  const reassignInputs: unknown[] = []
  const base = demoSnapshot()
  const host = mockHost({
    requests: {
      'items.snapshot': () => base,
      'items.detail': (input: { number: number }) => demoDetail(input.number),
      'items.reassign': (input) => {
        reassignInputs.push(input)
        return { ok: true, message: '已转派' }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await openRow(view, /整理季度研究纪要/)
  await view.settled()

  assert.ok(view.find({ text: '负责人：Ada' }))
  await view.press({ text: '转派' })
  assert.ok(view.find({ text: /转派给另一个 bot 会唤醒它/ }))
  await view.select({ label: '转派给' }, 'bot:Bolt')
  await view.type({ label: '转派备注' }, '交给 Bolt')
  await view.press({ text: '确认' })
  await view.settled()
  assert.deepEqual(reassignInputs[0], {
    number: 18,
    chatId: base.items[1].chatId,
    expectedVersion: base.items[1].version,
    to: 'bot:Bolt',
    note: '交给 Bolt'
  })

  await view.press({ text: '转派' })
  await view.select({ label: '转派给' }, 'owner')
  await view.press({ text: '确认' })
  await view.settled()
  assert.deepEqual(reassignInputs[1], {
    number: 18,
    chatId: base.items[1].chatId,
    expectedVersion: base.items[1].version,
    to: 'owner'
  })
  assertClean(view)
})

test('closed items hide edit actions, show a reopen action and keep comments', async () => {
  const statusInputs: unknown[] = []
  const base = demoSnapshot()
  const host = mockHost({
    requests: {
      'items.snapshot': () => base,
      'items.detail': (input: { number: number }) => demoDetail(input.number),
      'items.setStatus': (input) => {
        statusInputs.push(input)
        return { ok: true, message: '已重新打开 #3' }
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await view.toggle({ label: '显示已关闭列' })
  await openRow(view, /归档上月会议记录/)
  await view.settled()

  assert.ok(view.find({ text: '已完成' }))
  assert.ok(view.find({ text: '负责人：Cinder' }))
  assert.ok(view.find({ text: '重新打开' }))
  assert.ok(view.find({ label: '添加评论' }))
  assert.equal(view.find({ label: '编辑标题' }), null)
  assert.equal(view.find({ label: '编辑描述' }), null)
  assert.equal(view.find({ label: '编辑完成标准' }), null)
  assert.equal(view.find({ text: '完成' }), null)
  assert.equal(view.find({ text: '取消事项' }), null)
  assert.equal(view.find({ label: '更多' }), null)
  assert.equal(view.find({ text: '转派' }), null)
  assert.ok(view.find({ text: '第 8 项，共 9 项' }))

  await view.press({ text: '重新打开' })
  await view.settled()
  assert.deepEqual(statusInputs, [
    {
      number: 3,
      chatId: base.items[7].chatId,
      status: 'in_progress',
      expectedVersion: base.items[7].version
    }
  ])
  assertClean(view)
})

test('prev/next navigation follows the current filtered board list', async () => {
  const host = mockHost({
    requests: {
      'items.snapshot': () => demoSnapshot(),
      'items.detail': (input: { number: number }) => demoDetail(input.number)
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await view.select({ label: '筛选 bot' }, 'Ada')
  await openRow(view, /确认 Q3 供应商报价单/)
  await view.settled()

  assert.ok(view.find({ text: '第 1 项，共 4 项' }))
  assert.equal(view.find({ text: '上一个事项' })?.disabled, true)
  assert.equal(view.find({ text: '下一个事项' })?.disabled, false)

  await view.press({ text: '下一个事项' })
  await view.settled()
  assert.ok(view.find({ text: '事项 #18 · 季度纪要' }))
  assert.ok(view.find({ text: '第 2 项，共 4 项' }))

  await view.press({ text: '下一个事项' })
  await view.settled()
  assert.ok(view.find({ text: '事项 #25 · 新市场评估' }))
  assert.equal(view.find({ text: '第 3 项，共 4 项' }) !== null, true)

  await view.press({ text: '下一个事项' })
  await view.settled()
  assert.ok(view.find({ text: '事项 #7 · 渠道库存' }))
  assert.ok(view.find({ text: '第 4 项，共 4 项' }))
  assert.equal(view.find({ text: '下一个事项' })?.disabled, true)

  await view.press({ text: '上一个事项' })
  await view.settled()
  assert.ok(view.find({ text: '事项 #25 · 新市场评估' }))

  await view.press({ text: '返回看板' })
  assert.equal(view.valueOf({ label: '筛选 bot' }), 'Ada')
  assertClean(view)
})

test('shows waiting details and the last 20 feed entries with 显示更早的', async () => {
  const base = demoSnapshot()
  const now = base.fetchedAt + 15_000
  const waitingDetail = (): BoardItemDetail => {
    const detail = demoDetail(7)
    const events = Array.from({ length: 25 }, (_, index) => ({
      id: `ev-${index}`,
      kind: 'commented',
      actor: 'Bot',
      actorKind: 'bot',
      at: now - (25 - index) * 60_000,
      text: `第 ${index + 1} 条记录`
    }))
    return { ...detail, events }
  }
  const host = mockHost({
    requests: {
      'items.snapshot': () => base,
      'items.detail': () => waitingDetail()
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await openRow(view, /等待渠道回复库存/)
  await view.settled()

  assert.ok(view.find({ text: '等待中' }))
  assert.ok(view.find({ text: /已发邮件问渠道库存，等对方回信/ }))
  assert.equal(view.find({ label: '添加评论' })?.props.placeholder, '添加评论…')
  assert.ok(view.find({ text: '第 25 条记录' }))
  assert.ok(view.find({ text: '第 6 条记录' }))
  assert.equal(view.find({ text: '第 5 条记录' }), null)
  assert.ok(view.find({ text: '显示更早的' }))

  await view.press({ text: '显示更早的' })
  await view.settled()
  assert.ok(view.find({ text: '第 1 条记录' }))
  assert.equal(view.find({ text: '显示更早的' }), null)
  assertClean(view)
})

test('shows a pending state while a mutation is in flight', async () => {
  const gate = deferred<{ ok: true; message: string }>()
  const base = demoSnapshot()
  const host = mockHost({
    requests: {
      'items.snapshot': () => base,
      'items.detail': (input: { number: number }) => demoDetail(input.number),
      'items.comment': () => gate.promise
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await openRow(view, /整理季度研究纪要/)
  await view.settled()

  await view.type({ label: '添加评论' }, '提交中测试')
  const press = view.press({ text: '评论' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(view.find({ text: '提交中…' }))
  assert.equal(view.find({ text: '提交中…' })?.disabled, true)
  gate.resolve({ ok: true, message: '已评论 #18' })
  await press
  await view.settled()
  assert.ok(view.find({ text: '已评论 #18' }))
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
  await view.type({ label: '标题' }, '整理周报')
  await view.type({ label: '描述' }, '把本周进展汇总')
  await view.type({ label: '完成标准' }, '周报发出')
  await view.press({ text: '创建' })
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
  assert.equal(view.find({ label: '标题' }), null)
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

test('missing chatId disables writes and shows the refresh warning', async () => {
  const base = demoSnapshot()
  const detailInputs: unknown[] = []
  const host = mockHost({
    requests: {
      'items.snapshot': () => base,
      'items.detail': (input: { number: number }) => {
        detailInputs.push(input)
        const detail = demoDetail(input.number)
        return { ...detail, item: { ...detail.item, chatId: null } }
      },
      'items.comment': () => ({ ok: true, message: '不应调用' })
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await openRow(view, /整理季度研究纪要/)
  await view.settled()

  assert.ok(view.find({ text: /该工单缺少所属会话 chatId，无法写入/ }))
  assert.equal(view.find({ text: '完成' })?.disabled, true)
  assert.equal(view.find({ text: '取消事项' })?.disabled, true)
  assert.equal(view.find({ text: '转派' })?.disabled, true)
  await view.type({ label: '添加评论' }, '不能发出去')
  assert.equal(view.find({ text: '评论' })?.disabled, true)
  assert.ok(detailInputs.length >= 1)
  assertClean(view)
})

test('long titles, URLs, links and option labels stay inside full-width wrapping rows', async () => {
  const host = mockHost({
    requests: {
      'items.snapshot': () => demoLongSnapshot(),
      'items.detail': (input: { number: number }) =>
        input.number === 171 ? demoLongDetail() : demoDetail(input.number)
    },
    results: { 'shell.openExternal': () => ({ opened: true }) }
  })
  view = await mount(panel, { host, persisted: { plugin: { selectedItem: 171 } } })
  await view.settled()

  // Long option labels render as full-width list rows, never as nowrap buttons.
  const longOption = view.find({ type: 'ListItem', text: /轮询改每 30 分钟：07:30–24:00/ })
  assert.ok(longOption)
  assert.equal(longOption?.props.current, false)
  assert.ok(view.find({ type: 'ListItem', text: new RegExp(LONG_TOKEN.slice(0, 24)) }))
  assert.ok(view.find({ text: '推荐' }))
  assert.equal(
    view.findAll({ type: 'Button' }).some((button) => /轮询改每 30 分钟/.test(button.text)),
    false
  )

  // The long Notion URL is in Markdown context/description and wraps in the renderer.
  const markdowns = view.findAll({ type: 'Markdown' }).map((entry) => String(entry.props.content))
  assert.ok(markdowns.some((content) => content.includes(LONG_URL)))
  assert.ok(markdowns.some((content) => content.includes(LONG_TOKEN)))
  assert.ok(view.find({ text: /Notion 动态数据库/ }))
  assert.ok(view.find({ text: new RegExp(LONG_TOKEN) }))

  // Links with long unbroken labels still open through shell.openExternal.
  await view.press({ type: 'Link', text: /Notion 动态数据库/ })
  await view.settled()
  assert.deepEqual(host.callsOf('shell.openExternal'), [{ url: LONG_URL }])

  // Selecting the long option still answers the single-decision question.
  const base = demoLongSnapshot()
  assert.ok(view.find({ text: /FundaAI 的采集和推送要改到多及时/ }))
  assert.equal(view.find({ label: '其他…' })?.props.placeholder, '你的回答…')
  assert.ok(base.items[0].title.includes(LONG_TOKEN))
  assertClean(view)
})

test('polls every 2-3 seconds while visible, skips while hidden and wakes on visibility', async () => {
  let calls = 0
  let title = '轮询刷新前标题'
  const host = mockHost({
    requests: {
      'items.snapshot': () => {
        calls += 1
        const snap = demoSnapshot()
        snap.fetchedAt = Date.now()
        snap.items = snap.items.map((item, index) =>
          index === 0 ? { ...item, title } : item
        )
        return snap
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()

  assert.ok(panel.AUTO_REFRESH_MS >= 2_000 && panel.AUTO_REFRESH_MS <= 3_000)
  assert.equal(calls, 1)

  await view.type({ label: '搜索工单' }, '刷新')
  assert.ok(view.find({ text: /轮询刷新前标题/ }))

  title = '轮询刷新后的标题'
  await new Promise((resolve) => setTimeout(resolve, panel.AUTO_REFRESH_MS + 300))
  await view.settled()
  assert.ok(calls >= 2)
  assert.ok(view.find({ text: /轮询刷新后的标题/ }))
  assert.equal(view.valueOf({ label: '搜索工单' }), '刷新')

  // Hidden panels stop polling; becoming visible again refreshes without waiting for the timer.
  await view.setVisible(false)
  const beforeHidden = calls
  await new Promise((resolve) => setTimeout(resolve, panel.AUTO_REFRESH_MS + 300))
  await view.settled()
  assert.equal(calls, beforeHidden)

  title = '重新可见后的刷新标题'
  await view.setVisible(true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  await view.settled()
  assert.equal(calls, beforeHidden + 1)
  assert.ok(view.find({ text: /重新可见后的刷新标题/ }))
  assert.equal(view.valueOf({ label: '搜索工单' }), '刷新')
  assertClean(view)
})

test('reloads an open detail after a snapshot change without clobbering drafts', async () => {
  let snapshotCalls = 0
  let detailCalls = 0
  let phase = 1
  const host = mockHost({
    requests: {
      'items.snapshot': () => {
        snapshotCalls += 1
        const snap = demoSnapshot()
        snap.fetchedAt = Date.now() + snapshotCalls * 1_000
        if (phase >= 2) {
          snap.items = snap.items.map((item) =>
            item.number === 12
              ? { ...item, status: 'in_progress', version: 4, updatedAt: Date.now() }
              : item
          )
        }
        return snap
      },
      'items.detail': (input: { number: number }) => {
        detailCalls += 1
        const detail = demoDetail(input.number)
        if (phase >= 2) {
          return {
            ...detail,
            item: { ...detail.item, status: 'in_progress', version: 4, updatedAt: Date.now() },
            question: null
          }
        }
        return detail
      }
    }
  })
  view = await mount(panel, { host })
  await view.settled()
  await openRow(view, /确认 Q3 供应商报价单/)
  await view.settled()
  assert.equal(detailCalls, 1)

  await view.type({ label: '添加评论' }, '草稿别丢')
  phase = 2
  await view.setVisible(false)
  await view.setVisible(true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  await view.settled()

  assert.ok(snapshotCalls >= 2)
  assert.equal(detailCalls, 2)
  assert.equal(view.valueOf({ label: '添加评论' }), '草稿别丢')
  assert.ok(view.find({ text: '事项 #12 · 供应商报价核对' }))
  assertClean(view)
})

test('keeps long board titles in wrapping list rows without column cards', async () => {
  const host = mockHost({ requests: { 'items.snapshot': () => demoLongSnapshot() } })
  view = await mount(panel, { host })
  await view.settled()

  assert.ok(view.find({ type: 'ListItem', text: new RegExp(LONG_TOKEN.slice(0, 24)) }))
  assert.equal(view.findAll({ type: 'Box' }).some((box) => box.props.width === 256), false)
  assertClean(view)
})

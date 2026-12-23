import { assert, test } from 'orca/testing'
import {
  clockTime,
  describeError,
  errorCode,
  escapeHtml,
  isHttpUrl,
  linkDescriptor,
  relativeTime,
  renderMarkdown,
  rowSnippet,
  snapshotSignature,
  updatedIndicator
} from './panel-format.ts'
import { demoLongDetail, demoLongSnapshot, demoSnapshot } from './mock.ts'

test('escapes HTML in text and attributes', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
  assert.equal(escapeHtml("a & 'b'"), 'a &amp; &#39;b&#39;')
  assert.equal(escapeHtml(null), '')
})

test('renders safe Markdown paragraphs, emphasis, code, lists, headings and quotes', () => {
  assert.equal(
    renderMarkdown('第一段 **加粗** 和 *斜体* 以及 `code`。\n第二行'),
    '<p class="md-p">第一段 <strong>加粗</strong> 和 <em>斜体</em> 以及 <code>code</code>。<br>第二行</p>'
  )
  assert.equal(renderMarkdown('## 小节'), '<h2 class="md-h md-h2">小节</h2>')
  assert.equal(
    renderMarkdown('- 一\n- 二'),
    '<ul class="md-list"><li>一</li><li>二</li></ul>'
  )
  assert.equal(
    renderMarkdown('1. 甲\n2. 乙'),
    '<ol class="md-list md-ol"><li>甲</li><li>乙</li></ol>'
  )
  assert.equal(
    renderMarkdown('> 引用 **重点**'),
    '<blockquote class="md-quote"><p class="md-p">引用 <strong>重点</strong></p></blockquote>'
  )
  assert.equal(
    renderMarkdown('```\nconst a = 1 < 2\n```'),
    '<pre class="md-pre"><code>const a = 1 &lt; 2</code></pre>'
  )
  assert.equal(renderMarkdown(''), '')
  assert.equal(renderMarkdown(null), '')
})

test('escapes raw HTML and refuses javascript links', () => {
  const rendered = renderMarkdown('<img src=x onerror=alert(1)> [点我](javascript:alert(1))')
  assert.equal(rendered.includes('<img'), false)
  assert.equal(rendered.includes('javascript:alert'), true)
  assert.equal(rendered.includes('href="javascript'), false)
  assert.ok(rendered.includes('&lt;img src=x onerror=alert(1)&gt;'))
})

test('renders http(s) and mailto links, bare URLs and wraps trailing punctuation', () => {
  const markdown = renderMarkdown('看 [文档](https://example.com/a?x=1&y=2) 和 https://example.com/b。')
  assert.ok(
    markdown.includes(
      '<a class="md-link" href="https://example.com/a?x=1&amp;y=2" data-external="true" rel="noreferrer">文档</a>'
    )
  )
  assert.ok(
    markdown.includes(
      '<a class="md-link" href="https://example.com/b" data-external="true" rel="noreferrer">https://example.com/b</a>。'
    )
  )
  assert.ok(renderMarkdown('[邮件](mailto:a@b.com)').includes('href="mailto:a@b.com"'))
  assert.equal(isHttpUrl('https://example.com'), true)
  assert.equal(isHttpUrl('mailto:a@b.com'), false)
  assert.equal(isHttpUrl('javascript:alert(1)'), false)
})

test('code spans protect markup characters', () => {
  assert.equal(
    renderMarkdown('用 `**不是粗体** <tag>` 展示'),
    '<p class="md-p">用 <code>**不是粗体** &lt;tag&gt;</code> 展示</p>'
  )
})

test('formats Chinese relative time and the live indicator', () => {
  const now = 1_700_000_000_000
  assert.equal(relativeTime(now - 10_000, now), '刚刚')
  assert.equal(relativeTime(now - 3 * 60_000, now), '3 分钟前')
  assert.equal(relativeTime(now - 8 * 60_000, now), '8 分钟前')
  assert.equal(relativeTime(now - 26 * 3_600_000, now), '1 天前')
  assert.equal(relativeTime(now - 3 * 86_400_000, now), '3 天前')
  assert.equal(relativeTime(now - 15 * 86_400_000, now), '2 周前')
  assert.equal(relativeTime(now - 70 * 86_400_000, now), '2 个月前')
  assert.equal(relativeTime(now - 800 * 86_400_000, now), '2 年前')
  assert.equal(relativeTime(now + 60_000, now), '刚刚')
  assert.equal(updatedIndicator(now - 15_000, now), '刚刚更新 · 每 2 秒自动更新')
  assert.match(updatedIndicator(now - 120_000, now), /^更新于 \d{2}:\d{2} · 每 2 秒自动更新$/)
  assert.match(clockTime(now), /^\d{2}:\d{2}$/)
})

test('builds one-line row snippets for waiting and needs-you items', () => {
  const items = demoSnapshot().items
  const waiting = items.find((item) => item.status === 'waiting')!
  const needsYou = items.find((item) => item.status === 'needs_you')!
  const inProgress = items.find((item) => item.status === 'in_progress')!
  assert.ok(rowSnippet(waiting)?.startsWith('等待：'))
  assert.ok(rowSnippet(needsYou)?.startsWith('需要你：'))
  assert.equal(rowSnippet(inProgress), null)
  assert.equal(
    rowSnippet({ ...waiting, waitText: null }),
    '等待：等待中（未填写等待说明）'
  )
})

test('describes links like Orca Items without unsafe hrefs', () => {
  assert.deepEqual(linkDescriptor({ kind: 'pr', ref: 'repo#12', title: '修复', state: null }), {
    label: 'PR #12 · 修复',
    href: null
  })
  assert.deepEqual(linkDescriptor({ kind: 'issue', ref: '#7', title: '', state: null }), {
    label: '议题 #7',
    href: null
  })
  assert.deepEqual(
    linkDescriptor({ kind: 'url', ref: 'https://example.com/x', title: '参考', state: 'open' }),
    { label: '参考', href: 'https://example.com/x' }
  )
  assert.deepEqual(linkDescriptor({ kind: 'url', ref: '', title: 'https://example.com/y', state: null }), {
    label: 'https://example.com/y',
    href: 'https://example.com/y'
  })
  assert.deepEqual(linkDescriptor({ kind: 'file', ref: '/tmp/a.pdf', title: null, state: null }), {
    label: '文件 · /tmp/a.pdf',
    href: null
  })
  assert.deepEqual(linkDescriptor({ kind: 'automation', ref: 'a1', title: '巡检', state: null }), {
    label: '自动化 · 巡检',
    href: null
  })
  assert.deepEqual(linkDescriptor({ kind: 'dispatch', ref: 'ctx_1', title: null, state: null }), {
    label: '任务 · ctx_1',
    href: null
  })
  assert.deepEqual(linkDescriptor({ kind: 'custom', ref: '', title: '', state: null }), {
    label: 'custom',
    href: null
  })
})

test('snapshot signature changes with data but not with stale/duration metadata', () => {
  const base = demoSnapshot()
  const same = { ...base, durationMs: base.durationMs + 999, stale: true }
  assert.equal(snapshotSignature(base), snapshotSignature(same))
  assert.equal(snapshotSignature(null), '')
  const changed = {
    ...base,
    items: base.items.map((item, index) => (index === 0 ? { ...item, title: '新标题' } : item))
  }
  assert.notEqual(snapshotSignature(base), snapshotSignature(changed))
  const long = demoLongSnapshot()
  assert.notEqual(snapshotSignature(long), snapshotSignature(base))
  assert.ok(demoLongDetail().question?.decisions.length)
})

test('describes errors with their code except generic action_failed', () => {
  assert.equal(describeError({ code: 'unavailable', message: '找不到 orca' }), 'unavailable: 找不到 orca')
  assert.equal(describeError({ code: 'action_failed', message: '写入失败' }), '写入失败')
  assert.equal(describeError(new Error('普通错误')), '普通错误')
  assert.equal(describeError('字符串错误'), '字符串错误')
  assert.equal(errorCode({ code: 'item_changed' }), 'item_changed')
  assert.equal(errorCode(new Error('x')), '')
})

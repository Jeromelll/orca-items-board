// HTML panel for the Orca Items board. Styled from Orca's theme variables (see panel.css).
// All data comes from the existing trusted-worker handlers through window.orca.plugin.request.
import {
  OPEN_COLUMNS,
  boardListItems,
  bucketItems,
  composeAnswerText,
  detailPosition,
  filterItems,
  isClosedStatus,
  parseOptionLines,
  statusLabel,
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

const AUTO_REFRESH_MS = 2_000
const MAX_CARDS_PER_COLUMN = 60
const REQUEST_TIMEOUT_MS = 30_000
const UI_KEY = 'orca-items-board:ui:v1'
const SNAPSHOT_KEY = 'orca-items-board:snapshot:v1'
const DETAIL_KEY = 'orca-items-board:detail:v1'

const OPEN_STATUS_OPTIONS = [
  { value: 'needs_you', label: '需要你' },
  { value: 'in_progress', label: '进行中' },
  { value: 'waiting', label: '等待中' },
  { value: 'planned', label: '已计划' }
]

const STATUS_CLASS = {
  needs_you: 'status-needs_you',
  in_progress: 'status-in_progress',
  waiting: 'status-waiting',
  planned: 'status-planned',
  done: 'status-done',
  canceled: 'status-canceled',
  cancelled: 'status-canceled'
}

const SECTION_STATUS_CLASS = {
  needs_you: 'status-needs_you',
  in_progress: 'status-in_progress',
  waiting: 'status-waiting',
  planned: 'status-planned',
  closed: 'status-planned'
}

const ICONS = {
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  refresh:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  edit:
    '<path d="M12 20h9"/><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z"/>',
  arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  external:
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  link:
    '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  alertTriangle:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  alertCircle:
    '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  fileText:
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  checkCircle: '<path d="M21.801 10A10 10 0 1 1 17 3.335"/><path d="m9 11 3 3L22 4"/>',
  transfer:
    '<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  bot:
    '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  loader: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>',
  user:
    '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  rotateCcw:
    '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  inbox:
    '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>'
}

function icon(name, size = 14, className = '') {
  const body = ICONS[name] || ICONS.info
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"${
    className ? ` class="${escapeHtml(className)}"` : ''
  }>${body}</svg>`
}

function busyIcon(name, busy) {
  return busy ? icon('loader', 14, 'spin') : icon(name, 14)
}

function statusClass(status) {
  return STATUS_CLASS[status] || 'status-planned'
}

function sectionStatusClass(key) {
  return SECTION_STATUS_CLASS[key] || 'status-planned'
}

function readUiState() {
  try {
    const raw = localStorage.getItem(UI_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed
  } catch {
    return {}
  }
}

function isSnapshotShape(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      Array.isArray(value.items) &&
      Array.isArray(value.bots) &&
      Array.isArray(value.partialErrors) &&
      Array.isArray(value.warnings) &&
      typeof value.fetchedAt === 'number' &&
      Number.isFinite(value.fetchedAt)
  )
}

function loadSnapshotCache() {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return isSnapshotShape(parsed) ? parsed : null
  } catch {
    return null
  }
}

function saveSnapshotCache(snapshot) {
  try {
    const clean = { ...snapshot }
    delete clean.stale
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(clean))
  } catch {
    // Storage full or unavailable: the worker's own cache still provides the quick first paint.
  }
}

function loadDetailCache(number) {
  try {
    const raw = localStorage.getItem(DETAIL_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (
      parsed &&
      parsed.number === number &&
      parsed.detail &&
      parsed.detail.item &&
      Array.isArray(parsed.detail.events)
    ) {
      return parsed.detail
    }
  } catch {
    // Ignore a corrupt cache entry.
  }
  return null
}

function saveDetailCache(detail) {
  try {
    if (!detail?.item) return
    localStorage.setItem(DETAIL_KEY, JSON.stringify({ number: detail.item.number, detail }))
  } catch {
    // Best-effort cache only.
  }
}

const savedUi = readUiState()

const state = {
  snapshot: null,
  loading: false,
  refreshing: false,
  lastError: null,
  query: typeof savedUi.query === 'string' ? savedUi.query : '',
  botFilter: typeof savedUi.botFilter === 'string' && savedUi.botFilter ? savedUi.botFilter : 'all',
  showClosed: savedUi.showClosed === true,
  collapsed:
    savedUi.collapsed && typeof savedUi.collapsed === 'object' && !Array.isArray(savedUi.collapsed)
      ? { ...savedUi.collapsed }
      : {},
  selectedItem:
    typeof savedUi.selectedItem === 'number' && Number.isInteger(savedUi.selectedItem)
      ? savedUi.selectedItem
      : null,
  detail: null,
  detailLoading: false,
  detailError: null,
  actionBusy: false,
  actionError: null,
  actionNotice: null,
  inlinePanel: null,
  editField: null,
  editDraft: '',
  cancelReason: '',
  waitingNote: '',
  needsContext: '',
  needsAsk: '',
  needsOptions: '',
  reassignTo: 'owner',
  reassignNote: '',
  commentDraft: '',
  answerChoices: {},
  answerOther: '',
  feedLimit: 20,
  openMenu: false,
  showNew: false,
  newBot: '',
  newTitle: '',
  newDescription: '',
  newDoneMeans: '',
  newStatus: 'planned'
}

let inFlight = null
let detailRequestSeq = 0
let lastSnapshotSignature = snapshotSignature(state.snapshot)
let lastViewKey = ''
let boardScrollTop = 0
let composing = false
let pendingRender = false

function saveUi() {
  try {
    localStorage.setItem(
      UI_KEY,
      JSON.stringify({
        query: state.query,
        botFilter: state.botFilter,
        showClosed: state.showClosed,
        collapsed: state.collapsed,
        selectedItem: state.selectedItem
      })
    )
  } catch {
    // UI preferences are best-effort.
  }
}

function request(name, input) {
  return window.orca.plugin.request(name, input, { timeoutMs: REQUEST_TIMEOUT_MS })
}

function boardContext() {
  const snap = state.snapshot
  const itemCountByBot = new Map()
  const botNames = new Set()
  if (snap) {
    for (const bot of snap.bots) botNames.add(bot.name)
    for (const item of snap.items) {
      botNames.add(item.botName)
      itemCountByBot.set(item.botName, (itemCountByBot.get(item.botName) || 0) + 1)
    }
  }
  if (state.botFilter !== 'all') botNames.add(state.botFilter)
  const activeBot =
    state.botFilter === 'all' || botNames.has(state.botFilter) ? state.botFilter : 'all'
  const orderedBotNames = [...botNames].sort(
    (a, b) =>
      (itemCountByBot.get(b) || 0) - (itemCountByBot.get(a) || 0) || a.localeCompare(b, 'zh-CN')
  )
  const botOptions = snap
    ? [
        {
          value: 'all',
          label: `全部 bot（${snap.bots.length} 个，${snap.items.length} 条）`
        },
        ...orderedBotNames.map((name) => ({
          value: name,
          label: `${name}（${itemCountByBot.get(name) || 0}）`
        }))
      ]
    : []
  const newBotOptions = orderedBotNames.map((name) => ({ value: name, label: name }))
  const effectiveNewBot =
    state.newBot && orderedBotNames.includes(state.newBot)
      ? state.newBot
      : activeBot !== 'all' && orderedBotNames.includes(activeBot)
        ? activeBot
        : orderedBotNames[0] || ''
  const filtered = snap ? filterItems(snap.items, activeBot, state.query) : []
  const visibleItems = state.showClosed
    ? filtered
    : filtered.filter((item) => !isClosedStatus(item.status))
  const buckets = bucketItems(visibleItems)
  const isFiltered = activeBot !== 'all' || state.query.trim() !== ''
  return {
    snap,
    activeBot,
    orderedBotNames,
    botOptions,
    newBotOptions,
    effectiveNewBot,
    filtered,
    visibleItems,
    buckets,
    isFiltered
  }
}

function currentItem() {
  return state.detail?.item ?? null
}

function liveText() {
  if (!state.snapshot) return state.loading ? '正在读取各 bot 的工单…' : ''
  let text = updatedIndicator(state.snapshot.fetchedAt)
  if (state.refreshing) text += ' · 正在刷新…'
  return text
}

function calloutHtml(tone, iconName, title, lines, actionHtml = '') {
  const body = lines
    .filter((line) => line !== null && line !== undefined && line !== '')
    .map((line) => `<div class="callout-line">${escapeHtml(line)}</div>`)
    .join('')
  return `<div class="callout ${tone}" role="${tone === 'danger' ? 'alert' : 'status'}">
    ${icon(iconName, 15, 'callout-icon')}
    <div class="callout-body">
      <div class="callout-title">${escapeHtml(title)}</div>
      ${body}
      ${actionHtml ? `<div class="callout-action">${actionHtml}</div>` : ''}
    </div>
  </div>`
}

function retryButtonHtml(action) {
  return `<button type="button" class="btn btn-outline btn-compact" data-action="${action}" ${
    state.loading ? 'disabled' : ''
  }>${icon('refresh', 14, state.loading ? 'spin' : '')}重试</button>`
}

function boardNoticesHtml() {
  const snap = state.snapshot
  const items = []
  if (state.actionNotice) {
    items.push(calloutHtml('success', 'checkCircle', '操作成功', [state.actionNotice]))
  }
  if (state.actionError) {
    items.push(calloutHtml('danger', 'alertCircle', '操作失败', [state.actionError]))
  }
  if (state.lastError && snap) {
    items.push(
      calloutHtml(
        'warning',
        'alertTriangle',
        '刷新失败，下面是上次的数据',
        [state.lastError],
        retryButtonHtml('retry-refresh')
      )
    )
  }
  if (state.lastError && !snap) {
    items.push(
      calloutHtml(
        'danger',
        'alertCircle',
        '加载失败',
        [state.lastError],
        retryButtonHtml('retry-refresh')
      )
    )
  }
  if (snap && snap.partialErrors.length > 0) {
    const lines = snap.partialErrors
      .slice(0, 6)
      .map((entry) => `${entry.bot}：${entry.message}`)
    if (snap.partialErrors.length > 6) {
      lines.push(`另有 ${snap.partialErrors.length - 6} 个 bot 失败`)
    }
    items.push(
      calloutHtml('warning', 'alertTriangle', `部分 bot 读取失败（${snap.partialErrors.length}）`, lines)
    )
  }
  if (snap && snap.warnings.length > 0) {
    items.push(calloutHtml('warning', 'info', '数据不完整', snap.warnings))
  }
  return items.length > 0 ? `<div class="notice-stack">${items.join('')}</div>` : ''
}

function detailNoticesHtml(item) {
  const items = []
  if (state.actionNotice) {
    items.push(calloutHtml('success', 'checkCircle', '操作成功', [state.actionNotice]))
  }
  if (state.actionError) {
    items.push(calloutHtml('danger', 'alertCircle', '操作失败', [state.actionError]))
  }
  if (state.detailError && state.detail) {
    items.push(
      calloutHtml('warning', 'alertTriangle', '详情刷新失败，下面是上次的数据', [state.detailError])
    )
  }
  if (item && !item.chatId) {
    items.push(
      calloutHtml('warning', 'alertTriangle', '无法写入', [
        '该工单缺少所属会话 chatId，无法写入；请刷新看板。'
      ])
    )
  }
  return items.length > 0 ? `<div class="notice-stack">${items.join('')}</div>` : ''
}

function boardSkeletonHtml() {
  return `<div class="loading-block" role="status" aria-label="正在读取各 bot 的工单…">
    <div class="skeleton skeleton-search"></div>
    <div class="loading-row">
      <div class="skeleton skeleton-title"></div>
      <div class="skeleton skeleton-meta"></div>
    </div>
    <div class="loading-row">
      <div class="skeleton skeleton-title" style="width: 74%"></div>
      <div class="skeleton skeleton-meta" style="width: 28%"></div>
    </div>
    <div class="loading-row">
      <div class="skeleton skeleton-title" style="width: 54%"></div>
      <div class="skeleton skeleton-meta" style="width: 38%"></div>
    </div>
    <div class="skeleton skeleton-section"></div>
    <div class="loading-row">
      <div class="skeleton skeleton-title" style="width: 68%"></div>
      <div class="skeleton skeleton-meta" style="width: 31%"></div>
    </div>
    <div class="loading-row">
      <div class="skeleton skeleton-title" style="width: 45%"></div>
      <div class="skeleton skeleton-meta" style="width: 24%"></div>
    </div>
    <div class="loading-inline">${icon('loader', 16, 'spinner')}<span>正在读取各 bot 的工单…</span></div>
  </div>`
}

function emptyStateHtml(iconName, title, description) {
  return `<div class="empty">
    <div class="empty-icon">${icon(iconName, 17)}</div>
    <div class="empty-title">${escapeHtml(title)}</div>
    <div class="empty-desc">${escapeHtml(description)}</div>
  </div>`
}

function rowHtml(item) {
  const snippet = rowSnippet(item)
  const selected = state.selectedItem === item.number
  return `<button type="button" class="row ${selected ? 'is-selected' : ''}" data-action="open-item" data-number="${
    item.number
  }"${selected ? ' aria-current="true"' : ''}>
    <span class="row-title"><span class="row-number">#${item.number}</span>${escapeHtml(item.title)}</span>
    <span class="row-meta">
      <span>${escapeHtml(item.botName)}</span>
      <span class="meta-sep">·</span>
      <span data-reltime="${item.updatedAt}">${escapeHtml(relativeTime(item.updatedAt))}</span>
      ${
        isClosedStatus(item.status)
          ? `<span class="meta-sep">·</span><span>${escapeHtml(statusLabel(item.status))}</span>`
          : ''
      }
    </span>
    ${
      snippet
        ? `<span class="row-snippet ${item.status === 'needs_you' ? 'is-needs' : ''}">${escapeHtml(
            snippet
          )}</span>`
        : ''
    }
  </button>`
}

function sectionHtml(bucket) {
  const { def, items } = bucket
  const collapsed = state.collapsed[def.key] === true
  const shown = items.slice(0, MAX_CARDS_PER_COLUMN)
  const hidden = items.length - shown.length
  return `<section class="section ${sectionStatusClass(def.key)} ${collapsed ? 'is-collapsed' : ''}">
    <button type="button" class="section-head" data-action="toggle-section" data-key="${escapeHtml(
      def.key
    )}" aria-expanded="${collapsed ? 'false' : 'true'}">
      ${icon('chevronDown', 12, 'chev')}
      <span class="status-dot"></span>
      <span class="section-label">${escapeHtml(def.title)}</span>
      <span class="section-count">${items.length}</span>
    </button>
    ${
      collapsed
        ? ''
        : `<div class="section-body">${shown.map(rowHtml).join('')}${
            hidden > 0
              ? `<div class="hidden-note">另有 ${hidden} 条未显示；用搜索或 bot 筛选缩小范围。</div>`
              : ''
          }</div>`
    }
  </section>`
}

function boardSectionsHtml(ctx) {
  const snap = ctx.snap
  if (!snap) return ''
  if (ctx.visibleItems.length === 0) {
    if (snap.items.length === 0) {
      return emptyStateHtml(
        'fileText',
        '还没有工单',
        '没有从任何 bot 读到工单。等 bot 创建 Item 后点「刷新」即可。'
      )
    }
    if (ctx.filtered.length === 0) {
      return emptyStateHtml('search', '没有匹配的工单', '换一个关键词，或把 bot 筛选切回「全部 bot」。')
    }
    return emptyStateHtml(
      'fileText',
      '没有匹配的工单',
      '已关闭的工单默认隐藏；打开「显示已关闭列」或换个筛选条件。'
    )
  }
  const sections = ctx.buckets.columns.filter((bucket) => {
    if (bucket.def.key === 'closed') return state.showClosed
    return OPEN_COLUMNS.some((def) => def.key === bucket.def.key)
  })
  return `<div class="board-sections">${sections.map(sectionHtml).join('')}</div>`
}

function toolbarHtml(ctx) {
  const botOptions = ctx.botOptions
    .map(
      (option) =>
        `<option value="${escapeHtml(option.value)}"${
          option.value === ctx.activeBot ? ' selected' : ''
        }>${escapeHtml(option.label)}</option>`
    )
    .join('')
  return `<div class="search-field">
      ${icon('search', 14, 'search-icon')}
      <input id="search-input" class="input" type="search" data-field="query" value="${escapeHtml(
        state.query
      )}" placeholder="搜索编号、标题、bot、等待内容…" aria-label="搜索工单" autocomplete="off" spellcheck="false" />
      <button type="button" class="search-clear" data-action="clear-search" aria-label="清空搜索" title="清空搜索" ${
        state.query ? '' : 'hidden'
      }>${icon('x', 13)}</button>
    </div>
    <div class="select-wrap">
      <select id="bot-select" class="select" data-field="botFilter" aria-label="筛选 bot">${botOptions}</select>
      ${icon('chevronDown', 14, 'select-chevron')}
    </div>
    <button type="button" class="toggle-chip" data-action="toggle-closed" role="switch" aria-checked="${
      state.showClosed ? 'true' : 'false'
    }" aria-label="显示已关闭列">
      <span class="switch-track"><span class="switch-knob"></span></span>
      <span>显示已关闭列</span>
    </button>`
}

function newItemFormHtml(ctx) {
  const busy = state.actionBusy
  const botOptions = ctx.newBotOptions
    .map(
      (option) =>
        `<option value="${escapeHtml(option.value)}"${
          option.value === ctx.effectiveNewBot ? ' selected' : ''
        }>${escapeHtml(option.label)}</option>`
    )
    .join('')
  const canSubmit = !busy && Boolean(ctx.effectiveNewBot) && Boolean(state.newTitle.trim())
  return `<div class="inline-card" role="region" aria-label="新建工单">
    <div class="inline-title">新建工单</div>
    <div class="field">
      <label class="field-label" for="new-bot">目标 bot</label>
      <div class="select-wrap">
        <select id="new-bot" class="select" data-field="newBot" ${
          busy || ctx.newBotOptions.length === 0 ? 'disabled' : ''
        }>${botOptions}</select>
        ${icon('chevronDown', 14, 'select-chevron')}
      </div>
    </div>
    <div class="field">
      <label class="field-label" for="new-title">标题</label>
      <input id="new-title" class="input" data-field="newTitle" maxlength="200" placeholder="要交付或决定的事" value="${escapeHtml(
        state.newTitle
      )}" ${busy ? 'disabled' : ''} />
    </div>
    <div class="field">
      <label class="field-label" for="new-description">描述</label>
      <textarea id="new-description" class="textarea" data-field="newDescription" rows="2" ${
        busy ? 'disabled' : ''
      }>${escapeHtml(state.newDescription)}</textarea>
    </div>
    <div class="field">
      <label class="field-label" for="new-done">完成标准</label>
      <input id="new-done" class="input" data-field="newDoneMeans" value="${escapeHtml(
        state.newDoneMeans
      )}" ${busy ? 'disabled' : ''} />
    </div>
    <div class="field">
      <label class="field-label" for="new-status">状态</label>
      <div class="select-wrap">
        <select id="new-status" class="select" data-field="newStatus" ${busy ? 'disabled' : ''}>
          <option value="planned"${state.newStatus === 'planned' ? ' selected' : ''}>已计划</option>
          <option value="in_progress"${state.newStatus === 'in_progress' ? ' selected' : ''}>进行中</option>
        </select>
        ${icon('chevronDown', 14, 'select-chevron')}
      </div>
    </div>
    <div class="form-actions">
      <button type="button" id="btn-submit-new" class="btn btn-primary btn-compact" data-action="submit-new" ${
        canSubmit ? '' : 'disabled'
      }>${busyIcon('plus', busy)}${busy ? '创建中…' : '创建'}</button>
      <button type="button" class="btn btn-outline" data-action="cancel-new" ${
        busy ? 'disabled' : ''
      }>取消</button>
    </div>
    ${
      ctx.newBotOptions.length === 0
        ? '<div class="form-hint is-warn">还没有可选的 bot；请确认看板已读到 bot 列表。</div>'
        : ''
    }
  </div>`
}

function boardHtml() {
  const ctx = boardContext()
  const snap = state.snapshot
  const liveClass =
    (!snap && state.loading) || state.refreshing
      ? 'is-loading'
      : state.lastError
        ? 'is-error'
        : ''
  const busyRefresh = (!snap && state.loading) || state.refreshing
  let body = ''
  if (!snap) {
    body = `${boardNoticesHtml()}${
      !state.lastError && state.loading ? boardSkeletonHtml() : ''
    }`
  } else {
    body = `${boardNoticesHtml()}${
      state.showNew ? newItemFormHtml(ctx) : ''
    }<div class="toolbar">${toolbarHtml(ctx)}</div><div id="board-dynamic">${boardSectionsHtml(
      ctx
    )}</div>`
  }
  return `<div class="view board">
    <header class="page-head">
      <div class="page-head-left">
        <h1 class="page-title">工单看板</h1>
        ${snap ? `<span class="page-count" id="board-count">共 ${ctx.buckets.total} 条</span>` : ''}
        <span class="page-filter-note" id="board-filter-note">${
          snap && ctx.isFiltered ? `· 已筛选，全部 ${snap.items.length} 条` : ''
        }</span>
      </div>
      <div class="head-actions">
        <button type="button" class="btn btn-outline" data-action="toggle-new" aria-expanded="${
          state.showNew ? 'true' : 'false'
        }" ${snap ? '' : 'disabled'}>${icon('plus', 14)}新建工单</button>
        <button type="button" class="btn btn-ghost btn-icon" data-action="refresh-board" aria-label="刷新" title="刷新" ${
          busyRefresh ? 'disabled' : ''
        }>${icon('refresh', 14, busyRefresh ? 'spin' : '')}</button>
      </div>
    </header>
    <div class="live-line ${liveClass}" id="live-line" aria-live="polite">
      <span class="live-dot"></span>
      <span id="live-text">${escapeHtml(liveText())}</span>
    </div>
    ${body}
  </div>`
}

function detailNavigation() {
  const ctx = boardContext()
  const snap = state.snapshot
  const item = currentItem()
  let sequence = snap ? boardListItems(snap.items, ctx.activeBot, state.query, state.showClosed) : []
  if (item && snap && !sequence.some((entry) => entry.number === item.number)) {
    const fallback = boardListItems(snap.items, ctx.activeBot, state.query, true)
    if (fallback.some((entry) => entry.number === item.number)) sequence = fallback
  }
  const position = item
    ? detailPosition(sequence, item.number)
    : { index: -1, total: 0, prev: null, next: null }
  return { sequence, position }
}

function detailFeedEvents(detail, item) {
  const sorted = detail ? [...detail.events].sort((a, b) => a.at - b.at) : []
  return sorted.filter((event) => {
    if (!detail?.question || item?.status !== 'needs_you') return true
    return !(
      event.kind === 'commented' &&
      detail.question.eventId &&
      event.id === detail.question.eventId
    )
  })
}

function detailSkeletonHtml() {
  return `<div class="detail-skeleton" role="status" aria-label="正在加载事项…">
    <div class="skeleton skeleton-eyebrow"></div>
    <div class="skeleton skeleton-heading"></div>
    <div class="skeleton skeleton-pill"></div>
    <div class="skeleton-actions">
      <div class="skeleton skeleton-btn"></div>
      <div class="skeleton skeleton-btn"></div>
      <div class="skeleton skeleton-btn"></div>
    </div>
    <div class="skeleton skeleton-card"></div>
    <div class="skeleton skeleton-card"></div>
  </div>`
}

function editTitleHtml(item, busy) {
  const disabled = busy || !state.editDraft.trim() || state.editDraft.trim() === item.title
  return `<div class="edit-box">
    <label class="sr-only" for="edit-input">标题</label>
    <input id="edit-input" class="input" data-field="editDraft" maxlength="200" aria-label="标题" value="${escapeHtml(
      state.editDraft
    )}" ${busy ? 'disabled' : ''} />
    <div class="form-actions">
      <button type="button" id="btn-save-edit" class="btn btn-primary btn-compact" data-action="save-edit" ${
        disabled ? 'disabled' : ''
      }>${busyIcon('check', busy)}${busy ? '提交中…' : '保存'}</button>
      <button type="button" class="btn btn-outline" data-action="cancel-edit" ${
        busy ? 'disabled' : ''
      }>取消</button>
    </div>
  </div>`
}

function bodyFieldHtml(field, title, editLabel, value, placeholder, closed, busy) {
  const editing = state.editField === field
  const head = `<div class="section-label-row">
    <span class="content-label">${escapeHtml(title)}</span>
    ${
      !closed && !editing
        ? `<button type="button" class="btn btn-ghost btn-icon edit-btn" data-action="edit-field" data-field="${field}" aria-label="${escapeHtml(
            editLabel
          )}" title="${escapeHtml(editLabel)}" ${busy ? 'disabled' : ''}>${icon('edit', 13)}</button>`
        : ''
    }
  </div>`
  if (editing) {
    const rows = field === 'description' ? 4 : 2
    const maxLength = field === 'description' ? 4000 : 2000
    const unchanged = state.editDraft === (value ?? '')
    return `<div class="content-section" data-section="${field}">
      ${head}
      <div class="edit-box">
        <label class="sr-only" for="edit-textarea">${escapeHtml(title)}</label>
        <textarea id="edit-textarea" class="textarea" data-field="editDraft" rows="${rows}" maxlength="${maxLength}" aria-label="${escapeHtml(
          title
        )}" ${busy ? 'disabled' : ''}>${escapeHtml(state.editDraft)}</textarea>
        <div class="form-actions">
          <button type="button" id="btn-save-edit" class="btn btn-primary btn-compact" data-action="save-edit" ${
            busy || unchanged ? 'disabled' : ''
          }>${busyIcon('check', busy)}${busy ? '提交中…' : '保存'}</button>
          <button type="button" class="btn btn-outline" data-action="cancel-edit" ${
            busy ? 'disabled' : ''
          }>取消</button>
        </div>
      </div>
    </div>`
  }
  return `<div class="content-section" data-section="${field}">
    ${head}
    ${
      value
        ? `<div class="md">${renderMarkdown(value)}</div>`
        : `<div class="placeholder-text">${escapeHtml(placeholder)}</div>`
    }
  </div>`
}

function inlineCancelHtml(item, busy) {
  const disabled = busy || !state.cancelReason.trim() || !item.chatId
  return `<div class="inline-card" role="region" aria-label="取消事项">
    <div class="inline-title">取消事项</div>
    <div class="field">
      <label class="field-label" for="cancel-input">取消原因</label>
      <input id="cancel-input" class="input" data-field="cancelReason" placeholder="为什么取消" value="${escapeHtml(
        state.cancelReason
      )}" ${busy ? 'disabled' : ''} />
    </div>
    <div class="form-actions">
      <button type="button" id="btn-submit-cancel" class="btn btn-danger btn-compact" data-action="submit-cancel" ${
        disabled ? 'disabled' : ''
      }>${busyIcon('x', busy)}${busy ? '提交中…' : '确认取消'}</button>
      <button type="button" class="btn btn-outline" data-action="close-inline" ${
        busy ? 'disabled' : ''
      }>取消</button>
    </div>
  </div>`
}

function inlineWaitingHtml(item, busy) {
  const disabled = busy || !state.waitingNote.trim() || !item.chatId
  return `<div class="inline-card" role="region" aria-label="设为等待中">
    <div class="inline-title">${escapeHtml(item.title)} 在等待什么？</div>
    <div class="field">
      <label class="field-label" for="waiting-input">等待说明</label>
      <input id="waiting-input" class="input" data-field="waitingNote" maxlength="200" placeholder="在等待…" value="${escapeHtml(
        state.waitingNote
      )}" ${busy ? 'disabled' : ''} />
    </div>
    <div class="form-actions">
      <button type="button" id="btn-submit-waiting" class="btn btn-primary btn-compact" data-action="submit-waiting" ${
        disabled ? 'disabled' : ''
      }>${busyIcon('check', busy)}${busy ? '提交中…' : '设为等待中'}</button>
      <button type="button" class="btn btn-outline" data-action="close-inline" ${
        busy ? 'disabled' : ''
      }>取消</button>
    </div>
  </div>`
}

function inlineNeedsYouHtml(item, busy) {
  const ask = state.needsAsk.trim()
  const askInvalid = ask !== '' && !/[?？]$/.test(ask)
  const parsedOptions = parseOptionLines(state.needsOptions)
  const optionsNeedAsk = parsedOptions.length > 0 && ask === ''
  const disabled =
    busy || !state.needsContext.trim() || !item.chatId || askInvalid || optionsNeedAsk
  const hints = `${
    askInvalid ? '<div class="form-hint is-warn">问题必须以 ? 结尾。</div>' : ''
  }${optionsNeedAsk ? '<div class="form-hint is-warn">填写问题后才能添加选项。</div>' : ''}`
  return `<div class="inline-card" role="region" aria-label="向主人提问">
    <div class="inline-title">向主人提问</div>
    <div class="field">
      <label class="field-label" for="needs-context">背景说明</label>
      <textarea id="needs-context" class="textarea" data-field="needsContext" rows="2" maxlength="8000" placeholder="给主人的背景说明（必填）" ${
        busy ? 'disabled' : ''
      }>${escapeHtml(state.needsContext)}</textarea>
    </div>
    <div class="field">
      <label class="field-label" for="needs-ask">问题</label>
      <input id="needs-ask" class="input ${
        askInvalid || optionsNeedAsk ? 'is-invalid' : ''
      }" data-field="needsAsk" maxlength="139" placeholder="要问主人的问题（可选，以 ? 结尾）" value="${escapeHtml(
        state.needsAsk
      )}" ${busy ? 'disabled' : ''} />
    </div>
    <div class="field">
      <label class="field-label" for="needs-options">选项</label>
      <textarea id="needs-options" class="textarea ${
        optionsNeedAsk ? 'is-invalid' : ''
      }" data-field="needsOptions" rows="2" placeholder="每行一个选项，可写 选项 | 说明" ${
        busy ? 'disabled' : ''
      }>${escapeHtml(state.needsOptions)}</textarea>
    </div>
    <div id="needs-hints">${hints}</div>
    <div class="form-actions">
      <button type="button" id="btn-submit-needs" class="btn btn-primary btn-compact" data-action="submit-needs" ${
        disabled ? 'disabled' : ''
      }>${busyIcon('check', busy)}${busy ? '提交中…' : '设为需要你'}</button>
      <button type="button" class="btn btn-outline" data-action="close-inline" ${
        busy ? 'disabled' : ''
      }>取消</button>
    </div>
  </div>`
}

function reassignOptions() {
  const snap = state.snapshot
  const options = [{ value: 'owner', label: '主人' }]
  const seen = new Set(['owner'])
  for (const bot of snap?.bots ?? []) {
    const value = `bot:${bot.name}`
    if (seen.has(value)) continue
    seen.add(value)
    options.push({ value, label: bot.name })
  }
  return options
}

function inlineReassignHtml(item, busy) {
  const options = reassignOptions()
  const optionHtml = options
    .map(
      (option) =>
        `<option value="${escapeHtml(option.value)}"${
          option.value === state.reassignTo ? ' selected' : ''
        }>${escapeHtml(option.label)}</option>`
    )
    .join('')
  return `<div class="inline-card" role="region" aria-label="转派">
    <div class="field">
      <label class="field-label" for="reassign-select">转派给</label>
      <div class="select-wrap">
        <select id="reassign-select" class="select" data-field="reassignTo" ${
          busy ? 'disabled' : ''
        }>${optionHtml}</select>
        ${icon('chevronDown', 14, 'select-chevron')}
      </div>
    </div>
    <div class="field">
      <label class="field-label" for="reassign-note">转派备注</label>
      <input id="reassign-note" class="input" data-field="reassignNote" placeholder="可选" value="${escapeHtml(
        state.reassignNote
      )}" ${busy ? 'disabled' : ''} />
    </div>
    <div class="form-hint is-warn">转派给另一个 bot 会唤醒它；转派给主人不会唤醒 bot。</div>
    <div class="form-actions">
      <button type="button" class="btn btn-primary btn-compact" data-action="submit-reassign" ${
        busy || !item.chatId ? 'disabled' : ''
      }>${busyIcon('check', busy)}${busy ? '提交中…' : '确认'}</button>
      <button type="button" class="btn btn-outline" data-action="close-inline" ${
        busy ? 'disabled' : ''
      }>取消</button>
    </div>
  </div>`
}

function needsAnswerText(question) {
  if (!question) return state.answerOther.trim()
  return composeAnswerText(question.decisions, state.answerChoices, state.answerOther)
}

function needsCardHtml(detail, item, busy) {
  const question = detail.question
  const disabled = busy || !item.chatId
  if (!question) {
    return `<section class="needs-card status-needs_you">
      <div class="needs-head"><span class="pill pill-warning">需要你</span></div>
      <div class="needs-plain">${
        item.questionText
          ? `<div class="md">${renderMarkdown(item.questionText)}</div>`
          : '<div class="placeholder-text">这个事项正在等你处理；可以在下方回复或评论。</div>'
      }</div>
    </section>`
  }
  const contextHtml = question.context
    ? `<div class="md">${renderMarkdown(question.context)}</div>`
    : ''
  const textHtml =
    !question.context || (question.decisions.length === 0 && question.text !== question.context)
      ? `<div class="md">${renderMarkdown(question.text)}</div>`
      : ''
  const decisionsHtml = question.decisions
    .map((decision, dIndex) => {
      const selected = state.answerChoices[String(dIndex)] || []
      const optionsHtml = decision.options
        .map((option, oIndex) => {
          const isSelected = selected.includes(option.label)
          return `<button type="button" class="option-row ${
            isSelected ? 'selected' : ''
          } ${decision.multi ? 'multi' : ''}" data-action="choose-option" data-decision="${dIndex}" data-option="${oIndex}" aria-pressed="${
            isSelected ? 'true' : 'false'
          }" ${disabled ? 'disabled' : ''}>
            <span class="option-indicator">${icon('check', 10)}</span>
            <span class="option-main">
              <span class="option-head">
                <span class="option-label">${escapeHtml(option.label)}</span>
                ${option.recommended ? '<span class="pill pill-recommend">推荐</span>' : ''}
              </span>
              ${option.detail ? `<span class="option-detail">${escapeHtml(option.detail)}</span>` : ''}
            </span>
          </button>`
        })
        .join('')
      return `<div class="decision">
        <div class="decision-prompt">
          <span class="decision-prompt-text">${escapeHtml(decision.prompt)}</span>
          ${decision.multi ? '<span class="decision-multi">可多选</span>' : ''}
        </div>
        <div class="option-list">${optionsHtml}</div>
      </div>`
    })
    .join('')
  const answerText = needsAnswerText(question)
  return `<section class="needs-card status-needs_you" aria-label="需要你拍板">
    <div class="needs-head">
      <span class="pill pill-warning">需要你</span>
      <span class="needs-title">需要你拍板</span>
    </div>
    ${contextHtml}
    ${textHtml}
    ${decisionsHtml}
    <div class="answer-box">
      <label class="field-label" for="answer-other">其他…</label>
      <textarea id="answer-other" class="textarea" data-field="answerOther" rows="2" maxlength="8000" placeholder="你的回答…" ${
        disabled ? 'disabled' : ''
      }>${escapeHtml(state.answerOther)}</textarea>
      <div class="answer-actions">
        <button type="button" id="btn-submit-answer" class="btn btn-primary btn-compact" data-action="submit-answer" ${
          busy || !item.chatId || !answerText.trim() ? 'disabled' : ''
        }>${busyIcon('check', busy)}${busy ? '提交中…' : '发送回答'}</button>
        <span class="form-hint">发送后事项会移到「进行中」。</span>
      </div>
    </div>
  </section>`
}

function detailContentHtml(detail, item, position) {
  const busy = state.actionBusy
  const closed = isClosedStatus(item.status)
  const assigneeName = item.assigneeName ?? item.ownerName ?? item.botName ?? '—'
  const eyebrow = `事项 #${item.number}${item.chatTitle ? ` · ${item.chatTitle}` : ''}`

  const titleSection =
    state.editField === 'title'
      ? `<div class="item-title-row"><div class="edit-box" style="flex:1">${editTitleHtml(item, busy)}</div></div>`
      : `<div class="item-title-row">
          <h1 class="item-title">${escapeHtml(item.title)}</h1>
          ${
            !closed
              ? `<button type="button" class="btn btn-ghost btn-icon edit-btn" data-action="edit-title" aria-label="编辑标题" title="编辑标题" ${
                  busy ? 'disabled' : ''
                }>${icon('edit', 14)}</button>`
              : ''
          }
        </div>`

  const metaHtml = `<div class="item-meta ${statusClass(item.status)}">
    <span class="status-pill"><span class="status-dot"></span>${escapeHtml(statusLabel(item.status))}</span>
    <span class="meta-item">${icon('bot', 12)}${escapeHtml(item.botName)}</span>
    <span class="meta-sep"></span>
    <span class="meta-item">${icon('user', 12)}负责人：${escapeHtml(assigneeName)}</span>
    <span class="meta-sep"></span>
    <span class="meta-item">v${item.version}</span>
    <span class="meta-sep"></span>
    <span class="meta-item">${icon('clock', 12)}更新于 ${escapeHtml(clockTime(item.updatedAt))}</span>
  </div>
  <div class="item-subline"><span>${
    position.index >= 0
      ? `第 ${position.index + 1} 项，共 ${position.total} 项`
      : `不在当前筛选结果中（共 ${position.total} 项）`
  }</span></div>`

  let actionHtml = ''
  let inlineHtml = ''
  if (closed) {
    actionHtml = `<div class="action-row">
      <button type="button" class="btn btn-primary btn-compact" data-action="reopen" ${
        busy || !item.chatId ? 'disabled' : ''
      }>${busyIcon('rotateCcw', busy)}${busy ? '提交中…' : '重新打开'}</button>
    </div>
    <div class="form-hint">已关闭工单可重新打开或评论；字段编辑已隐藏。</div>`
  } else {
    const currentOpenStatus = OPEN_STATUS_OPTIONS.some((option) => option.value === item.status)
      ? item.status
      : null
    const menuHtml = state.openMenu
      ? `<div class="menu" role="menu">${OPEN_STATUS_OPTIONS.map((option) => {
          const current = option.value === currentOpenStatus
          return `<button type="button" class="menu-item ${current ? 'is-current' : ''}" role="menuitemradio" aria-checked="${
            current ? 'true' : 'false'
          }" data-action="choose-status" data-status="${option.value}" ${
            busy || !item.chatId ? 'disabled' : ''
          }>
            <span class="status-dot status-${option.value}"></span>
            <span>${escapeHtml(option.label)}</span>
            ${icon('check', 14, 'check')}
          </button>`
        }).join('')}</div>`
      : ''
    actionHtml = `<div class="action-row">
      <button type="button" class="btn btn-primary btn-compact" data-action="status-done" ${
        busy || !item.chatId ? 'disabled' : ''
      }>${icon('check', 14)}完成</button>
      <div class="menu-wrap">
        <button type="button" class="btn btn-outline" data-action="toggle-menu" aria-haspopup="menu" aria-expanded="${
          state.openMenu ? 'true' : 'false'
        }" ${busy || !item.chatId ? 'disabled' : ''}>${icon('chevronDown', 14)}更多</button>
        ${menuHtml}
      </div>
      <button type="button" class="btn btn-danger-outline" data-action="open-cancel" ${
        busy || !item.chatId ? 'disabled' : ''
      }>${icon('ban', 14)}取消事项</button>
      <button type="button" class="btn btn-ghost" data-action="open-reassign" ${
        busy || !item.chatId ? 'disabled' : ''
      }>${icon('transfer', 14)}转派</button>
    </div>`

    if (state.inlinePanel === 'cancel') inlineHtml = inlineCancelHtml(item, busy)
    else if (state.inlinePanel === 'waiting') inlineHtml = inlineWaitingHtml(item, busy)
    else if (state.inlinePanel === 'needs_you') inlineHtml = inlineNeedsYouHtml(item, busy)
    else if (state.inlinePanel === 'reassign') inlineHtml = inlineReassignHtml(item, busy)
  }

  const needsHtml =
    item.status === 'needs_you' ? needsCardHtml(detail, item, busy) : ''

  const descriptionHtml = bodyFieldHtml(
    'description',
    '描述',
    '编辑描述',
    item.description,
    '暂无描述',
    closed,
    busy
  )
  const doneMeansHtml = bodyFieldHtml(
    'doneMeans',
    '完成标准',
    '编辑完成标准',
    item.doneMeans,
    '暂无完成标准',
    closed,
    busy
  )

  const waitingHtml =
    item.status === 'waiting'
      ? `<div class="waiting-box">
          <div class="waiting-head">
            <span>等待中</span>
            ${
              item.waitAt
                ? `<span>·</span><span data-reltime="${item.waitAt}">${escapeHtml(
                    relativeTime(item.waitAt)
                  )}</span>`
                : ''
            }
          </div>
          <div class="waiting-text">${escapeHtml(item.waitText ?? '等待中（未填写等待说明）')}</div>
        </div>`
      : ''

  const closedHtml = closed
    ? `<div class="closed-note">${escapeHtml(
        `${item.status === 'done' ? '已完成' : '已取消'}${item.closeNote ? `：${item.closeNote}` : ''}`
      )}</div>`
    : ''

  const linksHtml =
    detail.links.length > 0
      ? `<div class="content-section">
          <div class="content-label">链接</div>
          <div class="link-list">${detail.links
            .map((link) => {
              const { label, href } = linkDescriptor(link)
              const statePill = link.state
                ? `<span class="pill pill-neutral">${escapeHtml(link.state)}</span>`
                : ''
              if (href) {
                return `<button type="button" class="link-row" data-action="open-link" data-url="${escapeHtml(
                  href
                )}">${icon('link', 14, 'link-icon')}<span class="link-text">${escapeHtml(
                  label
                )}</span>${statePill}${icon('external', 12, 'external-icon')}</button>`
              }
              return `<div class="link-row static">${icon('link', 14, 'link-icon')}<span class="link-text">${escapeHtml(
                label
              )}</span>${statePill}</div>`
            })
            .join('')}</div>
        </div>`
      : ''

  const feedEvents = detailFeedEvents(detail, item)
  const visibleEvents = feedEvents.slice(-Math.max(1, state.feedLimit))
  const hiddenEvents = feedEvents.length - visibleEvents.length
  const feedHtml = `<div class="feed">
    <div class="feed-head">
      <span class="content-label">动态</span>
      ${feedEvents.length > 0 ? `<span class="feed-count">${feedEvents.length} 条</span>` : ''}
    </div>
    ${
      feedEvents.length === 0
        ? '<div class="placeholder-text">暂无动态</div>'
        : `${hiddenEvents > 0 ? `<button type="button" class="btn btn-ghost feed-more" data-action="show-earlier">显示更早的</button>` : ''}
          ${visibleEvents
            .map((event) =>
              event.kind === 'commented'
                ? `<div class="comment-card">
                    <div class="comment-head">
                      <span class="comment-actor">${escapeHtml(event.actor)}</span>
                      <span class="comment-time" data-reltime="${event.at}">${escapeHtml(
                        relativeTime(event.at)
                      )}</span>
                    </div>
                    <div class="md">${renderMarkdown(event.text || '（空评论）')}</div>
                  </div>`
                : `<div class="event-row">
                    <span class="event-dot"></span>
                    <span class="event-text">${escapeHtml(event.text)}</span>
                    <span class="event-time" data-reltime="${event.at}">${escapeHtml(
                      relativeTime(event.at)
                    )}</span>
                  </div>`
            )
            .join('')}`
    }
    <hr />
    <div class="composer">
      <label class="sr-only" for="comment-input">添加评论</label>
      <textarea id="comment-input" class="textarea" data-field="commentDraft" rows="3" maxlength="8000" placeholder="${
        item.status === 'needs_you' ? '回复或选择一个选项' : '添加评论…'
      }" ${busy ? 'disabled' : ''}>${escapeHtml(state.commentDraft)}</textarea>
      <button type="button" id="btn-submit-comment" class="btn btn-primary btn-block" data-action="submit-comment" ${
        busy || !item.chatId || !state.commentDraft.trim() ? 'disabled' : ''
      }>${busyIcon('message', busy)}${busy ? '提交中…' : '评论'}</button>
      ${
        !item.chatId
          ? '<div class="form-hint is-warn">该工单缺少所属会话 chatId，无法写入；请刷新看板。</div>'
          : ''
      }
    </div>
  </div>`

  return `<div class="item-header">
      <div class="item-eyebrow">${escapeHtml(eyebrow)}</div>
      ${titleSection}
      ${metaHtml}
    </div>
    ${actionHtml}
    ${inlineHtml}
    ${needsHtml}
    ${descriptionHtml}
    ${doneMeansHtml}
    ${waitingHtml}
    ${closedHtml}
    ${linksHtml}
    <hr />
    ${feedHtml}`
}

function detailHtml() {
  const number = state.selectedItem
  const detail = state.detail
  const item = detail?.item ?? null
  const loading = state.detailLoading
  const loadError = state.detailError
  const busy = state.actionBusy
  const { position } = detailNavigation()

  const topbar = `<div class="detail-topbar">
    <button type="button" class="btn btn-ghost back-btn" data-action="back">${icon(
      'arrowLeft',
      14
    )}返回看板</button>
    <div class="topbar-tools">
      <button type="button" class="btn btn-ghost btn-icon" data-action="prev" aria-label="上一个事项" title="上一个事项" ${
        busy || loading || !position.prev ? 'disabled' : ''
      }>${icon('chevronLeft', 15)}</button>
      <button type="button" class="btn btn-ghost btn-icon" data-action="next" aria-label="下一个事项" title="下一个事项" ${
        busy || loading || !position.next ? 'disabled' : ''
      }>${icon('chevronRight', 15)}</button>
      <span class="topbar-divider"></span>
      <button type="button" class="btn btn-ghost btn-icon" data-action="refresh-detail" aria-label="刷新详情" title="刷新详情" ${
        loading || busy || number === null ? 'disabled' : ''
      }>${icon('refresh', 14, loading ? 'spin' : '')}</button>
    </div>
  </div>`

  const initialError =
    loadError && !detail
      ? calloutHtml(
          'danger',
          'alertCircle',
          '详情加载失败',
          [loadError],
          retryButtonHtml('retry-detail')
        )
      : ''

  return `<div class="view detail">
    ${topbar}
    ${detailNoticesHtml(item)}
    ${loading && !detail ? detailSkeletonHtml() : ''}
    ${initialError}
    ${item && detail ? detailContentHtml(detail, item, position) : ''}
  </div>`
}

function renderBoardDynamic() {
  const ctx = boardContext()
  const countEl = document.getElementById('board-count')
  if (countEl) countEl.textContent = `共 ${ctx.buckets.total} 条`
  const noteEl = document.getElementById('board-filter-note')
  if (noteEl) {
    noteEl.textContent =
      ctx.snap && ctx.isFiltered ? `· 已筛选，全部 ${ctx.snap.items.length} 条` : ''
  }
  const clearBtn = document.querySelector('.search-clear')
  if (clearBtn) {
    if (state.query) clearBtn.removeAttribute('hidden')
    else clearBtn.setAttribute('hidden', '')
  }
  const dynamic = document.getElementById('board-dynamic')
  if (dynamic) dynamic.innerHTML = boardSectionsHtml(ctx)
}

function updateLiveIndicator() {
  const line = document.getElementById('live-line')
  if (!line) return
  const loadingState = (!state.snapshot && state.loading) || state.refreshing
  line.classList.toggle('is-loading', loadingState)
  line.classList.toggle('is-error', !loadingState && Boolean(state.lastError))
  const text = document.getElementById('live-text')
  if (text) text.textContent = liveText()
  const refreshBtn = document.querySelector('[data-action="refresh-board"]')
  if (refreshBtn) {
    refreshBtn.disabled = loadingState
    const svg = refreshBtn.querySelector('svg')
    if (svg) svg.classList.toggle('spin', loadingState)
  }
}

function updateRelativeTimes() {
  const now = Date.now()
  document.querySelectorAll('[data-reltime]').forEach((element) => {
    const ts = Number(element.getAttribute('data-reltime'))
    if (Number.isFinite(ts)) element.textContent = relativeTime(ts, now)
  })
}

function render() {
  if (composing) {
    pendingRender = true
    return
  }
  pendingRender = false
  const app = document.getElementById('app')
  if (!app) return
  const active = document.activeElement
  let restore = null
  if (active && active !== document.body && app.contains(active)) {
    const id = active.id
    if (id) {
      restore = { id, start: null, end: null }
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
        try {
          restore.start = active.selectionStart
          restore.end = active.selectionEnd
        } catch {
          // Some input types do not expose a selection range.
        }
      }
    }
  }
  const viewKey = state.selectedItem !== null ? `detail:${state.selectedItem}` : 'board'
  const scrollEl = document.scrollingElement || document.documentElement
  const currentScroll = scrollEl ? scrollEl.scrollTop : 0
  if (lastViewKey === 'board' && viewKey !== 'board') boardScrollTop = currentScroll
  const targetScroll =
    viewKey === lastViewKey ? currentScroll : viewKey === 'board' ? boardScrollTop : 0
  lastViewKey = viewKey

  app.innerHTML = state.selectedItem !== null ? detailHtml() : boardHtml()
  if (scrollEl) scrollEl.scrollTop = targetScroll

  if (restore) {
    const element = document.getElementById(restore.id)
    if (element) {
      try {
        element.focus({ preventScroll: true })
        if (
          restore.start !== null &&
          restore.end !== null &&
          (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
        ) {
          element.setSelectionRange(restore.start, restore.end)
        }
      } catch {
        // Focus restoration is best-effort.
      }
    }
  }
  updateLiveIndicator()
}

function focusById(id, selectAll = false) {
  const element = document.getElementById(id)
  if (!element) return
  try {
    element.focus({ preventScroll: true })
    if (selectAll && (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
      element.select()
    }
  } catch {
    // Ignore.
  }
}

function applySnapshot(next) {
  const signature = snapshotSignature(next)
  const changed = signature !== lastSnapshotSignature
  state.snapshot = next
  if (changed) {
    lastSnapshotSignature = signature
    saveSnapshotCache(next)
  }
  return changed
}

async function refresh(force = false) {
  if (inFlight) {
    if (!force) return inFlight
    try {
      await inFlight
    } catch {
      // Start the forced refresh after the failed one settles.
    }
  }
  const hadError = Boolean(state.lastError)
  const task = (async () => {
    state.loading = true
    if (force) {
      state.refreshing = true
      render()
    } else {
      updateLiveIndicator()
    }
    try {
      const answer = await request('items.snapshot', { force, acceptStale: !force })
      if (answer.stale === true) {
        state.loading = true
        const changedCached = applySnapshot(answer)
        if (changedCached || force || hadError) render()
        else updateLiveIndicator()
        const fresh = await request('items.snapshot', { force: false, acceptStale: false })
        state.loading = false
        state.lastError = null
        const changedFresh = applySnapshot(fresh)
        if (changedFresh || force || hadError) render()
        else updateLiveIndicator()
      } else {
        state.loading = false
        state.lastError = null
        const changed = applySnapshot(answer)
        if (changed || force || hadError) render()
        else updateLiveIndicator()
      }
    } catch (error) {
      const code = errorCode(error)
      if (code !== 'cancelled') state.lastError = describeError(error)
      state.loading = false
      render()
    }
  })()
  inFlight = task
  try {
    return await task
  } finally {
    if (inFlight === task) inFlight = null
    state.loading = false
    state.refreshing = false
    updateLiveIndicator()
  }
}

async function pollRefresh() {
  const hidden =
    (typeof document.visibilityState === 'string' && document.visibilityState === 'hidden') ||
    document.hidden === true
  if (hidden) return
  if (inFlight || state.actionBusy) return
  const before = state.snapshot
  await refresh(false)
  const after = state.snapshot
  if (!after) return
  const number = state.selectedItem
  if (number === null) return
  const beforeItem = before?.items.find((item) => item.number === number)
  const afterItem = after.items.find((item) => item.number === number)
  const fresh = !before || after.fetchedAt !== before.fetchedAt
  const itemChanged =
    (beforeItem !== undefined || afterItem !== undefined) &&
    (!beforeItem ||
      !afterItem ||
      beforeItem.version !== afterItem.version ||
      beforeItem.status !== afterItem.status ||
      beforeItem.updatedAt !== afterItem.updatedAt)
  if (fresh || itemChanged) await loadDetail(number, { background: true, forceRender: fresh })
}

function resetDetailState() {
  state.inlinePanel = null
  state.editField = null
  state.editDraft = ''
  state.cancelReason = ''
  state.waitingNote = ''
  state.needsContext = ''
  state.needsAsk = ''
  state.needsOptions = ''
  state.reassignTo = 'owner'
  state.reassignNote = ''
  state.commentDraft = ''
  state.answerChoices = {}
  state.answerOther = ''
  state.feedLimit = 20
  state.openMenu = false
}

async function loadDetail(number, options = {}) {
  const background = options.background === true
  const forceRender = options.forceRender === true
  const seq = ++detailRequestSeq
  if (!background) {
    state.detailLoading = true
    state.detailError = null
    render()
  }
  const hadError = Boolean(state.detailError)
  try {
    const answer = await request('items.detail', { number })
    if (seq !== detailRequestSeq || state.selectedItem !== number) return
    const changed = JSON.stringify(answer) !== JSON.stringify(state.detail)
    state.detail = answer
    saveDetailCache(answer)
    state.detailError = null
    if (!background) state.detailLoading = false
    if (!background || changed || forceRender || hadError) render()
  } catch (error) {
    if (seq !== detailRequestSeq || state.selectedItem !== number) return
    const code = errorCode(error)
    if (code === 'cancelled') {
      if (!background) {
        state.detailLoading = false
        render()
      }
      return
    }
    state.detailError = describeError(error)
    if (!background) state.detailLoading = false
    render()
  }
}

async function openItem(number) {
  const cachedDetail = loadDetailCache(number)
  state.selectedItem = number
  saveUi()
  state.detail = cachedDetail
  state.detailError = null
  state.actionError = null
  state.actionNotice = null
  resetDetailState()
  render()
  await loadDetail(number, { background: Boolean(cachedDetail) })
}

function closeDetail() {
  state.selectedItem = null
  saveUi()
  state.detail = null
  state.detailError = null
  state.actionError = null
  state.actionNotice = null
  state.actionBusy = false
  state.detailLoading = false
  resetDetailState()
  render()
}

function navigateDetail(delta) {
  const { position } = detailNavigation()
  const target = delta < 0 ? position.prev : position.next
  if (target) void openItem(target.number)
}

function openInline(next) {
  state.editField = null
  state.editDraft = ''
  state.openMenu = false
  if (next === null || state.inlinePanel === next) {
    state.inlinePanel = null
    render()
    return
  }
  state.inlinePanel = next
  if (next === 'cancel') state.cancelReason = ''
  if (next === 'waiting') state.waitingNote = ''
  if (next === 'needs_you') {
    state.needsContext = ''
    state.needsAsk = ''
    state.needsOptions = ''
  }
  render()
  const focusTarget =
    next === 'cancel'
      ? 'cancel-input'
      : next === 'waiting'
        ? 'waiting-input'
        : next === 'needs_you'
          ? 'needs-context'
          : next === 'reassign'
            ? 'reassign-select'
            : null
  if (focusTarget) focusById(focusTarget)
}

function startEdit(field, value) {
  state.inlinePanel = null
  state.openMenu = false
  state.editField = field
  state.editDraft = value
  render()
  focusById(field === 'title' ? 'edit-input' : 'edit-textarea')
}

function cancelEdit() {
  state.editField = null
  state.editDraft = ''
  render()
}

async function runAction(requestFn, onSuccess) {
  if (state.actionBusy) return
  state.actionBusy = true
  state.actionError = null
  state.actionNotice = null
  state.openMenu = false
  render()
  try {
    const result = await requestFn()
    if (typeof onSuccess === 'function') onSuccess()
    state.actionNotice = (result && result.message) || '操作成功'
    await refresh(true)
    if (state.selectedItem !== null) await loadDetail(state.selectedItem)
  } catch (error) {
    const message = describeError(error)
    state.actionError = message
    const code = errorCode(error)
    const conflict =
      code === 'item_changed' || /item_changed|version|conflict|already changed/i.test(message)
    if (conflict) {
      try {
        await refresh(true)
        if (state.selectedItem !== null) await loadDetail(state.selectedItem)
      } catch {
        // The inline error above is the actionable message.
      }
    }
  } finally {
    state.actionBusy = false
    render()
  }
}

function applyStatus(item, status, extra = {}, onSuccess) {
  if (!item || !item.chatId) return
  const payload = {
    number: item.number,
    chatId: item.chatId,
    status,
    expectedVersion: item.version,
    ...extra
  }
  void runAction(() => request('items.setStatus', payload), onSuccess)
}

function chooseStatus(next) {
  state.openMenu = false
  const item = currentItem()
  if (!item) {
    render()
    return
  }
  if (next === item.status) {
    render()
    return
  }
  if (next === 'waiting') {
    state.waitingNote = ''
    openInline('waiting')
    return
  }
  if (next === 'needs_you') {
    state.needsContext = ''
    state.needsAsk = ''
    state.needsOptions = ''
    openInline('needs_you')
    return
  }
  if (next === 'in_progress' || next === 'planned') {
    applyStatus(item, next, {}, () => {
      state.inlinePanel = null
    })
    return
  }
  render()
}

function startReassign() {
  const item = currentItem()
  if (!item) return
  const currentName = item.assigneeName
  const hasBot = reassignOptions().some((option) => option.value === `bot:${currentName}`)
  state.reassignTo = currentName && currentName !== '主人' && hasBot ? `bot:${currentName}` : 'owner'
  state.reassignNote = ''
  state.editField = null
  state.editDraft = ''
  state.openMenu = false
  state.inlinePanel = 'reassign'
  render()
  focusById('reassign-select')
}

function submitCancel() {
  const item = currentItem()
  if (!item || !item.chatId) return
  const reason = state.cancelReason.trim()
  if (!reason) return
  applyStatus(item, 'canceled', { reason }, () => {
    state.cancelReason = ''
    state.inlinePanel = null
  })
}

function submitWaiting() {
  const item = currentItem()
  if (!item || !item.chatId) return
  const note = state.waitingNote.trim()
  if (!note) return
  applyStatus(item, 'waiting', { note }, () => {
    state.waitingNote = ''
    state.inlinePanel = null
  })
}

function submitNeeds() {
  const item = currentItem()
  if (!item || !item.chatId) return
  const context = state.needsContext.trim()
  if (!context) return
  const ask = state.needsAsk.trim()
  const options = parseOptionLines(state.needsOptions)
  if (ask && !/[?？]$/.test(ask)) return
  if (options.length > 0 && !ask) return
  const extra = { comment: context }
  if (ask) extra.ask = ask
  if (options.length > 0) extra.options = options
  applyStatus(item, 'needs_you', extra, () => {
    state.needsContext = ''
    state.needsAsk = ''
    state.needsOptions = ''
    state.inlinePanel = null
  })
}

function submitReassign() {
  const item = currentItem()
  if (!item || !item.chatId) return
  const payload = {
    number: item.number,
    chatId: item.chatId,
    expectedVersion: item.version,
    to: state.reassignTo
  }
  if (state.reassignNote.trim()) payload.note = state.reassignNote.trim()
  void runAction(() => request('items.reassign', payload), () => {
    state.reassignNote = ''
    state.inlinePanel = null
  })
}

function submitAnswer(chosen = state.answerChoices, free = state.answerOther) {
  const detail = state.detail
  const item = detail?.item ?? null
  const question = detail?.question ?? null
  if (!item || !item.chatId || !question) return
  const text = composeAnswerText(question.decisions, chosen, free)
  if (!text.trim()) return
  applyStatus(item, 'in_progress', { comment: text }, () => {
    state.answerChoices = {}
    state.answerOther = ''
  })
}

function chooseOption(dIndex, oIndex) {
  const detail = state.detail
  const item = detail?.item ?? null
  const question = detail?.question ?? null
  if (!item || !item.chatId || !question || state.actionBusy) return
  const decision = question.decisions[dIndex]
  const option = decision?.options?.[oIndex]
  if (!decision || !option) return
  const key = String(dIndex)
  if (decision.multi) {
    const selected = state.answerChoices[key] || []
    const next = selected.includes(option.label)
      ? selected.filter((entry) => entry !== option.label)
      : [...selected, option.label]
    state.answerChoices = { ...state.answerChoices, [key]: next }
    render()
    return
  }
  const merged = { ...state.answerChoices, [key]: [option.label] }
  state.answerChoices = merged
  if (question.decisions.length === 1) submitAnswer(merged, state.answerOther)
  else render()
}

function submitComment() {
  const item = currentItem()
  if (!item || !item.chatId) return
  const text = state.commentDraft.trim()
  if (!text) return
  void runAction(
    () =>
      request('items.comment', {
        number: item.number,
        chatId: item.chatId ?? '',
        text
      }),
    () => {
      state.commentDraft = ''
    }
  )
}

function saveEdit() {
  const item = currentItem()
  if (!item || !item.chatId || state.editField === null) return
  const patch = {}
  if (state.editField === 'title') {
    const title = state.editDraft.trim()
    if (!title || title === item.title) return
    patch.title = title
  } else if (state.editField === 'description') {
    if (state.editDraft === (item.description ?? '')) return
    patch.description = state.editDraft
  } else {
    if (state.editDraft === (item.doneMeans ?? '')) return
    patch.doneMeans = state.editDraft
  }
  const payload = {
    number: item.number,
    chatId: item.chatId,
    expectedVersion: item.version,
    ...patch
  }
  void runAction(() => request('items.update', payload), () => {
    state.editField = null
    state.editDraft = ''
  })
}

function submitNew() {
  const ctx = boardContext()
  const botName = ctx.effectiveNewBot
  const title = state.newTitle.trim()
  if (!botName || !title) return
  const payload = {
    botName,
    title,
    status: state.newStatus === 'in_progress' ? 'in_progress' : 'planned'
  }
  if (state.newDescription.trim()) payload.description = state.newDescription.trim()
  if (state.newDoneMeans.trim()) payload.doneMeans = state.newDoneMeans.trim()
  void runAction(() => request('items.add', payload), () => {
    state.newTitle = ''
    state.newDescription = ''
    state.newDoneMeans = ''
    state.newStatus = 'planned'
    state.newBot = ''
    state.showNew = false
  })
}

async function openExternal(url) {
  try {
    let result
    if (
      window.orca?.host &&
      typeof window.orca.host.call === 'function' &&
      (!window.orca.host.has || window.orca.host.has('shell.openExternal'))
    ) {
      result = await window.orca.host.call('shell.openExternal', { url })
    } else if (window.orca?.shell && typeof window.orca.shell.openExternal === 'function') {
      result = await window.orca.shell.openExternal(url)
    } else {
      throw new Error('当前环境不支持打开链接')
    }
    if (result && result.opened === false) {
      state.actionError = result.reason === 'cancelled' ? '已取消打开链接' : '无法打开链接'
      render()
    }
  } catch (error) {
    state.actionError = describeError(error)
    render()
  }
}

function syncControls() {
  const item = currentItem()
  const busy = state.actionBusy
  const chatOk = Boolean(item?.chatId)
  const setDisabled = (id, disabled) => {
    const element = document.getElementById(id)
    if (element) element.disabled = disabled
  }
  setDisabled('btn-submit-comment', busy || !chatOk || !state.commentDraft.trim())
  if (state.editField) {
    const original =
      state.editField === 'title'
        ? (item?.title ?? '')
        : state.editField === 'description'
          ? (item?.description ?? '')
          : (item?.doneMeans ?? '')
    const draft = state.editField === 'title' ? state.editDraft.trim() : state.editDraft
    setDisabled(
      'btn-save-edit',
      busy || draft === original || (state.editField === 'title' && !state.editDraft.trim())
    )
  }
  setDisabled('btn-submit-cancel', busy || !chatOk || !state.cancelReason.trim())
  setDisabled('btn-submit-waiting', busy || !chatOk || !state.waitingNote.trim())

  const ask = state.needsAsk.trim()
  const askInvalid = ask !== '' && !/[?？]$/.test(ask)
  const parsedOptions = parseOptionLines(state.needsOptions)
  const optionsNeedAsk = parsedOptions.length > 0 && ask === ''
  setDisabled(
    'btn-submit-needs',
    busy || !chatOk || !state.needsContext.trim() || askInvalid || optionsNeedAsk
  )
  const askInput = document.getElementById('needs-ask')
  if (askInput) askInput.classList.toggle('is-invalid', askInvalid || optionsNeedAsk)
  const optionsInput = document.getElementById('needs-options')
  if (optionsInput) optionsInput.classList.toggle('is-invalid', optionsNeedAsk)
  const hints = document.getElementById('needs-hints')
  if (hints) {
    hints.innerHTML = `${
      askInvalid ? '<div class="form-hint is-warn">问题必须以 ? 结尾。</div>' : ''
    }${optionsNeedAsk ? '<div class="form-hint is-warn">填写问题后才能添加选项。</div>' : ''}`
  }

  const answerText = needsAnswerText(state.detail?.question ?? null)
  setDisabled('btn-submit-answer', busy || !chatOk || !answerText.trim())

  const ctx = boardContext()
  setDisabled('btn-submit-new', busy || !ctx.effectiveNewBot || !state.newTitle.trim())
}

function handleClick(event) {
  const target = event.target instanceof Element ? event.target : null
  if (!target) return
  const external = target.closest('[data-external], [data-action="open-link"]')
  if (external) {
    event.preventDefault()
    const url = external.getAttribute('data-url') || external.getAttribute('href') || ''
    if (isHttpUrl(url) || /^mailto:/i.test(url)) void openExternal(url)
    return
  }
  const element = target.closest('[data-action]')
  if (!element || element.disabled) return
  const action = element.getAttribute('data-action')
  switch (action) {
    case 'refresh-board':
    case 'retry-refresh':
      void refresh(true)
      return
    case 'toggle-new':
      state.showNew = !state.showNew
      render()
      if (state.showNew) focusById('new-title')
      return
    case 'cancel-new':
      state.showNew = false
      render()
      return
    case 'submit-new':
      submitNew()
      return
    case 'clear-search': {
      state.query = ''
      saveUi()
      const input = document.getElementById('search-input')
      if (input instanceof HTMLInputElement) input.value = ''
      renderBoardDynamic()
      if (input instanceof HTMLInputElement) input.focus({ preventScroll: true })
      return
    }
    case 'toggle-closed':
      state.showClosed = !state.showClosed
      saveUi()
      state.openMenu = false
      render()
      return
    case 'toggle-section': {
      const key = element.getAttribute('data-key')
      if (key) {
        state.collapsed = { ...state.collapsed, [key]: !state.collapsed[key] }
        saveUi()
        render()
      }
      return
    }
    case 'open-item': {
      const number = Number(element.getAttribute('data-number'))
      if (Number.isInteger(number)) void openItem(number)
      return
    }
    case 'back':
      closeDetail()
      return
    case 'prev':
      navigateDetail(-1)
      return
    case 'next':
      navigateDetail(1)
      return
    case 'refresh-detail':
    case 'retry-detail':
      if (state.selectedItem !== null) void loadDetail(state.selectedItem)
      return
    case 'edit-title': {
      const item = currentItem()
      if (item) startEdit('title', item.title)
      return
    }
    case 'edit-field': {
      const field = element.getAttribute('data-field')
      const item = currentItem()
      if (item && (field === 'description' || field === 'doneMeans')) {
        startEdit(field, (field === 'description' ? item.description : item.doneMeans) ?? '')
      }
      return
    }
    case 'save-edit':
      saveEdit()
      return
    case 'cancel-edit':
      cancelEdit()
      return
    case 'status-done': {
      const item = currentItem()
      if (item) applyStatus(item, 'done', {})
      return
    }
    case 'reopen': {
      const item = currentItem()
      if (item) applyStatus(item, 'in_progress', {})
      return
    }
    case 'toggle-menu':
      state.openMenu = !state.openMenu
      render()
      return
    case 'choose-status':
      chooseStatus(element.getAttribute('data-status'))
      return
    case 'open-cancel':
      openInline('cancel')
      return
    case 'submit-cancel':
      submitCancel()
      return
    case 'open-reassign':
      startReassign()
      return
    case 'submit-reassign':
      submitReassign()
      return
    case 'submit-waiting':
      submitWaiting()
      return
    case 'submit-needs':
      submitNeeds()
      return
    case 'close-inline':
      openInline(null)
      return
    case 'choose-option':
      chooseOption(
        Number(element.getAttribute('data-decision')),
        Number(element.getAttribute('data-option'))
      )
      return
    case 'submit-answer':
      submitAnswer()
      return
    case 'show-earlier': {
      const detail = state.detail
      const item = detail?.item ?? null
      if (detail && item) {
        state.feedLimit = Math.max(detailFeedEvents(detail, item).length, 1)
        render()
      }
      return
    }
    case 'submit-comment':
      submitComment()
      return
    default:
      return
  }
}

function handleInput(event) {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const field = target.getAttribute('data-field')
  if (!field) return
  const value = 'value' in target ? String(target.value) : ''
  if (field === 'query') {
    state.query = value
    saveUi()
    renderBoardDynamic()
    return
  }
  if (field === 'botFilter') return
  if (field in state) {
    state[field] = value
    syncControls()
  }
}

function handleChange(event) {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const field = target.getAttribute('data-field')
  if (!field) return
  const value = 'value' in target ? String(target.value) : ''
  if (field === 'botFilter') {
    state.botFilter = value
    saveUi()
    render()
    return
  }
  if (field === 'newBot') {
    state.newBot = value
    syncControls()
    return
  }
  if (field === 'newStatus') {
    state.newStatus = value === 'in_progress' ? 'in_progress' : 'planned'
    return
  }
  if (field === 'reassignTo') {
    state.reassignTo = value
    return
  }
}

function handleKeyDown(event) {
  const target = event.target
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && target instanceof HTMLElement) {
    const field = target.getAttribute('data-field')
    if (field === 'commentDraft') {
      event.preventDefault()
      submitComment()
    } else if (field === 'answerOther') {
      event.preventDefault()
      submitAnswer()
    } else if (field === 'editDraft') {
      event.preventDefault()
      saveEdit()
    }
  }
}

function init() {
  const cached = loadSnapshotCache()
  if (cached) state.snapshot = cached
  if (state.selectedItem !== null) {
    const cachedDetail = loadDetailCache(state.selectedItem)
    if (cachedDetail) state.detail = cachedDetail
  }
  if (!state.snapshot) state.loading = true
  lastSnapshotSignature = snapshotSignature(state.snapshot)
  render()
  void refresh(false)
  if (state.selectedItem !== null) {
    void loadDetail(state.selectedItem, { background: Boolean(state.detail) })
  }
  setInterval(() => {
    void pollRefresh()
  }, AUTO_REFRESH_MS)
  setInterval(() => {
    updateLiveIndicator()
    updateRelativeTimes()
  }, 1000)
}

const app = document.getElementById('app')
if (app) {
  app.addEventListener('click', handleClick)
  app.addEventListener('input', handleInput)
  app.addEventListener('change', handleChange)
  app.addEventListener('keydown', handleKeyDown)
  app.addEventListener(
    'compositionstart',
    () => {
      composing = true
    },
    true
  )
  app.addEventListener(
    'compositionend',
    () => {
      composing = false
      if (pendingRender) render()
      else syncControls()
    },
    true
  )
}

document.addEventListener('click', (event) => {
  if (!state.openMenu) return
  const target = event.target
  if (target instanceof Element && target.closest('.menu-wrap')) return
  state.openMenu = false
  render()
})

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  if (state.openMenu) {
    state.openMenu = false
    render()
  } else if (state.inlinePanel) {
    state.inlinePanel = null
    render()
  } else if (state.editField) {
    cancelEdit()
  }
})

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void pollRefresh()
})

init()

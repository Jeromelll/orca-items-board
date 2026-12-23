// Pure helpers shared by the HTML panel and its unit tests. Nothing here touches the DOM.
export {
  ALL_COLUMNS,
  CLOSED_COLUMN,
  OPEN_COLUMNS,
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
} from './board-view.ts'
export type {
  BadgeTone,
  BoardBuckets,
  ColumnBucket,
  ColumnDef,
  ColumnKey,
  DetailPosition
} from './board-view.ts'

import type { BoardItem, BoardLink, BoardSnapshot } from './protocol.ts'

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

/** Escapes text for HTML text nodes and quoted attributes. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character)
}

export function isHttpUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim())
}

function formatEmphasis(escaped: string): string {
  return escaped
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^_])_([^_\n]+)_(?!_)/g, '$1<em>$2</em>')
}

/**
 * Inline Markdown: inline code, Markdown links (http/https/mailto only), bare http(s) URLs,
 * bold and italic. Every text segment is HTML-escaped before any markup is added.
 */
function formatInline(raw: string): string {
  const pattern = /`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)|(https?:\/\/[^\s<>()]+)/g
  let output = ''
  let last = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(raw)) !== null) {
    output += formatEmphasis(escapeHtml(raw.slice(last, match.index)))
    if (match[1] !== undefined) {
      output += `<code>${escapeHtml(match[1])}</code>`
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const url = match[3]
      output += `<a class="md-link" href="${escapeHtml(url)}" data-external="true" rel="noreferrer">${formatEmphasis(
        escapeHtml(match[2])
      )}</a>`
    } else if (match[4] !== undefined) {
      let url = match[4]
      let trailing = ''
      const punctuation = url.match(/[.,;:!?。，；：！？]+$/)
      if (punctuation) {
        trailing = punctuation[0]
        url = url.slice(0, -trailing.length)
      }
      output += `<a class="md-link" href="${escapeHtml(url)}" data-external="true" rel="noreferrer">${escapeHtml(
        url
      )}</a>${formatEmphasis(escapeHtml(trailing))}`
    }
    last = match.index + match[0].length
  }
  output += formatEmphasis(escapeHtml(raw.slice(last)))
  return output
}

const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const HR_RE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/
const QUOTE_RE = /^\s{0,3}>\s?/
const UL_RE = /^\s*[-*+]\s+/
const OL_RE = /^\s*\d+[.)]\s+/
const FENCE_RE = /^\s*```/

function isBlockStart(line: string): boolean {
  return (
    FENCE_RE.test(line) ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    QUOTE_RE.test(line) ||
    UL_RE.test(line) ||
    OL_RE.test(line)
  )
}

/**
 * Small, safe Markdown renderer for descriptions, comments and questions:
 * paragraphs, line breaks, headings, lists, blockquotes, fenced code, bold, italic,
 * inline code and links. Raw HTML in the source is always escaped, never executed.
 */
export function renderMarkdown(source: string | null | undefined): string {
  if (typeof source !== 'string' || source.length === 0) return ''
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  let html = ''
  let index = 0

  while (index < lines.length) {
    const line = lines[index]
    if (line.trim() === '') {
      index += 1
      continue
    }

    if (FENCE_RE.test(line)) {
      const code: string[] = []
      index += 1
      while (index < lines.length && !FENCE_RE.test(lines[index])) {
        code.push(lines[index])
        index += 1
      }
      if (index < lines.length) index += 1
      html += `<pre class="md-pre"><code>${escapeHtml(code.join('\n'))}</code></pre>`
      continue
    }

    const heading = line.match(HEADING_RE)
    if (heading) {
      const level = heading[1].length
      html += `<h${level} class="md-h md-h${level}">${formatInline(heading[2])}</h${level}>`
      index += 1
      continue
    }

    if (HR_RE.test(line)) {
      html += '<hr class="md-hr">'
      index += 1
      continue
    }

    if (QUOTE_RE.test(line)) {
      const quote: string[] = []
      while (index < lines.length && QUOTE_RE.test(lines[index])) {
        quote.push(lines[index].replace(QUOTE_RE, ''))
        index += 1
      }
      html += `<blockquote class="md-quote">${renderMarkdown(quote.join('\n'))}</blockquote>`
      continue
    }

    if (UL_RE.test(line)) {
      const items: string[] = []
      while (index < lines.length && UL_RE.test(lines[index])) {
        items.push(lines[index].replace(UL_RE, ''))
        index += 1
      }
      html += `<ul class="md-list">${items.map((item) => `<li>${formatInline(item)}</li>`).join('')}</ul>`
      continue
    }

    if (OL_RE.test(line)) {
      const items: string[] = []
      while (index < lines.length && OL_RE.test(lines[index])) {
        items.push(lines[index].replace(OL_RE, ''))
        index += 1
      }
      html += `<ol class="md-list md-ol">${items
        .map((item) => `<li>${formatInline(item)}</li>`)
        .join('')}</ol>`
      continue
    }

    const paragraph: string[] = []
    while (index < lines.length && lines[index].trim() !== '' && !isBlockStart(lines[index])) {
      paragraph.push(lines[index])
      index += 1
    }
    if (paragraph.length > 0) {
      html += `<p class="md-p">${paragraph.map((entry) => formatInline(entry)).join('<br>')}</p>`
    } else {
      // Defensive: never spin on a line the block parser could not classify.
      html += `<p class="md-p">${formatInline(line)}</p>`
      index += 1
    }
  }
  return html
}

export function clockTime(timestamp: number): string {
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

/** Short Chinese relative time used in rows, comments and headers. */
export function relativeTime(timestamp: number, now: number = Date.now()): string {
  if (!Number.isFinite(timestamp)) return ''
  const diff = Math.max(0, now - timestamp)
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  if (diff < minute) return '刚刚'
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`
  if (diff < 30 * day) return `${Math.floor(diff / (7 * day))} 周前`
  if (diff < 365 * day) return `${Math.floor(diff / (30 * day))} 个月前`
  return `${Math.floor(diff / (365 * day))} 年前`
}

/** Live indicator copy: "刚刚更新 · 每 2 秒自动更新" or "更新于 HH:mm · 每 2 秒自动更新". */
export function updatedIndicator(fetchedAt: number, now: number = Date.now()): string {
  const age = now - fetchedAt
  if (age >= 0 && age < 60_000) return '刚刚更新 · 每 2 秒自动更新'
  return `更新于 ${clockTime(fetchedAt)} · 每 2 秒自动更新`
}

export function rowSnippet(item: BoardItem): string | null {
  if (item.status === 'waiting') {
    return `等待：${item.waitText?.trim() || '等待中（未填写等待说明）'}`
  }
  if (item.status === 'needs_you' && item.questionText) {
    return `需要你：${item.questionText}`
  }
  return null
}

export function linkDescriptor(link: BoardLink): { label: string; href: string | null } {
  const ref = link.ref?.trim() ?? ''
  const title = link.title?.trim() ?? ''
  const kind = link.kind.toLowerCase()
  const numberRef = ref.match(/#(\d+)$/)?.[1]
  let label: string
  switch (kind) {
    case 'pr':
      label = numberRef ? `PR #${numberRef}` : ref ? `PR ${ref}` : 'PR'
      if (title) label = `${label} · ${title}`
      break
    case 'issue':
      label = numberRef ? `议题 #${numberRef}` : ref ? `议题 ${ref}` : '议题'
      if (title) label = `${label} · ${title}`
      break
    case 'automation':
      label = `自动化 · ${title || ref || '（无标题）'}`
      break
    case 'file':
      label = `文件 · ${title || ref || '（无标题）'}`
      break
    case 'dispatch':
      label = `任务 · ${title || ref || '（无标题）'}`
      break
    case 'url':
      label = title || ref || '链接'
      break
    default:
      label = title || ref || kind || '链接'
  }
  const href = isHttpUrl(ref) ? ref.trim() : isHttpUrl(title) ? title.trim() : null
  return { label, href }
}

/** Same snapshot content -> same signature. Ignores duration metadata so redraws stay quiet. */
export function snapshotSignature(snapshot: BoardSnapshot | null): string {
  if (!snapshot) return ''
  const { durationMs: _durationMs, stale: _stale, ...rest } = snapshot
  return JSON.stringify(rest)
}

export function describeError(error: unknown): string {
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

export function errorCode(error: unknown): string {
  return error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
    ? String((error as { code?: unknown }).code)
    : ''
}

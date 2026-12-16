import type { CardBlock, CardCalloutTone, CardDocument, CardRun } from './card-types'

/**
 * Card Markdown parser.
 *
 * Deliberately separate from the book exporter's inline `parseMarkdown`: cards
 * need block-level structure (code, tables, callouts, page breaks) that the
 * page designer never had to model, and the two features must be free to
 * diverge.
 */

const CALLOUT_TONES: Record<string, CardCalloutTone> = {
  TIP: 'tip', NOTE: 'note', INFO: 'note', WARNING: 'warn', WARN: 'warn', CAUTION: 'warn', IMPORTANT: 'warn',
}

const CALLOUT_TITLES: Record<CardCalloutTone, string> = {
  tip: '提示', note: '说明', warn: '注意',
}

interface InlinePattern {
  re: RegExp
  build: (match: RegExpExecArray) => CardRun[]
}

/**
 * Patterns are cloned with the `g` flag so `lastIndex` actually advances the
 * scan. Without it `exec` always restarts at 0 and the loop never terminates.
 */
const INLINE_PATTERNS: InlinePattern[] = ([
  // Inline math wins over emphasis/underscore rules: `$x_1 + y_2$` must stay
  // verbatim instead of turning into italic runs.
  { source: /\$(?!\s)((?:\\.|[^$\n\\])+?)(?<!\s)\$/, build: (match: RegExpExecArray) => [{ text: match[0] }] },
  { source: /`([^`\n]+)`/, build: (match: RegExpExecArray) => [{ text: match[1]!, code: true }] },
  { source: /\*\*([^\n]+?)\*\*/, build: (match: RegExpExecArray) => parseInline(match[1]!).map(run => ({ ...run, bold: true })) },
  { source: /__([^\n]+?)__/, build: (match: RegExpExecArray) => parseInline(match[1]!).map(run => ({ ...run, bold: true })) },
  { source: /~~([^\n]+?)~~/, build: (match: RegExpExecArray) => parseInline(match[1]!).map(run => ({ ...run, strike: true })) },
  { source: /==([^=\n]+?)==/, build: (match: RegExpExecArray) => parseInline(match[1]!).map(run => ({ ...run, highlight: true })) },
  { source: /\*([^*\n]+?)\*/, build: (match: RegExpExecArray) => parseInline(match[1]!).map(run => ({ ...run, italic: true })) },
  { source: /_([^_\n]+?)_/, build: (match: RegExpExecArray) => parseInline(match[1]!).map(run => ({ ...run, italic: true })) },
  { source: /!\[([^\]\n]*)\]\(([^)\s]+)\)/, build: (match: RegExpExecArray) => [{ text: match[1] || '', link: true }] },
  { source: /\[([^\]\n]+)\]\(([^)\s]+)\)/, build: (match: RegExpExecArray) => parseInline(match[1]!).map(run => ({ ...run, link: true })) },
] as Array<{ source: RegExp; build: (match: RegExpExecArray) => CardRun[] }>).map(pattern => ({
  build: pattern.build,
  re: new RegExp(pattern.source.source, 'g'),
}))

/** Splits one line of inline Markdown into styled runs. */
export function parseInline(text: string): CardRun[] {
  const runs: CardRun[] = []
  let cursor = 0
  while (cursor < text.length) {
    let best: { index: number; pattern: InlinePattern; match: RegExpExecArray } | null = null
    for (const pattern of INLINE_PATTERNS) {
      pattern.re.lastIndex = cursor
      const match = pattern.re.exec(text)
      if (!match || match.index < cursor || match[0].length === 0) continue
      if (!best || match.index < best.index) best = { index: match.index, pattern, match }
    }
    if (!best) break
    if (best.index > cursor) runs.push({ text: text.slice(cursor, best.index) })
    runs.push(...best.pattern.build(best.match))
    const next = best.index + best.match[0].length
    if (next <= cursor) break
    cursor = next
  }
  if (cursor < text.length) runs.push({ text: text.slice(cursor) })
  return mergeRuns(runs.filter(run => run.text.length > 0))
}

function mergeRuns(runs: CardRun[]): CardRun[] {
  const out: CardRun[] = []
  for (const run of runs) {
    const last = out.at(-1)
    if (last && sameStyle(last, run)) last.text += run.text
    else out.push({ ...run })
  }
  return out
}

function sameStyle(a: CardRun, b: CardRun): boolean {
  return Boolean(a.bold) === Boolean(b.bold)
    && Boolean(a.italic) === Boolean(b.italic)
    && Boolean(a.code) === Boolean(b.code)
    && Boolean(a.strike) === Boolean(b.strike)
    && Boolean(a.highlight) === Boolean(b.highlight)
    && Boolean(a.link) === Boolean(b.link)
}

export function plainText(runs: CardRun[]): string {
  return runs.map(run => run.text).join('')
}

const FENCE_RE = /^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/
const MATH_FENCE_RE = /^\s*\$\$\s*$/
const MATH_LINE_RE = /^\s*\$\$(.+?)\$\$\s*$/
const CALLOUT_FENCE_RE = /^\s*:::\s*([A-Za-z]*)\s*(.*)$/
const HEADING_RE = /^(#{1,6})\s+(.*)$/
const QUOTE_RE = /^\s*>\s?(.*)$/
const LIST_RE = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/
const DIVIDER_RE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/
const PAGEBREAK_RE = /^\s*=+\s*$/
const TABLE_SEPARATOR_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/
const IMAGE_RE = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/
const TASK_RE = /^\[([ xX])\]\s+(.*)$/

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells: string[] = []
  let buffer = ''
  let escaped = false
  for (const char of trimmed) {
    if (escaped) { buffer += char; escaped = false; continue }
    if (char === '\\') { escaped = true; continue }
    if (char === '|') { cells.push(buffer.trim()); buffer = ''; continue }
    buffer += char
  }
  cells.push(buffer.trim())
  return cells
}

function parseAlignments(line: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(line).map(cell => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) return 'center' as const
    if (right) return 'right' as const
    return 'left' as const
  })
}

function isBlockStart(line: string, next: string | undefined): boolean {
  if (!line.trim()) return true
  if (/^\s*<!--/.test(line)) return true
  if (/^\s*\$\$/.test(line)) return true
  if (FENCE_RE.test(line) || CALLOUT_FENCE_RE.test(line)) return true
  if (HEADING_RE.test(line) || QUOTE_RE.test(line)) return true
  if (DIVIDER_RE.test(line) || PAGEBREAK_RE.test(line)) return true
  if (IMAGE_RE.test(line)) return true
  if (LIST_RE.test(line)) return true
  if (line.includes('|') && next && TABLE_SEPARATOR_RE.test(next)) return true
  return false
}

export interface CardFrontMatter {
  [key: string]: string
}

/**
 * Splits a leading YAML front matter block off the document. It is metadata,
 * never content, so it must not be rendered as a rule plus paragraphs.
 * The block is only recognised when it actually contains `key: value` lines,
 * so a document that merely starts with a thematic break is left alone.
 */
export function splitFrontMatter(lines: string[]): { meta: CardFrontMatter; body: string[] } {
  const first = lines[0]?.replace(/^\uFEFF/, '').trim()
  if (first !== '---') return { meta: {}, body: lines }

  let end = -1
  for (let index = 1; index < lines.length; index++) {
    const trimmed = lines[index]!.trim()
    if (trimmed === '---' || trimmed === '...') { end = index; break }
  }
  if (end < 1) return { meta: {}, body: lines }

  const meta: CardFrontMatter = {}
  let pairs = 0
  for (const line of lines.slice(1, end)) {
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim())
    if (!match) continue
    pairs += 1
    let value = match[2]!.trim()
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1)
    }
    meta[match[1]!.toLowerCase()] = value
  }
  if (pairs === 0) return { meta: {}, body: lines }
  return { meta, body: lines.slice(end + 1) }
}

export function parseCardMarkdown(source: string): CardDocument {
  const { meta, body } = splitFrontMatter(source.replace(/\r\n?/g, '\n').split('\n'))
  const lines = body
  const blocks: CardBlock[] = []
  let index = 0

  const pushParagraph = (buffer: string[]) => {
    while (buffer.length && !buffer.at(-1)!.trim()) buffer.pop()
    if (!buffer.length) return
    blocks.push({ kind: 'paragraph', runs: parseInline(buffer.join('\n')) })
    buffer.length = 0
  }

  const paragraph: string[] = []

  while (index < lines.length) {
    const line = lines[index]!
    const next = lines[index + 1]

    if (!line.trim()) {
      pushParagraph(paragraph)
      index += 1
      continue
    }

    // HTML comments are metadata (for example `<!-- image width=692 -->`
    // written by the editor) and must never become visible card text.
    if (/^\s*<!--/.test(line)) {
      pushParagraph(paragraph)
      if (line.includes('-->')) {
        index += 1
      } else {
        index += 1
        while (index < lines.length && !lines[index]!.includes('-->')) index += 1
        if (index < lines.length) index += 1
      }
      continue
    }

    const mathLine = MATH_LINE_RE.exec(line)
    if (mathLine) {
      pushParagraph(paragraph)
      blocks.push({ kind: 'math', latex: mathLine[1]!.trim() })
      index += 1
      continue
    }

    if (MATH_FENCE_RE.test(line)) {
      pushParagraph(paragraph)
      const body: string[] = []
      index += 1
      while (index < lines.length && !MATH_FENCE_RE.test(lines[index]!)) {
        body.push(lines[index]!)
        index += 1
      }
      if (index < lines.length) index += 1
      const latex = body.join('\n').trim()
      if (latex) blocks.push({ kind: 'math', latex })
      continue
    }

    const fence = FENCE_RE.exec(line)
    if (fence) {
      pushParagraph(paragraph)
      const marker = fence[1]!
      const lang = fence[2] || ''
      const body: string[] = []
      index += 1
      while (index < lines.length && !lines[index]!.trimStart().startsWith(marker)) {
        body.push(lines[index]!)
        index += 1
      }
      if (index < lines.length) index += 1
      blocks.push({ kind: 'code', lang, lines: body.length ? body : [''] })
      continue
    }

    const calloutFence = CALLOUT_FENCE_RE.exec(line)
    if (calloutFence && !line.trim().startsWith('::::')) {
      pushParagraph(paragraph)
      const tone = CALLOUT_TONES[(calloutFence[1] || '').toUpperCase()] ?? 'note'
      const title = (calloutFence[2] || '').trim() || CALLOUT_TITLES[tone]
      const body: string[] = []
      index += 1
      while (index < lines.length && !/^\s*:::\s*$/.test(lines[index]!)) {
        body.push(lines[index]!)
        index += 1
      }
      if (index < lines.length) index += 1
      blocks.push({ kind: 'callout', tone, title, runs: parseInline(body.join('\n')) })
      continue
    }

    const heading = HEADING_RE.exec(line)
    if (heading) {
      pushParagraph(paragraph)
      const level = Math.min(3, heading[1]!.length) as 1 | 2 | 3
      blocks.push({ kind: 'heading', level, runs: parseInline(heading[2]!.trim()) })
      index += 1
      continue
    }

    if (PAGEBREAK_RE.test(line)) {
      pushParagraph(paragraph)
      blocks.push({ kind: 'pagebreak' })
      index += 1
      continue
    }

    if (DIVIDER_RE.test(line)) {
      pushParagraph(paragraph)
      blocks.push({ kind: 'divider' })
      index += 1
      continue
    }

    const image = IMAGE_RE.exec(line)
    if (image) {
      pushParagraph(paragraph)
      blocks.push({ kind: 'image', src: image[2]!, alt: image[1] || '' })
      index += 1
      continue
    }

    if (line.includes('|') && next && TABLE_SEPARATOR_RE.test(next) && next.includes('-')) {
      pushParagraph(paragraph)
      const headers = splitTableRow(line).map(parseInline)
      const align = parseAlignments(next)
      const rows: CardRun[][][] = []
      index += 2
      while (index < lines.length && lines[index]!.includes('|') && lines[index]!.trim()) {
        const cells = splitTableRow(lines[index]!)
        while (cells.length < headers.length) cells.push('')
        rows.push(cells.slice(0, headers.length).map(parseInline))
        index += 1
      }
      blocks.push({ kind: 'table', headers, align, rows })
      continue
    }

    if (QUOTE_RE.test(line)) {
      pushParagraph(paragraph)
      const body: string[] = []
      while (index < lines.length && QUOTE_RE.test(lines[index]!)) {
        body.push(QUOTE_RE.exec(lines[index]!)![1]!)
        index += 1
      }
      const marker = /^\[!(\w+)\]\s*(.*)$/.exec(body[0] ?? '')
      if (marker) {
        const tone = CALLOUT_TONES[marker[1]!.toUpperCase()] ?? 'note'
        const title = marker[2]?.trim() || CALLOUT_TITLES[tone]
        blocks.push({ kind: 'callout', tone, title, runs: parseInline(body.slice(1).join('\n')) })
      } else {
        blocks.push({ kind: 'quote', runs: parseInline(body.join('\n')) })
      }
      continue
    }

    const list = LIST_RE.exec(line)
    if (list) {
      pushParagraph(paragraph)
      const indent = list[1]!.replace(/\t/g, '  ').length
      const depth = Math.min(3, Math.floor(indent / 2))
      const ordered = /\d/.test(list[2]!)
      const start = ordered ? Number.parseInt(list[2]!, 10) : 1
      let content = list[3]!.trim()
      let checked: boolean | undefined
      const task = TASK_RE.exec(content)
      if (task) {
        checked = task[1] !== ' '
        content = task[2]!
      }
      index += 1
      // Continuation lines belong to the same item until a blank line.
      while (index < lines.length && lines[index]!.trim() && !isBlockStart(lines[index]!, lines[index + 1])) {
        content += `\n${lines[index]!.trim()}`
        index += 1
      }
      blocks.push({ kind: 'list', ordered, start, depth, checked, runs: parseInline(content) })
      continue
    }

    paragraph.push(line)
    index += 1
  }
  pushParagraph(paragraph)

  return { blocks, title: deriveTitle(blocks, meta) }
}

function deriveTitle(blocks: CardBlock[], meta: CardFrontMatter): string {
  // Front matter wins: it is the only place an author can name the card
  // independently of the first heading.
  for (const key of ['title', 'name', 'heading']) {
    const value = meta[key]?.trim()
    if (value) return value
  }
  for (const block of blocks) {
    if (block.kind === 'heading') {
      const text = plainText(block.runs).trim()
      if (text) return text
    }
  }
  for (const block of blocks) {
    if (block.kind === 'paragraph') {
      const text = plainText(block.runs).replace(/\s+/g, ' ').trim()
      if (text) return text.slice(0, 40)
    }
  }
  return '分享卡片'
}

/** Filesystem-safe stem for exported images. */
export function cardFileStem(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
  return cleaned || '分享卡片'
}

export interface MarkdownRun {
  text: string
  bold?: boolean
  italic?: boolean
  code?: boolean
  strike?: boolean
}

export type MarkdownBlock =
  | { type: 'heading'; level: number; runs: MarkdownRun[] }
  | { type: 'paragraph' | 'bullet' | 'ordered' | 'quote'; runs: MarkdownRun[]; start?: number }
  | { type: 'hr' }

function mergeRuns(runs: MarkdownRun[]): MarkdownRun[] {
  const merged: MarkdownRun[] = []
  for (const run of runs) {
    if (!run.text) continue
    const last = merged.at(-1)
    if (last && Boolean(last.bold) === Boolean(run.bold) && Boolean(last.italic) === Boolean(run.italic)
      && Boolean(last.code) === Boolean(run.code) && Boolean(last.strike) === Boolean(run.strike)) {
      last.text += run.text
    } else {
      merged.push({ ...run })
    }
  }
  return merged
}

/** Inline markdown: bold, italic, strike, inline code and links (label only). */
export function parseMarkdownInline(source: string, style: Omit<MarkdownRun, 'text'> = {}): MarkdownRun[] {
  const runs: MarkdownRun[] = []
  let buffer = ''
  const flush = () => {
    if (buffer) {
      runs.push({ text: buffer, ...style })
      buffer = ''
    }
  }
  let index = 0
  while (index < source.length) {
    const rest = source.slice(index)
    if (rest[0] === '\\' && rest.length > 1) {
      buffer += rest[1]
      index += 2
      continue
    }
    const code = /^`([^`\n]+)`/.exec(rest)
    if (code) {
      flush()
      runs.push({ text: code[1], ...style, code: true })
      index += code[0].length
      continue
    }
    const bold = /^\*\*([\s\S]+?)\*\*/.exec(rest) || /^__([\s\S]+?)__/.exec(rest)
    if (bold) {
      flush()
      runs.push(...parseMarkdownInline(bold[1], { ...style, bold: true }))
      index += bold[0].length
      continue
    }
    const strike = /^~~([\s\S]+?)~~/.exec(rest)
    if (strike) {
      flush()
      runs.push(...parseMarkdownInline(strike[1], { ...style, strike: true }))
      index += strike[0].length
      continue
    }
    const italic = /^\*([^*\n]+?)\*/.exec(rest) || /^_([^_\n]+?)_/.exec(rest)
    if (italic) {
      flush()
      runs.push(...parseMarkdownInline(italic[1], { ...style, italic: true }))
      index += italic[0].length
      continue
    }
    const link = /^\[([^\]]+)\]\([^)]*\)/.exec(rest)
    if (link) {
      flush()
      runs.push(...parseMarkdownInline(link[1], style))
      index += link[0].length
      continue
    }
    buffer += source[index]
    index += 1
  }
  flush()
  return mergeRuns(runs)
}

/** Block markdown used by both the canvas preview and the exported page image. */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = []
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) continue
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      blocks.push({ type: 'hr' })
      continue
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, runs: parseMarkdownInline(heading[2].trim()) })
      continue
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (bullet) {
      blocks.push({ type: 'bullet', runs: parseMarkdownInline(bullet[1].trim()) })
      continue
    }
    const ordered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
    if (ordered) {
      blocks.push({ type: 'ordered', start: Number(ordered[1]), runs: parseMarkdownInline(ordered[2].trim()) })
      continue
    }
    const quote = /^\s*>\s?(.*)$/.exec(line)
    if (quote) {
      blocks.push({ type: 'quote', runs: parseMarkdownInline(quote[1].trim()) })
      continue
    }
    blocks.push({ type: 'paragraph', runs: parseMarkdownInline(line.trim()) })
  }
  return blocks
}

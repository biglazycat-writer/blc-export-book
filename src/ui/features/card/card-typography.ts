import type { CardLine, CardRun, CardToken } from './card-types'

export type Measure = (text: string, font: string) => number

/** Characters that may not begin a line (CJK kinsoku shori). */
const NO_START = /^[，。、：；！？）」』》〉】〕〗”’,.!?;:\])…—~·%‰°℃℉]$/
/** Characters that may not end a line. */
const NO_END = /^[（「『《〈【〔〖“‘(\[]$/
const CLOSE_CJK = /^[，。、：；！？）」』》〉】〕〗”’]$/
const OPEN_CJK = /^[（「『《〈【〔〖“‘]$/

/** Latin/number runs stay whole so words are never split mid-way. */
const TOKEN_RE = /\n|[A-Za-z0-9][A-Za-z0-9'’._\-/@#%&+]*|[ \t]+|[\s\S]/gu

export function charCount(text: string): number {
  let count = 0
  for (const _ of text) count += 1
  return count
}

/** Composes a Canvas `font` shorthand; the same string is used to measure and to draw. */
export function fontString(size: number, weight: number, italic: boolean, family: string): string {
  return `${italic ? 'italic ' : ''}${weight} ${Math.round(size * 100) / 100}px ${family}`
}

export function tokenize(runs: CardRun[]): CardToken[] {
  const tokens: CardToken[] = []
  for (const run of runs) {
    for (const match of run.text.matchAll(TOKEN_RE)) {
      const text = match[0]
      if (text === '\n') {
        tokens.push({ text: '\n', space: false, run: { ...run, text: '' } })
        continue
      }
      tokens.push({ text, space: /^[ \t]+$/.test(text), run })
    }
  }
  return tokens
}

/** Optical kerning between two adjacent full-width CJK punctuation marks. */
export function punctuationKerning(
  prev: string, next: string, prevWidth: number, nextWidth: number,
): number {
  const prevClose = CLOSE_CJK.test(prev)
  const nextClose = CLOSE_CJK.test(next)
  const prevOpen = OPEN_CJK.test(prev)
  const nextOpen = OPEN_CJK.test(next)
  if (prevClose && nextClose) return -prevWidth * 0.38
  if (prevClose && nextOpen) return -Math.min(prevWidth, nextWidth) * 0.36
  if (prevOpen && nextOpen) return -prevWidth * 0.32
  return 0
}

export function tokenWidth(token: CardToken, measure: Measure, font: string, letterSpacing: number): number {
  if (token.text === '\n') return 0
  const base = measure(token.text, font)
  return letterSpacing === 0 ? base : base + letterSpacing * charCount(token.text)
}

export interface WrapOptions {
  maxWidth: number
  measure: Measure
  fontFor: (run: CardRun) => string
  letterSpacing: number
}

/**
 * Greedy line breaking with CJK kinsoku and punctuation kerning.
 * A hard `\n` token always starts a new line.
 */
export function wrapTokens(tokens: CardToken[], options: WrapOptions): CardLine[] {
  const { maxWidth, measure, fontFor, letterSpacing } = options
  const lines: CardLine[] = []
  let current: CardToken[] = []
  let currentWidth = 0

  const widthOf = (token: CardToken) => tokenWidth(token, measure, fontFor(token.run), letterSpacing)

  const flush = () => {
    while (current.length && current.at(-1)!.space) {
      currentWidth -= widthOf(current.pop()!)
    }
    lines.push({ tokens: current, width: Math.max(0, currentWidth), indent: 0 })
    current = []
    currentWidth = 0
  }

  /** A single unbreakable token wider than the measure breaks per glyph. */
  const breakByGlyph = (token: CardToken) => {
    let built = ''
    let builtWidth = 0
    for (const char of token.text) {
      const piece = { ...token, text: char }
      const charWidth = widthOf(piece)
      if (built && builtWidth + charWidth > maxWidth) {
        lines.push({ tokens: [{ ...token, text: built }], width: builtWidth, indent: 0 })
        built = char
        builtWidth = charWidth
      } else {
        built += char
        builtWidth += charWidth
      }
    }
    if (built) {
      current = [{ ...token, text: built }]
      currentWidth = builtWidth
    }
  }

  const startLine = (token: CardToken, width: number) => {
    if (width > maxWidth && !token.space && charCount(token.text) > 1) {
      breakByGlyph(token)
      return
    }
    current = [token]
    currentWidth = width
  }

  for (const token of tokens) {
    if (token.text === '\n') { flush(); continue }
    if (current.length === 0 && token.space) continue

    const tokenW = widthOf(token)

    if (current.length === 0) {
      startLine(token, tokenW)
      continue
    }

    const prev = current.at(-1)!
    const kerning = !prev.space && !token.space
      ? punctuationKerning(prev.text, token.text, widthOf(prev), tokenW)
      : 0

    if (currentWidth + tokenW + kerning > maxWidth + 0.5) {
      if (NO_START.test(token.text) && current.length > 1) {
        // Pull the preceding glyph down so the punctuation is not orphaned.
        const carried = current.pop()!
        currentWidth -= widthOf(carried)
        flush()
        current = [carried, token]
        currentWidth = widthOf(carried) + tokenW
          + punctuationKerning(carried.text, token.text, widthOf(carried), tokenW)
        continue
      }
      if (NO_END.test(prev.text) && current.length > 1) {
        // Never leave an opening bracket dangling at the line end.
        const opening = current.pop()!
        currentWidth -= widthOf(opening)
        flush()
        current = [opening]
        currentWidth = widthOf(opening)
        if (!token.space) {
          current.push(token)
          currentWidth += tokenW + punctuationKerning(opening.text, token.text, widthOf(opening), tokenW)
        }
        continue
      }
      flush()
      if (token.space) continue
      startLine(token, tokenW)
      continue
    }

    current.push(token)
    currentWidth += tokenW + kerning
  }

  if (current.length) flush()
  return lines
}

import { describe, expect, it } from 'vitest'
import { charCount, fontString, punctuationKerning, tokenize, wrapTokens, type Measure } from './card-typography'

/** Deterministic width model: CJK = 1em, everything else = 0.52em. */
const measure: Measure = (text, font) => {
  const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 16)
  let width = 0
  for (const char of text) {
    width += /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(char) ? size : size * 0.52
  }
  return width
}

const wrap = (text: string, maxWidth: number, size = 20, letterSpacing = 0) =>
  wrapTokens(tokenize([{ text }]), {
    maxWidth,
    measure,
    fontFor: () => fontString(size, 400, false, 'sans'),
    letterSpacing,
  })

describe('card typography tokens', () => {
  it('splits CJK per character but keeps latin words whole', () => {
    const tokens = tokenize([{ text: '你好 world 42' }])
    expect(tokens.map(token => token.text)).toEqual(['你', '好', ' ', 'world', ' ', '42'])
  })

  it('keeps C# and F# as single words', () => {
    const tokens = tokenize([{ text: 'C# 与 F#' }])
    expect(tokens.map(token => token.text)).toEqual(['C#', ' ', '与', ' ', 'F#'])
  })

  it('emits a break token for hard newlines', () => {
    const tokens = tokenize([{ text: 'a\nb' }])
    expect(tokens.map(token => token.text)).toEqual(['a', '\n', 'b'])
  })

  it('counts code points, not UTF-16 units', () => {
    expect(charCount('𠮷野')).toBe(2)
  })
})

describe('card typography wrapping', () => {
  it('never exceeds the measure', () => {
    const lines = wrap('中文排版需要认真对待每一行的宽度', 20 * 4)
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines) expect(line.width).toBeLessThanOrEqual(20 * 4 + 0.5)
  })

  it('honours explicit newlines', () => {
    const lines = wrap('第一行\n第二行', 20 * 20)
    expect(lines).toHaveLength(2)
    expect(lines[0]!.tokens.map(token => token.text).join('')).toBe('第一行')
  })

  it('pulls the previous glyph down so closing punctuation never starts a line', () => {
    const lines = wrap('一二三。四', 20 * 3)
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines) {
      const text = line.tokens.map(token => token.text).join('')
      expect(text.startsWith('。')).toBe(false)
    }
  })

  it('does not leave an opening bracket at the end of a line', () => {
    const lines = wrap('一二三（四', 20 * 3)
    for (const line of lines) {
      const text = line.tokens.map(token => token.text).join('')
      expect(text.endsWith('（')).toBe(false)
    }
  })

  it('breaks a single unbreakable token by glyph in a narrow measure', () => {
    const lines = wrap('https://example.com/very/long/path', 20 * 3)
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines) expect(line.width).toBeLessThanOrEqual(20 * 3 + 0.5)
  })

  it('drops trailing spaces instead of reserving their width', () => {
    const lines = wrap('abc   ', 20 * 20)
    expect(lines).toHaveLength(1)
    expect(lines[0]!.tokens.at(-1)!.space).toBe(false)
  })
})

describe('card punctuation kerning', () => {
  it('tightens two closing marks', () => {
    expect(punctuationKerning('」', '，', 100, 100)).toBeLessThan(0)
  })

  it('tightens a closing mark followed by an opening mark', () => {
    expect(punctuationKerning('。', '「', 100, 100)).toBeLessThan(0)
  })

  it('leaves ordinary characters alone', () => {
    expect(punctuationKerning('你', '好', 100, 100)).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import { parseMarkdown, parseMarkdownInline } from './markdown'

describe('markdown', () => {
  it('parses inline emphasis, code, strike and links', () => {
    expect(parseMarkdownInline('普通 **粗体** 和 *斜体* 与 `code`')).toEqual([
      { text: '普通 ' },
      { text: '粗体', bold: true },
      { text: ' 和 ' },
      { text: '斜体', italic: true },
      { text: ' 与 ' },
      { text: 'code', code: true },
    ])
    expect(parseMarkdownInline('~~删掉~~ [链接](https://example.com)')).toEqual([
      { text: '删掉', strike: true },
      { text: ' 链接' },
    ])
    expect(parseMarkdownInline('**粗 *斜* 体**')).toEqual([
      { text: '粗 ', bold: true },
      { text: '斜', bold: true, italic: true },
      { text: ' 体', bold: true },
    ])
  })

  it('parses headings, lists, quotes, rules and paragraphs', () => {
    expect(parseMarkdown('# 标题\n- 一\n- 二\n1. 首\n> 引用\n---\n正文')).toEqual([
      { type: 'heading', level: 1, runs: [{ text: '标题' }] },
      { type: 'bullet', runs: [{ text: '一' }] },
      { type: 'bullet', runs: [{ text: '二' }] },
      { type: 'ordered', start: 1, runs: [{ text: '首' }] },
      { type: 'quote', runs: [{ text: '引用' }] },
      { type: 'hr' },
      { type: 'paragraph', runs: [{ text: '正文' }] },
    ])
  })

  it('keeps escaped markers as plain text', () => {
    expect(parseMarkdownInline('\\*不是斜体\\*')).toEqual([{ text: '*不是斜体*' }])
  })
})

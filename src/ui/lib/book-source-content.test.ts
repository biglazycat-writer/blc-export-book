import { describe, expect, it } from 'vitest'
import { bookSourceDocument } from './book-source-content'

const lines = ["# 标题文字","- 列表文字","**原样保留**","---","![示例](pic.png)","[链接](https://example.test/)","```txt","保留标记","```"]

describe('book source parsing', () => {

  it('keeps verse lines, original indentation and literal punctuation in each TXT stanza', () => {
    const doc = bookSourceDocument('岸边\r\n　　**灯火**\r\n \r\n\r\n# 倒影\r\n', '短诗.TXT', true)
    expect(doc.content).toEqual([
      { type: 'paragraph', attrs: { textAlign: 'left' }, content: [
        { type: 'text', text: '岸边' },
        { type: 'hardBreak' },
        { type: 'text', text: '　　**灯火**' },
      ] },
      { type: 'paragraph', attrs: { textAlign: 'left' }, content: [{ type: 'text', text: '# 倒影' }] },
    ])
  })

  it('treats every TXT line as literal text, including Markdown-like punctuation', () => {
    const doc = bookSourceDocument(lines.join('\r\n'), '分卷/章节.TXT')
    expect(doc.content).toEqual(lines.map(text => ({
      type: 'paragraph',
      content: [{ type: 'text', text }],
    })))
    const markdown = bookSourceDocument(lines.join('\n'), '分卷/章节.md')
    expect(markdown.content).not.toEqual(doc.content)
  })

  it('reads workspace metadata separately and retains literal delimiters elsewhere', () => {
    expect(bookSourceDocument('\uFEFF---\r\nid: workspace-file\r\nrevision: 1\r\ncreated_at: 2026-12-11\r\n---\r\n\r\n', '空.txt').content).toEqual([])
    const literal = ['---', 'name: value', '---', '实际文字']
    expect(bookSourceDocument(literal.join('\n'), 'plain.txt').content).toEqual(
      literal.map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
    )
  })
})

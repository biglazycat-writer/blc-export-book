import { describe, expect, it } from 'vitest'
import { cardFileStem, parseCardMarkdown, parseInline, plainText } from './card-markdown'

describe('card markdown inline', () => {
  it('parses emphasis, code, strike, highlight and links into styled runs', () => {
    const runs = parseInline('普通 **粗** *斜* `code` ~~删~~ ==亮== [链接](https://a.b)')
    expect(runs.map(run => run.text)).toEqual(['普通 ', '粗', ' ', '斜', ' ', 'code', ' ', '删', ' ', '亮', ' ', '链接'])
    expect(runs[1]!.bold).toBe(true)
    expect(runs[3]!.italic).toBe(true)
    expect(runs[5]!.code).toBe(true)
    expect(runs[7]!.strike).toBe(true)
    expect(runs[9]!.highlight).toBe(true)
    expect(runs[11]!.link).toBe(true)
  })

  it('keeps a hash without a space as plain text', () => {
    const runs = parseInline('C# 与 F#')
    expect(runs).toHaveLength(1)
    expect(runs[0]!.text).toBe('C# 与 F#')
  })

  it('merges adjacent runs with identical styling', () => {
    const runs = parseInline('a**b**c')
    expect(runs.map(run => [run.text, Boolean(run.bold)])).toEqual([['a', false], ['b', true], ['c', false]])
  })

  it('keeps inline math verbatim instead of applying emphasis rules', () => {
    const runs = parseInline('质能方程 $E = mc^2$ 与 $a_1 + b_2$')
    const text = runs.map(run => run.text).join('')
    expect(text).toBe('质能方程 $E = mc^2$ 与 $a_1 + b_2$')
    expect(runs.some(run => run.italic)).toBe(false)
  })
})

describe('card markdown blocks', () => {
  it('reads headings, paragraphs, quotes, dividers and page breaks', () => {
    const doc = parseCardMarkdown([
      '# 标题',
      '',
      '第一段',
      '',
      '> 引用',
      '',
      '---',
      '',
      '===',
      '',
      '## 第二节',
    ].join('\n'))
    expect(doc.blocks.map(block => block.kind)).toEqual([
      'heading', 'paragraph', 'quote', 'divider', 'pagebreak', 'heading',
    ])
    expect(doc.title).toBe('标题')
  })

  it('clamps heading depth to three levels', () => {
    const doc = parseCardMarkdown('#### 很深\n##### 更深')
    expect(doc.blocks.map(block => (block.kind === 'heading' ? block.level : 0))).toEqual([3, 3])
  })

  it('parses fenced code without interpreting its content', () => {
    const doc = parseCardMarkdown(['```ts', 'const a = 1', '**不是粗体**', '```'].join('\n'))
    const block = doc.blocks[0]!
    expect(block.kind).toBe('code')
    if (block.kind !== 'code') throw new Error('expected code')
    expect(block.lang).toBe('ts')
    expect(block.lines).toEqual(['const a = 1', '**不是粗体**'])
  })

  it('parses display math fences and single-line formulas', () => {
    const doc = parseCardMarkdown(['$$', 'E = mc^2', '$$', '', '$$a^2 + b^2 = c^2$$'].join('\n'))
    const math = doc.blocks.filter(block => block.kind === 'math')
    expect(math).toHaveLength(2)
    if (math[0]!.kind !== 'math' || math[1]!.kind !== 'math') throw new Error('expected math')
    expect(math[0]!.latex).toBe('E = mc^2')
    expect(math[1]!.latex).toBe('a^2 + b^2 = c^2')
  })

  it('reads a blockquote callout marker', () => {
    const doc = parseCardMarkdown(['> [!TIP] 小技巧', '> 先写标题'].join('\n'))
    const block = doc.blocks[0]!
    expect(block.kind).toBe('callout')
    if (block.kind !== 'callout') throw new Error('expected callout')
    expect(block.tone).toBe('tip')
    expect(block.title).toBe('小技巧')
    expect(plainText(block.runs)).toBe('先写标题')
  })

  it('reads a fenced callout with a default title', () => {
    const doc = parseCardMarkdown(['::: warn', '注意身体', ':::'].join('\n'))
    const block = doc.blocks[0]!
    expect(block.kind).toBe('callout')
    if (block.kind !== 'callout') throw new Error('expected callout')
    expect(block.tone).toBe('warn')
    expect(block.title).toBe('注意')
  })

  it('reads nested, ordered and task lists', () => {
    const doc = parseCardMarkdown([
      '- 第一项',
      '  - 子项',
      '1. 有序',
      '- [x] 已完成',
      '- [ ] 未完成',
    ].join('\n'))
    const lists = doc.blocks.filter(block => block.kind === 'list')
    expect(lists).toHaveLength(5)
    const [first, second, third, done, todo] = lists as Array<Extract<typeof lists[number], { kind: 'list' }>>
    expect(first!.depth).toBe(0)
    expect(second!.depth).toBe(1)
    expect(third!.ordered).toBe(true)
    expect(third!.start).toBe(1)
    expect(done!.checked).toBe(true)
    expect(todo!.checked).toBe(false)
  })

  it('reads a table with alignment hints', () => {
    const doc = parseCardMarkdown([
      '| 名称 | 数量 | 备注 |',
      '| :--- | ---: | :---: |',
      '| 苹果 | 3 | 甜 |',
      '| 梨 | 12 | 脆 |',
    ].join('\n'))
    const block = doc.blocks[0]!
    expect(block.kind).toBe('table')
    if (block.kind !== 'table') throw new Error('expected table')
    expect(block.headers.map(plainText)).toEqual(['名称', '数量', '备注'])
    expect(block.align).toEqual(['left', 'right', 'center'])
    expect(block.rows).toHaveLength(2)
    expect(block.rows[1]!.map(plainText)).toEqual(['梨', '12', '脆'])
  })

  it('pads short table rows to the header width', () => {
    const doc = parseCardMarkdown(['| a | b |', '| --- | --- |', '| 1 |'].join('\n'))
    const block = doc.blocks[0]!
    if (block.kind !== 'table') throw new Error('expected table')
    expect(block.rows[0]).toHaveLength(2)
    expect(plainText(block.rows[0]![1]!)).toBe('')
  })

  it('reads standalone images', () => {
    const doc = parseCardMarkdown('![封面](images/a.png)')
    const block = doc.blocks[0]!
    expect(block.kind).toBe('image')
    if (block.kind !== 'image') throw new Error('expected image')
    expect(block.src).toBe('images/a.png')
    expect(block.alt).toBe('封面')
  })

  it('ignores editor image-marker comments instead of rendering them as text', () => {
    const doc = parseCardMarkdown(['<!-- image width=692 -->', '![西街](%E8%A5%BF%E8%A1%97.png)'].join('\n'))
    expect(doc.blocks).toHaveLength(1)
    const block = doc.blocks[0]!
    expect(block.kind).toBe('image')
    if (block.kind !== 'image') throw new Error('expected image')
    expect(block.src).toBe('%E8%A5%BF%E8%A1%97.png')
    expect(block.alt).toBe('西街')
  })

  it('derives the title from the first heading, then the first paragraph', () => {
    expect(parseCardMarkdown('前言文字\n\n# 正式标题').title).toBe('正式标题')
    expect(parseCardMarkdown('只有正文\n\n更多').title).toBe('只有正文')
    expect(parseCardMarkdown('').title).toBe('分享卡片')
  })
})

describe('card front matter', () => {
  it('drops a leading YAML block instead of rendering it', () => {
    const doc = parseCardMarkdown([
      '---',
      'title: 我的标题',
      'author: 大懒猫',
      '---',
      '',
      '正文第一段。',
    ].join('\n'))
    expect(doc.blocks.map(block => block.kind)).toEqual(['paragraph'])
    expect(plainText((doc.blocks[0] as { runs: ReturnType<typeof parseInline> }).runs)).toBe('正文第一段。')
    expect(doc.title).toBe('我的标题')
  })

  it('supports quoted values and the ... terminator', () => {
    const doc = parseCardMarkdown(['---', 'title: "带引号的标题"', '...', '正文'].join('\n'))
    expect(doc.title).toBe('带引号的标题')
    expect(doc.blocks).toHaveLength(1)
  })

  it('ignores front matter that has no key/value lines', () => {
    const doc = parseCardMarkdown(['---', '', '正文'].join('\n'))
    expect(doc.blocks.map(block => block.kind)).toEqual(['divider', 'paragraph'])
  })

  it('leaves an unclosed fence alone', () => {
    const doc = parseCardMarkdown(['---', 'title: x', '', '正文'].join('\n'))
    expect(doc.blocks[0]!.kind).toBe('divider')
  })

  it('does not treat a mid-document rule as front matter', () => {
    const doc = parseCardMarkdown(['正文', '', '---', 'title: x', '---', '', '后文'].join('\n'))
    expect(doc.blocks.map(block => block.kind)).toEqual(['paragraph', 'divider', 'paragraph', 'divider', 'paragraph'])
    expect(doc.title).toBe('正文')
  })

  it('keeps workspace metadata blocks out of the body', () => {
    const doc = parseCardMarkdown([
      '---', 'id: abc', 'revision: 3', 'created_at: 2026-01-01', '---', '', '# 标题', '', '正文',
    ].join('\n'))
    expect(doc.blocks.map(block => block.kind)).toEqual(['heading', 'paragraph'])
    expect(doc.title).toBe('标题')
  })

  it('strips a byte order mark before the fence', () => {
    const doc = parseCardMarkdown(['\uFEFF---', 'title: 带 BOM', '---', '正文'].join('\n'))
    expect(doc.title).toBe('带 BOM')
    expect(doc.blocks).toHaveLength(1)
  })
})

describe('card file stem', () => {
  it('strips characters that break file names', () => {
    expect(cardFileStem('a/b:c*d?e"f<g>h|i')).toBe('a b c d e f g h i')
  })

  it('falls back when the title is empty', () => {
    expect(cardFileStem('   ')).toBe('分享卡片')
  })

  it('caps the stem length', () => {
    expect(cardFileStem('长'.repeat(80)).length).toBe(40)
  })
})

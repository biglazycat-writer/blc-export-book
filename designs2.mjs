import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'

const require_ = createRequire(import.meta.url)
const { createTypstCompiler, loadFonts } = await import('@myriaddreamin/typst.ts')
const { CompileFormatEnum } = await import('@myriaddreamin/typst.ts/compiler')
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')

const wasm = new Uint8Array(readFileSync(require_.resolve('@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm')))
const fontFile = rel => new Uint8Array(readFileSync(require_.resolve(rel)))
const projectFile = rel => new Uint8Array(readFileSync(`./${rel}`))

const compiler = createTypstCompiler()
await compiler.init({
  beforeBuild: [loadFonts([
    fontFile('@expo-google-fonts/noto-serif-sc/400Regular/NotoSerifSC_400Regular.ttf'),
    fontFile('@expo-google-fonts/noto-serif-sc/700Bold/NotoSerifSC_700Bold.ttf'),
    projectFile('assets/fonts/typesetting/NotoSansSC-Bold-Subset.ttf'),
    projectFile('assets/fonts/typesetting/LXGWWenKai-Regular.ttf'),
    projectFile('assets/fonts/typesetting/LXGWWenKai-Medium.ttf'),
    projectFile('assets/fonts/typesetting/SmileySans-Oblique.ttf'),
    fontFile('@expo-google-fonts/noto-emoji/400Regular/NotoEmoji_400Regular.ttf'),
    fontFile('@expo-google-fonts/noto-sans-mono/400Regular/NotoSansMono_400Regular.ttf'),
  ], { assets: false })],
  getModule: () => wasm,
})

const SERIF = '("Noto Serif SC", "Noto Emoji")'
const SANS = '("Noto Sans SC", "Noto Serif SC")'
const KAI = '("LXGW WenKai", "Noto Serif SC")'

const page = (w, h, bg, body) => `#set page(width: ${w}mm, height: ${h}mm, margin: 0pt)
#set par(leading: 1.4em, spacing: 0pt, justify: false, first-line-indent: 0em)
#set text(font: ${SERIF}, size: 11pt, fill: rgb("#20252a"), lang: "zh")
#block(width: 100%, height: 100%, fill: rgb("${bg}"))[
${body}
]
`

const at = (x, y, body) => `#place(top + left, dx: ${x}mm, dy: ${y}mm)[${body}]`
const rect = (x, y, w, h, color) => at(x, y, `#rect(width: ${w}mm, height: ${h}mm, fill: rgb("${color}"))`)
const circle = (cx, cy, r, color) => at(cx - r, cy - r, `#circle(radius: ${r}mm, fill: rgb("${color}"))`)
const ring = (cx, cy, r, color, w = 0.6) => at(cx - r, cy - r, `#circle(radius: ${r}mm, stroke: ${w}pt + rgb("${color}"))`)
const title = (size, text, color = '#20252a', font = SERIF) => `#text(font: ${font}, size: ${size}pt, weight: "bold", fill: rgb("${color}"))[${text}]`
const sub = (size, text, color = '#6b7480') => `#text(size: ${size}pt, fill: rgb("${color}"))[${text}]`
const auth = (size, text, color = '#20252a') => `#text(size: ${size}pt, tracking: 0.04em, fill: rgb("${color}"))[${text}]`

/** 一排「文字条」：模拟正文行，宽度可逐行变化。 */
const bars = (x, y, w, count, { gap = 3.4, h = 1.1, color = '#c6ccd2', taper = true } = {}) =>
  Array.from({ length: count }, (_, i) => {
    const last = i === count - 1
    const width = taper && last ? w * 0.55 : w
    return rect(x, y + i * gap, width, h, color)
  }).join('\n')

function fan({ from = 180, to = 270, r2 = 120, n = 46, width = 1.7, a = '#176b70', b = '#dcecec' }) {
  const mix = t => {
    const ch = (hex, i) => parseInt(hex.slice(i, i + 2), 16)
    return '#' + [1, 3, 5].map(i => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t).toString(16).padStart(2, '0')).join('')
  }
  return `#place(bottom + right)[#block(width: 0pt, height: 0pt)[\n${Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1)
    const ang = (to - (to - from) * t) * Math.PI / 180
    const p = r => `${(Math.cos(ang) * r).toFixed(2)}mm, ${(Math.sin(ang) * r).toFixed(2)}mm`
    return `#line(start: (${p(0)}), end: (${p(r2)}), stroke: ${width}mm + rgb("${mix(t)}"))`
  }).join('\n')}\n]]`
}

const BOOK = { title: '微信公众号', subtitle: '从零开始的选题、写作与运营', author: '大懒猫' }
const D = []

// 1 基础 A4 —— 稿纸：下半页整片横线，像一叠稿纸
D.push({
  id: '1-basic', w: 210, h: 297, bg: '#fbfaf7',
  body: `${Array.from({ length: 19 }, (_, i) => rect(24, 156 + i * 7, 162, 0.32, '#d9d5cc')).filter((_, i) => Math.abs(156 + i * 7 - 266) > 4).join('\n')}
${rect(24, 148, 46, 1.6, '#20252a')}
${at(24, 62, `
  ${title(31, BOOK.title)}
  #v(7mm)
  ${sub(12.5, BOOK.subtitle)}
`)}
${at(24, 268, auth(10.5, BOOK.author))}`,
})

// 2 中文书稿 —— 界格：竖线分栏 + 版心内的书名
D.push({
  id: '2-songting', w: 148, h: 210, bg: '#f7f2e7',
  body: `${Array.from({ length: 7 }, (_, i) => rect(16 + i * 19, 112, 0.35, 74, '#cdbb9b')).join('\n')}
${rect(16, 112, 118, 0.5, '#cdbb9b')}
${rect(16, 186, 118, 0.5, '#cdbb9b')}
${at(22, 44, `
  ${title(23, BOOK.title, '#25201a')}
  #v(6mm)
  ${sub(10, BOOK.subtitle, '#6d5f48')}
`)}
${at(22, 84, `#rect(width: 10mm, height: 1pt, fill: rgb("#9c3b2c"))`)}
${at(22, 94, auth(9.5, BOOK.author, '#3c332a'))}`,
})

// 3 教材 —— 书脊竖带 + 大扇形（保留你选的那版）
D.push({
  id: '3-neat', w: 210, h: 297, bg: '#ffffff',
  body: `${rect(0, 0, 7, 297, '#176b70')}
${fan({ r2: 120, width: 1.7 })}
${at(34, 84, `
  ${title(32, BOOK.title, '#20252a', SANS)}
  #v(7mm)
  ${sub(13, BOOK.subtitle)}
  #v(8mm)
  #rect(width: 26mm, height: 2.4pt, fill: rgb("#176b70"))
`)}
${at(34, 258, auth(10.5, BOOK.author))}`,
})

// 4 长篇小说 —— 红色山体 + 落日 + 反白书名
D.push({
  id: '4-wonderous', w: 176, h: 250, bg: '#f4f1ea',
  body: `#place(top + left, dx: 0mm, dy: 0mm)[#polygon(fill: rgb("#b8342a"), (0mm, 158mm), (92mm, 104mm), (176mm, 132mm), (176mm, 250mm), (0mm, 250mm))]
#place(top + left, dx: 0mm, dy: 0mm)[#polygon(fill: rgb("#8f241c"), (92mm, 104mm), (176mm, 132mm), (176mm, 250mm), (104mm, 250mm))]
${circle(46, 118, 24, '#1b1b1b')}
${at(20, 178, `
  ${title(27, BOOK.title, '#ffffff')}
  #v(6mm)
  ${sub(11, BOOK.subtitle, '#f3d9d3')}
`)}
${at(20, 226, auth(10.5, BOOK.author, '#ffffff'))}`,
})

// 5 图文书 —— 构成主义色块
D.push({
  id: '5-bookly', w: 176, h: 250, bg: '#fcf8f0',
  body: `${rect(0, 0, 176, 6, '#c0143c')}
${circle(150, 52, 46, '#c0143c')}
${circle(148, 142, 11, '#e8a417')}
${rect(20, 198, 9, 9, '#c0143c')}
${at(20, 110, `
  ${title(30, BOOK.title, '#161616', SANS)}
  #v(6mm)
  ${sub(11.5, BOOK.subtitle, '#5c5c5c')}
`)}
${at(20, 232, auth(10.5, BOOK.author))}`,
})

// 6 旁注书 —— 正文栏 + 边注栏（灰色文字条），中间一条竖线
D.push({
  id: '6-tufte', w: 210, h: 297, bg: '#ffffff',
  body: `${at(134, 40, `#rect(width: 0.4pt, height: 220mm, fill: rgb("#d3d9df"))`)}
${at(26, 58, `${title(28, BOOK.title)}`)}
${at(26, 80, sub(10.5, BOOK.subtitle))}
${bars(26, 118, 88, 33, { gap: 3.9, color: '#eef1f4' })}
${bars(146, 118, 40, 15, { gap: 4.4, h: 1, color: '#cfd7de' })}
${at(26, 262, auth(10.5, BOOK.author))}`,
})

// 7 诗文集 —— 暖色圆与细线，纸感
D.push({
  id: '7-memoir', w: 105, h: 148, bg: '#faf6ee',
  body: `${circle(92, 104, 44, '#eddfc6')}
${ring(92, 104, 44, '#c9b48e', 0.5)}
${at(20, 26, `#rect(width: 0pt, height: 0pt, fill: rgb("#faf6ee"))`)}
${at(14, 28, `${title(17, BOOK.title, '#2b2620', KAI)}`)}
${at(14, 44, sub(8, BOOK.subtitle, '#7d7264'))}
${at(14, 130, auth(8.5, BOOK.author, '#4a4137'))}`,
})

// 8 双栏资料 —— 下半页真正的双栏正文
D.push({
  id: '8-ieee', w: 210, h: 297, bg: '#ffffff',
  body: `${at(26, 52, `${title(28, BOOK.title, '#16233a', SANS)}`)}
${at(26, 74, sub(11.5, BOOK.subtitle, '#5e6a78'))}
${rect(26, 104, 158, 1.8, '#16233a')}
${rect(26, 108.6, 158, 0.5, '#16233a')}
${bars(26, 124, 74, 34, { gap: 3.9, color: '#e6eaee' })}
${bars(112, 124, 74, 34, { gap: 3.9, color: '#e6eaee' })}
${at(26, 272, auth(10, BOOK.author, '#16233a'))}`,
})

const OUT = 'C:/Users/admin/AppData/Local/Temp/blc-designs2'
mkdirSync(OUT, { recursive: true })

for (const d of D) {
  const src = page(d.w, d.h, d.bg, d.body)
  compiler.addSource('/main.typ', src)
  const result = await compiler.compile({ mainFilePath: '/main.typ', format: CompileFormatEnum.pdf, diagnostics: 'unix' })
  if (!result.result) {
    console.log('FAIL', d.id, JSON.stringify(result.diagnostics).slice(0, 400))
    continue
  }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(result.result), useSystemFonts: true }).promise
  const p = await doc.getPage(1)
  const vp = p.getViewport({ scale: 1.3 })
  const canvas = createCanvas(Math.round(vp.width), Math.round(vp.height))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await p.render({ canvasContext: ctx, viewport: vp }).promise
  writeFileSync(`${OUT}/${d.id}.png`, canvas.toBuffer('image/png'))
  console.log('OK', d.id)
}

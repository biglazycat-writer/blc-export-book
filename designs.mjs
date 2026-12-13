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
const INK = '#20252a'
const MUTED = '#6b7480'

function fan({ from = 180, to = 270, r1 = 0, r2 = 92, n = 40, width = 1.5, a = '#176b70', b = '#e3ecec' }) {
  const mix = t => {
    const ch = (hex, i) => parseInt(hex.slice(i, i + 2), 16)
    return '#' + [1, 3, 5].map(i => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t).toString(16).padStart(2, '0')).join('')
  }
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1)
    const ang = (to - (to - from) * t) * Math.PI / 180
    const p = r => `${(Math.cos(ang) * r).toFixed(2)}mm, ${(Math.sin(ang) * r).toFixed(2)}mm`
    return `#line(start: (${p(r1)}), end: (${p(r2)}), stroke: ${width}mm + rgb("${mix(t)}"))`
  }).join('\n')
}

const fanBlock = opts => `#place(bottom + right)[#block(width: 0pt, height: 0pt)[\n${fan(opts)}\n]]`

const page = (w, h, body) => `#set page(width: ${w}mm, height: ${h}mm, margin: 0pt)
#set par(leading: 1.4em, spacing: 0pt, justify: false, first-line-indent: 0em)
#set text(font: ${SERIF}, size: 11pt, fill: rgb("${INK}"), lang: "zh")
#block(width: 100%, height: 100%, fill: rgb("#ffffff"))[
${body}
]
`

const title = (size, text, font = SERIF) => `#text(font: ${font}, size: ${size}pt, weight: "bold")[${text}]`
const sub = (size, text) => `#text(size: ${size}pt, fill: rgb("${MUTED}"))[${text}]`
const author = (size, text) => `#text(size: ${size}pt, tracking: 0.04em)[${text}]`
const rule = (len, thick = 0.6, color = INK) => `#rect(width: ${len}mm, height: ${thick}pt, fill: rgb("${color}"))`
const box = (w, h, color) => `#rect(width: ${w}mm, height: ${h}mm, fill: rgb("${color}"))`

const BOOK = { title: '微信公众号', subtitle: '从零开始的选题、写作与运营', author: '大懒猫' }
const designs = []

// ── 1 基础 A4：内框 + 墨条 + 书名 / 副标题 / 作者（去掉悬空的底线）
designs.push({
  id: '01-basic-a4', w: 210, h: 297,
  body: `#place(top + left, dx: 14.7mm, dy: 20mm)[#rect(width: 180.6mm, height: 257mm, stroke: 0.6pt + rgb("${INK}"))]
#place(top + left, dx: 42mm, dy: 86mm)[
  ${box(22, 4.4, INK)}
  #v(9mm)
  ${title(27, BOOK.title)}
  #v(6.5mm)
  ${sub(12.5, BOOK.subtitle)}
  #v(16mm)
  ${author(10.5, BOOK.author)}
]`,
})

// ── 2 中文书稿：居中，上下细线夹住标题块，作者贴着下线上方
designs.push({
  id: '02-songting', w: 148, h: 210,
  body: `#place(top + center, dy: 55mm)[${rule(44, 0.8, INK)}]
#place(top + center, dy: 69mm)[
  #set align(center)
  ${title(23, BOOK.title)}
  #v(7mm)
  ${sub(10.5, BOOK.subtitle)}
]
#place(top + center, dy: 99mm)[
  #set align(center)
  ${author(10, BOOK.author)}
]
#place(top + center, dy: 113mm)[${rule(44, 0.8, INK)}]`,
})

// ── 3 教材 A：扇形 + 文字块，作者落左下角与扇形对角呼应
const fanA = fanBlock({})
designs.push({
  id: '03-neat-a', w: 210, h: 297,
  body: `${fanA}
#place(top + left, dx: 27mm, dy: 74mm)[
  ${title(30, BOOK.title, SANS)}
  #v(6.5mm)
  ${sub(13, BOOK.subtitle)}
  #v(7mm)
  ${rule(22, 0.9, '#176b70')}
]
#place(bottom + left, dx: 27mm, dy: -30mm)[${author(10.5, BOOK.author)}]`,
})

// ── 3B 教材 B：左侧竖书脊 + 小扇形
const fanB = fanBlock({ r1: 0, r2: 62, n: 34, width: 1.3, a: '#2f7f84', b: '#eef4f4' })
designs.push({
  id: '03-neat-b', w: 210, h: 297,
  body: `#place(top + left, dx: 0mm, dy: 0mm)[${box(6, 297, '#176b70')}]
${fanB}
#place(top + left, dx: 32mm, dy: 96mm)[
  ${title(30, BOOK.title, SANS)}
  #v(6mm)
  ${sub(13, BOOK.subtitle)}
]
#place(bottom + left, dx: 32mm, dy: -30mm)[${author(10.5, BOOK.author)}]`,
})

// ── 3C 教材 C：整页淡扇形 + 左上标题
const fanC = fanBlock({ r1: 0, r2: 150, n: 54, width: 1.6, a: '#5f9ba0', b: '#f4f8f8' })
designs.push({
  id: '03-neat-c', w: 210, h: 297,
  body: `${fanC}
#place(top + left, dx: 27mm, dy: 48mm)[
  ${title(32, BOOK.title, SANS)}
  #v(5mm)
  ${sub(13, BOOK.subtitle)}
]
#place(bottom + left, dx: 27mm, dy: -26mm)[${author(10.5, BOOK.author)}]`,
})

// ── 4 长篇小说：大字书名 + 细线 + 底部作者
designs.push({
  id: '04-wonderous', w: 176, h: 250,
  body: `#place(top + left, dx: 24mm, dy: 74mm)[
  ${title(33, BOOK.title)}
  #v(6mm)
  ${sub(12, BOOK.subtitle)}
  #v(7mm)
  ${rule(40, 0.8, INK)}
]
#place(bottom + left, dx: 24mm, dy: -30mm)[${author(11, BOOK.author)}]`,
})

// ── 5 图文书：红带 + 红细线 + 右缘色签
designs.push({
  id: '05-bookly', w: 176, h: 250,
  body: `#place(top + left, dx: 0mm, dy: 0mm)[${box(176, 9, '#c0143c')}]
#place(bottom + left, dx: 0mm, dy: 0mm)[${box(176, 9, '#c0143c')}]
#place(top + left, dx: 166mm, dy: 215mm)[${box(10, 26, '#c0143c')}]
#place(top + left, dx: 22mm, dy: 66mm)[
  ${rule(132, 1.2, '#c0143c')}
  #v(8mm)
  ${title(31, BOOK.title, SANS)}
  #v(6mm)
  ${sub(12.5, BOOK.subtitle)}
]
#place(bottom + left, dx: 22mm, dy: -26mm)[${author(11, BOOK.author)}]`,
})

// ── 6 旁注书：竖细线在正文与边注之间，副标题进边注栏
designs.push({
  id: '06-tufte', w: 210, h: 297,
  body: `#place(top + left, dx: 146mm, dy: 64mm)[#rect(width: 0.5pt, height: 66mm, fill: rgb("#c9cfd6"))]
#place(top + left, dx: 28mm, dy: 70mm)[
  #set par(leading: 1.35em)
  ${title(27, BOOK.title)}
]
#place(top + left, dx: 154mm, dy: 76mm)[
  #set par(leading: 1.5em)
  #text(size: 10pt, fill: rgb("${MUTED}"))[${BOOK.subtitle}]
]
#place(bottom + left, dx: 28mm, dy: -30mm)[${author(10.5, BOOK.author)}]`,
})

// ── 7 诗文集：短饰线 + 书名 + 作者
designs.push({
  id: '07-memoir', w: 105, h: 148,
  body: `#place(top + center, dy: 30mm)[${rule(16, 0.7, '#8c8377')}]
#place(top + center, dy: 42mm)[
  #set align(center)
  #text(font: ("LXGW WenKai", "Noto Serif SC"), size: 19pt)[${BOOK.title}]
  #v(5mm)
  ${sub(8.5, BOOK.subtitle)}
]
#place(bottom + center, dy: -26mm)[
  #set align(center)
  ${author(9, BOOK.author)}
]
#place(bottom + center, dy: -14mm)[${rule(16, 0.7, '#8c8377')}]`,
})

// ── 8 双栏资料：粗细双线 + 中间竖线暗示双栏
designs.push({
  id: '08-ieee', w: 210, h: 297,
  body: `#place(top + left, dx: 26mm, dy: 56mm)[
  ${title(28, BOOK.title, SANS)}
  #v(6mm)
  ${sub(12, BOOK.subtitle)}
]
#place(top + left, dx: 26mm, dy: 98mm)[${rule(158, 2, INK)}]
#place(top + left, dx: 26mm, dy: 102.5mm)[${rule(158, 0.5, INK)}]
#place(bottom + left, dx: 26mm, dy: -32mm)[${author(10.5, BOOK.author)}]`,
})

const OUT = 'C:/Users/admin/AppData/Local/Temp/blc-designs'
mkdirSync(OUT, { recursive: true })

for (const d of designs) {
  const src = page(d.w, d.h, d.body)
  compiler.addSource('/main.typ', src)
  const result = await compiler.compile({ mainFilePath: '/main.typ', format: CompileFormatEnum.pdf, diagnostics: 'unix' })
  if (!result.result) {
    console.log('FAIL', d.id, JSON.stringify(result.diagnostics).slice(0, 400))
    continue
  }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(result.result), useSystemFonts: true }).promise
  const pdfPage = await doc.getPage(1)
  const vp = pdfPage.getViewport({ scale: 1.3 })
  const canvas = createCanvas(Math.round(vp.width), Math.round(vp.height))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise
  writeFileSync(`${OUT}/${d.id}.png`, canvas.toBuffer('image/png'))
  console.log('OK', d.id)
}

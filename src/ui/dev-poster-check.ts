import './app.css'
import { CARD_THEMES } from './features/card/card-themes'
import { ensureCardFonts } from './features/card/card-fonts'
import { createCardSettings } from './features/card/card-settings'
import { slidesFromMarkdown, renderSlide } from './features/card/slide-renderer'
import { orientSlide } from './features/card/slide-types'

const defaultMd = `# Qwen4-35b 无审查效果接入大懒猫写作，模型效果实测

## 先说结论

**我的配置是：Windows 11，64GB 内存，5060Ti 16G。开启 128k 上下文，速度平均能达到 70 token/s，峰值有 100 多 token/s。对于大懒猫这种写作软件的日常使用，它是能够真实可用的、辅助工作的模型。**

有条件的话部署一个，能给你带来惊喜。

## 如何接入

1. 把地址配置到 API 模型即可，注意这个模型可以开启图片识别功能。

## 测试场景

1. 对文章润色审阅操作
2. Chat PDF测试
3. 工作区一些文件操作
4. 画图功能`

async function main() {
  await ensureCardFonts()
  const params = new URLSearchParams(location.search)
  const mdUrl = params.get('md')
  const md = mdUrl ? await (await fetch(mdUrl)).text() : defaultMd
  const ids = params.get('ids')?.split(',')
  const mode = params.get('mode')
  const themes = CARD_THEMES.filter(t => !ids || ids.includes(t.id))
  document.body.style.cssText += ';display:grid;grid-template-columns:repeat(' + Math.min(themes.length, 4) + ',minmax(0,1fr));gap:16px;padding:16px'
  for (const theme of themes) {
    const settings = createCardSettings(theme.id)
    const source = mode === 'switch' ? slidesFromMarkdown(md, createCardSettings('gallery')) : slidesFromMarkdown(md, settings)
    const index = Math.min(Number(params.get('page') ?? 0), source.length - 1)
    const slide = mode === 'switch' && theme.id === 'tategaki' ? orientSlide(source[index]!, true) : source[index]!
    const canvas = document.createElement('canvas')
    canvas.width = 1080; canvas.height = 1440
    renderSlide(canvas.getContext('2d')!, slide, settings, { index, total: source.length })
    canvas.style.cssText = 'width:100%;display:block'
    const cell = document.createElement('section')
    const label = document.createElement('div')
    label.style.cssText = 'color:white;padding:8px;font:14px system-ui'
    label.textContent = `${theme.name} · ${index + 1}/${source.length}`
    cell.append(canvas, label); document.body.append(cell)
  }
  document.title = `已渲染 ${themes.length} 套`
}
void main()

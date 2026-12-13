# 大懒猫写作书籍模板

在大懒猫写作的「制作书籍」中，可以按文稿类型选择内置书籍版式，预览封面和章首页。

| 模板 | 开本 | 版式与适用场景 |
| --- | --- | --- |
| 基础 A4 | A4 | 极简内框封面、左对齐章题与画廊式目录，适合日常文稿。 |
| 中文书稿 | A5 | 黑白居中封面、疏排中文正文和居中章题。 |
| 教材 | A4 | 右下角放射扇形几何封面（封面只印书名），青色章号、通栏细线与双端页眉。 |
| 长篇小说 | B5 | 左对齐衬线章题、右页起章和外侧页码。 |
| 图文书 | B5 | 绯红封面边带、章首页色带与右侧页码色签。 |
| 旁注书 | A4 | 奇偶页交替留出外侧边注栏，适合图解、评论和观察手记。 |
| 诗文集 | A6 | 窄开本、居中篇题和疏朗分节，适合诗歌与短章。 |
| 双栏资料 | A4 | 章首页摘要块与连续双栏正文，适合论文合集与技术资料。 |

PDF 和 Word 按纸张分页。EPUB 和 HTML 保留封面、章标题与文字层级，正文随阅读宽度换行。四种格式都可离线导出。

文稿开头的一级标题会成为章节标题并从正文移除，目录和页眉使用同一个标题，不再显示文件名。

旁注书的正文与边注随奇偶页镜像，图注始终位于外侧宽边栏。双栏资料在 PDF 和 Word 中以单栏摘要开篇，正文连续双栏；窄屏流式阅读回到单栏。诗文集按 TXT 原稿的换行和空行划分诗行与诗节。

## 主题字体

插件随包携带四套中文主题字体，PDF 离线排版直接使用，Word、EPUB 和 HTML 按同一字体名回退到系统字体。

| 字体 | 用途 |
| --- | --- |
| 思源宋体 Noto Serif SC | 基础 A4、中文书稿、长篇小说与双栏资料的正文。 |
| 思源黑体 Noto Sans SC | 中文书稿、教材与双栏资料的章题、小节题和序号。 |
| 霞鹜文楷 LXGW WenKai | 旁注书与诗文集正文、旁注和诗题。 |
| 得意黑 Smiley Sans | 图文书的章题、目录与封面书名。 |

四套字体均采用 SIL Open Font License 1.1，许可文本随插件分发，源文件位于 `assets/fonts/typesetting/`。

## 版式来源

- 中文书稿采用宋亭书（Songting Book）的封面秩序、层级间距与居中目录。 [Typst Universe](https://typst.app/universe/package/songting-book/) · [官方样书](https://github.com/zhinenggongziliaoku/songting-book/tree/main/sample)
- 教材采用 Neat Book 的青色短线封面、专著章首和双端页眉；封面上的青绿放射扇形是纯代码绘制的几何图形（替代 Neat Book 原本的短线封面）。 [Typst Universe](https://typst.app/universe/package/neat-book/)
- 长篇小说采用 Wonderous Book 的黑白小说书心、右页起章与交替页眉。 [Typst Universe](https://typst.app/universe/package/wonderous-book/)
- 图文书采用 Bookly Modern 的渐变章首页、标题色签和右侧页码色签，并沿用系列封面的红色边带。 [Typst Universe](https://typst.app/universe/package/bookly/) · [Bookly 文档](https://maucejo.github.io/bookly/)
- 旁注书参考 Tufte-LaTeX 的宽边注布局，奇偶页的外侧留白和边注位置保持镜像。 [Tufte-LaTeX 样书](https://github.com/Tufte-LaTeX/tufte-latex/blob/master/sample-book.pdf)
- 诗文集参考 Memoir 手册诗歌章节的居中诗题、逐行排版与分节留白，并适配 A6 开本。 [Memoir 手册第 14 章](https://mirrors.ctan.org/macros/latex/contrib/memoir/memman.pdf) · [Verse 手册](https://mirrors.ctan.org/macros/latex/contrib/verse/verse.pdf)
- 双栏资料参考 Charged IEEE 的通栏标题和等宽双栏，加入书籍封面和章节导航。 [Typst Universe](https://typst.app/universe/package/charged-ieee/)

PDF 使用插件内置的中文字体，章名取自文稿。相关许可见 [字体许可](font-licenses.txt)。

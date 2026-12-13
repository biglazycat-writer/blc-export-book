# 大懒猫写作书籍制作

**简体中文** | [English](README.en.md)

大懒猫写作的书籍制作插件：选择文件夹或单篇文章，整理章节并导出 EPUB、PDF、Word 或 HTML 书籍。

## 安装与使用

1. 从 [GitHub Releases](https://github.com/biglazycat-writer/blc-export-book/releases) 下载插件包，在大懒猫写作「插件中心 → 安装插件 → 插件包」导入。
2. 在创作区文件夹、文件或根目录右键选择「制作书籍」；从侧栏或插件中心启动时，可以选择文件夹，也可以直接选一篇文章。
3. 选择书籍模板，填写书名和作者，再选择格式导出。可按需要调整页面顺序、章节和封面。

选文件夹时，书籍包含该文件夹及子文件夹内的已保存文稿；选单篇文章时，这篇长文就是全书唯一章节。要包含新改动，请先保存正文，再重新打开制书工作台。客户端与插件 API 要求以 [package.json](package.json) 为准。

单篇文章也可以制作成书；只需要快速导出文稿时，仍可使用大懒猫写作原生的「导出文稿」。

## 功能亮点

- 自选章节、调整顺序，按模板生成分类标题与目录。
- 同一书籍模板可导出 PDF、Word、EPUB 和 HTML，内含纸张、章首页与页眉页码设计。
- 八套风格各有专属样张，涵盖旁注书、A6 诗文和双栏资料。
- 文稿开头的一级标题作为章节标题，正文不再重复，目录与页眉同步更新。
- 画布与思维导图按原文件渲染，保留布局、连线、图标和公式。
- 排版设置按工作区保存，重新打开可继续调整。
- Typst 与排版字体随插件分发，已安装插件可离线制书。
- 大文件分块保存，完成写入后再替换目标文件。

## 开发

```sh
npm ci              # 安装依赖（SDK 以 vendor 工件锁定）
npm run build       # 类型检查 + 构建
npm test            # 后台集成测试 + UI 单元测试
npm run check:browser # 实际生成书籍并检查目录选择与离线资源
npm run package     # 产出 dist-package/blc-export-book-<版本>.tgz 与 SHA-256
```

- 构建只读取本仓库与锁定依赖，不引用 desktop 源文件；
- `scripts/check-browser.mjs` 用本机 Chrome 对生产构建做端到端导出验证（可设 `BLC_BROWSER` 指定浏览器），输出在 `.vite/browser-check/`；
- 发布：推送 `v*` 标签，GitHub Actions 自动构建、测试、打包并创建 Release。

## 文档

按作品类型选择模板，见 [大懒猫写作书籍模板](docs/book-templates.md)。

[制书功能核对记录](docs/migration-status.md) 说明职责、数据读取与本轮验证；版本变更见 [更新日志](CHANGELOG.md)。宿主源码见 [大懒猫写作](https://github.com/biglazycat-writer/biglazycat)。

## 配置使用入口

在插件详情中为「制作书籍」选择创作区资源菜单或侧栏入口，也可取消或恢复默认。开发声明见 SDK 的 [功能入口协议](https://github.com/biglazycat-writer/blc-plugin-sdk/blob/main/FEATURES.md)。

Word 字体显示取决于阅读软件；原生 WebView 与跨平台验收范围见 [验证边界](docs/migration-status.md#验证边界)。

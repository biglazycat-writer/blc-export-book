# BigLazyCat Writer Book Export

[简体中文](README.md) | **English**

A BigLazyCat Writer plugin for turning a folder or a single long document into an EPUB, PDF, Word or HTML book, or into a shareable card (PNG/WebP/JPEG/ZIP).

## Install & use

1. Download a plugin package from [GitHub Releases](https://github.com/biglazycat-writer/blc-export-book/releases) and import it in BigLazyCat Writer's plugin center.
2. Right-click a folder, a document or the workspace root and choose 「制作书籍」 (Make a book). Starting from the sidebar or plugin center, pick a folder or a single document.
3. Pick a book template, fill in the title and author, and choose a format. You can reorder pages and chapters and design your own pages.

A folder book uses every saved document in its subtree; a single-document book uses that one long article as its only chapter. Save your edits before opening a new book session. Host and plugin API requirements are declared in [package.json](package.json).

A single document can also be made into a book. For a quick document-only export, the host's native 「导出文稿」 (Export document) command remains available.

## Share cards

Cards are a separate feature from book typesetting and never share its settings.

1. Right-click an article and choose 「制作分享卡片」 (Make a share card), or start from the editor for the open document. From the sidebar you can browse the workspace or paste Markdown.
2. Edit the body on the left, preview in the middle, and tune theme, font, size, leading, padding, highlight, background and signature on the right.
3. Pick a ratio and format, then export. A single page becomes an image; multiple pages are packed into a ZIP.

Card Markdown covers headings, lists, quotes, callouts, code blocks, tables, images and `==highlight==`; a line with `===` starts a new page. Line breaking applies CJK kinsoku, punctuation kerning and per-glyph measuring, so long paragraphs and headings paginate without leaving a heading stranded at the bottom.

## Highlights

- Select and reorder chapters. The template sets up volume headings and the table of contents.
- Use the same book design in PDF, Word, EPUB and HTML, from the chapter openings to the cover.
- Choose from eight previewed layouts, including margin notes, A6 verse and two-column research layouts.
- A leading H1 becomes the chapter title, is removed from the body, and updates the table of contents and running headers.
- Include canvas and mind map drawings from their original files, with connectors, icons and formulas.
- Keep book settings in the workspace for later editing.
- Make books offline with Typst and fonts bundled inside the plugin.
- Save large files in chunks and replace the destination only when the write is complete.

## Development

```sh
npm ci              # install dependencies (SDK locked as a vendor artifact)
npm run build       # typecheck + build
npm test            # backend integration tests + UI unit tests
npm run check:browser # real book exports, folder navigation and offline assets
npm run package     # produces dist-package/blc-export-book-<version>.tgz plus SHA-256
```

- The build reads only this repository and its locked dependencies; it never references desktop sources;
- `scripts/check-browser.mjs` drives the production build end-to-end with a local Chrome (set `BLC_BROWSER` to choose the browser); output lands in `.vite/browser-check/`;
- Releases: push a `v*` tag and GitHub Actions builds, tests, packages and publishes the Release.

## Documentation

See the [book templates](docs/book-templates.md) for each layout's source and intended use.

The [book verification record](docs/migration-status.md) describes how the plugin handles source documents. Release history is in the [changelog](CHANGELOG.md).

## Choosing feature locations

Plugin details lets you place Make a book in the resource menu or sidebar, hide it or restore the default. See the SDK [feature reference](https://github.com/biglazycat-writer/blc-plugin-sdk/blob/main/FEATURES.md) for the declaration format.

Word's font appearance depends on the reading app. Native WebView and platform coverage is documented in the [verification record](docs/migration-status.md#验证边界).

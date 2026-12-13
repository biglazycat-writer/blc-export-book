import { readFile } from 'node:fs/promises'
import { parentPort, workerData } from 'node:worker_threads'
import type { TypstCompileInput, TypstInputIndex } from './pdf-protocol.js'
import { createPdfCompiler, renderTypstPdf, TYPST_FONTS, TYPST_MODULE } from './typst-engine.js'

function unpack(input: Uint8Array): TypstCompileInput {
  const buffer = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  const prefixSize = 4
  if (buffer.length <= prefixSize) throw new Error('PDF 编译数据不完整')
  const indexSize = buffer.readUInt32LE(0)
  let offset = prefixSize + indexSize
  if (offset > buffer.length) throw new Error('PDF 编译索引不完整')
  const index = JSON.parse(buffer.toString('utf8', prefixSize, offset)) as TypstInputIndex
  if (typeof index.main !== 'string' || !Array.isArray(index.chapters) || !Array.isArray(index.assets)) {
    throw new Error('PDF 编译数据无效')
  }
  const assets = index.assets.map(({ path, size }) => {
    if (typeof path !== 'string' || !Number.isSafeInteger(size) || size < 0 || offset + size > buffer.length) {
      throw new Error('PDF 编译资源不完整')
    }
    const bytes = buffer.subarray(offset, offset + size)
    offset += size
    return { path, bytes }
  })
  if (offset !== buffer.length) throw new Error('PDF 编译资源大小不符')
  return { main: index.main, chapters: index.chapters, assets }
}

const input = unpack(workerData)
const directory = new URL('./ui/runtime/typesetting/', import.meta.url)
const [module, ...fonts] = await Promise.all(
  [TYPST_MODULE, ...TYPST_FONTS].map(name => readFile(new URL(name, directory))),
)
const compiler = await createPdfCompiler(module, fonts)
const result = await renderTypstPdf(compiler, input)
if ('bytes' in result) parentPort!.postMessage(result, [result.bytes.buffer as ArrayBuffer])
else parentPort!.postMessage(result)

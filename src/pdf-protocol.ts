export interface TypstShadowAsset {
  path: string
  bytes: Uint8Array
}

export interface TypstCompileInput {
  main: string
  chapters: { path: string; source: string }[]
  assets: TypstShadowAsset[]
}

export type TypstInputIndex = Omit<TypstCompileInput, 'assets'> & {
  assets: { path: string; size: number }[]
}

export type TypstPdfResult =
  | { bytes: Uint8Array }
  | { error: 'compile'; detail?: string }
  | { error: 'invalid' }

export type PdfCompileRequest =
  | { action: 'begin'; size: number }
  | { action: 'append'; id: string; offset: number; data: string }
  | { action: 'render'; id: string }
  | { action: 'read'; id: string; offset: number }
  | { action: 'discard'; id: string }

export const PDF_COMPILE_COMMAND = 'pdf.compile'
export const PDF_CHUNK_SIZE = 192 * 1024

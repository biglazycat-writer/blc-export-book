import { definePlugin, type Invocation } from 'blc-plugin-sdk';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm, type FileHandle } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { readEmbeddedFile } from './resource-file.js';
import { registerPdfCompiler } from './pdf-compiler.js';

type Transfer = { file: FileHandle; temp: string; size: number; written: number; hash: ReturnType<typeof createHash> };
type Destination = { path: string; owner: string; busy: boolean; expires: number; transfer?: Transfer };
const SAVE_IDLE_MS = 120_000;

export default definePlugin(async ctx=>{
  ctx.commands.register('resource.read',(args,inv)=>readEmbeddedFile(ctx,args,inv));
  const disposePdfCompiler = registerPdfCompiler(ctx);
  const destinations = new Map<string, Destination>();
  let choosing = 0, disposed = false;
  async function discard(id: string, entry = destinations.get(id)) {
    destinations.delete(id);
    if (!entry?.transfer) return;
    await entry.transfer.file.close().catch(() => {});
    await rm(entry.transfer.temp, { force: true }).catch(() => {});
  }
  const timer = setInterval(() => {
    for (const [id, entry] of destinations) {
      if (!entry.busy && entry.expires < Date.now()) void discard(id);
    }
  }, 30_000);
  timer.unref();
  function getDestination(id: string, inv: Invocation) {
    const entry = destinations.get(id);
    if (!entry || entry.owner !== (inv.sessionId || inv.windowId || '')) throw new Error('导出传输已过期');
    return entry;
  }
  function acquire(id: string, inv: Invocation) {
    const entry = getDestination(id, inv);
    if (entry.busy) throw new Error('请按顺序传输文件');
    entry.busy = true;
    entry.expires = Date.now() + SAVE_IDLE_MS;
    return entry;
  }
  /**
   * Resolves the workspace resource an invocation points at.
   * The host omits an empty resource string on the wire for the root menu, so a
   * missing value means "the workspace root".
   */
  async function resolveResource(inv: Invocation): Promise<{ path: string; isDir: boolean }> {
    const path = (inv.resource || '').replaceAll('\\', '/');
    if (!path) return { path: '', isDir: true };
    const parent = path.split('/').slice(0, -1).join('/');
    let offset = 0;
    for (;;) {
      inv.signal.throwIfAborted();
      const page = await ctx.workspace.resources({
        workspaceId: inv.workspaceId!, workspaceSession: inv.workspaceSession!, path: parent, offset, limit: 100,
      });
      const entry = page.items.find(item => item.Rel === path);
      if (entry) return { path, isDir: entry.IsDir };
      if (page.nextOffset >= page.total) throw new Error('所选资源已不存在，请重新打开创作区菜单');
      if (page.nextOffset <= offset) throw new Error('资源列表没有返回下一页');
      offset = page.nextOffset;
    }
  }

  // Card export is a separate pipeline from book export: it never reuses the
  // book settings, page model or renderer, and only ever consumes one article.
  ctx.commands.register('export.card', async (_args: unknown, inv: Invocation) => {
    inv.signal.throwIfAborted();
    if (!inv.workspaceId || !inv.workspaceSession) throw new Error('请先打开工作区');
    const { documentId, editorId, revision, selection, ...context } = inv;
    const state: { mode: string; browsePath?: string; filePath?: string; documentId?: string; editorId?: string; revision?: string } = { mode: 'card' };
    if (inv.source === 'resource') {
      const resource = await resolveResource(inv);
      if (resource.isDir) state.browsePath = resource.path;
      else state.filePath = resource.path;
    } else if (inv.source === 'editor' && documentId) {
      // Read straight from the live editor so unsaved edits still land on the card.
      state.documentId = documentId;
      if (editorId) state.editorId = editorId;
      if (revision) state.revision = revision;
    }
    inv.signal.throwIfAborted();
    return ctx.views.open('card', { context, state });
  });

  ctx.commands.register('export.book',async (_args:unknown,inv:Invocation)=>{
    inv.signal.throwIfAborted();
    if(!inv.workspaceId||!inv.workspaceSession)throw new Error('请先打开工作区');
    const {documentId,editorId,revision,selection,...context}=inv;
    let folderPath:string|undefined;
    let filePath:string|undefined;
    if(inv.source==='resource') {
      const resource = await resolveResource(inv);
      if (resource.isDir) folderPath = resource.path;
      else filePath = resource.path;
    }
    inv.signal.throwIfAborted();
    return ctx.views.open('main',{context,state:{mode:'book',...(folderPath===undefined?{}:{folderPath}),...(filePath===undefined?{}:{filePath})}});
  });
  ctx.commands.register('save.begin', async (args: { filename: string; kind?: 'book' | 'card' }, inv: Invocation) => {
    inv.signal.throwIfAborted();
    const extension=extname(String(args.filename)).toLowerCase();
    // Card images and archives get their own whitelist so the book pipeline never
    // starts writing PNG/ZIP files.
    const allowed = args.kind === 'card'
      ? ['.png', '.webp', '.jpg', '.jpeg', '.zip']
      : ['.pdf', '.docx', '.epub', '.html'];
    if(!allowed.includes(extension))throw new Error(args.kind === 'card' ? '不支持的卡片导出格式' : '不支持的书籍导出格式');
    if (destinations.size + choosing >= 4) throw new Error('请等待其他导出完成');
    choosing++;
    try {
      const selected = await ctx.ui.saveFile({ filename: args.filename });
      if (!selected) return { cancelled: true };
      inv.signal.throwIfAborted();
      if (disposed) throw new Error('导出传输已过期');
      const id = randomUUID();
      const path = extname(selected) ? selected : selected + extension;
      destinations.set(id, { path, owner: inv.sessionId || inv.windowId || '', busy: false, expires: Date.now() + SAVE_IDLE_MS });
      return { id, cancelled: false };
    } finally {
      choosing--;
    }
  });
  ctx.commands.register('save.keepAlive', (args: { id: string }, inv: Invocation) => {
    inv.signal.throwIfAborted();
    getDestination(args.id, inv).expires = Date.now() + SAVE_IDLE_MS;
    return null;
  });
  ctx.commands.register('save.prepare', async (args: { id: string; size: number }, inv: Invocation) => {
    inv.signal.throwIfAborted();
    if (!Number.isSafeInteger(args.size) || args.size < 1 || args.size > 1024 * 1024 * 1024) {
      throw new Error('导出文件大小无效或超过 1 GiB');
    }
    const entry = acquire(args.id, inv);
    try {
      if (entry.transfer) throw new Error('导出传输已经开始');
      const directory = dirname(entry.path);
      const temp = join(directory, `.blc-export-${args.id}.tmp`);
      await mkdir(directory, { recursive: true });
      inv.signal.throwIfAborted();
      const file = await open(temp, 'wx');
      entry.transfer = { file, temp, size: args.size, written: 0, hash: createHash('sha256') };
      if (inv.signal.aborted || disposed) {
        await discard(args.id, entry);
        inv.signal.throwIfAborted();
        throw new Error('导出传输已过期');
      }
      return null;
    } finally {
      entry.busy = false;
    }
  });
  ctx.commands.register('save.chunk',async(args:{id:string;offset:number;data:string},inv:Invocation)=>{
    inv.signal.throwIfAborted();const entry=acquire(args.id,inv);
    try {
      const transfer = entry.transfer;
      if (!transfer) throw new Error('导出传输尚未开始');
      if(args.offset!==transfer.written)throw new Error('导出分块顺序不正确');
      if(typeof args.data!=='string'||args.data.length>256*1024||!args.data||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(args.data))throw new Error('导出分块无效');
      const bytes=Buffer.from(args.data,'base64');
      if(transfer.written+bytes.length>transfer.size)throw new Error('导出数据超过声明大小');
      let offset=0;
      while(offset<bytes.length) { const result=await transfer.file.write(bytes,offset,bytes.length-offset,transfer.written+offset); if(result.bytesWritten===0)throw new Error('文件写入没有进展');offset+=result.bytesWritten; }
      transfer.hash.update(bytes);transfer.written+=bytes.length;return {offset:transfer.written};
    } finally {entry.busy=false;}
  });
  ctx.commands.register('save.finish',async(args:{id:string},inv:Invocation)=>{
    inv.signal.throwIfAborted();const entry=acquire(args.id,inv);
    try {
      const transfer = entry.transfer;
      if(!transfer || transfer.written!==transfer.size)throw new Error('导出文件尚未传输完整');
      await transfer.file.sync();await transfer.file.close();await rename(transfer.temp,entry.path);destinations.delete(args.id);
      return {path:entry.path,size:transfer.written,sha256:transfer.hash.digest('hex'),cancelled:false};
    } catch(error){await discard(args.id);throw error;} finally{entry.busy=false;}
  });
  ctx.commands.register('save.abort',async(args:{id:string},inv:Invocation)=>{acquire(args.id,inv);await discard(args.id);return {cancelled:true};});
  return async () => {
    disposed = true;
    clearInterval(timer);
    await Promise.all([disposePdfCompiler(), ...[...destinations.keys()].map(id => discard(id))]);
  };
});

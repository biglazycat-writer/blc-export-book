import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
import plugin from '../dist/main.js';
const manifest=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
async function harness(t) {
 const root=await mkdtemp(join(tmpdir(),'blc-export-test-'));const commands=new Map();const opened=[];
 let items=[];
 let chosen=join(root,'导出');
 const dispose=await plugin.activate({workspace:{resources:async()=>({items,total:items.length,nextOffset:items.length})},commands:{register:(id,handler)=>commands.set(id,handler)},views:{open:async(id,options)=>{opened.push({id,options});return {viewId:id};}},ui:{saveFile:async()=>chosen}});
 t.after(async()=>{await dispose();await rm(root,{recursive:true,force:true});});
 const inv={workspaceId:'workspace',workspaceSession:'lease',sessionId:'session-a',windowId:'window-a',signal:new AbortController().signal};
 return {root,commands,opened,dispose,inv,items:value=>{items=value;},choose:value=>{chosen=value;},invoke:(id,args,context=inv)=>commands.get(id)(args,context)};
}

test('manifest commands are registered and open the folder picker with immutable invocation',async t=>{
 const h=await harness(t);assert.deepEqual([...h.commands.keys()].sort(),manifest.biglazycat.contributes.commands.map(c=>c.id).sort());
 assert.equal(h.commands.has('export.article'),false);
 const inv={...h.inv,documentId:'draft',editorId:'editor'};await h.invoke('export.book',{},inv);
 assert.deepEqual(h.opened[0].options.state,{mode:'book'});
 assert.equal(h.opened[0].options.context.editorId,undefined);assert.equal(inv.editorId,'editor');
});

test('book and card features are separate entry points',()=>{
 const [book,card]=manifest.biglazycat.contributes.features;
 assert.deepEqual(book.actions,{resource:{command:'export.book'},sidebar:{command:'export.book'}});
 assert.deepEqual(book.defaults,['resource']);
 assert.deepEqual(card.actions,{resource:{command:'export.card'},editor:{command:'export.card'},sidebar:{command:'export.card'}});
 assert.equal(manifest.biglazycat.contributes.features.length,2);
 const views=manifest.biglazycat.contributes.views;
 assert.deepEqual(views.map(v=>v.id),['main','card']);
 assert.equal(views.every(v=>v.multiple===true),true);
});

test('card export opens its own view and never reuses the book route',async t=>{
 const h=await harness(t);
 await h.invoke('export.card',{},h.inv);
 assert.equal(h.opened[0].id,'card');
 assert.deepEqual(h.opened[0].options.state,{mode:'card'});
 h.items([{Rel:'长文.md',Name:'长文.md',IsDir:false}]);
 await h.invoke('export.card',{}, {...h.inv,source:'resource',resource:'长文.md'});
 assert.deepEqual(h.opened[1].options.state,{mode:'card',filePath:'长文.md'});
 h.items([{Rel:'书稿',Name:'书稿',IsDir:true}]);
 await h.invoke('export.card',{}, {...h.inv,source:'resource',resource:'书稿'});
 assert.deepEqual(h.opened[2].options.state,{mode:'card',browsePath:'书稿'});
});

test('card export reads the live editor document without requiring a save',async t=>{
 const h=await harness(t);
 await h.invoke('export.card',{}, {...h.inv,source:'editor',documentId:'doc-1',editorId:'editor-1',revision:'rev-7'});
 assert.equal(h.opened[0].id,'card');
 assert.deepEqual(h.opened[0].options.state,{mode:'card',documentId:'doc-1',editorId:'editor-1',revision:'rev-7'});
});

test('save.begin keeps book and card formats apart',async t=>{
 const h=await harness(t);
 await assert.rejects(()=>h.invoke('save.begin',{filename:'卡片.png'}),/不支持的书籍导出格式/);
 await assert.rejects(()=>h.invoke('save.begin',{filename:'书.pdf',kind:'card'}),/不支持的卡片导出格式/);
 const image=await h.invoke('save.begin',{filename:'卡片.png',kind:'card'});
 assert.equal(image.cancelled,false);
 assert.equal(typeof image.id,'string');
 const zip=await h.invoke('save.begin',{filename:'卡片.zip',kind:'card'});
 assert.equal(zip.cancelled,false);
 const book=await h.invoke('save.begin',{filename:'书.pdf'});
 assert.equal(book.cancelled,false);
});

test('compiles a chunked PDF job with the bundled engine and isolates the job by view', async t => {
 const h=await harness(t);
 const run=(request,context=h.inv)=>h.invoke('pdf.compile',request,context);
 const resource=Buffer.from('背景编译的影子资源。');
 const index=Buffer.from(JSON.stringify({
  main:'#set document(title: "后台编译")\n#set text(font: "Noto Serif SC")\n#include "chapters/0001.typ"\n#text(read("assets/probe.txt"))',
  chapters:[{path:'/chapters/0001.typ',source:'这是一章正文。'}],
  assets:[{path:'/assets/probe.txt',size:resource.length}],
 }));
 const header=Buffer.alloc(4);
 header.writeUInt32LE(index.length);
 const payload=Buffer.concat([header,index,resource]);
 const {id}=await run({action:'begin',size:payload.length});
 await assert.rejects(run({action:'render',id}),/尚未准备完成/);
 await assert.rejects(run({action:'discard',id},{...h.inv,sessionId:'another-view'}),/已过期/);
 const chunks=[payload.subarray(0,7),payload.subarray(7)];
 let offset=0;
 for(const chunk of chunks) {
  const appended=await run({action:'append',id,offset,data:chunk.toString('base64')});
  offset+=chunk.length;
  assert.equal(appended.offset,offset);
 }
 const {size}=await run({action:'render',id});
 const {data,nextOffset}=await run({action:'read',id,offset:0});
 const bytes=Buffer.from(data,'base64');
 assert.equal(bytes.length,size);
 assert.equal(nextOffset,size);
 const pdf=await PDFDocument.load(bytes);
 assert.equal(pdf.getTitle(),'后台编译');
 assert.equal(pdf.getPageCount(),1);
 await run({action:'discard',id});
 await assert.rejects(run({action:'read',id,offset:0}),/已过期/);
});

test('book opens folders and single files directly without inheriting the editor',async t=>{
 const h=await harness(t);h.items([{Rel:'书稿',IsDir:true},{Rel:'正文.md',IsDir:false}]);
 const inv={...h.inv,source:'resource',resource:'书稿',documentId:'old',editorId:'old-editor',revision:'old',selection:'old'};
 await h.invoke('export.book',{},inv);await h.invoke('export.book',{}, {...inv,resource:''});await h.invoke('export.book',{}, {...inv,resource:'正文.md'});await h.invoke('export.book',{}, {...inv,resource:undefined});
 assert.deepEqual(h.opened.map(view=>view.options.state),[{mode:'book',folderPath:'书稿'},{mode:'book',folderPath:''},{mode:'book',filePath:'正文.md'},{mode:'book',folderPath:''}]);
 for(const view of h.opened)for(const key of ['documentId','editorId','revision','selection'])assert.equal(view.options.context[key],undefined);
 assert.equal(inv.editorId,'old-editor');
 await assert.rejects(h.invoke('export.book',{}, {...inv,resource:'不存在'}),/已不存在/);assert.equal(h.opened.length,4);
 await assert.rejects(h.invoke('export.book',{}, {...inv,workspaceId:undefined}),/请先打开工作区/);
});

test('streams a multi-message binary file without modifying its bytes',async t=>{
 const h=await harness(t);const bytes=Buffer.alloc(800_000);for(let i=0;i<bytes.length;i++)bytes[i]=i%251;
 const start=await h.invoke('save.begin',{filename:'测试.pdf'});
 assert.deepEqual(await readdir(h.root),[]);
 await h.invoke('save.prepare',{id:start.id,size:bytes.length});
 for(let offset=0;offset<bytes.length;offset+=192*1024) {
  const chunk=bytes.subarray(offset,offset+192*1024);assert.equal((await h.invoke('save.chunk',{id:start.id,offset,data:chunk.toString('base64')})).offset,offset+chunk.length);
 }
 const result=await h.invoke('save.finish',{id:start.id});assert.deepEqual(await readFile(result.path),bytes);
 assert.equal(result.path,join(h.root,'导出.pdf'));assert.equal(result.sha256,createHash('sha256').update(bytes).digest('hex'));
 assert.deepEqual(await readdir(h.root),['导出.pdf']);
});
test('cancelled save opens no file and aborted invocation opens no dialog',async t=>{
 const h=await harness(t);h.choose('');assert.deepEqual(await h.invoke('save.begin',{filename:'a.pdf'}),{cancelled:true});
 const controller=new AbortController();controller.abort();await assert.rejects(h.invoke('save.begin',{filename:'a.pdf'},{...h.inv,signal:controller.signal}),{name:'AbortError'});assert.deepEqual(await readdir(h.root),[]);
});
test('rejects out-of-order, corrupt, oversized, cross-session and incomplete transfers',async t=>{
 const h=await harness(t);const {id}=await h.invoke('save.begin',{filename:'a.epub'});
 await assert.rejects(h.invoke('save.chunk',{id,offset:0,data:'YWJjZA=='}),/尚未开始/);
 await assert.rejects(h.invoke('save.prepare',{id,size:4},{...h.inv,sessionId:'other'}),/过期/);
 await assert.rejects(h.invoke('save.prepare',{id,size:2**30+1}),/大小无效/);
 assert.deepEqual(await readdir(h.root),[]);
 await h.invoke('save.prepare',{id,size:4});
 await assert.rejects(h.invoke('save.chunk',{id,offset:1,data:'YWJjZA=='}),/顺序/);
 await assert.rejects(h.invoke('save.chunk',{id,offset:0,data:'!!!'}),/无效/);
 await assert.rejects(h.invoke('save.chunk',{id,offset:0,data:Buffer.alloc(5).toString('base64')}),/超过/);
 await assert.rejects(h.invoke('save.abort',{id},{...h.inv,sessionId:'other'}),/过期/);
 await assert.rejects(h.invoke('save.finish',{id}),/完整/);assert.deepEqual(await readdir(h.root),[]);
});
test('failed or cancelled transfer preserves an existing user file',async t=>{
 const h=await harness(t);const path=join(h.root,'existing.docx');h.choose(path);await writeFile(path,'original');
 const {id}=await h.invoke('save.begin',{filename:'a.docx'});
 await h.invoke('save.prepare',{id,size:3});
 await h.invoke('save.chunk',{id,offset:0,data:'YWJj'});
 await h.invoke('save.abort',{id});assert.equal(await readFile(path,'utf8'),'original');
});
test('cancels a selected destination before file generation finishes', async t => {
 const h = await harness(t);
 const { id } = await h.invoke('save.begin', { filename: 'book.pdf' });
 await h.invoke('save.keepAlive', { id });
 await h.invoke('save.abort', { id });
 await assert.rejects(h.invoke('save.prepare', { id, size: 1 }), /过期/);
 assert.deepEqual(await readdir(h.root), []);
});

test('reads binary embedded files in bounded chunks and refuses changed files or workspace sessions',async t=>{
 const root=await mkdtemp(join(tmpdir(),'blc-resource-test-'));const commands=new Map();let valid=true,checks=0;
 const dispose=await plugin.activate({commands:{register:(id,handler)=>commands.set(id,handler)},workspace:{list:async()=>[{id:'workspace',rootPath:root}],resources:async args=>{checks++;if(!valid||args.workspaceSession!=='frozen')throw new Error('workspace stale');return {items:[],total:0,nextOffset:0};}}});
 t.after(async()=>{await dispose();await rm(root,{recursive:true,force:true});});
 const inv={workspaceId:'workspace',workspaceSession:'frozen',signal:new AbortController().signal};
 const read=(args,context=inv)=>commands.get('resource.read')(args,context);
 const bytes=Buffer.alloc(400000);for(let i=0;i<bytes.length;i++)bytes[i]=i%251;
 await writeFile(join(root,'diagram.xmind'),bytes);
 const first=await read({path:'diagram.xmind'});assert.equal(first.nextOffset,192*1024);assert.equal(first.total,bytes.length);assert.deepEqual(Buffer.from(first.data,'base64'),bytes.subarray(0,first.nextOffset));
 const second=await read({path:'diagram.xmind',offset:first.nextOffset,version:first.version});assert.deepEqual(Buffer.from(second.data,'base64'),bytes.subarray(first.nextOffset,second.nextOffset));assert.equal(checks,4);
 await writeFile(join(root,'diagram.xmind'),'changed');await assert.rejects(read({path:'diagram.xmind',version:first.version}),/发生变更/);
 await assert.rejects(read({path:'../outside.xmind'}),/路径无效/);await assert.rejects(read({path:'secret.txt'}),/路径无效/);
 await assert.rejects(read({path:'diagram.xmind',offset:-1}),/偏移无效/);
 await assert.rejects(read({path:'diagram.xmind'},{...inv,workspaceSession:'other'}),/stale/);
 valid=false;await assert.rejects(read({path:'diagram.xmind'}),/stale/);
});

test('refuses single-file PNG output',async t=>{
 const h=await harness(t);await assert.rejects(h.invoke('save.begin',{filename:'a.png'}),/不支持的书籍导出格式/);assert.deepEqual(await readdir(h.root),[]);
});

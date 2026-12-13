// Real production UI + bundled backend, driven through the public browser RPC.
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {resolve,join,extname} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import plugin from '../dist/main.js';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import {canvasFile,mindMapArchive,embeddedMarkdown} from '../tests/fixtures/embedded.mjs';
const output=resolve('.vite/browser-check');await mkdir(output,{recursive:true});
const profile=await mkdtemp(join(output,'profile-'));
const markdown='# 离线排版验证\n\n这是包含**粗体**和中文标点的文章，用于验证离线导出。\n\n## 公式与表格\n\n行内公式 $E=mc^2$。\n\n| 项目 | 结果 |\n| --- | --- |\n| 中文字体 | 正常 |\n| 离线加载 | 正常 |\n\n```mermaid\ngraph LR\nA[文稿] --> B[排版] --> C[导出]\n```\n\n![本地插图](./插图.svg)\n\n最后一段正文。'+embeddedMarkdown;
const fixtureRoot=join(output,'workspace');await mkdir(fixtureRoot,{recursive:true});
await writeFile(join(fixtureRoot,'导出画布.canvas'),JSON.stringify(canvasFile));await writeFile(join(fixtureRoot,'导出导图.xmind'),await mindMapArchive());
const modified=Date.parse('2026-11-14T04:30:00.000Z')*1_000_000;
const resource=(path,isDir=false)=>({Rel:path,Name:path.split('/').pop(),Title:path.split('/').pop(),IsDir:isDir,ModTimeUnix:modified,Kind:isDir?'directory':extname(path).slice(1)});
const resourceTree={
 '':['第二章.md','导出画布.canvas','导出导图.xmind'].map(name=>resource(name)).concat(resource('作品集',true)),
 '作品集':[resource('作品集/第一章.md'),resource('作品集/卷一',true)],
 '作品集/卷一':[resource('作品集/卷一/第二章.md')],
};
const resourcePaths=[],readPaths=[];
const manuscriptBodies = new Map();
function resourcePage(path='') {assert.ok(resourceTree[path],`Unknown resource directory ${path}`);resourcePaths.push(path);const items=resourceTree[path];return {items,total:items.length,nextOffset:items.length};}
const imageData='data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="40"><rect width="160" height="40" rx="8" fill="#e0e9f5"/><circle cx="30" cy="20" r="12" fill="#496ba6"/><path d="M55 20h85" stroke="#496ba6" stroke-width="4"/></svg>').toString('base64');
const ctx={source:'resource',workspaceId:'workspace',workspaceSession:'workspace-session',documentId:'old',editorId:'old-editor',windowId:'window',sessionId:'view',resource:''};
const session={pluginId:'blc-export-book',viewId:'main',instanceId:'view',title:'大懒猫写作书籍制作',location:'tab',context:ctx,state:{mode:'book'},dirty:false,connected:true,colorScheme:'light'};
const commands=new Map(),tasks=new Map(),settings=new Map(),saved=[],requests=[];let seq=0;
let chooseDestination = async args => join(output, `${++seq}-${args.filename}`);
let beforeWrite;
const dispose=await plugin.activate({commands:{register:(id,handler)=>commands.set(id,handler)},workspace:{list:async()=>[{id:'workspace',rootPath:fixtureRoot}],resources:async args=>{assert.equal(args.workspaceSession,ctx.workspaceSession);return resourcePage(args.path);}},ui:{saveFile:args=>chooseDestination(args)},views:{open:async(_id,options)=>{session.context=options.context;session.state=options.state;return session;}}});
assert.equal(commands.has('export.article'),false);
await commands.get('export.book')({}, {...ctx,signal:new AbortController().signal});
async function rpc(method,args){
 if(method==='view.context')return session;
 if(method==='view.ready')return null;
 if(method==='view.state'){session.state=args.state;return null;}
 if(method==='storage.get')return settings.get(args.key)??null;
 if(method==='storage.set'){assert.ok(Buffer.byteLength(JSON.stringify(args.value))<=64*1024);settings.set(args.key,args.value);return null;}
 if(method==='resources.image'){assert.ok(args.src.startsWith('/creation-image/workspace/'));return {chunk:imageData.slice(args.offset||0),total:imageData.length,hash:createHash('sha256').update(imageData).digest('hex')};}
 if(method==='resources.list')return resourcePage(args.path);
 if(method==='resources.read') {readPaths.push(args.path);const text=manuscriptBodies.get(args.path)??(args.path.startsWith('作品集/')?'## 书籍正文\n\n所选文件夹的正文。':markdown);return {path:args.path,content:text,offset:0,nextOffset:Buffer.byteLength(text),totalBytes:Buffer.byteLength(text),hash:createHash('sha256').update(text).digest('hex'),complete:true};}
 if(method==='commands.invoke') {
  const id=String(++seq);const task={id,state:'running',hasResult:false};tasks.set(id,task);
  Promise.resolve().then(async () => {
   if (args.command === 'save.prepare') await beforeWrite?.();
   return commands.get(args.command)(args.args, {...ctx,signal:new AbortController().signal,progress:async()=>{}});
  }).then(result=>{Object.assign(task,{state:'completed',hasResult:true,result});if(args.command==='save.finish')saved.push(result);}).catch(error=>Object.assign(task,{state:'failed',error:String(error.message),errorCode:'TEST_ERROR'}));
  return task;
 }
 if(method==='tasks.get')return tasks.get(args.id);
 throw new Error('Unexpected RPC '+method);
}
const prefix='/plugins/session/';
const mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.wasm':'application/wasm','.json':'application/json','.woff2':'font/woff2','.ttf':'font/ttf','.webp':'image/webp'};
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://127.0.0.1');requests.push(url.pathname);
 if(url.pathname===prefix+'__rpc') {let body='';for await(const chunk of req)body+=chunk;const input=JSON.parse(body);let reply;try{reply={v:1,id:input.id,result:await rpc(input.method,input.params)};}catch(error){reply={v:1,id:input.id,error:{code:'TEST_ERROR',message:error.message}};}res.setHeader('Content-Type','application/json');res.end(JSON.stringify(reply));return;}
 if(url.pathname===prefix+'__sdk.mjs'){res.setHeader('Content-Type','text/javascript');res.end(await readFile('tests/fixtures/host-browser.mjs'));return;}
 if(!url.pathname.startsWith(prefix)){res.writeHead(404);res.end();return;}
 const file=resolve(url.pathname.slice(prefix.length));if(!file.startsWith(resolve('dist')+'/')&&!file.startsWith(resolve('dist')+'\\'))throw new Error('Invalid test path');
 let bytes=await readFile(file);res.setHeader('Content-Type',mime[extname(file)]||'application/octet-stream');
 if(extname(file)==='.html') {const config={apiVersion:1,apiRevision:3,colorScheme:session.colorScheme,endpoint:`http://127.0.0.1:${server.address().port}${prefix}__rpc`,token:'test'};bytes=Buffer.concat([Buffer.from(`<script>globalThis.__biglazycatPlugin=${JSON.stringify(config)}</script>`),bytes]);}
 res.end(bytes);
}catch(error){res.writeHead(500);res.end(String(error));}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const testProcessFlags=process.env.BLC_BROWSER_SINGLE_PROCESS==='1'?['--single-process','--no-sandbox']:[];
const browser=spawn(process.env.BLC_BROWSER||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',['--headless=new','--disable-gpu','--in-process-gpu',...testProcessFlags,'--no-first-run','--no-default-browser-check','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});
browser.stderr.on('data',data=>{void writeFile(join(output,'browser.log'),data,{flag:'a'});});
let socket;
try{
 const endpoint=await new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(new Error('Browser startup timeout')),20000);browser.on('error',reject);browser.stderr.on('data',data=>{text+=data;const match=/DevTools listening on (ws:\/\/\S+)/.exec(text);if(match){clearTimeout(timer);resolve(match[1]);}});});
 const page=await(await fetch('http://'+new URL(endpoint).host+'/json/new?about:blank',{method:'PUT'})).json();socket=new WebSocket(page.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
 let sequence=0;const pending=new Map(),errors=[],external=[];
 socket.onmessage=event=>{const value=JSON.parse(event.data);if(value.method==='Runtime.exceptionThrown')errors.push(value.params.exceptionDetails.exception?.description||value.params.exceptionDetails.text);if(value.method==='Network.requestWillBeSent'){const url=value.params.request.url;if(/^https?:/.test(url)&&!url.startsWith(`http://127.0.0.1:${server.address().port}/`))external.push(url);}const item=pending.get(value.id);if(item){pending.delete(value.id);clearTimeout(item.timer);value.error?item.reject(new Error(value.error.message)):item.resolve(value.result);}};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout '+method));},30000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>(await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result?.value;
 async function until(expression,timeout=90000){const end=Date.now()+timeout;while(Date.now()<end){if(errors.length)throw new Error(errors.join('\n'));if(await evaluate(`Boolean(${expression})`))return;await new Promise(resolve=>setTimeout(resolve,200));}throw new Error('Timed out: '+expression+'\n'+await evaluate('document.body.innerText'));}
 async function click(text){await until(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b||b.disabled)return false;b.click();return true})()`);}
 async function save(format){
  const label=JSON.stringify('导出 '+format);
  const ready=`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${label}&&!b.disabled)`;
  await until(ready);
  const count=saved.length;await click('导出 '+format);
  const end=Date.now()+90000;
  while(Date.now()<end&&saved.length===count){if(errors.length)throw new Error(errors.join('\n'));await new Promise(resolve=>setTimeout(resolve,200));}
  assert.equal(saved.length,count+1,await evaluate('document.body.innerText'));
  console.log('Saved',saved.at(-1).path,saved.at(-1).size);
  await until(ready);
 }
 await send('Page.enable');await send('Runtime.enable');await send('Network.enable');await send('Emulation.setDeviceMetricsOverride',{width:1380,height:920,deviceScaleFactor:1,mobile:false});
 const bookUrl=`http://127.0.0.1:${server.address().port}${prefix}dist/ui/index.html`;
 await send('Page.navigate',{url:bookUrl});
 await until("document.querySelector('.typesetReadingFrame')");
 await until("[...document.querySelectorAll('.typesetTemplateSample')].filter(img => img.complete && img.naturalWidth > 0).length === 9");
 assert.equal(await evaluate("getComputedStyle(document.querySelector('.typesetTemplateGrid')).gridTemplateColumns.split(' ').length"),3);
 await evaluate("[...document.querySelectorAll('.typesetTemplateCard')].find(button => button.textContent.includes('Bookly · Modern')).click()");
 await evaluate("[...document.querySelectorAll('.typesetFormatOption')].find(button=>button.querySelector('strong').textContent==='PDF').click()");
 await until("document.querySelector('.typesetCanvas')");
 await save('PDF');
 // A book reload must read the saved folder documents, without an editor API.
 await send('Page.reload');
 await until("document.querySelector('.typesetTemplateCard[aria-pressed=true]')?.textContent.includes('Bookly · Modern')");
 for(const format of ['Word','HTML','EPUB']){await evaluate(`(()=>{[...document.querySelectorAll('.typesetFormatOption')].find(b=>b.querySelector('strong').textContent===${JSON.stringify(format)}).click()})()`);await save(format);}
 assert.equal(await evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('图片设计器')||b.textContent.includes('PNG'))"),false,'Books must not offer single-file PNG output');
 await until("document.querySelector('.typesetReadingFrame')");
 const shot=await send('Page.captureScreenshot',{format:'png'});await writeFile(join(output,'book.png'),Buffer.from(shot.data,'base64'));
 // Exercise the actual creation-root command (empty resource omitted by host).
 await commands.get('export.book')({}, {...ctx,source:'resource',resource:undefined,signal:new AbortController().signal});
 assert.equal(session.state.folderPath,'');assert.equal(session.context.editorId,undefined);
 await send('Page.reload');await until("document.querySelector('.typesetFormatOption')");
 assert.equal(await evaluate("Boolean(document.querySelector('.exportHome'))"),false,'Root context menu must open typesetting directly');
 // Launching from a file opens the folder picker instead of exporting that file.
 await commands.get('export.book')({}, {...ctx,source:'resource',resource:'第二章.md',signal:new AbortController().signal});
 assert.deepEqual(session.state,{mode:'book'});
 await send('Page.reload');await until("document.querySelector('[aria-label=\"选择此文件夹制作书籍：作品集\"]')");
 await writeFile(join(output,'folder-picker.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 await send('Emulation.setDeviceMetricsOverride',{width:480,height:840,deviceScaleFactor:1,mobile:false});
 assert.equal(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'),true,'Folder picker must fit narrow pages');
 await writeFile(join(output,'folder-picker-narrow.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 await send('Emulation.setDeviceMetricsOverride',{width:1380,height:920,deviceScaleFactor:1,mobile:false});
 await evaluate("document.querySelector('[aria-label=\"浏览文件夹：作品集\"]').click()");
 await until("document.querySelector('.folderBar>span')?.textContent==='作品集' && !document.querySelector('[role=status]')");
 assert.equal(await evaluate("Boolean(document.querySelector('.exportHome'))"),true,'Browsing a folder must keep the picker open');
 await click('上一级');await until("document.querySelector('[aria-label=\"选择此文件夹制作书籍：作品集\"]')");
 readPaths.length=0;
 await evaluate("document.querySelector('[aria-label=\"选择此文件夹制作书籍：作品集\"]').click()");
 await until("document.querySelector('.typesetFormatOption')");
 await evaluate("[...document.querySelectorAll('.typesetFormatOption')].find(b=>b.querySelector('strong').textContent==='EPUB').click()");await save('EPUB');
 const selectedFolderReads = [...new Set(readPaths)].sort();
 assert.deepEqual(selectedFolderReads,['作品集/第一章.md','作品集/卷一/第二章.md'].sort(),'Folder selection must read only its own subtree');
 // A new host view cannot receive the previous view's saved picker state.
 await send('Page.navigate',{url:'about:blank'});
 await until("location.href === 'about:blank'");
 await commands.get('export.book')({}, {...ctx,source:'resource',resource:'作品集',signal:new AbortController().signal});
 assert.equal(session.state.folderPath,'作品集');assert.equal(session.context.documentId,undefined);
 await send('Page.navigate',{url:bookUrl});await until("document.querySelector('.typesetFormatOption')");
 assert.equal(await evaluate("Boolean(document.querySelector('.exportHome'))"),false,'Folder context menu must open typesetting directly');
 // A large book must open the picker before export and leave the UI responsive while compiling.
 const longFolder = '长篇样稿';
 resourceTree[longFolder] = Array.from({ length: 32 }, (_, index) => {
  const chapter = index + 1;
  const file = `${longFolder}/第${String(chapter).padStart(2, '0')}章.md`;
  const paragraphs = Array.from({ length: 64 }, (_, paragraph) =>
   `第${chapter}章，第${paragraph + 1}段。青石小路从南岸绕进村庄，晚风吹过河边的芦苇。她把手中的旧信翻到最后一页，停了一会儿才继续读下去。`);
  manuscriptBodies.set(file, paragraphs.join('\n\n'));
  return resource(file);
 });
 session.state = { mode: 'book', folderPath: longFolder };
 await send('Page.reload');
 await until("document.body.innerText.includes('已选 32 章')");
 await evaluate("[...document.querySelectorAll('.typesetFormatOption')].find(button=>button.querySelector('strong').textContent==='PDF').click()");
 const selected = Promise.withResolvers();
 const writing = Promise.withResolvers();
 let dialogOpened = false;
 chooseDestination = ({ filename }) => {
  assert.match(filename, /\.pdf$/i);
  dialogOpened = true;
  return selected.promise;
 };
 beforeWrite = () => writing.promise;
 const priorSaves = saved.length;
 await click('导出 PDF');
 await until("document.body.innerText.includes('等待选择保存位置…')");
 const dialogDeadline = Date.now() + 5000;
 while (!dialogOpened && Date.now() < dialogDeadline) await new Promise(resolve => setTimeout(resolve, 25));
 assert(dialogOpened, 'The save dialog did not open before the long export');
 selected.resolve(join(output, 'long-book.pdf'));
 await until("document.body.innerText.includes('正在编译 PDF…') && !document.body.innerText.includes('等待选择保存位置…')");
 const frameDelay = await evaluate(`new Promise(resolve => {
  const started = performance.now();
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - started)));
 })`);
 assert(frameDelay < 2000, `UI frames stalled during PDF compilation: ${frameDelay}ms`);
 await until("document.body.innerText.includes('正在写入文件…')");
 assert.equal(saved.length, priorSaves);
 writing.resolve();
 await until("document.body.innerText.includes('long-book.pdf')", 120000);
 assert.equal(saved.length, priorSaves + 1);
 const longBookPages = (await PDFDocument.load(await readFile(saved.at(-1).path))).getPageCount();
 assert(longBookPages >= 50, `The long test produced only ${longBookPages} pages`);
 assert(requests.some(url => url.includes('/typst-worker-')), 'The browser did not load the PDF compiler worker');
 assert.equal(external.length,0,'Unexpected external fetches: '+external.join('\n'));
 for(const file of saved){const bytes=await readFile(file.path);const extension=extname(file.path);assert.notEqual(extension,'.png');if(extension==='.pdf')assert.equal(bytes.subarray(0,5).toString(),'%PDF-');if(extension==='.docx'){const zip=await JSZip.loadAsync(bytes);assert.ok(zip.file('word/document.xml'));}if(extension==='.epub'){const zip=await JSZip.loadAsync(bytes);assert.equal(await zip.file('mimetype').async('string'),'application/epub+zip');}if(extension==='.html')assert.match(bytes.toString(),/最后一段正文/);}
 assert.ok(requests.some(url=>url.endsWith('typst_ts_web_compiler_bg.wasm')));assert.ok(requests.some(url=>url.endsWith('NotoSerifSC_400Regular.ttf')));
 const html=(await readFile(saved.find(item=>item.path.endsWith('.html')).path,'utf8'));
 assert.match(html,/alt="原始画布"/);assert.match(html,/alt="原始导图"/);
 assert.match(html,/<span class="chapter-caption">第二章<\/span>/u);
 await writeFile(join(output,'result.json'),JSON.stringify({saved,external,errors,longBookPages,frameDelay,modifiedNanoseconds:modified,resourcePaths,selectedFolderReads,folderContextDirect:true,fileContextPicker:true,pickerSelection:true,requests:[...new Set(requests)]},null,2));console.log(`Production book export passed, including a responsive ${longBookPages}-page PDF (${Math.round(frameDelay)}ms for two frames during compilation).`);
}catch(error){console.error(error);process.exitCode=1;}finally{socket?.close();browser.kill();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await dispose();}

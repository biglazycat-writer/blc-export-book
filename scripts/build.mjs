import { build } from 'esbuild';
import { cp, mkdir, writeFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
const target='src/ui/public/runtime';
async function copy(from,to) {const path=resolve(target,to);await mkdir(dirname(path),{recursive:true});await cp(from,path,{recursive:true});}
await build({
  entryPoints:['src/main.ts','src/pdf-compiler-worker.ts'],bundle:true,platform:'node',format:'esm',target:'node22',
  outdir:'dist',external:['@myriaddreamin/typst-ts-renderer'],
});
await copy('node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm','typesetting/typst_ts_web_compiler_bg.wasm');
for(const [packageName,weight,file] of [['noto-serif-sc','400Regular','NotoSerifSC_400Regular.ttf'],['noto-serif-sc','700Bold','NotoSerifSC_700Bold.ttf'],['noto-emoji','400Regular','NotoEmoji_400Regular.ttf'],['noto-sans-mono','400Regular','NotoSansMono_400Regular.ttf']])await copy(`node_modules/@expo-google-fonts/${packageName}/${weight}/${file}`,`typesetting/${file}`);
// Theme faces are committed as Typst-ready TTF (GB2312 coverage plus Latin),
// so the plugin package does not grow by a second full CJK font per theme.
for(const file of await readdir('assets/fonts/typesetting'))await copy(`assets/fonts/typesetting/${file}`,`typesetting/${file}`);
await copy('node_modules/pdfjs-dist/build/pdf.worker.mjs','pdfjs/pdf.worker.mjs');
for(const folder of ['cmaps','standard_fonts','wasm','iccs']) await copy('node_modules/pdfjs-dist/'+folder,'pdfjs/'+folder);
await copy('src/ui/shims/iterator.ts','pdfjs/iterator.mjs');
await writeFile(target+'/pdfjs/worker.mjs',"import './iterator.mjs';\nexport { WorkerMessageHandler } from './pdf.worker.mjs';\n");
for(const file of await readdir('assets/fonts'))if(/\.(woff2|txt)$/i.test(file))await copy(`assets/fonts/${file}`,`fonts/${file}`);
await copy('node_modules/katex/LICENSE','licenses/katex.txt');
for(const name of ['noto-serif-sc','noto-sans-sc','noto-emoji','noto-sans-mono']) {
  const dir='node_modules/@expo-google-fonts/'+name;
  for(const file of await readdir(dir))if(/^(OFL|LICENSE)/i.test(file))await copy(dir+'/'+file,'licenses/'+name+'-'+file);
}
console.log('Bundled backend, Typst, fonts and PDF preview resources.');

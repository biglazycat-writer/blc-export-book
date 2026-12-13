import fs from 'node:fs';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
for (const weight of ['400Regular','700Bold']) GlobalFonts.registerFromPath(require.resolve(`@expo-google-fonts/noto-serif-sc/${weight}/NotoSerifSC_${weight}.ttf`), 'Cover Serif');
GlobalFonts.registerFromPath(new URL('./assets/fonts/typesetting/NotoSansSC-Bold-Subset.ttf', import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/,''), 'Cover Sans');
const root='D:/blc-workspace/generated-images/';
const covers=[
 {name:'01-基础A4-折纸拼贴', file:'Design_an_exceptional_professi_2026-12-13T07-43-40.png', w:1000,h:1414,x:102,y:105, size:87, ink:'#222521', muted:'#514c42', font:'Cover Serif', accent:'#a33628'},
 {name:'02-教材-青绿折扇', file:'An_award_quality_professional__2026-12-13T07-44-04.png', w:1000,h:1414,x:124,y:115,size:88,ink:'#143c3d',muted:'#355b57',font:'Cover Sans',accent:'#26766e'},
 {name:'03-图文书-阅读拼贴', file:'Edit_this_exact_book_cover_bac_2026-12-13T07-48-00.png',w:1000,h:1420,x:100,y:88,size:91,ink:'#211e1b',muted:'#4c463e',font:'Cover Sans',accent:'#b52526'}
];
const board=createCanvas(1860,1080); const b=board.getContext('2d');
b.fillStyle='#252523'; b.fillRect(0,0,1860,1080); b.fillStyle='#f4eee4'; b.font='38px "Cover Serif"'; b.fillText('书籍封面 · 三个视觉方向',75,73);
for (const [i,d] of covers.entries()) {
 const im=await loadImage(root+d.file), c=createCanvas(d.w,d.h), ctx=c.getContext('2d');
 const scale=Math.max(d.w/im.width,d.h/im.height), dw=im.width*scale,dh=im.height*scale;
 ctx.drawImage(im,(d.w-dw)/2,0,dw,dh);
 ctx.textBaseline='top'; ctx.fillStyle=d.ink; ctx.font=`700 ${d.size}px "${d.font}", "Cover Serif"`; ctx.fillText('微信公众号',d.x,d.y);
 ctx.fillStyle=d.muted; ctx.font='32px "Cover Serif"'; ctx.fillText('从零开始的选题、写作与运营',d.x,d.y+120);
 ctx.fillStyle=d.accent; ctx.fillRect(d.x,d.y+188,30,3);
 ctx.fillStyle=d.ink; ctx.font='26px "Cover Serif"'; ctx.fillText('大懒猫',d.x+45,d.y+173);
 fs.writeFileSync(root+d.name+'.png',c.toBuffer('image/png'));
 const x=75+i*590, h=825, w=h*d.w/d.h;
 b.drawImage(c,x,113,w,h); b.fillStyle='#f4eee4'; b.font='31px "Cover Serif"'; b.fillText(d.name.replaceAll('-','  '),x,1003);
}
fs.writeFileSync(root+'00-三款封面对比.png',board.toBuffer('image/png'));

import {createCanvas, loadImage} from '@napi-rs/canvas';
import {writeFile} from 'node:fs/promises';
const logo=await loadImage('public/icon.svg');
for(const [name,size,inset] of [['icon-192.png',192,0],['icon-512.png',512,0],['icon-maskable.png',512,74]]){
  const canvas=createCanvas(size,size);
  const ctx=canvas.getContext('2d');
  if(inset){ctx.fillStyle='#107657';ctx.fillRect(0,0,size,size);}
  ctx.drawImage(logo,inset,inset,size-2*inset,size-2*inset);
  await writeFile('public/'+name,await canvas.encode('png'));
}

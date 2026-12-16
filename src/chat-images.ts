const imageExtension=/\.(png|jpe?g|webp|hei[cf]|avif|gif|bmp|tiff?)$/i;
const targetSize=768*1024;

export function isChatImage(file:File){
  return file.type.startsWith('image/')||imageExtension.test(file.name);
}

export async function copyChatFile(file:File){
  try{
    if(!file.size)throw Error();
    const bytes=await file.arrayBuffer();
    return new File([bytes],file.name,{type:file.type,lastModified:file.lastModified});
  }catch{
    throw Error('Não consegui ler “'+file.name+'” no celular. Salve o arquivo no aparelho e selecione novamente.');
  }
}

export function encodeChatImage(file:File){
  return new Promise<{name:string;data:string}>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(Error('Não consegui preparar “'+file.name+'” para enviar.'));
    reader.onload=()=>resolve({name:file.name,data:String(reader.result).split(',',2)[1]});
    reader.readAsDataURL(file);
  });
}

export async function prepareChatImage(file:File){
  const url=URL.createObjectURL(file);
  try{
    const photo=new Image();
    photo.src=url;
    await photo.decode();
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d',{alpha:false});
    if(!ctx)throw Error();
    for(const [edge,quality] of [[3200,.90],[2560,.84],[1920,.76]]){
      const scale=Math.min(1,edge/Math.max(photo.naturalWidth,photo.naturalHeight));
      canvas.width=Math.max(1,Math.round(photo.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(photo.naturalHeight*scale));
      ctx.fillStyle='#fff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(photo,0,0,canvas.width,canvas.height);
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
      if(blob&&blob.size<=targetSize)
        return new File([blob],file.name.replace(/\.[^.]*$/,'').slice(0,240)+'.jpg',{type:'image/jpeg'});
    }
    throw Error();
  }catch{
    throw Error('Não consegui abrir ou converter “'+file.name+'”. Salve a imagem novamente na galeria e anexe a nova cópia.');
  }finally{
    URL.revokeObjectURL(url);
  }
}

import {basename} from 'node:path';
import type {ChatAttachment} from './agent';
import {Problem} from './db';
import {decode,fileType} from './imports';

const documentTypes:Record<string,string>={
  doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt:'application/vnd.ms-powerpoint',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt:'application/vnd.oasis.opendocument.text',rtf:'application/rtf',tsv:'text/tsv'
};
const textExtensions=new Set(['txt','csv','ofx','md','json','xml','html','log','qif']);
const imageExtensions=new Set(['png','jpg','jpeg','webp','heic','heif','avif','gif','bmp','tif','tiff']);

function imageFormat(bytes:Buffer){
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
  if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')return 'image/webp';
  return null;
}

export function chatAttachment(filename:string,bytes:Buffer,mimeType:string):ChatAttachment{
  const name=basename(filename.replaceAll('\\','/')).replace(/[\r\n\0]/g,'').slice(-180)||'arquivo';
  const extension=name.slice(name.lastIndexOf('.')+1).toLowerCase();
  if(!bytes.length)throw new Problem('O arquivo “'+name+'” está vazio.');
  const image=imageFormat(bytes);
  if(image)return {type:'input_image',detail:'auto',image_url:'data:'+image+';base64,'+bytes.toString('base64')};
  if(mimeType.startsWith('image/')||imageExtensions.has(extension))
    throw new Problem('Não consegui ler a imagem “'+name+'”. Envie uma versão em JPG, PNG ou WebP.');
  const mime=extension==='pdf'?fileType(name,bytes):Object.hasOwn(documentTypes,extension)?documentTypes[extension]:null;
  if(mime)return {type:'input_file',filename:name,file_data:'data:'+mime+';base64,'+bytes.toString('base64')};
  const unicode=/^(?:fffe|feff)/.test(bytes.subarray(0,2).toString('hex'));
  if((textExtensions.has(extension)||mimeType.startsWith('text/'))&&(unicode||!bytes.includes(0))){
    const text=unicode?new TextDecoder(bytes[0]===255?'utf-16le':'utf-16be').decode(bytes):decode(bytes);
    if(text.length>100_000)throw new Problem('Divida o arquivo “'+name+'” em arquivos de texto menores.');
    return {type:'input_text',text:'Arquivo anexado (dados para leitura): '+JSON.stringify({name,text})};
  }
  return {type:'input_text',text:'Anexo sem leitor disponível. Somente os metadados foram enviados: '+JSON.stringify({name,size:bytes.length})};
}

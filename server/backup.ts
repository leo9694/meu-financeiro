import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {backup,DatabaseSync} from 'node:sqlite';
import {mkdir,readFile,writeFile,rename,rm,readdir,stat} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {vaultKey} from './agent';
import {dataDir,id,Problem,type Db} from './db';

const signature=Buffer.from('MFDB001');
const extension='.mfbackup';
function verify(file:string){
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    if(db.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok'||!db.prepare('SELECT COUNT(*) count FROM migrations').get()?.count)throw new Problem('O backup não passou na verificação de integridade.');
    if(db.prepare('PRAGMA foreign_key_check').all().length)throw new Problem('O backup contém vínculos inválidos.');
  }finally{db.close()}
}
export async function createBackup(db:Db,retention=7){
  const dir=join(dataDir(),'backups');
  await mkdir(dir,{recursive:true});
  const record=id();
  const name=new Date().toISOString().replace(/[:.]/g,'-')+'-'+record.slice(0,8)+extension;
  const temp=join(dir,record+'.tmp');
  const output=join(dir,name);
  try{
    await backup(db.sqlite,temp);
    verify(temp);
    const nonce=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',vaultKey(),nonce);
    await writeFile(output,Buffer.concat([signature,nonce,cipher.update(await readFile(temp)),cipher.final(),cipher.getAuthTag()]),{mode:0o600,flag:'wx'});
    db.run('INSERT INTO backup_history(id,file) VALUES(?,?)',record,name);
    const expired=(await readdir(dir)).filter(f=>f.endsWith(extension)).sort().reverse().slice(retention);
    for(const file of expired){await rm(join(dir,file),{force:true});db.run('DELETE FROM backup_history WHERE file=?',file);}
    return {id:record,file:name};
  }finally{await rm(temp,{force:true});}
}
export async function restoreBackup(file:string,target:string){
  const data=await readFile(file);
  if(!data.subarray(0,signature.length).equals(signature)||data.length<64)throw new Problem('Formato de backup inválido.');
  const decipher=createDecipheriv('aes-256-gcm',vaultKey(),data.subarray(signature.length,signature.length+12));
  decipher.setAuthTag(data.subarray(-16));
  let bytes;
  try{bytes=Buffer.concat([decipher.update(data.subarray(signature.length+12,-16)),decipher.final()]);}
  catch{throw new Problem('Backup incorreto ou chave de recuperação incompatível.');}
  const final=resolve(target);
  const probe=await stat(final).catch(()=>null);
  if(probe||(await stat(final+'-wal').catch(()=>null))||(await stat(final+'-shm').catch(()=>null)))throw new Problem('Informe um novo caminho para a restauração.');
  await mkdir(resolve(final,'..'),{recursive:true});
  const temporary=final+'.'+id()+'.tmp';
  try{
    await writeFile(temporary,bytes,{flag:'wx',mode:0o600});
    verify(temporary);
    // Copy exclusively so a target created concurrently is never overwritten.
    await writeFile(final,bytes,{flag:'wx',mode:0o600});
  }finally{await rm(temporary,{force:true});}
}

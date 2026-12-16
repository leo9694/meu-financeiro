import 'dotenv/config';
import {dbPath,openDb} from './db';
import {createBackup,restoreBackup} from './backup';

const [command,file,target]=process.argv.slice(2);
try{
  if(command==='restore'){
    if(!file||!target)throw new Error('Uso: npm run restore -- caminho.mfbackup banco-restaurado.sqlite');
    await restoreBackup(file,target);
    console.log('Backup restaurado e verificado.');
  }else{
    const db=openDb(dbPath());
    try{
      if(command==='backup')console.log((await createBackup(db)).file);
      else if(command==='migrate')console.log('Migrações aplicadas.');
      else throw new Error('Comando desconhecido.');
    }finally{db.sqlite.close();}
  }
}catch(e){console.error(e instanceof Error?e.message:'Falha na operação.');process.exitCode=1;}

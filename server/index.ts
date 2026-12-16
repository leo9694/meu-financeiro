import {config} from 'dotenv';
config({override:true,quiet:true});
const {openDb,dbPath}=await import('./db');
const {buildApp}=await import('./app');
const db=openDb(dbPath());
const app=await buildApp(db,{serveFrontend:true,jobs:true});
try{
  const url=await app.listen({host:process.env.HOST||'127.0.0.1',port:Number(process.env.PORT||3001)});
  console.log('Meu Financeiro · '+url);
}catch(e){console.error(e instanceof Error?e.message:'Falha ao iniciar.');db.sqlite.close();process.exit(1);}
let stopping=false;
for(const signal of ['SIGINT','SIGTERM'] as const)process.on(signal,async()=>{
  if(stopping)return;
  stopping=true;
  await app.close();
  db.sqlite.close();
});

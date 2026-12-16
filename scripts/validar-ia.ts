import {config} from 'dotenv';
config({override:true,quiet:true});
const {id,openDb,Problem,today}=await import('../server/db');
const {respond}=await import('../server/agent');
const {finance}=await import('../server/finance');
const db=openDb(':memory:');
try{
  const user=id();
  db.run('INSERT INTO users VALUES(?,?,?,?)',user,'verificacao-sintetica','Verificação','unused');
  const account=finance(db,user).save('accounts',{name:'Conta sintética',type:'bank',initial:50000,start_date:today()});
  finance(db,user).register({description:'Almoço sintético',account_id:account.id,kind:'expense',date:today(),amount:2500});
  const chat=id();db.run('INSERT INTO conversations(id,user_id,title) VALUES(?,?,?)',chat,user,'Verificação sintética');
  await respond(db,user,chat,'Use get_financial_summary para consultar o total de despesas realizadas no mês atual. Responda em uma linha.',()=>{});
  const calls=db.all('SELECT name,state FROM tool_calls WHERE conversation_id=?',chat);
  const text=db.get('SELECT content FROM messages WHERE conversation_id=? AND role=? ORDER BY id DESC LIMIT 1',chat,'assistant')?.content;
  if(!calls.some(call=>call.name==='get_financial_summary'&&call.state==='executed')||!text?.includes('25,00')){
    throw new Error('A API respondeu, mas o total sintético ou a chamada de ferramenta não foi confirmado.');
  }
  console.log('OpenAI: streaming, consulta de ferramenta e valor sintético confirmados.');
}catch(e){
  console.error(e instanceof Problem?e.message:e instanceof Error?e.message:'Falha na verificação.');
  process.exitCode=1;
}finally{db.sqlite.close();}

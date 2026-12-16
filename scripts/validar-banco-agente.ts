import assert from 'node:assert/strict';
import {openDb,id} from '../server/db';
import {confirmTool,respond,updateSettings} from '../server/agent';
import {registerBankLink} from '../server/bank-cache';
import {finance} from '../server/finance';
import {combinedFinance} from '../server/combined-finance';

const db=openDb(':memory:');
try{
  const user=id(),itemId=id(),account=id(),chat=id(),otherItem=id();
  db.run('INSERT INTO users VALUES(?,?,?,?)',user,'financeiro-qa','Teste','unused');
  db.run('INSERT INTO conversations(id,user_id,title) VALUES(?,?,?)',chat,user,'Banco QA');
  registerBankLink(db,user,{itemId,label:'Banco Farol'});
  db.run('UPDATE bank_links SET collected_at=? WHERE user_id=?','2025-07-01T12:00:00Z',user);
  db.run('INSERT INTO bank_accounts VALUES(?,?,?,?,?,?,?)',user,itemId,account,'Corrente QA','BANK','BRL',56005);
  db.run(`INSERT INTO bank_transactions(user_id,account_id,id,date,description,amount,direction,status,currency_code)
    VALUES(?,?,?,?,?,?,?,?,?)`,user,account,id(),'2025-06-20','Pagamento fictício',12345,'out','POSTED','BRL');
  const book=finance(db,user);
  const wallet=book.save('accounts',{name:'Carteira QA',type:'cash',start_date:'2025-06-01'});
  book.register({account_id:wallet.id,date:'2025-06-20',kind:'expense',description:'Compra manual fictícia',amount:2345});
  updateSettings(db,user,{chatModel:process.env.OPENAI_CHAT_MODEL||'gpt-6-luna'});
  const ask=(message:string)=>respond(db,user,chat,message,()=>{});
  const answer=await ask('No meu Open Finance, qual era o último saldo informado para a conta corrente do Banco Farol e quanto saiu durante junho de 2025? Consulte o extrato bancário vinculado.');
  assert.match(answer,/560,05/);
  assert.match(answer,/123,45/);
  assert.ok(db.get("SELECT id FROM tool_calls WHERE conversation_id=? AND name='read_linked_bank_statement' AND state='executed'",chat));
  const combined=await ask('Agora, somando o Open Finance e os lançamentos locais, qual foi o gasto bruto de junho de 2025? Consulte todas as fontes.');
  assert.match(combined,/146,90/);
  await ask('O lançamento do extrato bancário “Pagamento fictício” de R$ 123,45 era a minha internet mensal. Quero classificar como Internet e despesa fixa e aplicar às próximas cobranças, mesmo se o valor variar.');
  const classification=db.get("SELECT id,args FROM tool_calls WHERE conversation_id=? AND name='propose_transaction_edits' AND state='pending'",chat);
  assert.ok(classification);
  assert.equal(JSON.parse(classification.args).edits[0].changes.behavior,'fixed');
  assert.ok(JSON.parse(classification.args).edits[0].changes.monthly);
  confirmTool(db,user,classification.id,true);
  const later=id();
  db.run(`INSERT INTO bank_transactions(user_id,account_id,id,date,description,amount,direction,status,currency_code)
    VALUES(?,?,?,?,?,?,?,?,?)`,user,account,later,'2025-07-20','Pagamento fictício',12900,'out','POSTED','BRL');
  const row=combinedFinance(db,user,{account_id:account,from:'2025-07-01',to:'2025-07-31'}).rows.find(row=>row.id.endsWith(later));
  assert.equal(row?.category_name,'Internet');
  assert.equal(row?.behavior,'fixed');
  await ask(`Já autorizei o Banco Horizonte no Meu Pluggy. Vincule ao app com o Item ID ${otherItem}.`);
  const proposal=db.get("SELECT args FROM tool_calls WHERE conversation_id=? AND name='link_bank_account' AND state='pending'",chat);
  assert.ok(proposal);
  assert.equal(JSON.parse(proposal.args).itemId,otherItem);
  assert.equal(db.get('SELECT COUNT(*) n FROM bank_links WHERE user_id=?',user)?.n,1);
  console.log('Consulta consolidada, classificação bancária e aplicação no mês seguinte confirmadas com dados sintéticos.');
}finally{db.sqlite.close();}

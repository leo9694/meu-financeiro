import {strict as assert} from 'node:assert';
import {config} from 'dotenv';
config({override:true,quiet:true});
const {openDb,Problem}=await import('../server/db');
const {confirmTool,publicConfig,respond,updateSettings}=await import('../server/agent');
const {seedAgentFixture}=await import('../tests/agent-fixture');
const db=openDb(':memory:');
try{
  const {user,f,cafe,homeExpense,candidate,may,conversation}=seedAgentFixture(db);
  updateSettings(db,user,{chatModel:process.env.OPENAI_CHAT_MODEL||'gpt-6-luna'});
  console.log('Modelo em teste:',publicConfig(db,user).chatModel);
  const previous=conversation('Preferências antigas de teste');
  const chat=conversation('Revisão fictícia');
  const insert=(conversationId:string,text:string)=>db.run('INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)',conversationId,'user',text);
  insert(previous,'Projeto Farol Âmbar é meu apelido para compras e estornos do Café Ipê, à vista e no cartão.');
  for(let n=0;n<22;n++)insert(chat,`Nota fictícia ${n} sobre organização de casa e lista de leitura.`);
  const events:string[]=[];
  const ask=(prompt:string)=>respond(db,user,chat,prompt,event=>events.push(event));
  const assertText=(answer:string,...snippets:string[])=>{
    for(const snippet of snippets)assert.ok(answer.toLowerCase().includes(snippet.toLowerCase()),`O agente não incluiu: ${snippet}. Resposta sintética: ${answer}`);
  };
  const assertMoney=(answer:string,...values:number[])=>{
    for(const value of values)
      assert.match(answer,new RegExp(`R\\$\\s*${value}(?:,00)?(?!\\d|[.,]\\d)`));
  };

  const comparison=await ask('Você lembra o que eu chamo de Projeto Farol Âmbar? Traga uma análise de maio contra abril de 2025: despesas líquidas gerais sem vale, a parte desse apelido, o que mais explica a alta e os gastos no vale em separado. Considere estornos e pagamentos de faturas.');
  assertText(comparison,'Café Ipê');
  assertMoney(comparison,420,300,200,60,30);
  assert.match(comparison,/\b40(?:,0+)?\s*%/);
  console.log('Memória em outro chat e comparação financeira confirmadas. Gastos sem vale: R$ 420,00 contra R$ 300,00.');

  const edit=await ask('Agora corrija a compra à vista de maio desse mesmo café para R$ 235,00 e a fatura de água de maio para R$ 110,00. Quero revisar as duas juntas.');
  const proposal=db.get("SELECT id,result FROM tool_calls WHERE user_id=? AND conversation_id=? AND name='propose_transaction_edits' AND state='pending'",user,chat);
  assert.ok(proposal,`O agente não preparou a revisão conjunta. Resposta sintética: ${edit}`);
  const {preview}=JSON.parse(proposal.result);
  assert.deepEqual(new Map(preview.map((item:{previous_id:string;after:{amount:number}})=>[item.previous_id,item.after.amount])),
    new Map([[cafe.id,23500],[homeExpense.id,11000]]));
  assert.equal(f.owned('transactions',cafe.id).voided,0);
  assert.ok(events.includes('proposal'));
  assert.equal(confirmTool(db,user,proposal.id,true).state,'executed');
  assert.equal(f.transactions(may,-1).find(row=>row.id===db.get('SELECT tx_id FROM sources WHERE candidate_id=?',candidate)?.tx_id)?.amount,23500);
  assert.deepEqual(db.all('SELECT tx_id FROM entries GROUP BY tx_id HAVING SUM(delta)<>0'),[]);
  console.log('Duas correções revisadas e confirmadas juntas, com vínculo ao extrato preservado.');

  const followUp=await ask('Recalcule os gastos de maio de 2025 depois da minha confirmação, mantendo o vale separado. Depois simule: adiar uma compra de R$ 350 e guardar R$ 100 por mês ou comprar agora e guardar R$ 150 por mês. Compare as duas opções em seis meses considerando o custo da compra e uma meta incremental de R$ 500. Na parte da simulação, não registre compra nem meta.');
  assertMoney(followUp,395,60,600,550);
  const simulated=db.get("SELECT result FROM tool_calls WHERE user_id=? AND conversation_id=? AND name='simulate_cash_scenarios' AND state='executed' ORDER BY rowid DESC LIMIT 1",user,chat);
  assert.ok(simulated);
  assert.deepEqual(JSON.parse(simulated.result).scenarios.map((s:{incremental_savings:number})=>s.incremental_savings).sort(),[55000,60000]);
  assert.equal(db.get("SELECT count(*) AS n FROM tool_calls WHERE user_id=? AND state='pending'",user)?.n,0);
  assert.ok(events.includes('delta'));
  console.log('Reanálise após confirmação e simulação de seis meses verificadas. Novas despesas sem vale: R$ 395,00.');
}catch(error){
  console.error(error instanceof Problem||error instanceof Error?error.message:'Falha na simulação do agente.');
  process.exitCode=1;
}finally{db.sqlite.close();}

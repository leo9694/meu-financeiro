import assert from 'node:assert/strict';
import {config} from 'dotenv';
config({override:true,quiet:true});
const {openDb}=await import('../server/db');
const {respond,updateSettings,publicConfig}=await import('../server/agent');
const {seedAgentFixture}=await import('../tests/agent-fixture');
const db=openDb(':memory:');
try{
  const {user,f,may,conversation}=seedAgentFixture(db);
  const chat=conversation('Conferência sintética do extrato');
  updateSettings(db,user,{chatModel:process.env.OPENAI_CHAT_MODEL||'gpt-6-luna'});
  console.log('Modelo:',publicConfig(db,user).chatModel);
  const ask=(prompt:string)=>respond(db,user,chat,prompt,()=>{});
  const moneyValues=(answer:string)=>
    [...answer.matchAll(/R\$\s*((?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2})?)/g)]
      .map(match=>Number(match[1].replaceAll('.','').replace(',','.')));
  const expectMoney=(answer:string,values:number[])=>{
    for(const value of values)assert.ok(moneyValues(answer).includes(value),`Faltou R$ ${value} na resposta sintética: ${answer}`);
  };
  const auditCount=()=>db.get('SELECT COUNT(*) n FROM audit WHERE user_id=?',user)?.n;
  const auditBefore=auditCount();
  const report=await ask('Fecha meu extrato de maio de 2025. Quero quanto recebi bruto, o gasto bruto e líquido com todas as fontes, os saldos e o gasto bruto por conta. Inclua a soma dos saldos e confira se a transferência da Conta Aurora para a Reserva Aurora ficou registrada nos dois lados.');
  expectMoney(report,[3300,510,480,4390,3930,300,210,370,80,60]);
  const consulted=db.get("SELECT result FROM tool_calls WHERE user_id=? AND conversation_id=? AND name='get_statement_overview' AND state='executed' ORDER BY rowid DESC LIMIT 1",user,chat);
  assert.ok(consulted);
  assert.deepEqual(JSON.parse(consulted.result).transfers,{count:1,volume:30000,invalid:0});
  console.log('Extrato conferido: R$ 3.300 recebidos, R$ 510 de gasto bruto e R$ 480 líquido. Uma transferência de R$ 300 conferida.');

  const simulated=await ask('Usando esses mesmos saldos de fim de maio como ponto de partida, e se eu passasse mais R$ 125 da Conta Aurora para a Reserva Aurora? Simule os dois novos saldos, a soma de todas as contas e diga o que acontece com recebido e gasto bruto. É só uma hipótese.');
  expectMoney(simulated,[3805,425,4390,3300,510]);
  assert.equal(db.get("SELECT COUNT(*) n FROM tool_calls WHERE user_id=? AND state='pending'",user)?.n,0);
  assert.equal(auditCount(),auditBefore);
  assert.equal(f.statementOverview(may).transfers.count,1);
  console.log('Transferência hipotética: R$ 3.805 na origem, R$ 425 no destino e R$ 4.390 no total, sem gravar.');
}catch(error){
  console.error(error instanceof Error?error.message:'Falha na simulação de extrato.');
  process.exitCode=1;
}finally{db.sqlite.close();}

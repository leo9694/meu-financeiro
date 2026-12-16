import {afterEach,beforeEach,expect,it} from 'vitest';
import {confirmTool} from '../server/agent';
import {browseConversations,conversationOperations,conversationalContext,getConversationMessage,recentConversationInput} from '../server/agent-context';
import {stageTransactionEdits} from '../server/agent-edits';
import {cashScenarios,compareSpending,searchTransactions,simulateCashScenarios,spendingComparison,transactionSearch} from '../server/agent-insights';
import {id,openDb,today,type Db} from '../server/db';
import {range} from '../server/calendar';
import {seedAgentFixture} from './agent-fixture';
import {registerBankLink} from '../server/bank-cache';
import {combinedFinance} from '../server/combined-finance';
import {reminders,sendDueReminders} from '../server/reminders';

let db:Db;
let fixture:ReturnType<typeof seedAgentFixture>;
beforeEach(()=>{
  db=openDb(':memory:');
  fixture=seedAgentFixture(db);
});
afterEach(()=>db.sqlite.close());

it('agenda lembrete confirmado, isola o usuário e entrega uma vez por assinatura',async()=>{
  const {user,f,conversation}=fixture;
  const other=id(),chat=conversation('Lembretes QA'),request=id(),now=Date.now(),due=now+60_000;
  db.run('INSERT INTO users VALUES(?,?,?,?)',other,'outro-lembrete-qa','Outra pessoa','unused');
  db.run("INSERT INTO tool_calls(id,user_id,conversation_id,name,args,state) VALUES(?,?,?,'create_reminder',?,'pending')",
    request,user,chat,JSON.stringify({title:'Pagar internet QA',due_at:new Date(due).toISOString()}));
  expect(reminders(db,user).list()).toEqual([]);
  expect(()=>confirmTool(db,other,request,true)).toThrow('Ação indisponível');
  const saved=confirmTool(db,user,request,true).result as {id:string};
  expect(reminders(db,user).list()).toMatchObject([{id:saved.id,due_at:due,completed_at:null}]);
  expect(reminders(db,other).list()).toEqual([]);
  expect(()=>reminders(db,other).complete(saved.id)).toThrow('Lembrete indisponível');
  expect(()=>reminders(db,user).create({title:'Data passada',details:'',due_at:new Date(now-60_000).toISOString()})).toThrow('passou');
  db.run('INSERT INTO push_subscriptions(id,user_id,data) VALUES(?,?,?),(?,?,?)',id(),user,'dono',id(),other,'outro');
  const delivered:string[]=[];
  const send=async(target:string,key:string)=>{delivered.push(target+':'+key);};
  await sendDueReminders(db,send,now);
  expect(delivered).toEqual([]);
  await sendDueReminders(db,send,due);
  await sendDueReminders(db,send,due+1000);
  expect(delivered).toEqual(['dono:'+saved.id]);
  const completed=reminders(db,user).complete(saved.id);
  expect(reminders(db,user).list()[0].completed_at).toBeTypeOf('number');
  f.undo(completed.operation!);
  expect(reminders(db,user).list()[0].completed_at).toBeNull();
  expect(f.transactions(fixture.may,-1)).toHaveLength(9);
});

it('reconhece postos e mercados pelo nome e preserva classificações existentes',()=>{
  const {user,f,bank,may}=fixture;
  const item=id(),account=id();
  registerBankLink(db,user,{itemId:item,label:'Banco QA'});
  db.run('INSERT INTO bank_accounts VALUES(?,?,?,?,?,?,?)',user,item,account,'Corrente','BANK','BRL',20000);
  const movement=(description:string,category:string|null=null)=>{
    const idTx=id();
    db.run(`INSERT INTO bank_transactions(user_id,account_id,id,date,description,amount,direction,status,currency_code,category)
      VALUES(?,?,?,?,?,5000,'out','POSTED','BRL',?)`,user,account,idTx,may.from,description,category);
    return 'bank:'+account+':'+idTx;
  };
  const fuel=movement('Compra no débito Posto Taperão','Other');
  const grocery=movement('Supermercado CR');
  const wallet=movement('Pix Mercado Pago');
  const health=movement('Posto de saúde');
  const classified=movement('Mercado União','Restaurants');
  const localCategory=f.save('categories',{name:'Combustível',color:'#0e8a63'});
  const fields={date:may.from,kind:'expense',amount:1200,account_id:bank.id};
  const localFuel=f.register({...fields,description:'Auto Posto QA'});
  expect(localFuel.category_id).toBe(localCategory.id);
  const benefit=f.save('accounts',{name:'Vale QA',type:'food',start_date:may.from});
  const localMarket=f.register({...fields,account_id:benefit.id,description:'Mercearia QA'});
  const combined=combinedFinance(db,user,may);
  const ids=(group:string)=>combined.categorySpendingRows(group).map(row=>row.id);
  expect(ids('fuel')).toEqual(expect.arrayContaining([fuel,localFuel.id]));
  expect(ids('market_regular')).toContain(grocery);
  expect(ids('market_benefit')).toContain(localMarket.id);
  expect(ids('variable')).toEqual(expect.arrayContaining([wallet,health,classified]));
});

it('cria categoria vazia e classifica compras de mercado no vale após confirmação',()=>{
  const {user,conversation,f,bank,may}=fixture;
  const chat=conversation('Categorias QA');
  const stage=(name:string,args:object)=>{
    const request=id();
    db.run("INSERT INTO tool_calls(id,user_id,conversation_id,name,args,state) VALUES(?,?,?,?,?,'pending')",
      request,user,chat,name,JSON.stringify(args));
    return request;
  };
  const create=stage('create_category',{name:'Mercado benefício'});
  expect(f.list('categories').some(row=>row.name==='Mercado benefício')).toBe(false);
  const saved=confirmTool(db,user,create,true);
  expect(saved.result).toMatchObject({name:'Mercado benefício',created:true});
  expect(confirmTool(db,user,stage('create_category',{name:'Mercado beneficio'}),true).result).toMatchObject({created:false});
  const mercado=f.save('categories',{name:'Mercado',color:'#0e8a63'});
  const vale=f.save('accounts',{name:'Vale QA',type:'food',start_date:may.from});
  const rule={field:'category',pattern:'Mercado',account_scope:'benefits',category_name:'Mercado benefício'};
  confirmTool(db,user,stage('create_classification_rule',rule),true);
  confirmTool(db,user,stage('create_classification_rule',rule),true);
  expect(f.list('rules')).toHaveLength(1);
  const purchase={date:may.from,kind:'expense',description:'Compra QA',amount:775,category_id:mercado.id};
  const fromVale=f.register({...purchase,account_id:vale.id});
  const cash=f.register({...purchase,account_id:bank.id});
  expect(f.owned('categories',fromVale.category_id).name).toBe('Mercado benefício');
  expect(cash.category_id).toBe(mercado.id);
  const combined=combinedFinance(db,user,may);
  expect(combined.spendingCategories().map(row=>row.label)).toEqual(['Despesas fixas','Despesas variáveis','Combustível','Mercado']);
  expect(combined.categorySpendingRows('market_benefit')).toMatchObject([{net:775}]);
  expect(combined.categorySpendingRows('market_regular')).toMatchObject([{net:775}]);
  const extra=confirmTool(db,user,stage('create_category',{name:'Viagens QA'}),true);
  expect(extra.result).toMatchObject({name:'Viagens QA',created:true});
  expect(combinedFinance(db,user,may).spendingCategories().at(-1)).toMatchObject({label:'Viagens QA',value:0});
  expect(f.correct(fromVale.id,{category_id:mercado.id}).category_id).toBe(mercado.id);
});

it('aplica classificação local em lote e reconhece nova cobrança mensal após recarregar o extrato bancário',()=>{
  const {user,conversation,f}=fixture;
  const item=id(),checking=id(),first=id(),nextMonth=id(),unrelated=id();
  registerBankLink(db,user,{itemId:item,label:'Banco fictício'});
  const account=()=>db.run('INSERT INTO bank_accounts VALUES(?,?,?,?,?,?,?)',user,item,checking,'Corrente','BANK','BRL',9500);
  const movement=(tx:string,date:string,name:string,amount:number,status='POSTED')=>db.run(`INSERT INTO bank_transactions
    (user_id,account_id,id,date,description,amount,direction,status,currency_code,category)
    VALUES(?,?,?,?,?,?,'out',?,'BRL','Services')`,user,checking,tx,date,name,amount,status);
  account();
  movement(first,'2025-05-04','Boleto Provedor Luz Azul',14990);
  const record='bank:'+checking+':'+first;
  const proposal=stageTransactionEdits(db,user,conversation('Categorias mensais'),{edits:[{id:record,changes:{
    category_name:'Internet QA',description:'Internet residencial',behavior:'fixed',note:'Internet residencial',monthly:{pattern:'Provedor Luz Azul',match_amount:false}
  }}]});
  expect(proposal.preview[0]).toMatchObject({before:{category:'Services'},after:{category:'Internet QA',behavior:'fixed',monthly:'Provedor Luz Azul'}});
  expect(db.get('SELECT count(*) n FROM bank_classifications')?.n).toBe(0);
  expect(f.list('categories').some(c=>c.name==='Internet QA')).toBe(false);
  expect(()=>confirmTool(db,id(),proposal.id,true)).toThrow('Ação indisponível');
  expect(confirmTool(db,user,proposal.id,true).state).toBe('executed');
  expect(db.get('SELECT category FROM bank_transactions WHERE id=?',first)?.category).toBe('Services');
  expect(db.get("SELECT count(*) n FROM audit WHERE entity='bank_classifications' AND user_id=?",user)?.n).toBe(1);
  db.run('DELETE FROM bank_accounts WHERE user_id=? AND id=?',user,checking);
  account();
  movement(first,'2025-05-04','Boleto Provedor Luz Azul',14990);
  movement(nextMonth,'2025-06-04','BOLETO PROVEDOR LUZ AZUL',15230);
  movement(unrelated,'2025-06-05','Companhia Luz',18000);
  const june=combinedFinance(db,user,{from:'2025-06-01',to:'2025-06-30',account_id:checking});
  expect(june.rows.find(row=>row.id.endsWith(nextMonth))).toMatchObject({
    category_name:'Internet QA',description:'Internet residencial',originalDescription:'BOLETO PROVEDOR LUZ AZUL',behavior:'fixed',classificationSource:'rule'
  });
  expect(june.rows.find(row=>row.id.endsWith(unrelated))).toMatchObject({category_name:'Services',behavior:'variable'});
  expect(june.dashboard().behavior.fixed).toBe(15230);
  expect(june.spendingCategories()).toContainEqual({id:'fixed',label:'Despesas fixas',value:15230,children:[]});
  expect(june.categorySpendingRows('fixed')).toMatchObject([{description:'Internet residencial',net:15230}]);
  expect(june.dashboard().fixedExpenses).toMatchObject({registered:1,paid:1,items:[{description:'Internet residencial',paid:true,amount:15230}]});
  expect(june.dashboard().plannedExpensesInPeriod).toBe(0);
  const july=()=>combinedFinance(db,user,{from:'2025-07-01',to:'2025-07-31',account_id:checking}).dashboard();
  expect(july()).toMatchObject({plannedExpensesInPeriod:15230,fixedExpenses:{items:[{description:'Internet residencial',paid:false,estimated:true}]}});
  movement(id(),'2025-07-04','Boleto Provedor Luz Azul',15230,'PENDING');
  expect(july()).toMatchObject({plannedExpensesInPeriod:15230,fixedExpenses:{registered:1,paid:0,items:[{description:'Internet residencial',paid:false}]}});
  movement(id(),'2025-07-05','Boleto Provedor Luz Azul',15240);
  expect(july()).toMatchObject({plannedExpensesInPeriod:0,fixedExpenses:{registered:1,paid:1,items:[{description:'Internet residencial',paid:true,amount:15240}]}});
  expect(combinedFinance(db,user,{from:'2025-05-01',to:'2025-05-31',account_id:checking}).rows[0]).toMatchObject({
    category_name:'Internet QA',note:'Internet residencial',classificationSource:'manual'
  });
});

it('conta compromissos fixos e pagamentos do período sem incluir despesas variáveis',()=>{
  const {user,f,bank,may,april}=fixture;
  const plan={date:may.from,kind:'expense',account_id:bank.id,amount:7500,frequency:'monthly'};
  const paid=f.save('plans',{...plan,description:'Internet QA'});
  f.save('plans',{...plan,description:'Seguro QA'});
  f.save('plans',{...plan,description:'Despesa avulsa QA',frequency:'once'});
  f.save('plans',{...plan,description:'Plano inativo QA',active:false});
  f.realize(paid.id,may.from);
  f.register({...plan,description:'RPG QA',behavior:'fixed'});
  expect(combinedFinance(db,user,may).dashboard().fixedExpenses).toMatchObject({registered:3,paid:2,items:[
    {description:'Seguro QA',amount:7500,paid:false},{description:'Internet QA',paid:true},{description:'RPG QA',paid:true}
  ]});
  expect(combinedFinance(db,user,may).dashboard().plannedExpensesInPeriod).toBe(15000);
  expect(combinedFinance(db,user,april).dashboard().fixedExpenses).toEqual({registered:0,paid:0,items:[]});
});

it('repete gasto local marcado como fixo e baixa somente o mês que foi pago',()=>{
  const {user,f,bank}=fixture;
  const charge={description:'Assinatura QA',amount:2500,account_id:bank.id,kind:'expense'};
  f.register({...charge,date:'2025-05-31',behavior:'fixed'});
  const month=(from:string,to:string)=>combinedFinance(db,user,{from,to}).dashboard();
  expect(month('2025-06-01','2025-06-30')).toMatchObject({plannedExpensesInPeriod:2500,fixedExpenses:{
    items:[{description:'Assinatura QA',date:'2025-06-30',paid:false,estimated:true}]
  }});
  f.register({...charge,date:'2025-06-30',amount:2700});
  expect(month('2025-06-01','2025-06-30')).toMatchObject({plannedExpensesInPeriod:0,fixedExpenses:{
    items:[{description:'Assinatura QA',paid:true,amount:2700}]
  }});
  expect(month('2025-07-01','2025-07-31').plannedExpensesInPeriod).toBe(2500);
});

it('confirma despesa fixa temporária pelo agente e encerra após a última cobrança',()=>{
  const {user,f,bank,conversation}=fixture;
  const chat=conversation('Recorrência temporária QA'), request=id();
  const args={description:'Internet temporária QA',amount:12345,account_id:bank.id,kind:'expense',
    date:'2025-05-31',frequency:'monthly',occurrences:2};
  db.run("INSERT INTO tool_calls(id,user_id,conversation_id,name,args,state) VALUES(?,?,?,?,?,'pending')",
    request,user,chat,'create_recurring_transaction',JSON.stringify(args));
  expect(f.list('plans')).toHaveLength(0);
  const result=confirmTool(db,user,request,true).result as {id:string};
  expect(f.upcoming('2025-05-01','2025-07-31').map(row=>row.date)).toEqual(['2025-05-31','2025-06-30']);
  expect(f.plans('2025-06-30')[0]).toMatchObject({status:'active',last_date:'2025-06-30'});
  expect(f.plans('2025-07-01')[0].status).toBe('ended');
  f.realize(result.id,'2025-05-31');
  const last=f.realize(result.id,'2025-06-30');
  expect(last).toMatchObject({behavior:'fixed'});
  expect(f.plans('2025-06-30')[0].status).toBe('ended');
  expect(f.upcoming('2025-07-01','2025-07-31')).toHaveLength(0);
  expect(combinedFinance(db,user,{from:'2025-07-01',to:'2025-07-31'}).dashboard().fixedExpenses).toEqual({registered:0,paid:0,items:[]});
  expect(f.transactions({from:'2025-05-01',to:'2025-06-30'}).filter(row=>row.description===args.description)).toHaveLength(2);
  f.reverse(last.id);
  expect(f.plans('2025-06-30')[0].status).toBe('active');
});

it('respeita a data final inclusiva e preserva o limite ao editar outros campos',()=>{
  const {f,bank}=fixture;
  const input={description:'Temporária QA',amount:12345,account_id:bank.id,kind:'expense',
    date:'2025-01-31',frequency:'monthly'};
  const plan=f.save('plans',{...input,end_date:'2025-02-28'});
  f.save('plans',{...input,amount:12000},plan.id);
  expect(f.plans('2025-02-28')[0]).toMatchObject({status:'active',last_date:'2025-02-28'});
  expect(f.scheduled('2025-01-01','2025-03-31').map(row=>row.date)).toEqual(['2025-01-31','2025-02-28']);
  expect(()=>f.save('plans',{...input,end_date:'2025-01-30'})).toThrow();
  expect(()=>f.save('plans',{...input,end_date:'2025-02-28',occurrences:2})).toThrow();
});

it('confirma previsão do agente no banco vinculado e faz a baixa sem duplicar o extrato',()=>{
  const {user,f,conversation}=fixture;
  const item=id(),account=id(),payment=id(),pending=id(),request=id(),day=today();
  registerBankLink(db,user,{itemId:item,label:'Aurora QA'});
  db.run('INSERT INTO bank_accounts VALUES(?,?,?,?,?,?,?)',user,item,account,'Corrente','BANK','BRL',20000);
  const chat=conversation('Previsão vinculada QA');
  const args={description:'Devolução prevista QA',kind:'expense',amount:9000,account_id:account,date:day,frequency:'once'};
  db.run("INSERT INTO tool_calls(id,user_id,conversation_id,name,args,state) VALUES(?,?,?,?,?,'pending')",request,user,chat,'create_recurring_transaction',JSON.stringify(args));
  const result=confirmTool(db,user,request,true).result as {id:string};
  expect(f.plans()[0]).toMatchObject({account_id:account,bank_account_id:account});
  expect(f.list('accounts').some(row=>row.id===account)).toBe(false);
  const view=()=>combinedFinance(db,user,{...range(),account_id:account}).dashboard();
  expect(view()).toMatchObject({plannedOut:9000,plannedExpensesInPeriod:9000,expenses:0,projection:11000});
  expect(()=>f.realize(result.id,day)).toThrow('extrato bancário');
  for(const [tx,status] of [[payment,'POSTED'],[pending,'PENDING']]){
    db.run(`INSERT INTO bank_transactions(user_id,account_id,id,date,description,amount,direction,status,currency_code)
      VALUES(?,?,?,?,?,?,'out',?,'BRL')`,user,account,tx,day,'Pagamento QA',9000,status);
  }
  expect(f.bankPaymentOptions(result.id,day).map(row=>row.id)).toEqual([payment]);
  const count=f.transactions(range(),-1).length;
  expect(()=>f.realize(result.id,day,undefined,pending)).toThrow();
  const linked=f.realize(result.id,day,undefined,payment);
  expect(view()).toMatchObject({plannedOut:0,plannedExpensesInPeriod:0,expenses:9000,projection:20000});
  expect(f.transactions(range(),-1)).toHaveLength(count);
  f.undo(linked.operation);
  expect(f.upcoming(day,day).map(row=>row.id)).toEqual([result.id]);
});

it('mostra despesas previstas no período do vencimento, mesmo quando a projeção atravessa o mês',()=>{
  const {user,f,bank}=fixture;
  const item=id(),linked=id();
  registerBankLink(db,user,{itemId:item,label:'Banco QA'});
  db.run('INSERT INTO bank_accounts VALUES(?,?,?,?,?,?,?)',user,item,linked,'Corrente','BANK','BRL',20000);
  const localPlan={description:'Seguro QA',kind:'expense',amount:4000,account_id:bank.id,date:'2025-06-03',frequency:'once'};
  f.save('plans',localPlan);
  f.save('plans',{...localPlan,description:'Vencimento QA',amount:9000,account_id:linked,date:'2025-06-08'});
  const may={from:'2025-05-01',to:'2025-05-31'},june={from:'2025-06-01',to:'2025-06-30'};
  expect(combinedFinance(db,user,may).dashboard()).toMatchObject({plannedOut:13000,plannedExpensesInPeriod:0});
  expect(combinedFinance(db,user,june).dashboard().plannedExpensesInPeriod).toBe(13000);
  expect(combinedFinance(db,user,{...june,account_id:linked}).dashboard().plannedExpensesInPeriod).toBe(9000);
  expect(combinedFinance(db,user,may,false).dashboard()).toMatchObject({plannedOut:4000,plannedExpensesInPeriod:0});
  expect(combinedFinance(db,user,june,false).dashboard().plannedExpensesInPeriod).toBe(4000);
});

it('busca transações antigas, compara períodos sem duplicar faturas e calcula três cenários sem gravar',()=>{
  const {f,bank,april,may}=fixture;
  const query={query:'cafe ipe',limit:2,min_amount:3000};
  const first=searchTransactions(f,transactionSearch.parse(query));
  const second=searchTransactions(f,transactionSearch.parse({...query,offset:first.next_offset}));
  expect([first.total,first.next_offset,second.next_offset]).toEqual([4,2,null]);
  expect([...first.rows,...second.rows].map(row=>row.amount)).toEqual([3000,8000,25000,20000]);
  expect(searchTransactions(f,transactionSearch.parse({query:'Ipê',account_id:bank.id})).total).toBe(2);
  const analysis=compareSpending(f,spendingComparison.parse({current:may,baseline:april,group_by:'merchant'}));
  expect(analysis.non_benefit).toEqual({current:42000,baseline:30000,delta:12000,percent:40});
  expect(analysis.benefits).toEqual({current:6000,baseline:3000,delta:3000,percent:100});
  expect(analysis.groups[0]).toMatchObject({label:'Café Ipê',non_benefit:{delta:10000}});
  expect(analysis.current).toMatchObject({purchases:4,refunds:1,observed_days:1});
  const empty=compareSpending(f,spendingComparison.parse({current:may,baseline:{from:'2025-03-01',to:'2025-03-31'}}));
  expect(empty.non_benefit.percent).toBeNull();
  const count=()=>db.get('SELECT COUNT(*) AS n FROM audit')?.n;
  const before=count();
  const simulation=simulateCashScenarios(f,cashScenarios.parse({scenarios:[
    {name:'Adiar',monthly_savings:10000,months:6,target:50000},
    {name:'Comprar',one_time:35000,monthly_savings:10000,months:6,target:50000},
    {name:'Comprar e ampliar economia',one_time:35000,monthly_savings:15000,months:6,target:50000}
  ]}));
  expect(simulation.scenarios.map(s=>[s.incremental_savings,s.missing_to_target])).toEqual([[60000,0],[25000,25000],[55000,0]]);
  expect(simulation.scenarios[1].projection_until_after_purchase).toBe(simulation.projected-35000);
  expect(simulation.scenarios[1].available_after_purchase).toBe(simulation.available-35000);
  expect(count()).toBe(before);
});

it('consolida bruto, líquido e saldo por conta, e confere as duas partidas de uma transferência',()=>{
  const {f,bank,may}=fixture;
  const overview=f.statementOverview(may);
  expect(overview.totals).toEqual({income:300000,benefitCredits:30000,received:330000,grossSpent:51000,refunds:3000,
    spent:48000,balance:439000,transferIn:30000,transferOut:30000});
  expect(overview.available).toBe(393000);
  expect(overview.sources).toEqual(expect.arrayContaining([
    expect.objectContaining({source:'cash',grossSpent:37000,balance:393000}),
    expect.objectContaining({source:'credit',grossSpent:8000,spent:5000,balance:-5000}),
    expect.objectContaining({source:'benefits',grossSpent:6000,balance:21000})
  ]));
  expect(overview.transfers).toEqual({count:1,volume:30000,invalid:0});
  expect(f.statementOverview({...may,account_id:bank.id}).totals).toMatchObject({transferOut:30000,transferIn:0,balance:393000});
  const transfer=f.transactions({...may,kind:'transfer'})[0];
  expect(transfer.target_name).toBe('Reserva Aurora');
  expect(f.transactions({...may,account_id:transfer.target_id,kind:'transfer'})[0].statement_delta).toBe(30000);
  expect(f.statementOverview({...may,kind:'transfer'}).totals).toMatchObject({grossSpent:0,received:0,balance:439000});
  const reversed=f.reverse(transfer.id);
  expect(f.statementOverview(may).transfers.count).toBe(0);
  expect(f.statementOverview(may).totals.balance).toBe(439000);
  f.undo(reversed.operation);
  db.run('DELETE FROM entries WHERE tx_id=? AND delta>0',transfer.id);
  expect(f.statementOverview(may).transfers).toEqual({count:1,volume:30000,invalid:1});
});

it('prévia, recusa e aprovação em lote preservam vínculo, auditoria e partidas dobradas',()=>{
  const {user,f,cafe,homeExpense,home,may,conversation,candidate}=fixture;
  const chat=conversation('Correções fictícias');
  const args={edits:[{id:cafe.id,changes:{amount:23500,category_id:home.id}},{id:homeExpense.id,changes:{description:'Abastecimento de água'}}]};
  const count=()=>db.get("SELECT COUNT(*) AS n FROM audit WHERE action='replace'")?.n;
  const proposal=stageTransactionEdits(db,user,chat,args);
  expect(stageTransactionEdits(db,user,chat,args).id).toBe(proposal.id);
  expect(proposal.preview[0]).toMatchObject({before:{amount:25000,category:'Alimentação'},after:{amount:23500,category:'Casa'}});
  expect(f.owned('transactions',cafe.id).voided).toBe(0);
  expect(count()).toBe(0);
  expect(confirmTool(db,user,proposal.id,false).state).toBe('rejected');
  const pending=stageTransactionEdits(db,user,chat,args);
  expect(()=>confirmTool(db,id(),pending.id,true)).toThrow('Ação indisponível');
  expect(confirmTool(db,user,pending.id,true).state).toBe('executed');
  expect(count()).toBe(2);
  expect(()=>confirmTool(db,user,pending.id,true)).toThrow('Ação indisponível');
  const corrected=f.transactions(may,-1).find(row=>row.external_id==='sintetico-ipe-01');
  expect(corrected).toMatchObject({origin:'import',amount:23500,category_id:home.id});
  expect(db.get('SELECT tx_id FROM sources WHERE candidate_id=?',candidate)?.tx_id).toBe(corrected?.id);
  expect(db.get('SELECT tx_id FROM candidates WHERE id=?',candidate)?.tx_id).toBe(corrected?.id);
  expect(db.all('SELECT tx_id FROM entries GROUP BY tx_id HAVING SUM(delta)<>0')).toEqual([]);
  expect(conversationOperations(db,user,undefined)[0]).toMatchObject({id:pending.id,edit_count:2,state:'executed'});
  expect(db.get('SELECT content FROM messages WHERE conversation_id=?',chat)?.content).toBe('Ajustei 2 lançamentos no seu extrato.');
});

it('uma proposta vencida não altera nenhum dos lançamentos do lote',()=>{
  const {f,user,cafe,homeExpense,conversation,candidate}=fixture;
  const args={edits:[{id:cafe.id,changes:{amount:23500}},{id:homeExpense.id,changes:{amount:11000}}]};
  const proposal=stageTransactionEdits(db,user,conversation('Correção vencida'),args);
  f.correct(homeExpense.id,{amount:11100});
  expect(()=>confirmTool(db,user,proposal.id,true)).toThrow('mudou após a seleção');
  expect(f.owned('transactions',cafe.id)).toMatchObject({voided:0,amount:25000});
  expect(db.get('SELECT tx_id FROM sources WHERE candidate_id=?',candidate)?.tx_id).toBe(cafe.id);
  expect(db.get('SELECT count(*) AS n FROM audit WHERE action=?','replace')?.n).toBe(1);
});

it('recupera referências antigas sem carregar o chat inteiro e protege consultas por ID',()=>{
  const {user,conversation}=fixture;
  const old=conversation('Hábitos de teste'),active=conversation('Conversa atual');
  const insert=(chat:string,content:string)=>Number(db.run('INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)',chat,'user',content).lastInsertRowid);
  const alias='Projeto Pedra Clara significa as compras do Café Ipê.';
  const full='x '.repeat(2950)+alias+' z'.repeat(800);
  const archived=insert(old,full);
  const history=Array.from({length:40},(_,index)=>({id:insert(active,'assunto '.repeat(1300)+index),
    conversation_id:active,title:'Conversa atual',role:'user',created:'2025-06-01',content:'assunto '.repeat(1300)+index}));
  const recent=recentConversationInput(history,'matching');
  expect(recent.length).toBeLessThan(10);
  expect(recent.reduce((n,m)=>n+m.content.length,0)).toBeLessThanOrEqual(10500);
  expect(conversationalContext(db,user,active,'E o Projeto Pedra Clara?',history,'matching',[]).recalled[0]).toMatchObject({message_id:archived,text:expect.stringContaining(alias)});
  const page=getConversationMessage(db,user,archived,0)!;
  expect(page.text+getConversationMessage(db,user,archived,page.next_offset!)?.text).toBe(full);
  expect(getConversationMessage(db,id(),archived,0)).toBeNull();
  expect(browseConversations(db,id(),active,0)).toBeNull();
  expect(browseConversations(db,user,active,36)).toMatchObject({messages:expect.arrayContaining([expect.objectContaining({message_id:history[0].id})]),next_offset:null});
});

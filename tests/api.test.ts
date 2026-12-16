import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {buildApp} from '../server/app';
import {openDb,id,today,type Db} from '../server/db';
import {confirmTool,runAi} from '../server/agent';
import {finance} from '../server/finance';
import {stageFinancialBatch} from '../server/agent-batch';
import {recallConversationHistory} from '../server/agent-context';
import {sendBankNotices} from '../server/bank-notices';
import {chatAttachment} from '../server/chat-attachments';
import {Algorithm,hash} from '@node-rs/argon2';

let db:Db;
let app:Awaited<ReturnType<typeof buildApp>>;
const headers={'x-finance-client':'1'};
const credentials={name:'Teste',username:'finance-test',password:'senha-segura-testes'};
beforeEach(async()=>{
  vi.stubEnv('OPENAI_API_KEY','');
  vi.stubEnv('SECURE_COOKIES','false');
  vi.stubEnv('SETUP_TOKEN','');
  vi.stubEnv('LOCAL_ACCESS_PIN_HASH','');
  db=openDb(':memory:');app=await buildApp(db);
});
afterEach(async()=>{await app.close();db.sqlite.close();vi.unstubAllEnvs();});
async function setup(){
  const response=await app.inject({method:'POST',url:'/api/auth/setup',headers,payload:credentials});
  expect(response.statusCode,response.body).toBe(201);
  return {cookie:response.cookies[0].name+'='+response.cookies[0].value,user:response.json().user.id};
}
it('sincroniza bancos por versão, lê do SQLite e confirma um segundo vínculo pelo agente',async()=>{
  const {cookie,user}=await setup();
  const other=id(),item=id(),account=id(),secondItem=id(),secondAccount=id(),external=id(),firstRow=id(),secondRow=id(),unknown=id(),payment=id(),ownTransfer=id();
  db.run('INSERT INTO users VALUES(?,?,?,?)',other,'outro-qa','Outro usuário',await hash('senha-de-outro-qa'));
  vi.stubEnv('PLUGGY_OWNER',credentials.username);
  vi.stubEnv('PLUGGY_CLIENT_ID','id-sintetico-do-app');
  vi.stubEnv('PLUGGY_CLIENT_SECRET','segredo-sintetico-do-app');
  vi.stubEnv('PLUGGY_ITEM_ID',item);
  vi.stubEnv('PLUGGY_ITEM_LABEL','Banco inicial');
  let version='2025-06-01T12:00:00Z';
  let phase='initial';
  const bankFetch=vi.fn<typeof fetch>(async (input,options)=>{
    const url=new URL(String(input));
    expect(url.origin).toBe('https://api.pluggy.ai');
    expect(options?.redirect).toBe('error');
    if(url.pathname==='/auth')return Response.json({apiKey:'token-ficticio'});
    expect(new Headers(options?.headers).get('X-API-KEY')).toBe('token-ficticio');
    if(url.pathname.startsWith('/items/'))return Response.json({
      id:url.pathname.split('/').at(-1),connector:{name:'MeuPluggy',isOpenFinance:false},
      status:'UPDATED',executionStatus:'SUCCESS',lastUpdatedAt:version,consentExpiresAt:null
    });
    if(url.pathname==='/accounts'){
      const link=url.searchParams.get('itemId');
      return Response.json({results:[{id:link===item?account:secondAccount,itemId:link,name:'Conta fictícia',
        type:'BANK',currencyCode:'BRL',balance:42.15,number:'campo não armazenado'}]});
    }
    expect(url.pathname).toBe('/v2/transactions');
    const accountId=url.searchParams.get('accountId');
    if(phase==='error'&&accountId===account)return Response.json({}, {status:503});
    if(accountId===secondAccount)return Response.json({next:null,results:[]});
    expect(accountId).toBe(account);
    const row={id:firstRow,accountId,description:'Compra fictícia',type:'DEBIT',amount:-10.23,
      date:'2025-06-04T00:00:00Z',status:'POSTED'};
    if(phase==='updated')return Response.json({next:null,results:[{...row,amount:-11.02}]});
    if(phase==='notices')return Response.json({next:null,results:[
      row,{...row,id:secondRow,description:'Posto QA',date:today(),amount:-52.35},
      {...row,id:unknown,description:'Mercado Pago',date:today(),amount:-20},
      {...row,id:payment,description:'Pagamento Empresa QA',date:today(),type:'CREDIT',amount:890},
      {...row,id:ownTransfer,description:'Empresa QA',date:today(),type:'CREDIT',amount:890,category:'Same person transfer'}
    ]});
    if(url.searchParams.has('after')){
      expect(url.searchParams.get('after')).toBe('abc=');
      return Response.json({next:null,results:[{...row,id:secondRow,amount:-1.05,status:'PENDING'}]});
    }
    return Response.json({next:'?accountId='+account+'&after=abc%3D',results:[row]});
  });
  await app.close();
  app=await buildApp(db,{bankFetch});
  const h={...headers,cookie};
  const sync=()=>app.inject({method:'POST',url:'/api/banking/refresh',headers:h,payload:{}});
  const statement='/api/banking/statement?from=2025-06-01&to=2025-06-30&accountId=';
  const oldCheck=()=>db.run('UPDATE bank_links SET checked_at=0 WHERE user_id=? AND item_id=?',user,item);
  const calls=(path:string)=>bankFetch.mock.calls.filter(([url])=>new URL(String(url)).pathname.startsWith(path)).length;
  expect((await app.inject('/api/banking')).statusCode).toBe(401);
  const login=await app.inject({method:'POST',url:'/api/auth/login',headers,payload:{username:'outro-qa',password:'senha-de-outro-qa'}});
  expect(login.statusCode).toBe(200);
  const otherHeaders={...headers,cookie:login.cookies[0].name+'='+login.cookies[0].value};
  expect((await app.inject({url:'/api/banking',headers:otherHeaders})).json()).toEqual({configured:false});
  expect(bankFetch).not.toHaveBeenCalled();
  expect((await sync()).json()).toMatchObject({checked:1,updated:1});
  const connection=await app.inject({url:'/api/banking',headers:h});
  expect(connection.headers['cache-control']).toBe('no-store');
  expect(connection.json().accounts).toMatchObject([{id:account,balance:4215,institution:'Banco inicial'}]);
  expect(connection.body).not.toContain('campo não armazenado');
  expect((await app.inject({url:statement+external,headers:h})).statusCode).toBe(404);
  const page=()=>app.inject({url:statement+account,headers:h});
  expect((await page()).json()).toMatchObject({nextOffset:null,totals:[{amount:1023,count:1}],
    transactions:expect.arrayContaining([expect.objectContaining({id:firstRow,date:'2025-06-04T00:00:00Z',description:'Compra fictícia',
      amount:1023,direction:'out',currencyCode:'BRL',status:'POSTED',canClassify:true})])});
  expect((await sync()).json().checked).toBe(0);
  oldCheck();
  expect((await sync()).json().updated).toBe(0);
  expect(calls('/accounts')).toBe(1);
  expect(calls('/v2/transactions')).toBe(2);
  oldCheck();version='2025-06-02T12:00:00Z';phase='error';
  expect((await sync()).json().updated).toBe(0);
  expect((await page()).json().transactions).toHaveLength(2);
  oldCheck();phase='updated';
  expect((await sync()).json().updated).toBe(1);
  expect((await page()).json()).toMatchObject({totals:[{amount:1102}],transactions:[{id:firstRow,amount:1102}]});
  const localBank=finance(db,user).save('accounts',{name:'Carteira local',type:'cash',initial:10000,start_date:'2025-06-01'});
  finance(db,user).register({account_id:localBank.id,kind:'expense',description:'Compra local',date:'2025-06-05',amount:2500});
  const period='from=2025-06-01&to=2025-06-30';
  const overview=(await app.inject({url:'/api/dashboard?'+period,headers:h})).json();
  expect(overview.expenses).toBe(3602);
  expect(overview.latest).toEqual(expect.arrayContaining([
    expect.objectContaining({description:'Compra fictícia',source:'Open Finance',readOnly:true}),
    expect.objectContaining({description:'Compra local'})
  ]));
  const combined=(await app.inject({url:'/api/transactions/summary?'+period,headers:h})).json();
  expect(combined.overview.totals).toMatchObject({grossSpent:3602,spent:3602});
  expect((await app.inject({url:'/api/transactions?'+period+'&account_id='+account,headers:h})).json()).toHaveLength(1);
  expect((await app.inject({url:'/api/export?format=json&'+period,headers:h})).json().entries).toHaveLength(2);
  const action=id();
  db.run("INSERT INTO tool_calls(id,user_id,name,args,state) VALUES(?,?,?,?,'pending')",
    action,user,'link_bank_account',JSON.stringify({itemId:secondItem,label:'Segundo banco'}));
  expect((await app.inject({method:'POST',url:'/api/agent/actions/'+action,headers:h,payload:{approved:true}})).json().state).toBe('executed');
  expect((await app.inject({url:'/api/banking',headers:h})).json().accounts).toHaveLength(2);
  expect(db.get('SELECT COUNT(*) n FROM transactions WHERE user_id=?',user)?.n).toBe(1);
  const alerts=async(headersToUse=h)=>(await app.inject({url:'/api/bank-notices',headers:headersToUse})).json();
  expect(await alerts()).toEqual({notices:[],triggers:[]});
  const trigger=id();
  db.run("INSERT INTO tool_calls(id,user_id,name,args,state) VALUES(?,?,?,?,'pending')",trigger,user,'create_bank_trigger',
    JSON.stringify({title:'Pagamento QA caiu',account_id:account,amount:89000,description_contains:'Empresa QA'}));
  expect((await app.inject({method:'POST',url:'/api/agent/actions/'+trigger,headers:h,payload:{approved:true}})).json().state).toBe('executed');
  async function propose(name:string,args:object,approved=true,auth=h){
    const operation=id();
    db.run("INSERT INTO tool_calls(id,user_id,name,args,state) VALUES(?,?,?,?,'pending')",operation,user,name,JSON.stringify(args));
    return app.inject({method:'POST',url:'/api/agent/actions/'+operation,headers:auth,payload:{approved}});
  }
  const target=(await alerts()).triggers[0].id;
  expect((await propose('update_bank_trigger',{id:target,changes:{amount:null}},false)).json().state).toBe('rejected');
  expect((await alerts()).triggers[0].amount).toBe(89000);
  expect((await propose('update_bank_trigger',{id:target,changes:{title:'Outro aviso'}},true,otherHeaders)).statusCode).toBe(404);
  const modified=(await propose('update_bank_trigger',{id:target,changes:{title:'Pagamento Empresa QA'}})).json();
  expect(modified.result).toMatchObject({id:target,account_id:account,amount:89000,title:'Pagamento Empresa QA'});
  expect((await propose('undo_operation',{id:modified.result.operation})).json().state).toBe('executed');
  expect((await alerts()).triggers[0].title).toBe('Pagamento QA caiu');
  const broad=(await propose('create_bank_trigger',{title:'Qualquer entrada',repeat:true})).json().result.id;
  expect((await propose('close_bank_trigger',{id:broad})).json().state).toBe('executed');
  expect((await alerts()).triggers.find((row:{id:string})=>row.id===broad).finished_at).toBeTypeOf('number');
  oldCheck();version='2025-06-03T12:00:00Z';phase='notices';
  expect((await sync()).json().updated).toBe(1);
  const arrived=await alerts();
  expect(arrived.notices).toHaveLength(2);
  expect(arrived.notices).toEqual(expect.arrayContaining([
    expect.objectContaining({title:'2 novos gastos no banco',body:'1 Combustível · 1 para revisar',items:expect.arrayContaining([
      expect.objectContaining({description:'Posto QA',category:'Combustível'}),
      expect.objectContaining({description:'Mercado Pago',category:null})
    ])}),
    expect.objectContaining({title:'Pagamento QA caiu',items:[expect.objectContaining({description:'Pagamento Empresa QA',amount:89000})]})
  ]));
  expect(arrived.triggers.find((row:{id:string})=>row.id===target).finished_at).toBeTypeOf('number');
  expect(await alerts(otherHeaders)).toEqual({notices:[],triggers:[]});
  oldCheck();version='2025-06-04T12:00:00Z';
  expect((await sync()).json().updated).toBe(1);
  expect((await alerts()).notices).toHaveLength(2);
  db.run('INSERT INTO push_subscriptions(id,user_id,data) VALUES(?,?,?),(?,?,?)',id(),user,'dono',id(),other,'outro');
  const delivered:string[]=[];
  const send=async(target:string,notice:{title:string})=>{delivered.push(target+':'+notice.title);};
  await sendBankNotices(db,send);
  await sendBankNotices(db,send);
  expect(delivered.sort()).toEqual(['dono:2 novos gastos no banco','dono:Pagamento QA caiu']);
});

it('permite ao Zod editar e cancelar lembretes e editar ou remover cadastros com auditoria',async()=>{
  const {user}=await setup();
  const f=finance(db,user);
  function apply(name:string,args:object){
    const request=id();
    db.run("INSERT INTO tool_calls(id,user_id,name,args,state) VALUES(?,?,?,?,'pending')",request,user,name,JSON.stringify(args));
    return confirmTool(db,user,request,true).result as Record<string,any>;
  }
  const due=new Date(Date.now()+864e5).toISOString();
  const reminder=apply('create_reminder',{title:'Pagar seguro',details:'Guardar comprovante',due_at:due});
  const edit=apply('update_reminder',{id:reminder.id,changes:{title:'Renovar seguro',due_at:null}});
  expect(edit).toMatchObject({title:'Renovar seguro',details:'Guardar comprovante',due_at:null});
  const cancelled=apply('cancel_reminder',{id:reminder.id});
  expect(cancelled.cancelled_at).toBeTypeOf('number');
  apply('undo_operation',{id:cancelled.operation});
  apply('undo_operation',{id:edit.operation});
  expect(db.get('SELECT * FROM reminders WHERE id=?',reminder.id)).toMatchObject({title:'Pagar seguro',due_at:Date.parse(due),cancelled_at:null});

  const category=f.save('categories',{name:'Seguro QA',color:'#000000',visible_in_spending:true});
  expect(apply('edit_local_record',{resource:'categories',id:category.id,changes:{name:'Seguro anual'}}))
    .toMatchObject({name:'Seguro anual',color:'#000000',visible_in_spending:1});
  const account=f.save('accounts',{name:'Conta QA',initial:10000,type:'cash',start_date:today()});
  const expense=f.register({date:today(),kind:'expense',description:'Seguro QA',account_id:account.id,category_id:category.id,amount:2000});
  expect(()=>apply('remove_local_record',{resource:'categories',id:category.id})).toThrow('Há registros vinculados');
  apply('remove_local_record',{resource:'accounts',id:account.id});
  expect(f.owned('accounts',account.id).archived).toBe(1);
  expect(f.owned('transactions',expense.id)).toMatchObject({amount:2000,voided:0});
  const emptyCategory=f.save('categories',{name:'Categoria sem vínculo',color:'#000000'});
  const removed=apply('remove_local_record',{resource:'categories',id:emptyCategory.id});
  expect(f.list('categories')).not.toContainEqual(expect.objectContaining({id:emptyCategory.id}));
  apply('undo_operation',{id:removed.operation});
  expect(f.owned('categories',emptyCategory.id).name).toBe('Categoria sem vínculo');
});

it('confirma depósito em conta vinculada, preserva o saldo bancário e evita contagem dupla',async()=>{
  const {cookie,user}=await setup();
  const account=id(),item=id(),date=today();
  db.run('INSERT INTO bank_links(user_id,item_id,label,collected_at) VALUES(?,?,?,?)',user,item,'Banco QA',date+'T12:00:00Z');
  db.run('INSERT INTO bank_accounts VALUES(?,?,?,?,?,?,?)',user,item,account,'Corrente QA','BANK','BRL',10700);
  const f=finance(db,user);
  const request=id();
  const payload={account_id:account,kind:'income',description:'Depósito Pix',merchant:'Pagador QA',date,amount:3250};
  db.run("INSERT INTO tool_calls(id,user_id,name,args,state) VALUES(?,?,?,?,'pending')",request,user,'create_transaction',JSON.stringify(payload));
  const auth={...headers,cookie};
  const period='from='+date+'&to='+date+'&account_id='+account;
  const summary=async(query=period)=>(await app.inject({url:'/api/transactions/summary?'+query,headers:auth})).json().overview;
  const rows=async(query=period)=>(await app.inject({url:'/api/transactions?'+query,headers:auth})).json();
  expect(await rows()).toEqual([]);
  const response=await app.inject({method:'POST',url:'/api/agent/actions/'+request,headers:auth,payload:{approved:true}});
  expect(response.statusCode,response.body).toBe(200);
  const saved=response.json().result;
  expect(saved).toMatchObject({amount:3250,account_name:'Banco QA · Corrente QA'});
  expect(f.accounts()).toEqual([]);
  expect(f.list('accounts')).toEqual([]);
  expect(db.get('SELECT COUNT(*) n,SUM(delta) net FROM entries WHERE tx_id=?',saved.id)).toMatchObject({n:2,net:0});
  expect(await rows()).toMatchObject([{id:saved.id,account_id:account,description:'Depósito Pix',source:'Registro local'}]);
  expect((await summary()).totals).toMatchObject({income:3250,received:3250,balance:13950});
  expect((await summary(period+'&source=manual')).totals).toMatchObject({income:3250,balance:13950});
  const dashboard=(await app.inject({url:'/api/dashboard?from='+date+'&to='+date,headers:auth})).json();
  expect(dashboard).toMatchObject({income:3250,cashIncome:3250,available:13950,latest:[{id:saved.id}]});
  const duplicate=id();
  db.run("INSERT INTO tool_calls(id,user_id,name,args,state) VALUES(?,?,?,?,'pending')",duplicate,user,'create_transaction',JSON.stringify(payload));
  expect(confirmTool(db,user,duplicate,true).result).toMatchObject({id:saved.id,alreadyRecorded:true});
  expect(await rows()).toHaveLength(1);

  db.run('INSERT INTO bank_transactions(user_id,account_id,id,date,description,amount,direction,status,currency_code) VALUES(?,?,?,?,?,?,?,?,?)',
    user,account,id(),date,'PIX RECEBIDO PAGADOR QA',3250,'in','POSTED','BRL');
  db.run('UPDATE bank_accounts SET balance=? WHERE user_id=? AND id=?',13950,user,account);
  expect(await rows()).toHaveLength(1);
  expect((await summary()).totals).toMatchObject({income:3250,balance:13950});
  const command=id();
  db.run("INSERT INTO tool_calls(id,user_id,name,args,state) VALUES(?,?,?,?,'pending')",command,user,'reconcile_account',
    JSON.stringify({id:account,reported:13500,date}));
  const change=confirmTool(db,user,command,true).result as {operation:string};
  expect((await summary()).totals).toMatchObject({income:3250,balance:13500});
  expect((await summary()).accounts[0]).toMatchObject({bankBalance:13950,manualBalance:13500,awaitingBank:true});
  const expense=f.register({account_id:account,kind:'expense',amount:505,date,description:'Compra local ainda sem coleta'});
  expect((await summary()).totals).toMatchObject({income:3250,spent:505,balance:12995});
  db.run('UPDATE bank_accounts SET balance=? WHERE user_id=? AND id=?',12000,user,account);
  db.run('UPDATE bank_links SET collected_at=? WHERE user_id=? AND item_id=?',new Date(Date.now()+2000).toISOString(),user,item);
  expect((await summary()).accounts[0]).toMatchObject({balance:12995,bankDifference:995,awaitingBank:true});
  f.undo(expense.operation);
  f.undo(change.operation);
  expect((await summary()).totals.balance).toBe(12000);
  f.undo(saved.operation);
  expect(await rows()).toMatchObject([{source:'Open Finance',amount:3250}]);
  const other=id();
  db.run('INSERT INTO users VALUES(?,?,?,?)',other,'qa-outsider','Outro usuário','unused');
  expect(()=>finance(db,other).register(payload)).toThrow('A conta do lançamento não está disponível');
});

it('edita, desativa e reativa alertas padrão pelo Zod com confirmação e desfazer',async()=>{
  const {cookie,user}=await setup();
  const f=finance(db,user);
  f.save('accounts',{name:'Conta QA',initial:5000,type:'cash',start_date:today()});
  const active=async()=> (await app.inject({url:'/api/alerts',headers:{cookie}})).json()
    .find((row:{kind:string})=>row.kind==='cash');
  function apply(name:string,args:object,approved=true){
    const request=id();
    db.run("INSERT INTO tool_calls(id,user_id,name,args,state) VALUES(?,?,?,?,'pending')",request,user,name,JSON.stringify(args));
    return confirmTool(db,user,request,approved).result as Record<string,any>;
  }
  expect(await active()).toMatchObject({title:'Saldo livre baixo',frequency:24});
  expect(f.list('alert_rules')).toHaveLength(0);
  apply('remove_alert',{kind:'cash'},false);
  expect(await active()).toBeDefined();
  const removed=apply('remove_alert',{kind:'cash'});
  expect(await active()).toBeUndefined();
  expect(f.alertSettings().find(rule=>rule.kind==='cash')).toMatchObject({enabled:false,threshold:10000});
  apply('undo_operation',{id:removed.operation});
  expect(await active()).toBeDefined();
  apply('update_alert',{kind:'cash',changes:{threshold:3000,frequency:12}});
  expect(await active()).toBeUndefined();
  apply('update_alert',{kind:'cash',changes:{threshold:8000}});
  expect(await active()).toMatchObject({frequency:12});
  apply('remove_alert',{kind:'cash'});
  expect(await active()).toBeUndefined();
  apply('update_alert',{kind:'cash',changes:{enabled:true}});
  expect(f.alertSettings().find(rule=>rule.kind==='cash')).toMatchObject({enabled:true,threshold:8000,frequency:12});
  expect(await active()).toBeDefined();
});

it('identifica uma foto pelo conteúdo mesmo quando o celular omite o tipo ou a extensão',()=>{
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=','base64');
  expect(chatAttachment('foto',png,'application/octet-stream')).toEqual({
    type:'input_image',detail:'auto',image_url:'data:image/png;base64,'+png.toString('base64')
  });
  expect(()=>chatAttachment('foto.heic',Buffer.from('imagem inválida'),'application/octet-stream')).toThrow('Não consegui ler a imagem');
});

it('mantém o resultado do envio do Zod ao repetir a requisição com o mesmo ID',async()=>{
  const {cookie,user}=await setup();
  vi.stubEnv('OPENAI_API_KEY','chave-sintetica');
  const http=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({
    error:{message:'Chave sintética',code:'invalid_api_key'}
  }),{status:401,headers:{'content-type':'application/json'}}));
  try{
    const requestHeaders={...headers,cookie,'x-zod-request-id':id()};
    const chat=(await app.inject({method:'POST',url:'/api/agent/chat',headers:requestHeaders,payload:{}})).json().id;
    const data='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=';
    const send=()=>app.inject({method:'POST',url:'/api/agent/conversations/'+chat+'/message',headers:requestHeaders,
      payload:{text:'Teste sintético de envio único',images:[{name:'screenshot.jpg',data}]}});
    const first=await send();
    const retry=await send();
    expect(first.statusCode).toBe(200);
    expect(first.body).toContain('event: error');
    expect(retry.body).toBe(first.body);
    expect(http).toHaveBeenCalledTimes(1);
    expect(String(http.mock.calls[0][1]?.body)).toContain('data:image/png;base64,'+data);
    expect(db.get('SELECT count(*) n FROM messages WHERE conversation_id=? AND role=?',chat,'user')?.n).toBe(1);
    expect(db.get('SELECT user_id FROM conversations WHERE id=?',chat)?.user_id).toBe(user);
  }finally{http.mockRestore();}
});

it('exige autenticação, emite cookie protegido e restringe a configuração inicial',async()=>{
  expect((await app.inject('/api/accounts')).statusCode).toBe(401);
  const {cookie}=await setup();
  expect((await app.inject({url:'/api/auth/status',headers:{cookie}})).json().user.username).toBe(credentials.username);
  const duplicate=await app.inject({method:'POST',url:'/api/auth/setup',headers,payload:credentials});
  expect(duplicate.statusCode).toBe(409);
  const login=await app.inject({method:'POST',url:'/api/auth/login',headers,payload:credentials});
  expect(login.statusCode).toBe(200);
  expect(String(login.headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Strict/i);
});

it('renova a sessão ao reabrir com cookie válido e exige login após expirar',async()=>{
  const {cookie,user}=await setup();
  const request=()=>app.inject({url:'/api/auth/status',headers:{...headers,cookie}});
  expect((await request()).headers['set-cookie']).toBeUndefined();
  db.run('UPDATE sessions SET expires=? WHERE user_id=?',Date.now()+60_000,user);
  const renewal=await request();
  expect(renewal.json().user.id).toBe(user);
  expect(String(renewal.headers['set-cookie'])).toContain('Max-Age=7776000');
  expect(db.get('SELECT expires FROM sessions WHERE user_id=?',user)?.expires).toBeGreaterThan(Date.now()+89*86_400_000);
  db.run('UPDATE sessions SET expires=? WHERE user_id=?',Date.now()-1000,user);
  expect((await request()).json().user).toBeNull();
});
it('rejeita origem externa e descarta sessão ao sair',async()=>{
  const {cookie}=await setup();
  const response=await app.inject({method:'POST',url:'/api/auth/logout',headers:{...headers,cookie,origin:'https://externo.invalid'},payload:{}});
  expect(response.statusCode).toBe(403);
  expect((await app.inject({method:'POST',url:'/api/auth/logout',headers:{...headers,cookie},payload:{}})).statusCode).toBe(200);
  expect((await app.inject({url:'/api/accounts',headers:{cookie}})).statusCode).toBe(401);
});
it('bloqueia IA sem chave e deixa os cálculos manuais disponíveis',async()=>{
  const {cookie,user}=await setup();
  const conversation=await app.inject({method:'POST',url:'/api/agent/conversations',headers:{...headers,cookie},payload:{title:'Teste'}});
  expect(conversation.statusCode).toBe(200);
  const message=await app.inject({method:'POST',url:'/api/agent/conversations/'+conversation.json().id+'/message',headers:{...headers,cookie},payload:{text:'Quanto gastei?'}});
  expect(message.statusCode).toBe(503);
  expect((await app.inject({url:'/api/dashboard',headers:{cookie}})).json().income).toBe(0);
  await expect(runAi(db,user,'chat',async()=>null)).rejects.toThrow('Configure a chave');
});
it('confirma somente ferramentas autorizadas, do dono e ainda pendentes',async()=>{
  const {user}=await setup();
  const account=finance(db,user).save('accounts',{name:'Conta Teste',type:'bank',start_date:today()});
  const call=id();
  const sql='INSERT INTO tool_calls(id,user_id,name,args,state) VALUES(?,?,?,?,?)';
  db.run(sql,call,user,'create_transaction',JSON.stringify({description:'Sintético',account_id:account.id,date:today(),kind:'income',amount:12000}),'pending');
  expect(finance(db,user).balance(account.id)).toBe(0);
  expect(()=>confirmTool(db,id(),call,true)).toThrow();
  expect(()=>confirmTool(db,user,call,true)).not.toThrow();
  expect(finance(db,user).balance(account.id)).toBe(12000);
  expect(()=>confirmTool(db,user,call,true)).toThrow();
  const arbitrary=id();db.run(sql,arbitrary,user,'terminal',JSON.stringify({}),'pending');
  expect(()=>confirmTool(db,user,arbitrary,true)).toThrow();
});

it('aceita somente a senha no loopback e mantém a mesma conta ao migrar para login',async()=>{
  await app.close();
  vi.stubEnv('HOST','127.0.0.1');
  vi.stubEnv('PORT','3001');
  vi.stubEnv('TRUST_PROXY','false');
  vi.stubEnv('LOCAL_ACCESS_PIN_HASH',await hash('senha-local-teste',{algorithm:Algorithm.Argon2id}));
  app=await buildApp(db);
  const local={...headers,host:'127.0.0.1:3001'};
  const request=(password:string,host:string)=>app.inject({method:'POST',url:'/api/auth/local',headers:{...local,host},payload:{password}});
  expect((await request('senha-local-teste','externo.invalid')).statusCode).toBe(403);
  expect((await request('errada',local.host)).statusCode).toBe(401);
  const login=await request('senha-local-teste',local.host);
  expect(login.statusCode,login.body).toBe(200);
  const user=login.json().user;
  const token=login.cookies[0].value;
  const cookie='finance_local_session='+token;
  expect((await app.inject({url:'/api/accounts',headers:{...local,cookie}})).statusCode).toBe(200);
  const account=finance(db,user.id).save('accounts',{name:'Persistente',type:'bank',start_date:today()});
  await app.close();
  vi.stubEnv('LOCAL_ACCESS_PIN_HASH','');
  app=await buildApp(db);
  expect((await app.inject({url:'/api/accounts',headers:{cookie:'finance_session='+token}})).statusCode).toBe(401);
  const setup=await app.inject({method:'POST',url:'/api/auth/setup',headers,payload:credentials});
  expect(setup.statusCode,setup.body).toBe(201);
  expect(setup.json().user.id).toBe(user.id);
  expect(finance(db,user.id).owned('accounts',account.id).name).toBe('Persistente');
});

it('pré-valida um lote sem gravar e confirma transferências e obrigações de abertura uma única vez',async()=>{
  const {user}=await setup();
  const f=finance(db,user);
  const account=f.save('accounts',{name:'Conta de teste',type:'bank',initial:10000,start_date:today()});
  const chat=(await app.inject({method:'POST',url:'/api/auth/login',headers,payload:credentials})).cookies[0];
  const authenticated={...headers,cookie:chat.name+'='+chat.value};
  const conversation=(await app.inject({method:'POST',url:'/api/agent/conversations',headers:authenticated,payload:{title:'Importação de teste'}})).json().id;
  const day=today();
  const payload={
    title:'Saldos de teste',
    accounts:[
      {ref:'@reserved',data:{name:'Reserva teste',type:'reserve',start_date:day}},
      {ref:'@card',data:{name:'Cartão teste',type:'credit',initial:-1500,start_date:day}}
    ],
    transactions:[
      {account_id:account.id,target_id:'@reserved',date:day,kind:'transfer',amount:2000,description:'Transferência para reserva'},
      {account_id:account.id,target_id:'@card',date:day,kind:'invoice_payment',amount:1500,description:'Pagamento de dívida inicial'}
    ],
    goals:[{name:'Meta testada',target:8000,account_id:'@reserved'}],
    snapshots:[{account_id:account.id,date:day,reported:6500}]
  };
  const draft=stageFinancialBatch(db,user,conversation,payload);
  expect(draft.preview.reconciliation[0]).toMatchObject({calculated:6500,difference:0});
  expect(stageFinancialBatch(db,user,conversation,payload).id).toBe(draft.id);
  expect(f.accounts()).toHaveLength(1);
  expect(db.get('SELECT COUNT(*) total FROM transactions')?.total).toBe(0);
  const invalid={...payload,transactions:[...payload.transactions,{...payload.transactions[1],description:'Pagamento indevido'}]};
  expect(()=>stageFinancialBatch(db,user,conversation,invalid)).toThrow('dívida inicial');
  expect(f.accounts()).toHaveLength(1);
  expect(confirmTool(db,user,draft.id,true).state).toBe('executed');
  expect(db.get('SELECT content FROM messages WHERE conversation_id=? ORDER BY id DESC LIMIT 1',conversation)?.content).toContain('Registrei 2 lançamentos');
  expect(f.balance(account.id)).toBe(6500);
  const indexed=await app.inject({method:'GET',url:'/api/imports',headers:authenticated});
  expect(indexed.json()).toContainEqual(expect.objectContaining({id:draft.id,source:'agent_batch',transactions:2}));
  const all=await app.inject({method:'GET',url:'/api/transactions?period=month',headers:authenticated});
  expect(all.json()).toHaveLength(2);
  const manual=await app.inject({method:'GET',url:'/api/transactions?period=month&origin=manual',headers:authenticated});
  expect(manual.json()).toHaveLength(0);
  expect(f.goals()[0]).toMatchObject({saved:2000,percent:25,reserveAccount:true});
  expect(f.invoices(f.accounts().find(a=>a.type==='credit')!.id)).toEqual([]);
  expect(()=>confirmTool(db,user,draft.id,true)).toThrow();
  expect(()=>stageFinancialBatch(db,user,conversation,payload)).toThrow('já cadastrada');
});

it('recupera assunto de outra conversa sem ler mensagens de outro usuário',async()=>{
  const {user}=await setup();
  const a=id(),b=id(),other=id(),c=id();
  db.run('INSERT INTO users VALUES(?,?,?,?)',other,'qa-outro','Pessoa QA','unused');
  for(const [chat,owner,title] of [[a,user,'Extrato QA'],[b,user,'Conversa atual'],[c,other,'Outro usuário']])db.run('INSERT INTO conversations(id,user_id,title) VALUES(?,?,?)',chat,owner,title);
  db.run('INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)',a,'user','Meu extrato sintético é do banco Céu Verde.');
  db.run('INSERT INTO messages(conversation_id,role,content) VALUES(?,?,?)',c,'user','Meu extrato é confidencial do banco Cinza.');
  const recalled=recallConversationHistory(db,user,'O que eu disse sobre o extrato?');
  expect(recalled.map(r=>r.conversation_id)).toEqual([a]);
  expect(recalled[0].text).toContain('Céu Verde');
});

import Fastify,{type FastifyReply,type FastifyRequest} from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import staticFiles from '@fastify/static';
import {Algorithm,hash,verify} from '@node-rs/argon2';
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {eq} from 'drizzle-orm';
import PDFDocument from 'pdfkit';
import webpush from 'web-push';
import {z} from 'zod';
import {colors,categoryNames,id,Problem,sessions,today,users,type Db} from './db';
import {finance,isResource} from './finance';
import {addDays,range} from './calendar';
import * as c from './contracts';
import {agentActionNames,publicConfig,respond,updateSettings,simulation,confirmTool,type ChatAttachment} from './agent';
import {imports} from './imports';
import {chatAttachment} from './chat-attachments';
import {chatStreams} from './chat-streams';
import {createBackup} from './backup';
import {createBanking} from './banking';
import {bankCacheQuery,bankLinkInput,createBankCache,listBankCache,readBankCache} from './bank-cache';
import {combinedFinance,consolidatedBudgets} from './combined-finance';
import {applyBankClassification,bankRecordId,classificationChanges} from './bank-classification';
import {reminders,sendDueReminders} from './reminders';
import {bankNotifications,recordBankNotices,sendBankNotices} from './bank-notices';
import {linkedBalanceInfo} from './linked-balance';

const credentials=z.object({username:z.string().trim().min(3).max(80).regex(/^[a-zA-Z0-9._-]+$/),password:z.string().min(12).max(150)});
const currentPassword=z.string().min(1).max(150);
const onboarding=z.object({
  startDate:c.date,accounts:z.array(c.accountInput).max(20),
  cards:z.array(c.cardInput.omit({account_id:true}).extend({account:z.number().int().min(0).max(19)})).max(10).default([]),
  goals:z.array(c.goalInput.omit({account_id:true}).extend({account:z.number().int().min(0).max(19).optional(),saved:c.cents.min(0).default(0)})).max(20).default([]),
  plans:z.array(c.planFields.omit({account_id:true}).extend({account:z.number().int().min(0).max(19)})).max(30).default([]),
  movements:z.array(c.txInput.omit({account_id:true}).extend({account:z.number().int().min(0).max(19)})).max(20).default([])
});
const dayMs=86_400_000;
const sessionDuration=90*dayMs;
const tokenHash=(token:string)=>createHash('sha256').update(token).digest('hex');
const object=(input:unknown)=>z.record(z.string(),z.unknown()).parse(input);
const routeParams=(req:FastifyRequest)=>req.params as Record<string,string>;
const brl=(value:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(value/100);
const secure=()=>process.env.SECURE_COOKIES==='true';
const pushHost=/^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/i;

export async function buildApp(db:Db,options:{serveFrontend?:boolean;jobs?:boolean;bankFetch?:typeof fetch;apiRateLimit?:number}={}){
  const app=Fastify({logger:false,bodyLimit:1024*1024,trustProxy:process.env.TRUST_PROXY==='true'?(_address:string,index:number)=>index===0:false});
  const chatReplies=chatStreams();
  const loopback=['127.0.0.1','::1','::ffff:127.0.0.1'];
  const pinHash=process.env.LOCAL_ACCESS_PIN_HASH;
  const localAccess=Boolean(pinHash&&loopback.includes(process.env.HOST||'127.0.0.1')&&!secure()&&process.env.TRUST_PROXY!=='true');
  const localHosts=new Set(['localhost','127.0.0.1'].flatMap(host=>[host+':'+(process.env.PORT||3001),host+':5173']));
  const dist=resolve('dist');
  const serving=Boolean(options.serveFrontend&&existsSync(resolve(dist,'index.html')));
  await app.register(cookie);
  await app.register(helmet,{contentSecurityPolicy:{directives:{defaultSrc:["'self'"],styleSrc:["'self'","'unsafe-inline'"],imgSrc:["'self'",'data:','blob:'],connectSrc:["'self'"],scriptSrc:["'self'"],objectSrc:["'none'"],frameAncestors:["'none'"],upgradeInsecureRequests:secure()?[]:null}},crossOriginEmbedderPolicy:false,strictTransportSecurity:secure()});
  await app.register(rateLimit,{max:options.apiRateLimit??250,timeWindow:'1 minute',allowList:request=>!request.url.startsWith('/api/')});
  await app.register(multipart,{limits:{files:4,fileSize:8*1024*1024,parts:8,fields:4}});
  app.setErrorHandler((error,request,reply)=>{
    if(error instanceof z.ZodError)return reply.code(400).send({error:error.issues.map(i=>i.path.join('.')+': '+i.message).join(' · ')});
    const err=error as Error&{statusCode?:number;code?:string};
    if(err.code==='FST_REQ_FILE_TOO_LARGE')return reply.code(413).send({error:'O arquivo ultrapassa o tamanho aceito para envio.'});
    if(err.code?.startsWith('ERR_SQLITE')&&(err.message.includes('constraint')||err.message.includes('UNIQUE')))return reply.code(409).send({error:'O registro já existe ou possui vínculos que impedem esta operação.'});
    const status=err.statusCode&&err.statusCode>=400?err.statusCode:500;
    if(status>=500&&!(error instanceof Problem))console.error('Falha interna em',request.routeOptions.url||'rota');
    return reply.code(status).send({error:error instanceof Problem||status<500?err.message:'Falha interna no servidor.'});
  });
  app.addHook('onRequest',async(req,reply)=>{
    if(localAccess&&(!loopback.includes(req.socket.remoteAddress||'')||!localHosts.has(req.headers.host||'')||req.headers['sec-fetch-site']==='cross-site'))throw new Problem('Acesso local indisponível nesta origem.',403);
    const path=req.url.split('?')[0];
    if(!path.startsWith('/api/'))return;
    reply.header('cache-control','no-store');
    if(!['GET','HEAD','OPTIONS'].includes(req.method)){
      const origin=req.headers.origin;
      const trusted=[process.env.APP_ORIGIN||null,secure()?null:'http://127.0.0.1:5173',secure()?null:'http://localhost:5173',
        secure()?null:'http://127.0.0.1:'+(process.env.PORT||3001),secure()?null:'http://localhost:'+(process.env.PORT||3001)];
      if((origin&&!trusted.includes(origin))||req.headers['x-finance-client']!=='1'||req.headers['sec-fetch-site']==='cross-site')throw new Problem('Origem da requisição não permitida.',403);
    }
  });
  const sessionCookie=localAccess?'finance_local_session':'finance_session';
  const sessionId=(token:string)=>tokenHash(localAccess?'local:'+token:token);
  const setSessionCookie=(reply:FastifyReply,token:string)=>reply.setCookie(sessionCookie,token,{
    path:'/',httpOnly:true,secure:secure(),sameSite:'strict',maxAge:sessionDuration/1000
  });
  function startSession(reply:FastifyReply,user:string){
    const token=randomBytes(32).toString('base64url');
    const now=Date.now();
    db.run('DELETE FROM sessions WHERE expires<=?',now);
    db.run('INSERT INTO sessions VALUES(?,?,?)',sessionId(token),user,now+sessionDuration);
    return setSessionCookie(reply,token);
  }
  async function session(request:FastifyRequest,renew?:FastifyReply){
    const token=request.cookies[sessionCookie];
    if(!token||! /^[A-Za-z0-9_-]{43}$/.test(token))return null;
    const rows=await db.orm.select().from(sessions).where(eq(sessions.id,sessionId(token)));
    const item=rows[0];
    const now=Date.now();
    if(!item||item.expires<=now)return null;
    const [user]=await db.orm.select({id:users.id,name:users.name,username:users.username}).from(users).where(eq(users.id,item.userId));
    if(user&&renew&&request.headers['x-finance-client']==='1'&&item.expires<=now+sessionDuration-dayMs){
      const updated=db.run('UPDATE sessions SET expires=? WHERE id=? AND expires>?',now+sessionDuration,item.id,now);
      if(updated.changes)setSessionCookie(renew,token);
    }
    return user??null;
  }
  async function authenticated(req:FastifyRequest){
    const user=await session(req);
    if(!user)throw new Problem('Entre para continuar.',401);
    return user;
  }
  const getUser=async(req:FastifyRequest)=>(await authenticated(req)).id;
  const service=async(req:FastifyRequest)=>finance(db,await getUser(req));
  const provider=createBanking(options.bankFetch);
  const bank=provider?createBankCache(db,provider,(user,postings)=>recordBankNotices(db,user,postings)):null;
  async function bankFor(req:FastifyRequest){
    const user=await authenticated(req);
    return {user:user.id,connection:bank&&bank.owner.toLowerCase()===user.username.toLowerCase()?bank:null};
  }
  app.get('/api/banking',async req=>{
    const {user,connection}=await bankFor(req);
    if(!connection)return {configured:false as const};
    const {links,accounts}=listBankCache(db,user);
    return {configured:true,links,accounts:accounts.map(account=>({...account,
      appBalance:account.type==='BANK'&&account.currencyCode==='BRL'?linkedBalanceInfo(db,user,account):null}))};
  });
  app.get('/api/banking/statement',async req=>{
    const {user,connection}=await bankFor(req);
    if(!connection)throw new Problem('A conexão bancária ainda não está configurada para este acesso.',404);
    return readBankCache(db,user,bankCacheQuery.parse(req.query));
  });
  app.post('/api/banking/refresh',async req=>{
    const {user,connection}=await bankFor(req);
    if(!connection)throw new Problem('A conexão bancária ainda não está configurada para este acesso.',404);
    connection.seed(user);
    return connection.sync(user);
  });
  app.post('/api/banking/links',async req=>{
    const {user,connection}=await bankFor(req);
    if(!connection)throw new Problem('A conexão bancária ainda não está configurada para este acesso.',404);
    return connection.add(user,bankLinkInput.parse(req.body));
  });
  app.patch('/api/banking/classification',async req=>{
    const user=await getUser(req);
    const {id,changes}=z.object({id:bankRecordId,changes:classificationChanges}).parse(req.body);
    return applyBankClassification(db,user,id,changes);
  });
  app.get('/api/health',async()=>({status:'ok'}));
  app.get('/api/auth/status',async(req,reply)=>{
    const existing=db.get('SELECT password FROM users ORDER BY rowid LIMIT 1');
    return {user:await session(req,reply),setup:!existing||!existing.password,localAccess};
  });
  const authOptions={config:{rateLimit:{max:8,timeWindow:'1 minute'}}};
  function createUser(username:string,name:string,password:string){
    const user={id:id(),username,name};
    db.run('INSERT INTO users VALUES(?,?,?,?)',user.id,user.username,user.name,password);
    const defaults=finance(db,user.id);
    const entries=new Map<string,string>();
    const parents:Record<string,string>={Supermercado:'Alimentação',Restaurantes:'Alimentação',Água:'Moradia',Energia:'Moradia',Internet:'Moradia',Combustível:'Transporte',RPG:'Lazer'};
    for(const [index,name] of categoryNames.entries())entries.set(name,defaults.save('categories',{name,color:colors[index%colors.length],parent_id:entries.get(parents[name])}).id);
    return user;
  }
  app.post('/api/auth/local',authOptions,async(req,reply)=>{
    if(!localAccess||!pinHash)throw new Problem('Acesso por senha local indisponível.',404);
    const {password}=z.object({password:z.string().min(1).max(150)}).parse(req.body);
    if(!await verify(pinHash,password))throw new Problem('Senha inválida.',401);
    const user=db.atomic(()=>db.get('SELECT id,username,name FROM users ORDER BY rowid LIMIT 1')??createUser('local','Meu Financeiro',''));
    return startSession(reply,user.id).send({user});
  });
  app.post('/api/auth/setup',authOptions,async(req,reply)=>{
    if(localAccess)throw new Problem('Use a senha de acesso local.',403);
    const body=credentials.extend({name:c.short,setupToken:z.string().max(300).optional()}).parse(req.body);
    if(db.get('SELECT id FROM users WHERE password<>\'\' LIMIT 1'))throw new Problem('A configuração já foi concluída.',409);
    const required=process.env.SETUP_TOKEN;
    if((secure()&&!required)||(required&&!timingSafeEqual(Buffer.from(tokenHash(required)),Buffer.from(tokenHash(body.setupToken||'')))))throw new Problem('Token de configuração inválido.',403);
    if(!required&&!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.ip))throw new Problem('Faça o primeiro acesso no computador local.',403);
    const password=await hash(body.password,{algorithm:Algorithm.Argon2id});
    const user=db.atomic(()=>{
      if(db.get('SELECT id FROM users WHERE password<>\'\' LIMIT 1'))throw new Problem('A configuração já foi concluída.',409);
      const local=db.get('SELECT id FROM users ORDER BY rowid LIMIT 1');
      if(!local)return createUser(body.username,body.name,password);
      db.run('UPDATE users SET username=?,name=?,password=? WHERE id=?',body.username,body.name,password,local.id);
      db.run('DELETE FROM sessions WHERE user_id=?',local.id);
      return {id:local.id,username:body.username,name:body.name};
    });
    return startSession(reply,user.id).code(201).send({user});
  });
  app.post('/api/auth/login',authOptions,async(req,reply)=>{
    const body=credentials.extend({password:currentPassword}).parse(req.body);
    const item=db.get('SELECT * FROM users WHERE username=? COLLATE NOCASE',body.username);
    if(localAccess||!item?.password||!(await verify(item.password,body.password)))throw new Problem('Usuário ou senha inválidos.',401);
    const user={id:item.id,name:item.name,username:item.username};
    return startSession(reply,item.id).send({user});
  });
  app.post('/api/auth/logout',async(req,reply)=>{
    const token=req.cookies[sessionCookie];
    if(token)db.run('DELETE FROM sessions WHERE id=?',sessionId(token));
    return reply.clearCookie(sessionCookie,{path:'/',secure:secure(),httpOnly:true,sameSite:'strict'}).send({ok:true});
  });
  app.post('/api/auth/password',authOptions,async req=>{
    if(localAccess)throw new Problem('A senha local é configurada no ambiente do servidor.',403);
    const user=await getUser(req);
    const {oldPassword,password}=z.object({oldPassword:currentPassword,password:credentials.shape.password}).parse(req.body);
    const existing=db.get('SELECT password FROM users WHERE id=?',user)!;
    if(!await verify(existing.password,oldPassword))throw new Problem('Senha atual inválida.',403);
    const newHash=await hash(password,{algorithm:Algorithm.Argon2id});
    db.atomic(()=>{
      db.run('UPDATE users SET password=? WHERE id=?',newHash,user);
      db.run('DELETE FROM sessions WHERE user_id=? AND id<>?',user,tokenHash(req.cookies.finance_session!));
    });
    return {ok:true};
  });
  function filters(req:FastifyRequest,cycle=1){
    const query=z.object({period:z.enum(['week','month','selected-month','cycle','quarter','year','custom']).optional(),ref:c.date.optional(),from:c.date.optional(),to:c.date.optional(),account_id:c.key.optional(),category_id:c.key.optional(),card_id:c.key.optional(),kind:c.txInput.shape.kind.optional(),origin:c.txInput.shape.origin.removeDefault().optional()}).parse(req.query);
    return c.filterInput.parse({...range(query.period,cycle,query.ref),...Object.fromEntries(Object.entries(query).filter(([,value])=>value!==undefined))});
  }
  app.get('/api/dashboard',async req=>{
    const user=await getUser(req);
    const f=finance(db,user);
    const brief=db.get("SELECT m.content,m.created FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id=? AND (m.feature='report' OR c.title LIKE 'Resumo financeiro%') AND m.role='assistant' ORDER BY m.id DESC LIMIT 1",user);
    return {...combinedFinance(db,user,filters(req,publicConfig(db,user).cycle)).dashboard(),alerts:f.alerts(),brief:brief??null};
  });
  app.get('/api/dashboard/spending',async req=>{
    const user=await getUser(req);
    const {group}=z.object({group:z.union([z.enum(['fixed','variable','fuel','market','market_regular','market_benefit']),c.key])}).parse(req.query);
    return combinedFinance(db,user,filters(req,publicConfig(db,user).cycle)).categorySpendingRows(group);
  });
  app.get('/api/accounts',async req=>(await service(req)).accounts());
  app.get('/api/cards',async req=>(await service(req)).cards());
  app.get('/api/goals',async req=>(await service(req)).goals());
  app.get('/api/budgets',async req=>consolidatedBudgets(db,await getUser(req)));
  app.get('/api/benefits',async req=>(await service(req)).benefitCycles());
  app.get('/api/alerts',async req=>(await service(req)).alerts());
  app.get('/api/reminders',async req=>reminders(db,await getUser(req)).list());
  app.post('/api/reminders/:id/complete',async req=>reminders(db,await getUser(req)).complete(c.key.parse(routeParams(req).id)));
  app.get('/api/bank-notices',async req=>{
    const notifications=bankNotifications(db,await getUser(req));
    return {notices:notifications.notices(),triggers:notifications.triggers()};
  });
  app.post('/api/bank-notices/:id/read',async req=>bankNotifications(db,await getUser(req)).markRead(c.key.parse(routeParams(req).id)));
  app.post('/api/bank-triggers/:id/close',async req=>bankNotifications(db,await getUser(req)).closeTrigger(c.key.parse(routeParams(req).id)));
  app.get('/api/transactions',async req=>{
    const user=await getUser(req);
    const {offset,limit,source}=z.object({offset:z.coerce.number().int().min(0).default(0),limit:z.coerce.number().int().min(1).max(100).default(50),source:z.enum(['all','manual']).default('all')}).parse(req.query);
    return combinedFinance(db,user,filters(req,publicConfig(db,user).cycle),source==='all').rows.slice(offset,offset+limit);
  });
  app.get('/api/transactions/summary',async req=>{
    const user=await getUser(req);
    const period=filters(req,publicConfig(db,user).cycle);
    const {source}=z.object({source:z.enum(['all','manual']).default('all')}).parse(req.query);
    const view=combinedFinance(db,user,period,source==='all');
    const overview=view.statements();
    return {overview,spent:overview.totals.spent,balance:period.account_id?overview.totals.balance:overview.available,
      balanceDate:overview.balanceDate,accountFlow:view.accountFlow(),bankAccounts:view.bankAccounts};
  });
  app.post('/api/transactions',async req=>(await service(req)).register({...object(req.body),origin:'manual',external_id:null,document_id:null,schedule_key:null}));
  app.patch('/api/transactions/:id',async req=>(await service(req)).correct(c.key.parse(routeParams(req).id),c.txChanges.omit({origin:true,external_id:true,document_id:true,schedule_key:true}).parse(req.body)));
  app.post('/api/transactions/:id/reverse',async req=>(await service(req)).reverse(c.key.parse(routeParams(req).id)));
  app.get('/api/transactions/:id/installments',async req=>{
    const record=(await service(req)).owned('transactions',c.key.parse(routeParams(req).id));
    return db.all('SELECT * FROM installments WHERE tx_id=? ORDER BY number',record.id);
  });
  app.get('/api/resources/:resource',async req=>{
    const resource=routeParams(req).resource;
    if(!isResource(resource))throw new Problem('Recurso inexistente.',404);
    const f=await service(req);
    return resource==='plans'?f.plans():f.list(resource);
  });
  app.post('/api/resources/:resource',async req=>{
    const resource=routeParams(req).resource;
    if(!isResource(resource))throw new Problem('Recurso inexistente.',404);
    return (await service(req)).save(resource,resource==='categories'?{...object(req.body),visible_in_spending:true}:req.body);
  });
  app.put('/api/resources/:resource/:id',async req=>{
    const {resource,id}=routeParams(req);
    if(!isResource(resource))throw new Problem('Recurso inexistente.',404);
    return (await service(req)).save(resource,req.body,c.key.parse(id));
  });
  app.delete('/api/memories/:id',async req=>(await service(req)).removeMemory(c.key.parse(routeParams(req).id)));
  app.post('/api/accounts/:id/archive',async req=>(await service(req)).archive(c.key.parse(routeParams(req).id),z.object({archived:z.boolean()}).parse(req.body).archived));
  app.post('/api/accounts/:id/reconcile',async req=>{
    const data=z.object({date:c.date,reported:c.cents,apply:z.boolean().default(false)}).parse(req.body);
    return (await service(req)).reconcile(c.key.parse(routeParams(req).id),data.reported,data.date,data.apply);
  });
  app.get('/api/accounts/:id/snapshots',async req=>{
    const account=(await service(req)).owned('accounts',c.key.parse(routeParams(req).id));
    return db.all('SELECT * FROM snapshots WHERE account_id=? ORDER BY date DESC,rowid DESC',account.id);
  });
  app.post('/api/goals/:id/contributions',async req=>{
    const data=z.object({account_id:c.key,delta:c.cents,date:c.date}).parse(req.body);
    return (await service(req)).contribute(c.key.parse(routeParams(req).id),data.account_id,data.delta,data.date);
  });
  app.get('/api/calendar',async req=>{
    const user=await getUser(req),f=finance(db,user),period=filters(req),{from,to}=period;
    return {planned:f.upcoming(from,to),invoices:f.cards().flatMap(card=>card.invoices.filter((i:any)=>i.open>0&&i.due_date>=from&&i.due_date<=to).map((i:any)=>({...i,card:card.name}))),
      recent:combinedFinance(db,user,period).rows.slice(0,12),period:{from,to}};
  });
  app.get('/api/plans/:id/bank-payments',async req=>{
    const {date}=z.object({date:c.date}).parse(req.query);
    return (await service(req)).bankPaymentOptions(c.key.parse(routeParams(req).id),date);
  });
  app.post('/api/plans/:id/realize',async req=>{
    const data=z.object({date:c.date,amount:c.amount.optional(),bank_transaction_id:c.short.optional()}).parse(req.body);
    return (await service(req)).realize(c.key.parse(routeParams(req).id),data.date,data.amount,data.bank_transaction_id);
  });
  app.post('/api/simulate',async req=>(await service(req)).simulate(simulation.parse(req.body)));
  app.get('/api/audit',async req=>{
    const user=await getUser(req);
    return db.all('SELECT id,action,entity,entity_id,undone,created FROM audit WHERE user_id=? ORDER BY rowid DESC LIMIT 150',user);
  });
  app.post('/api/audit/:id/undo',async req=>(await service(req)).undo(c.key.parse(routeParams(req).id)));
  app.get('/api/settings',async req=>publicConfig(db,await getUser(req)));
  app.put('/api/settings',async req=>updateSettings(db,await getUser(req),object(req.body)));
  app.post('/api/onboarding',async req=>{
    const user=await getUser(req);
    const payload=onboarding.parse(req.body);
    const f=finance(db,user);
    return db.atomic(()=>{
      if(publicConfig(db,user).startDate)throw new Problem('O assistente inicial já foi concluído.',409);
      if(payload.startDate>today())throw new Problem('Escolha uma data até hoje.');
      const accounts=payload.accounts.map(item=>f.save('accounts',{...item,start_date:payload.startDate}));
      const select=(i:number)=>{if(!accounts[i])throw new Problem('Selecione uma das contas confirmadas.');return accounts[i].id as string;};
      for(const card of payload.cards)f.save('cards',{...card,account_id:select(card.account)});
      for(const plan of payload.plans)f.save('plans',{...plan,account_id:select(plan.account)});
      for(const goal of payload.goals){
        const account=goal.account===undefined?null:select(goal.account);
        const record=f.save('goals',{...goal,account_id:account});
        if(goal.saved&&account)f.contribute(record.id,account,goal.saved,payload.startDate);
      }
      for(const t of payload.movements)f.register({...t,account_id:select(t.account),origin:'onboarding'});
      updateSettings(db,user,{startDate:payload.startDate});
      return {ok:true};
    });
  });
  app.get('/api/imports',async req=>{
    const user=await getUser(req);
    const files=imports(db,user).list();
    const batches=db.all<{id:string;conversation_id:string;created:string;name:string;transactions:number}>("SELECT id,conversation_id,created,json_extract(args,'$.title') name,json_extract(result,'$.transactions') transactions FROM tool_calls WHERE user_id=? AND name='apply_financial_batch' AND state='executed' ORDER BY rowid DESC LIMIT 100",user)
      .map(batch=>({...batch,source:'agent_batch',status:'confirmed'}));
    return [...files,...batches].sort((a,b)=>String(b.created).localeCompare(String(a.created)));
  });
  app.get('/api/imports/:id',async req=>imports(db,await getUser(req)).review(c.key.parse(routeParams(req).id)));
  app.post('/api/imports',async req=>{
    const user=await getUser(req);
    const importer=imports(db,user);
    if(!req.isMultipart()){
      const {text,account_id}=z.object({text:z.string().trim().min(1).max(100000),account_id:c.key}).parse(req.body);
      return [await importer.prepare('Texto colado.txt',Buffer.from(text),account_id)];
    }
    const files:{name:string;buffer:Buffer}[]=[];
    let account='';
    for await(const part of req.parts()){
      if(part.type==='file')files.push({name:part.filename,buffer:await part.toBuffer()});
      else if(part.fieldname==='account_id')account=c.key.parse(part.value);
    }
    if(!files.length||!account)throw new Problem('Selecione a conta e os arquivos.');
    const results:unknown[]=[];
    for(const file of files)results.push(await importer.prepare(file.name,file.buffer,account));
    return results;
  });
  app.post('/api/imports/:id/confirm',async req=>{
    const data=z.object({reconcile:z.boolean().default(false),choices:z.array(c.importChoice).max(2500)}).parse(req.body);
    return imports(db,await getUser(req)).confirm(c.key.parse(routeParams(req).id),data.choices,data.reconcile);
  });
  app.get('/api/agent/conversations',async req=>db.all('SELECT id,title,created FROM conversations WHERE user_id=? ORDER BY rowid DESC LIMIT 100',await getUser(req)));
  app.post('/api/agent/conversations',async req=>{
    const user=await getUser(req);const {title}=z.object({title:c.short}).parse(req.body);const conversation=id();
    db.run('INSERT INTO conversations(id,user_id,title) VALUES(?,?,?)',conversation,user,title);
    return {id:conversation,title};
  });
  function zodChat(user:string){
    return db.get<{id:string}>('SELECT conversation_id id FROM zod_chats WHERE user_id=?',user)?.id
      ??db.get<{id:string}>(`SELECT id FROM conversations WHERE user_id=? AND title NOT LIKE 'Relatório mensal · %'
        ORDER BY rowid DESC LIMIT 1`,user)?.id??null;
  }
  function ensureZodChat(user:string){
    return db.atomic(()=>{
      let chat=zodChat(user);
      if(!chat){
        chat=id();
        db.run('INSERT INTO conversations(id,user_id,title) VALUES(?,?,?)',chat,user,'Zod');
      }
      db.run('INSERT OR IGNORE INTO zod_chats VALUES(?,?)',user,chat);
      return chat;
    });
  }
  function chatHistory(user:string,conversation:string|null){
    const source=imports(db,user);
    const actions=db.all(`SELECT id,name,args,state,result FROM tool_calls
      WHERE user_id=? AND conversation_id IS NOT NULL AND (? IS NULL OR conversation_id=?) AND name IN (${agentActionNames.map(()=>'?').join(',')})
      ORDER BY (state='pending') DESC,rowid DESC LIMIT 150`,user,conversation,conversation,...agentActionNames).map(row=>{
      const args=JSON.parse(row.args);
      let result=row.result?JSON.parse(row.result):null;
      if(row.name==='confirm_import'&&row.state==='executed'&&args?.id&&db.get('SELECT id FROM documents WHERE id=? AND user_id=?',args.id,user)){
        const report=source.review(args.id);
        result={name:report.name,summary:report.summary};
      }
      return {...row,args,result};
    });
    const messages=db.all(`SELECT m.* FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE c.user_id=? AND (? IS NULL OR m.conversation_id=?) ORDER BY m.id DESC LIMIT 300`,user,conversation,conversation).reverse();
    return {messages,actions};
  }
  app.get('/api/agent/chat',async req=>{
    const user=await getUser(req);
    return {id:zodChat(user),...chatHistory(user,null)};
  });
  app.post('/api/agent/chat',async req=>({id:ensureZodChat(await getUser(req))}));
  app.get('/api/agent/conversations/:id',async req=>{
    const user=await getUser(req);const conversation=c.key.parse(routeParams(req).id);
    if(!db.get('SELECT id FROM conversations WHERE id=? AND user_id=?',conversation,user))throw new Problem('Conversa não encontrada.',404);
    return chatHistory(user,conversation);
  });
  app.post('/api/agent/conversations/:id/message',{bodyLimit:12*1024*1024},async(req,reply)=>{
    const user=await getUser(req);
    const conversation=c.key.parse(routeParams(req).id);
    const requestId=c.key.optional().parse(req.headers['x-zod-request-id']);
    const requestKey=requestId?user+'/'+conversation+'/'+requestId:undefined;
    const featureSchema=z.enum(['chat','report']).default('chat');
    if(!publicConfig(db,user).configured)throw new Problem('Configure a chave da OpenAI em Configurações para ativar o agente.',503);
    if(!db.get('SELECT id FROM conversations WHERE id=? AND user_id=?',conversation,user))throw new Problem('Conversa não encontrada.',404);
    const attachments:ChatAttachment[]=[];
    let body=req.body;
    if(req.isMultipart()){
      const fields:Record<string,unknown>={};
      for await(const part of req.parts()){
        if(part.type==='field'){
          if(part.fieldname==='text'||part.fieldname==='feature')fields[part.fieldname]=part.value;
          continue;
        }
        attachments.push(chatAttachment(part.filename,await part.toBuffer(),part.mimetype));
      }
      body=fields;
    }
    const imageLimit=2*1024*1024;
    const photo=z.object({name:z.string().min(1).max(255),data:z.base64().max(4*Math.ceil(imageLimit/3))});
    const request=z.union([z.object({text:z.string().trim().min(1).max(12000),feature:featureSchema,images:z.array(photo).max(4).optional()}),
      z.object({retryMessageId:z.number().int().positive(),feature:featureSchema})]).parse(body);
    if('images' in request&&request.images){
      for(const image of request.images){
        const bytes=Buffer.from(image.data,'base64');
        if(bytes.length>imageLimit)throw new Problem('A imagem ultrapassa o tamanho aceito para envio.',413);
        attachments.push(chatAttachment(image.name,bytes,'image/unknown'));
      }
    }
    if(requestKey&&chatReplies.resume(requestKey,reply))return;
    const {event,end}=chatReplies.start(requestKey,reply);
    try{await respond(db,user,conversation,'text' in request?request.text:'',event,request.feature,'retryMessageId' in request?request.retryMessageId:undefined,attachments);event('done',true);}
    catch(e){event('error',e instanceof Problem?e.message:'Falha ao consultar o agente.');}
    finally{end();}
  });
  app.post('/api/agent/actions/:id',async req=>{
    const user=await getUser(req);
    const request=c.key.parse(routeParams(req).id);
    const {approved}=z.object({approved:z.boolean()}).parse(req.body);
    const link=approved?db.get("SELECT args FROM tool_calls WHERE id=? AND user_id=? AND name='link_bank_account' AND state='pending'",request,user):null;
    if(link){
      const {connection}=await bankFor(req);
      if(!connection||!provider)throw new Problem('Configure a Pluggy para este acesso.',409);
      await provider.item(bankLinkInput.parse(JSON.parse(link.args)).itemId);
      const result=confirmTool(db,user,request,true);
      await connection.sync(user);
      return result;
    }
    return confirmTool(db,user,request,approved);
  });
  app.get('/api/usage',async req=>db.all(`SELECT substr(created,1,7) month,feature,model,COUNT(*) requests,SUM(input) input,SUM(output) output,SUM(cost) cost FROM usage WHERE user_id=? GROUP BY month,feature,model ORDER BY month DESC`,await getUser(req)));
  app.get('/api/backup',async req=>{
    await authenticated(req);
    return db.all('SELECT id,file,created FROM backup_history ORDER BY created DESC LIMIT 60');
  });
  app.post('/api/backup',async req=>createBackup(db,publicConfig(db,await getUser(req)).retention));
  app.get('/api/export',async(req,reply)=>{
    const user=await getUser(req);
    const format=z.object({format:z.enum(['csv','json','pdf','full']).default('json')}).parse(req.query).format;
    const period=filters(req,publicConfig(db,user).cycle);
    if(format==='full'){
      const tables=['accounts','linked_ledger_accounts','snapshots','categories','rules','cards','transactions','plans','bank_plan_payments','budgets','goals','contributions','documents','conversations','zod_chats','reminders','memories','tool_calls','usage','alert_rules','audit','bank_links','bank_accounts','bank_transactions','bank_classifications','bank_classification_rules','bank_triggers','bank_notices'];
      const data=Object.fromEntries(tables.map(table=>[table,db.all('SELECT * FROM '+table+' WHERE user_id=?',user)]));
      for(const [table,column,outer,inner] of [['entries','tx_id','transactions','id'],['installments','tx_id','transactions','id'],['sources','document_id','documents','id'],['candidates','document_id','documents','id'],['messages','conversation_id','conversations','id']]){
        data[table]=db.all('SELECT * FROM '+table+' WHERE '+column+' IN(SELECT '+inner+' FROM '+outer+' WHERE user_id=?)',user);
      }
      return reply.header('content-disposition','attachment; filename="meu-financeiro-dados.json"').send({formatVersion:1,settings:publicConfig(db,user),data});
    }
    const view=combinedFinance(db,user,period);
    if(format==='csv'){
      const cell=(value:unknown)=>{
        const text=String(value??'');
        return '"'+(/^[=+@\-\t\r]/.test(text)&&typeof value!=='number'?"'":"")+text.replace(/"/g,'""')+'"';
      };
      const rows=[['Data','Descrição','Tipo','Conta','Categoria','Valor em centavos','Conta de destino','Fonte','Moeda'],...view.rows.map(r=>[r.date,r.description,r.kind,r.account_name,r.category_name,r.amount,r.target_name,r.source??r.origin,r.currencyCode??'BRL'])];
      return reply.type('text/csv; charset=utf-8').header('content-disposition','attachment; filename="extrato.csv"').send('\uFEFF'+rows.map(row=>row.map(cell).join(';')).join('\r\n'));
    }
    const overview=view.statements();
    if(format==='json')return reply.header('content-disposition','attachment; filename="relatorio.json"').send({report:view.dashboard(),overview,entries:view.rows});
    const doc=new PDFDocument({margin:50});
    doc.fillColor('#116849').fontSize(25).text('Meu Financeiro');
    doc.fillColor('#172820').fontSize(18).text('Relatório financeiro').moveDown(.5);
    doc.fontSize(11).text(period.from+' a '+period.to).moveDown();
    const {totals,transfers}=overview;
    for(const [label,value] of [['Receitas',totals.income],['Recargas de vale',totals.benefitCredits],['Recebido bruto',totals.received],['Gasto bruto',totals.grossSpent],['Estornos',totals.refunds],['Gasto líquido',totals.spent],['Soma dos saldos em '+overview.balanceDate,totals.balance],['Saldo livre',overview.available]] as const)doc.text(label+'  '+brl(value));
    doc.moveDown().fontSize(15).text('Por conta').fontSize(11).moveDown(.4);
    for(const account of overview.accounts)doc.text(account.name+'  |  Saldo '+brl(account.balance)+'  |  Recebido '+brl(account.received)+'  |  Gasto bruto '+brl(account.grossSpent)+'  |  Líquido '+brl(account.spent));
    doc.moveDown().fontSize(15).text('Por meio de pagamento').fontSize(11).moveDown(.4);
    const names={cash:'Contas e dinheiro',credit:'Cartões de crédito',benefits:'Vales',other:'Reservas, investimentos e dívidas'};
    for(const source of overview.sources)doc.text(names[source.source]+'  |  Saldo '+brl(source.balance)+'  |  Gasto bruto '+brl(source.grossSpent)+'  |  Líquido '+brl(source.spent));
    doc.moveDown().text('Transferências internas: '+transfers.count+'  |  '+brl(transfers.volume)+'  |  '+transfers.invalid+' com partidas divergentes');
    const result=reply.type('application/pdf').header('content-disposition','attachment; filename="relatorio.pdf"').send(doc);
    doc.end();
    return result;
  });
  app.get('/api/push',async req=>{
    await authenticated(req);
    return {publicKey:process.env.VAPID_PUBLIC_KEY||null};
  });
  app.post('/api/push',async req=>{
    const user=await getUser(req);
    const subscription=z.object({endpoint:z.url().max(2000),keys:z.object({p256dh:z.string().regex(/^[\w-]{40,200}$/),auth:z.string().regex(/^[\w-]{10,100}$/)})}).parse(req.body);
    const endpoint=new URL(subscription.endpoint);
    if(endpoint.protocol!=='https:'||endpoint.port||endpoint.username||endpoint.password||!pushHost.test(endpoint.hostname))throw new Problem('Serviço de notificação não suportado.');
    db.run('INSERT INTO push_subscriptions(id,user_id,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE user_id=excluded.user_id',tokenHash(subscription.endpoint),user,JSON.stringify(subscription));
    return {ok:true};
  });
  app.delete('/api/push',async req=>{
    const user=await getUser(req);
    db.run('DELETE FROM push_subscriptions WHERE id=? AND user_id=?',tokenHash(z.object({endpoint:z.url()}).parse(req.body).endpoint),user);
    return {ok:true};
  });
  function vapid(){
    const {VAPID_PUBLIC_KEY:publicKey,VAPID_PRIVATE_KEY:privateKey,VAPID_SUBJECT:subject}=process.env;
    return publicKey&&privateKey&&subject?{publicKey,privateKey,subject}:null;
  }
  app.post('/api/push/test', {config:{rateLimit:{max:3,timeWindow:'1 minute'}}},async req=>{
    const user=await getUser(req);
    const {endpoint}=z.object({endpoint:z.url().max(2000)}).parse(req.body);
    const subscription=db.get('SELECT data FROM push_subscriptions WHERE user_id=? AND id=?',user,tokenHash(endpoint));
    const vapidDetails=vapid();
    if(!subscription||!vapidDetails)throw new Problem('Ative as notificações neste navegador primeiro.',409);
    try{
      await webpush.sendNotification(JSON.parse(subscription.data),JSON.stringify({test:true}),{vapidDetails,timeout:10000,TTL:120});
    }catch(error){
      if([404,410].includes((error as {statusCode?:number}).statusCode??0))throw new Problem('A assinatura expirou. Desative e reative as notificações neste navegador.',409);
      throw new Problem('O serviço de notificações do navegador recusou o teste.',502);
    }
    return {ok:true};
  });
  let running=false;
  const tasks=async()=>{
    if(running)return;
    running=true;
    try{
      for(const user of db.all('SELECT id FROM users')){
        const config=publicConfig(db,user.id);
        const latest=db.get('SELECT created FROM backup_history ORDER BY created DESC LIMIT 1');
        if(config.backupDays&&(!latest||Date.now()-Date.parse(latest.created.replace(' ','T')+'Z')>=config.backupDays*dayMs))await createBackup(db,config.retention);
        if(config.autoReport&&config.configured&&config.lastReport?.slice(0,7)!==today().slice(0,7)){
          const conversation=ensureZodChat(user.id);
          updateSettings(db,user.id,{lastReport:today()});
          await respond(db,user.id,conversation,'Crie um relatório financeiro do mês anterior usando as ferramentas de consulta.',()=>{},'report');
        }
        const {VAPID_PUBLIC_KEY,VAPID_PRIVATE_KEY,VAPID_SUBJECT}=process.env;
        if(VAPID_PUBLIC_KEY&&VAPID_PRIVATE_KEY&&VAPID_SUBJECT){
          const alerts=finance(db,user.id).alerts();
          if(!alerts.length)continue;
          const frequency=Math.min(...alerts.map(a=>a.frequency));
          for(const sub of db.all('SELECT * FROM push_subscriptions WHERE user_id=? AND (last_sent IS NULL OR last_sent<?)',user.id,Date.now()-frequency*3600000)){
            try{
              await webpush.sendNotification(JSON.parse(sub.data),'{}',{vapidDetails:{subject:VAPID_SUBJECT,publicKey:VAPID_PUBLIC_KEY,privateKey:VAPID_PRIVATE_KEY},timeout:10000,TTL:300});
              db.run('UPDATE push_subscriptions SET last_sent=? WHERE id=?',Date.now(),sub.id);
            }catch(e){if([404,410].includes((e as {statusCode:number}).statusCode))db.run('DELETE FROM push_subscriptions WHERE id=?',sub.id);}
          }
        }
      }
    }catch{console.error('Falha em tarefa de manutenção.');}
    finally{running=false;}
  };
  if(options.jobs){
    const timer=setInterval(()=>void tasks(),15*60*1000);
    timer.unref();
    async function syncBank(){
      if(!bank)return;
      const owner=db.get('SELECT id FROM users WHERE username=? COLLATE NOCASE',bank.owner);
      if(!owner)return;
      bank.seed(owner.id);
      await bank.sync(owner.id);
    }
    let bankJob:Promise<void>|undefined;
    const check=()=>{bankJob??=syncBank().catch(()=>console.error('Falha na verificação de coleta bancária.'))
      .finally(()=>{bankJob=undefined;});};
    check();
    const bankTimer=setInterval(check,15*60*1000);
    bankTimer.unref();
    let reminderJob:Promise<void>|undefined;
    const notify=()=>{
      const vapidDetails=vapid();
      if(!vapidDetails)return;
      const send=(subscription:string,payload:unknown)=>webpush.sendNotification(JSON.parse(subscription),
        JSON.stringify(payload),{vapidDetails,timeout:10000,TTL:3600});
      reminderJob??=Promise.all([
        sendDueReminders(db,async(subscription,reminder)=>{await send(subscription,{reminder});}),
        sendBankNotices(db,async(subscription,notice)=>{await send(subscription,{notice});})
      ]).then(()=>undefined).catch(()=>console.error('Falha ao consultar notificações.')).finally(()=>{reminderJob=undefined;});
    };
    notify();
    const reminderTimer=setInterval(notify,30_000);
    reminderTimer.unref();
    app.addHook('onClose',async()=>{clearInterval(timer);clearInterval(bankTimer);clearInterval(reminderTimer);await Promise.all([bankJob,reminderJob]);});
  }
  if(serving){
    await app.register(staticFiles,{root:dist,index:false,setHeaders(reply,path){if(path.endsWith('sw.js')||path.endsWith('.html'))reply.header('cache-control','no-cache');}});
    app.get('/',async(_req,reply)=>reply.sendFile('index.html'));
    app.setNotFoundHandler((req,reply)=>req.method==='GET'&&!req.url.startsWith('/api/')&&String(req.headers.accept).includes('text/html')?reply.sendFile('index.html'):reply.code(404).send({error:'Página não encontrada.'}));
  }
  return app;
}

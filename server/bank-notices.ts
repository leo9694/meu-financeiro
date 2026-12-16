import {z} from 'zod';
import type {NewBankPosting} from './bank-cache';
import {combinedFinance,isGenericBankCategory} from './combined-finance';
import {amount,key,short} from './contracts';
import {id,normalize,Problem,zone,type Db} from './db';
import {standardSpendingCategory} from './spending-types';

export const bankTriggerInput=z.object({
  title:short.default('Pagamento recebido'),
  account_id:key.nullish(),
  amount:amount.nullish().describe('Valor exato em centavos, quando solicitado.'),
  description_contains:short.nullish().describe('Trecho do extrato que identifica o pagador ou o pagamento.'),
  repeat:z.boolean().default(false).describe('Ative somente para pedidos de aviso recorrente.')
});
export const bankTriggerChanges=bankTriggerInput.extend({
  title:short,repeat:z.boolean()
}).partial().strict();
type Trigger={id:string;title:string;account_id:string|null;amount:number|null;description_contains:string|null;repeat:number;created_at:number;finished_at:number|null};
type Item={description:string;account:string;amount:number;category:string|null};
const stamp=new Intl.DateTimeFormat('en-CA',{timeZone:zone});
const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});

export function bankNotifications(db:Db,user:string){
  function validatedTrigger(input:z.infer<typeof bankTriggerInput>){
    if(input.account_id&&!db.get("SELECT 1 FROM bank_accounts WHERE user_id=? AND id=? AND type='BANK' AND currency_code='BRL'",user,input.account_id))
      throw new Problem('Selecione uma conta corrente vinculada em reais.');
    const pattern=input.description_contains?normalize(input.description_contains):null;
    if(input.description_contains&&!pattern)throw new Problem('Informe um trecho de descrição com letras ou números.');
    return {title:input.title,account_id:input.account_id??null,amount:input.amount??null,description_contains:pattern,repeat:Number(input.repeat)};
  }
  function getTrigger(key:string){
    const trigger=db.get<Trigger>('SELECT * FROM bank_triggers WHERE user_id=? AND id=?',user,key);
    if(!trigger)throw new Problem('Gatilho indisponível.',404);
    return trigger;
  }
  function createTrigger(input:z.infer<typeof bankTriggerInput>){
    return db.atomic(()=>{
      const data=validatedTrigger(input);
      const trigger=id(),operation=id();
      db.run('INSERT INTO bank_triggers VALUES(?,?,?,?,?,?,?,?,NULL)',trigger,user,data.title,data.account_id,data.amount,data.description_contains,data.repeat,Date.now());
      const saved=getTrigger(trigger);
      db.run('INSERT INTO audit(id,user_id,action,entity,entity_id,after_data) VALUES(?,?,?,?,?,?)',
        operation,user,'create','bank_triggers',trigger,JSON.stringify(saved));
      return {...saved,operation};
    });
  }
  function updateTrigger(key:string,changes:z.infer<typeof bankTriggerChanges>){
    return db.atomic(()=>{
      const before=getTrigger(key);
      if(before.finished_at!==null)throw new Problem('Este gatilho já foi encerrado.');
      const data=validatedTrigger({...before,repeat:Boolean(before.repeat),...changes});
      db.run('UPDATE bank_triggers SET title=?,account_id=?,amount=?,description_contains=?,repeat=? WHERE user_id=? AND id=?',
        data.title,data.account_id,data.amount,data.description_contains,data.repeat,user,key);
      const saved=getTrigger(key),operation=id();
      db.run('INSERT INTO audit(id,user_id,action,entity,entity_id,before_data,after_data) VALUES(?,?,?,?,?,?,?)',
        operation,user,'update','bank_triggers',key,JSON.stringify(before),JSON.stringify(saved));
      return {...saved,operation};
    });
  }
  function triggers(){
    return db.all<Trigger>('SELECT * FROM bank_triggers WHERE user_id=? ORDER BY finished_at IS NOT NULL,created_at DESC',user);
  }
  function notices(){
    return db.all('SELECT * FROM bank_notices WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT 60',user)
      .map(row=>({...row,items:JSON.parse(row.items) as Item[]}));
  }
  function markRead(key:string){
    if(!db.run('UPDATE bank_notices SET read_at=COALESCE(read_at,?) WHERE user_id=? AND id=?',Date.now(),user,key).changes)
      throw new Problem('Aviso indisponível.',404);
    return {ok:true};
  }
  function closeTrigger(key:string){
    return db.atomic(()=>{
      const before=getTrigger(key);
      if(before.finished_at!==null)return {ok:true,title:before.title};
      const finished_at=Date.now(),operation=id();
      db.run('UPDATE bank_triggers SET finished_at=? WHERE id=? AND user_id=?',finished_at,key,user);
      db.run('INSERT INTO audit(id,user_id,action,entity,entity_id,before_data,after_data) VALUES(?,?,?,?,?,?,?)',
        operation,user,'update','bank_triggers',key,JSON.stringify(before),JSON.stringify({...before,finished_at}));
      return {ok:true,title:before.title,operation};
    });
  }
  return {createTrigger,getTrigger,updateTrigger,triggers,notices,markRead,closeTrigger};
}

export function recordBankNotices(db:Db,user:string,postings:NewBankPosting[]){
  if(!postings.length)return;
  const dates=postings.map(row=>row.date).sort();
  const IDs=new Set(postings.map(row=>row.id));
  const rows=combinedFinance(db,user,{from:dates[0],to:dates.at(-1)!},true,false).rows
    .filter(row=>IDs.has(row.id)&&row.currencyCode==='BRL'&&!row.pending&&row.amount>0);
  const now=Date.now();
  const note=(title:string,body:string,items:Item[])=>db.run('INSERT INTO bank_notices VALUES(?,?,?,?,?,?,NULL)',
    id(),user,title,body,JSON.stringify(items),now);
  const item=(row:typeof rows[number],category:string|null):Item=>({
    description:row.description,account:row.account_name,amount:row.amount,category
  });
  const expenses=rows.filter(row=>['expense','credit'].includes(row.kind)).map(row=>{
    const category=standardSpendingCategory(row.category_name);
    const label=category==='fuel'?'Combustível':category==='market_regular'?'Mercado':category==='market_benefit'?'Mercado benefício':
      row.category_id||!isGenericBankCategory(row.category_name)?row.category_name:null;
    return item(row,label);
  });
  if(expenses.length){
    const classified=new Map<string,number>();
    let review=0;
    for(const row of expenses){
      if(row.category)classified.set(row.category,(classified.get(row.category)??0)+1);
      else review++;
    }
    const parts=[...classified].map(([label,count])=>`${count} ${label}`);
    if(review)parts.push(`${review} para revisar`);
    note(expenses.length===1?'Novo gasto no banco':`${expenses.length} novos gastos no banco`,parts.join(' · '),expenses);
  }
  const credits=rows.filter(row=>row.kind==='income');
  if(!credits.length)return;
  for(const trigger of bankNotifications(db,user).triggers()){
    if(trigger.finished_at!==null)continue;
    const matches=credits.filter(row=>row.date>=stamp.format(trigger.created_at)
      &&(!trigger.account_id||trigger.account_id===row.account_id)
      &&(trigger.amount===null||trigger.amount===row.amount)
      &&(!trigger.description_contains||normalize(row.originalDescription??row.description).includes(trigger.description_contains)));
    if(!matches.length)continue;
    if(!trigger.repeat)db.run('UPDATE bank_triggers SET finished_at=? WHERE user_id=? AND id=?',now,user,trigger.id);
    for(const row of (trigger.repeat?matches:matches.slice(-1))){
      note(trigger.title,`Entrou ${money.format(row.amount/100)} em ${row.account_name}.`,[item(row,'Receita')]);
    }
  }
}

export async function sendBankNotices(db:Db,send:(subscription:string,notice:{id:string;title:string;body:string})=>Promise<void>){
  const pending=db.all<{id:string;title:string;body:string;subscription:string;data:string}>(`SELECT n.id,n.title,n.body,s.id subscription,s.data
    FROM bank_notices n JOIN push_subscriptions s ON s.user_id=n.user_id
    LEFT JOIN bank_notice_deliveries d ON d.notice_id=n.id AND d.subscription_id=s.id
    WHERE n.read_at IS NULL AND d.notice_id IS NULL ORDER BY n.created_at LIMIT 50`);
  for(const {subscription,data,id,title,body} of pending){
    try{
      await send(data,{id,title,body});
      db.run('INSERT OR IGNORE INTO bank_notice_deliveries VALUES(?,?)',id,subscription);
    }catch(error){
      if([404,410].includes((error as {statusCode?:number}).statusCode??0))db.run('DELETE FROM push_subscriptions WHERE id=?',subscription);
    }
  }
}

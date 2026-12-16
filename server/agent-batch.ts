import {z} from 'zod';
import {id,normalize,Problem,type Db} from './db';
import {finance} from './finance';
import * as c from './contracts';

const accountRef=z.union([c.key,z.string().regex(/^@[a-z][a-z0-9_-]{0,39}$/)]);
export const financialBatch=z.object({
  title:c.short,
  notes:z.array(z.string().trim().max(600)).max(20).default([]),
  accounts:z.array(z.object({ref:accountRef,id:c.key.optional(),data:c.accountInput})).max(30).default([]),
  transactions:z.array(c.txInput.omit({origin:true,document_id:true,external_id:true,schedule_key:true}).extend({account_id:accountRef,target_id:accountRef.nullish()})).max(300).default([]),
  plans:z.array(c.planInput.safeExtend({account_id:accountRef})).max(50).default([]),
  goals:z.array(c.goalInput.extend({account_id:accountRef.nullish()})).max(30).default([]),
  snapshots:z.array(z.object({account_id:accountRef,date:c.date,reported:c.cents})).max(30).default([])
}).refine(batch=>batch.accounts.length+batch.transactions.length+batch.plans.length+batch.goals.length+batch.snapshots.length>0,{message:'Inclua pelo menos um registro.'});

export const batchAction='apply_financial_batch';
type Batch=z.infer<typeof financialBatch>;

export function applyFinancialBatch(db:Db,user:string,batch:Batch){
  return db.atomic(()=>{
    const f=finance(db,user);
    const refs=new Map<string,string>();
    const accountNames=new Map(f.list('accounts').map(a=>[normalize(a.name),a.id as string]));
    const uniqueRecords=new Set<string>();
    function requireUnique(value:string,message:string){
      if(uniqueRecords.has(value))throw new Problem(message,409);
      uniqueRecords.add(value);
    }
    for(const entry of batch.accounts){
      const name=normalize(entry.data.name);
      const known=accountNames.get(name);
      if(refs.has(entry.ref)||(known&&known!==entry.id))throw new Problem('Conta repetida no lote ou já cadastrada: '+entry.data.name,409);
      const saved=f.save('accounts',entry.data,entry.id);
      refs.set(entry.ref,saved.id);
      accountNames.set(name,saved.id);
    }
    function account(value:string){
      if(value.startsWith('@')&&!refs.has(value))throw new Problem('Conta ausente no lote: '+value);
      return refs.get(value)||value;
    }
    for(const entry of batch.transactions){
      const source=account(entry.account_id);
      const target=entry.target_id?account(entry.target_id):null;
      const key=[source,target,entry.date,entry.kind,entry.amount,normalize(entry.description)].join('|');
      requireUnique('transaction:'+key,'Movimentação repetida na prévia: '+entry.description);
      const matches=db.all('SELECT description FROM transactions WHERE user_id=? AND account_id=? AND target_id IS ? AND date=? AND kind=? AND amount=? AND voided=0',user,source,target,entry.date,entry.kind,entry.amount);
      if(matches.some(row=>normalize(row.description)===normalize(entry.description)))throw new Problem('Movimentação já cadastrada: '+entry.description,409);
      f.register({...entry,account_id:source,target_id:target,origin:'agent'});
    }
    for(const entry of batch.plans){
      const source=account(entry.account_id);
      const key=normalize(entry.description);
      requireUnique('plan:'+source+':'+key,'Recorrência repetida na prévia: '+entry.description);
      if(f.list('plans').some(plan=>(plan.bank_account_id??plan.account_id)===source&&normalize(plan.description)===key))throw new Problem('Recorrência já cadastrada: '+entry.description,409);
      f.save('plans',{...entry,account_id:source});
    }
    for(const entry of batch.goals){
      const key=normalize(entry.name);
      requireUnique('goal:'+key,'Meta repetida na prévia: '+entry.name);
      if(f.list('goals').some(goal=>normalize(goal.name)===key))throw new Problem('Meta já cadastrada: '+entry.name,409);
      f.save('goals',{...entry,account_id:entry.account_id?account(entry.account_id):null});
    }
    const reconciliation=batch.snapshots.map(entry=>{
      const accountId=account(entry.account_id);
      requireUnique('snapshot:'+accountId+':'+entry.date,'Saldo informado repetido na prévia.');
      return f.reconcile(accountId,entry.reported,entry.date);
    });
    return {accounts:batch.accounts.length,transactions:batch.transactions.length,plans:batch.plans.length,goals:batch.goals.length,reconciliation};
  });
}

export function previewFinancialBatch(db:Db,user:string,batch:Batch){
  const rollback=Symbol('prévia de importação');
  let preview:ReturnType<typeof applyFinancialBatch>|undefined;
  try{
    db.atomic(()=>{
      preview=applyFinancialBatch(db,user,batch);
      throw rollback;
    });
  }catch(error){if(error!==rollback)throw error;}
  return preview!;
}

export function stageFinancialBatch(db:Db,user:string,conversation:string,input:unknown){
  return db.atomic(()=>{
    if(!db.get('SELECT id FROM conversations WHERE id=? AND user_id=?',conversation,user))throw new Problem('Conversa não encontrada.',404);
    const batch=financialBatch.parse(input);
    const preview=previewFinancialBatch(db,user,batch);
    const args=JSON.stringify(batch);
    const existing=db.get('SELECT id FROM tool_calls WHERE user_id=? AND conversation_id=? AND name=? AND args=? AND state=?',user,conversation,batchAction,args,'pending');
    if(existing)return {id:existing.id as string,preview};
    const request=id();
    db.run('INSERT INTO tool_calls(id,user_id,conversation_id,name,args,state,result) VALUES(?,?,?,?,?,?,?)',request,user,conversation,batchAction,args,'pending',JSON.stringify(preview));
    return {id:request,preview};
  });
}

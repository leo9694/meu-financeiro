import {z} from 'zod';
import {key,txChanges} from './contracts';
import {colors,id,normalize,Problem,type Db} from './db';
import {finance,type Finance} from './finance';
import {applyBankClassification,bankRecordId,classificationChanges} from './bank-classification';

export const editAction='propose_transaction_edits';
export const transactionEdits=z.object({
  edits:z.array(z.union([z.object({id:key,changes:txChanges.pick({
    date:true,description:true,merchant:true,amount:true,category_id:true,essential:true,behavior:true
  }).extend({category_name:z.string().trim().min(1).max(140).optional()}).strict()
    .refine(value=>Object.keys(value).length>0,'Indique o que deve mudar.')}),
    z.object({id:bankRecordId,changes:classificationChanges})
  ])).min(1).max(25)
}).superRefine(({edits},ctx)=>{
  if(new Set(edits.map(edit=>edit.id)).size!==edits.length)
    ctx.addIssue({code:'custom',message:'Repita cada lançamento apenas uma vez.'});
});

type Edits=z.infer<typeof transactionEdits>;
export function applyTransactionEdits(f:Finance,{edits}:Edits,{db,user}:{db:Db;user:string}){
  return edits.map(edit=>{
    if(edit.id.startsWith('bank:'))return applyBankClassification(db,user,edit.id,classificationChanges.parse(edit.changes));
    const old=f.owned('transactions',edit.id);
    if(old.voided)throw new Problem('Um dos lançamentos mudou após a seleção. Localize o registro atual antes de propor novas correções.',409);
    const {category_name,...changes}=edit.changes as z.infer<typeof txChanges>&{category_name?:string};
    const category=category_name?f.list('categories').find(item=>normalize(item.name)===normalize(category_name))
      ??f.save('categories',{name:category_name,color:colors[0]}):null;
    const patch=category?{...changes,category_id:category.id}:changes;
    const updated=f.correct(edit.id,patch);
    const changed=Object.keys(patch).filter(field=>old[field as keyof typeof old]!==updated[field as keyof typeof updated]);
    if(!changed.length)throw new Problem('Uma das correções repete os dados atuais do lançamento.');
    function snapshot(row:typeof old){
      return {description:row.description,date:row.date,amount:row.amount,merchant:row.merchant,
        category:row.category_id?f.owned('categories',row.category_id).name:null,
        account:f.owned('accounts',row.account_id).name,essential:Boolean(row.essential),behavior:row.behavior};
    }
    return {previous_id:edit.id,id:updated.id,operation:updated.operation,before:snapshot(old),after:snapshot(updated),changed};
  });
}

function previewTransactionEdits(db:Db,user:string,args:Edits){
  const rollback=new Error();
  let preview:Omit<ReturnType<typeof applyTransactionEdits>[number],'id'|'operation'>[]=[];
  try{
    db.atomic(()=>{
      preview=applyTransactionEdits(finance(db,user),args,{db,user}).map(({previous_id,before,after,changed})=>({previous_id,before,after,changed}));
      throw rollback;
    });
  }catch(error){if(error!==rollback)throw error;}
  return preview;
}

export function stageTransactionEdits(db:Db,user:string,chat:string,input:unknown){
  return db.atomic(()=>{
    if(!db.get('SELECT id FROM conversations WHERE id=? AND user_id=?',chat,user))
      throw new Problem('Conversa não encontrada.',404);
    const args=transactionEdits.parse(input);
    const preview=previewTransactionEdits(db,user,args);
    const existing=db.get("SELECT id FROM tool_calls WHERE user_id=? AND conversation_id=? AND name=? AND state='pending' AND args=?",
      user,chat,editAction,JSON.stringify(args));
    const request=existing?.id??id();
    const result={pending:true,id:request,preview};
    if(existing)db.run('UPDATE tool_calls SET result=? WHERE id=? AND user_id=?',JSON.stringify(result),request,user);
    else db.run('INSERT INTO tool_calls(id,user_id,conversation_id,name,args,state,result) VALUES(?,?,?,?,?,?,?)',
      request,user,chat,editAction,JSON.stringify(args),'pending',JSON.stringify(result));
    return result;
  });
}

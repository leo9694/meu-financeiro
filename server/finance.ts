import {z} from 'zod';
import {type Db, Problem, id, normalize, today} from './db';
import * as schemas from './contracts';
import {addDays,addMonths,cycleBounds,invoiceTerms,lastScheduleDate,monthDate,range,scheduleDate,scheduleIndex} from './calendar';
import {foodCategory} from './food-categories';
import {commonExpenseCategory,standardSpendingCategory} from './spending-types';
import {linkedBalance} from './linked-balance';

type Row=Record<string,any>;
const benefits=['food','meal'];
const liabilities=['credit','loan'];
const restricted=[...benefits,...liabilities,'reserve','investment'];
export const isLiquidAccountType=(type:string)=>!restricted.includes(type);
const sum=(rows:Row[],key:string)=>rows.reduce((total,row)=>total+Number(row[key]||0),0);
const availableBalance=(rows:Row[])=>sum(rows,'balance')-sum(rows,'reserved');
export const expense=(row:Row):number=>['expense','credit'].includes(row.kind)?row.amount:row.kind==='refund'?-row.amount:0;
const resources={accounts:schemas.accountInput,cards:schemas.cardInput,plans:schemas.planInput,budgets:schemas.budgetInput,goals:schemas.goalInput,categories:schemas.categoryInput,rules:schemas.ruleInput,memories:schemas.memoryInput,alert_rules:schemas.alertInput};
export type Resource=keyof typeof resources;
export const isResource=(value:string):value is Resource=>Object.hasOwn(resources,value);

export function finance(db:Db,user:string){
  function owned(table:Resource|'transactions'|'contributions'|'snapshots',record:string){
    const result=db.get('SELECT * FROM '+table+' WHERE id=? AND user_id=?',record,user);
    if(!result)throw new Problem('Registro não encontrado.',404);
    return result;
  }
  function list(table:Resource){
    return db.all('SELECT * FROM '+table+' WHERE user_id=?'+(table==='accounts'
      ?' AND NOT EXISTS (SELECT 1 FROM linked_ledger_accounts l WHERE l.user_id=accounts.user_id AND l.account_id=accounts.id)':'')+' ORDER BY rowid DESC',user);
  }
  function audit(action:string,entity:string,record:string,before:unknown=null,after:unknown=null){
    const operation=id();
    db.run('INSERT INTO audit(id,user_id,action,entity,entity_id,before_data,after_data) VALUES(?,?,?,?,?,?,?)',operation,user,action,entity,record,before===null?null:JSON.stringify(before),after===null?null:JSON.stringify(after));
    return operation;
  }
  function save(table:Resource,input:unknown,record?:string):Row{
    return db.atomic(()=>{
      const before=record?owned(table,record):null;
      const values:Row=table==='plans'&&before
        ?schemas.planInput.parse({end_date:before.end_date,occurrences:before.occurrences,...schemas.planFields.parse(input)})
        :resources[table].parse(input) as Row;
      if(table==='plans'){
        const local=db.get('SELECT 1 FROM accounts WHERE id=? AND user_id=?',values.account_id,user);
        const bank=!local&&db.get<{type:string;currency_code:string}>('SELECT type,currency_code FROM bank_accounts WHERE id=? AND user_id=?',values.account_id,user);
        if(!local&&!bank)throw new Problem('Escolha uma conta local ou vinculada disponível para o compromisso.',404);
        if(bank&&(bank.type!=='BANK'||bank.currency_code!=='BRL'||!['expense','income'].includes(values.kind)))
          throw new Problem('Para previsão em conta vinculada, selecione uma conta bancária em reais e use despesa ou receita.');
        if(before?.bank_account_id&&before.bank_account_id!==values.account_id
          &&db.get('SELECT 1 FROM bank_plan_payments WHERE user_id=? AND plan_id=?',user,record!))
          throw new Problem('Desfaça os vínculos de pagamento antes de trocar a conta.');
        values.bank_account_id=bank?values.account_id:null;
        if(bank)values.account_id=null;
      }
      for(const field of ['account_id','category_id','parent_id']){
        if(values[field])owned(field==='account_id'?'accounts':'categories',values[field]);
      }
      if(table==='categories'){
        for(let parent=values.parent_id;parent;parent=owned('categories',parent).parent_id){
          if(parent===record)throw new Problem('A categoria não pode ser descendente de si mesma.');
        }
      }
      if(table==='accounts'){
        if(liabilities.includes(values.type)&&values.initial>0)throw new Problem('Informe dívidas iniciais com sinal negativo.');
        if(before&&[before.initial!==values.initial,before.start_date!==values.start_date,before.type!==values.type].some(Boolean)&&db.get('SELECT 1 FROM entries WHERE account_id=? LIMIT 1',before.id))throw new Problem('Use um ajuste após registrar movimentações.');
      }
      if(table==='goals'&&values.account_id){
        const account=owned('accounts',values.account_id);
        if(account.type==='reserve'){
          if(db.get('SELECT id FROM goals WHERE account_id=? AND id<>?',account.id,record||''))throw new Problem('A reserva já está vinculada a outra meta.');
          if(record&&db.get('SELECT id FROM contributions WHERE goal_id=? AND voided=0 LIMIT 1',record))throw new Problem('A meta já possui aportes vinculados a outra conta.');
        }else if(restricted.includes(account.type))throw new Problem('Vincule uma conta livre ou uma reserva exclusiva.');
      }
      if(table==='cards'&&(owned('accounts',values.account_id).type!=='credit'||(before&&before.account_id!==values.account_id)))throw new Problem('Selecione uma conta de crédito ao cadastrar o cartão.');
      const finalId=record||id();
      const fields=Object.keys(values);
      const params=fields.map(field=>typeof values[field]==='boolean'?Number(values[field]):values[field]??null);
      if(record)db.run('UPDATE '+table+' SET '+fields.map(field=>field+'=?').join(',')+' WHERE id=? AND user_id=?',...params,record,user);
      else db.run('INSERT INTO '+table+'(id,user_id,'+fields.join(',')+') VALUES('+Array(fields.length+2).fill('?').join(',')+')',finalId,user,...params);
      const result=owned(table,finalId);
      return {...result,...(table==='plans'?{account_id:result.bank_account_id??result.account_id}:{}),operation:audit(record?'update':'create',table,finalId,before,result)};
    });
  }
  function archive(accountId:string,archived:boolean){
    return db.atomic(()=>{
      const before=owned('accounts',accountId);
      db.run('UPDATE accounts SET archived=? WHERE id=?',Number(archived),accountId);
      return {operation:audit('update','accounts',accountId,before,owned('accounts',accountId))};
    });
  }
  function removeMemory(record:string){
    return removeResource('memories',record);
  }
  function editResource(table:Resource,record:string,changes:Record<string,unknown>){
    return db.atomic(()=>{
      const before=owned(table,record);
      if(!Object.keys(changes).length||Object.keys(changes).some(field=>!Object.hasOwn(resources[table].shape,field)))
        throw new Problem('Informe os campos editáveis que deseja alterar.');
      const values={...before};
      if(table==='plans'){
        values.account_id=before.bank_account_id??before.account_id;
        values.estimated=Boolean(values.estimated);
        values.active=Boolean(values.active);
      }
      if(table==='categories')values.visible_in_spending=Boolean(values.visible_in_spending);
      if(table==='alert_rules')values.enabled=Boolean(values.enabled);
      return save(table,{...values,...changes},record);
    });
  }
  function removeResource(table:Resource,record:string){
    return db.atomic(()=>{
      const before=owned(table,record);
      const label=before.name??before.description??before.key??before.kind??before.pattern;
      if(table==='accounts')return {...archive(record,true),label};
      if(table==='plans'){
        db.run('UPDATE plans SET active=0 WHERE user_id=? AND id=?',user,record);
        return {label,operation:audit('update',table,record,before,owned(table,record))};
      }
      if(table==='cards'&&db.get("SELECT 1 FROM transactions WHERE user_id=? AND (account_id=? OR target_id=?) LIMIT 1",user,before.account_id,before.account_id))
        throw new Problem('Este cartão tem histórico. Arquive a conta do cartão para preservar as faturas.');
      try{
        db.run('DELETE FROM '+table+' WHERE user_id=? AND id=?',user,record);
      }catch(error){
        if((error as Error).message.includes('FOREIGN KEY constraint failed'))
          throw new Problem('Há registros vinculados. Para remover este item, ajuste os vínculos primeiro.',409);
        throw error;
      }
      return {label,operation:audit('delete',table,record,before)};
    });
  }
  function balance(accountId:string,on=today()){
    const a=owned('accounts',accountId);
    const movement=db.get('SELECT COALESCE(SUM(e.delta),0) total FROM entries e JOIN transactions t ON t.id=e.tx_id WHERE e.account_id=? AND t.date<=? AND t.voided=0',accountId,on);
    return (a.start_date<=on?a.initial:0)+(movement?.total||0);
  }
  function accounts(on=today()){
    return db.all(`WITH balances AS (
        SELECT e.account_id, SUM(e.delta) delta FROM transactions t JOIN entries e ON e.tx_id=t.id
        WHERE t.user_id=? AND t.date<=? AND t.voided=0 GROUP BY e.account_id
      ), reservations AS (
        SELECT account_id,SUM(delta) reserved FROM contributions WHERE user_id=? AND date<=? AND voided=0 GROUP BY account_id
      ) SELECT a.*,CASE WHEN a.start_date<=? THEN a.initial ELSE 0 END+COALESCE(b.delta,0) balance,
        COALESCE(r.reserved,0) reserved,s.reported,s.date reported_date
      FROM accounts a LEFT JOIN balances b ON a.id=b.account_id LEFT JOIN reservations r ON a.id=r.account_id
      LEFT JOIN snapshots s ON s.id=(SELECT id FROM snapshots WHERE account_id=a.id AND date<=? ORDER BY date DESC,rowid DESC LIMIT 1)
      WHERE a.user_id=? AND NOT EXISTS (SELECT 1 FROM linked_ledger_accounts l WHERE l.user_id=a.user_id AND l.account_id=a.id)
      ORDER BY a.archived,a.name`,user,on,user,on,on,on,user)
      .map(a=>({...a,difference:a.reported_date?a.reported-balance(a.id,a.reported_date):null}) as Row);
  }
  function classify(data:{merchant?:string;description:string;account_id:string;kind?:string;category_id?:string|null}){
    const account=owned('accounts',data.account_id);
    const rules=list('rules').filter(rule=>rule.account_scope==='all'||benefits.includes(account.type)&&data.kind==='expense');
    const fields={merchant:data.merchant,description:data.description,account:account.name};
    const rule=rules.find(rule=>{
      const text=fields[rule.field as keyof typeof fields];
      return text&&normalize(rule.pattern)&&normalize(text).includes(normalize(rule.pattern));
    });
    const known=data.merchant?db.get('SELECT value FROM memories WHERE user_id=? AND kind=? AND key=?',user,'merchant',normalize(data.merchant)):null;
    const inferred=['expense','credit'].includes(data.kind??'')?commonExpenseCategory(data.merchant||data.description):null;
    const inferredGroup=inferred?standardSpendingCategory(inferred):null;
    const category=data.category_id??rule?.category_id??(known&&db.get('SELECT id FROM categories WHERE id=? AND user_id=?',known.value,user)?known.value:null)
      ??(inferredGroup?list('categories').find(category=>standardSpendingCategory(category.name)===inferredGroup)?.id:null);
    if(!category)return null;
    const name=normalize(owned('categories',category).name);
    const matches=rules.filter(rule=>rule.field==='category'&&(normalize(rule.pattern)===name||
      rule.account_scope==='benefits'&&foodCategory(rule.pattern)==='Supermercado'&&foodCategory(name)==='Supermercado'));
    return (matches.find(rule=>rule.account_scope==='benefits')??matches[0])?.category_id??category;
  }
  function postingAccount(accountId:string,kind:string){
    const local=db.get('SELECT * FROM accounts WHERE user_id=? AND id=?',user,accountId)??db.get(`SELECT a.* FROM linked_ledger_accounts l
      JOIN accounts a ON a.user_id=l.user_id AND a.id=l.account_id WHERE l.user_id=? AND l.bank_account_id=?`,user,accountId);
    const mapping=local?db.get('SELECT bank_account_id FROM linked_ledger_accounts WHERE user_id=? AND account_id=?',user,local.id):null;
    if(local&&!mapping)return {local,bank:null,label:local.name};
    const bankId=mapping?.bank_account_id??accountId;
    const bank=db.get(`SELECT a.id,a.type,a.currency_code,a.name,l.label institution FROM bank_accounts a
      JOIN bank_links l ON l.user_id=a.user_id AND l.item_id=a.item_id WHERE a.user_id=? AND a.id=?`,user,bankId);
    if(!bank&&!mapping)throw new Problem('A conta do lançamento não está disponível. Selecione uma conta cadastrada ou vinculada.',404);
    if(!['income','expense'].includes(kind)||(bank&&(bank.type!=='BANK'||bank.currency_code!=='BRL')))
      throw new Problem('Em contas vinculadas, use receita ou despesa em uma conta bancária em reais.');
    const label=bank?bank.institution+' · '+bank.name:local!.name;
    return {local,bank:{id:bankId,label,institution:bank?.institution??local!.institution},label};
  }
  function postingLedger(account:ReturnType<typeof postingAccount>){
    if(account.local)return account.local.id as string;
    const linked=account.bank!;
    const created=save('accounts',{name:account.label.slice(0,140),institution:linked.institution,type:'bank',initial:0,start_date:'1900-01-01',icon:'bank'});
    db.run('INSERT INTO linked_ledger_accounts VALUES(?,?,?)',user,linked.id,created.id);
    return created.id as string;
  }
  function register(input:unknown,replace?:string,{deduplicateDeposit=false}={}):Row{
    return db.atomic(()=>{
      const t=schemas.txInput.parse(input);
      const account=postingAccount(t.account_id,t.kind);
      t.account_id=postingLedger(account);
      const a=owned('accounts',t.account_id);
      const b=t.target_id?owned('accounts',t.target_id):null;
      if(account.bank&&deduplicateDeposit&&t.kind==='income'){
        const existing=db.all(`SELECT * FROM transactions WHERE user_id=? AND account_id=? AND date=?
          AND amount=? AND kind=? AND time IS ? AND voided=0`,user,a.id,t.date,t.amount,t.kind,t.time??null)
          .find(row=>normalize(row.description)===normalize(t.description)&&normalize(row.merchant)===normalize(t.merchant));
        if(existing)return {...existing,account_name:account.label,alreadyRecorded:true};
      }
      if(b&&db.get('SELECT 1 FROM linked_ledger_accounts WHERE user_id=? AND account_id=?',user,b.id))
        throw new Problem('Transferências com contas vinculadas devem ser identificadas no extrato.');
      if(t.date>today())throw new Problem('Use o calendário para movimentações futuras.');
      if(a.archived||b?.archived||t.date<a.start_date||(b&&t.date<b.start_date))throw new Problem('Conta arquivada ou data anterior ao início da conta.');
      const paired=['transfer','invoice_payment','loan','loan_payment'].includes(t.kind);
      if(paired!==Boolean(b)||a.id===b?.id)throw new Problem('Revise a conta de destino.');
      const credit=a.type==='credit';
      if((credit&&!['credit','refund','adjustment_in','adjustment_out'].includes(t.kind))||(!credit&&t.kind==='credit'))throw new Problem('O tipo da compra precisa corresponder à conta.');
      if((t.kind==='benefit'&&!benefits.includes(a.type))||(benefits.includes(a.type)&&!['benefit','expense','refund','adjustment_in','adjustment_out'].includes(t.kind)))throw new Problem('Use recargas, compras ou ajustes para benefícios.');
      if((t.kind==='loan'&&(a.type!=='loan'||restricted.includes(b!.type)))||(t.kind==='loan_payment'&&b?.type!=='loan')||(t.kind==='invoice_payment'&&b?.type!=='credit'))throw new Problem('Confira o tipo das contas.');
      if(['invoice_payment','loan_payment'].includes(t.kind)&&restricted.includes(a.type))throw new Problem('Use uma conta de livre utilização.');
      if(t.kind==='transfer'&&[...benefits,...liabilities].some(type=>type===a.type||type===b?.type))throw new Problem('Use a operação específica para a conta.');
      if((t.installment_count>1&&t.kind!=='credit')||t.installment_count>t.amount)throw new Problem('Parcelamento inválido.');
      const previous=replace?owned('transactions',replace):null;
      if(previous&&(previous.voided||db.get('SELECT id FROM transactions WHERE related_id=? AND voided=0',previous.id)))throw new Problem('Registro revertido ou com estornos vinculados.');
      if(previous)db.run('UPDATE transactions SET voided=1 WHERE id=?',previous.id);
      let category=t.category_id?(previous?t.category_id:classify(t)):classify(t);
      if(t.related_id){
        const source=owned('transactions',t.related_id);
        const refunded=db.get('SELECT COALESCE(SUM(amount),0) total FROM transactions WHERE related_id=? AND voided=0',source.id)?.total||0;
        if(t.kind!=='refund'||source.voided||source.account_id!==a.id||source.kind!==(credit?'credit':'expense')||refunded+t.amount>source.amount)throw new Problem('Estorno incompatível com a compra.');
        category=category||source.category_id;
      }
      if(category)owned('categories',category);
      const card=credit?db.get('SELECT * FROM cards WHERE account_id=?',a.id):null;
      if(credit&&['credit','refund'].includes(t.kind)&&!card)throw new Problem('Cadastre o cartão vinculado.');
      let invoice=t.invoice??null;
      if(t.kind==='invoice_payment'){
        if(invoice){
          const bill=invoices(b!.id,t.date).find(row=>row.invoice===invoice);
          if(!bill||bill.open<t.amount)throw new Problem('O valor excede o saldo aberto da fatura ou a fatura está ausente.');
        }else{
          const paid=db.get("SELECT COALESCE(SUM(amount),0) total FROM transactions WHERE user_id=? AND target_id=? AND kind='invoice_payment' AND invoice IS NULL AND voided=0",user,b!.id)?.total||0;
          if(-b!.initial-paid<t.amount)throw new Problem('O pagamento anterior excede a dívida inicial registrada para o cartão.');
        }
      }
      if(t.kind==='refund'&&card)invoice=invoiceTerms(t.date,card.closing,card.due).invoice;
      const txId=id();
      db.run(`INSERT INTO transactions(id,user_id,date,kind,description,merchant,amount,category_id,account_id,target_id,origin,external_id,time,document_id,invoice,schedule_key,related_id,essential,behavior)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,txId,user,t.date,t.kind,t.description,t.merchant,t.amount,category,t.account_id,b?.id??null,t.origin,t.external_id??null,t.time??null,t.document_id??null,invoice,t.schedule_key??null,t.related_id??null,Number(t.essential),t.behavior);
      const delta=['income','refund','adjustment_in','benefit'].includes(t.kind)?t.amount:-t.amount;
      db.run('INSERT INTO entries(tx_id,account_id,delta) VALUES(?,?,?),(?,?,?)',txId,a.id,delta,txId,b?.id??null,-delta);
      if(t.kind==='credit'&&card){
        const terms=invoiceTerms(t.date,card.closing,card.due);
        for(let i=0;i<t.installment_count;i++){
          const month=addMonths(terms.invoice,i);
          const installment=Math.floor(t.amount/t.installment_count)+Number(i<t.amount%t.installment_count);
          db.run('INSERT INTO installments VALUES(?,?,?,?,?)',txId,i+1,month,monthDate(month,card.due),installment);
        }
      }
      if(previous){
        if(account.bank&&previous.account_id===a.id)
          db.run('UPDATE transactions SET balance_sequence=(SELECT COALESCE(balance_sequence,rowid) FROM transactions WHERE id=? AND user_id=?) WHERE id=? AND user_id=?',
            previous.id,user,txId,user);
        db.run('UPDATE sources SET tx_id=? WHERE tx_id=?',txId,previous.id);
        db.run('UPDATE candidates SET tx_id=? WHERE tx_id=?',txId,previous.id);
      }
      return {...owned('transactions',txId),account_name:account.label,operation:audit(previous?'replace':'create','transactions',txId,previous)};
    });
  }
  function correct(txId:string,patch:unknown){
    const old=owned('transactions',txId);
    const installment_count=db.get('SELECT COUNT(*) n FROM installments WHERE tx_id=?',txId)?.n||1;
    return register({...old,essential:Boolean(old.essential),installment_count,...schemas.txChanges.parse(patch)},txId);
  }
  function reverse(txId:string){
    return db.atomic(()=>{
      const tx=owned('transactions',txId);
      if(tx.voided||db.get('SELECT id FROM transactions WHERE related_id=? AND voided=0',txId))throw new Problem('Registro revertido ou com estornos vinculados.');
      db.run('UPDATE transactions SET voided=1 WHERE id=?',txId);
      return {operation:audit('reverse','transactions',txId,tx)};
    });
  }
  function undo(operation:string){
    return db.atomic(()=>{
      const entry=db.get('SELECT * FROM audit WHERE id=? AND user_id=? AND undone=0',operation,user);
      if(!entry)throw new Problem('Operação indisponível para desfazer.',404);
      const {entity,entity_id,action}=entry;
      const before=entry.before_data?JSON.parse(entry.before_data):null;
      if(action==='undo')throw new Problem('Selecione a operação original.');
      if(entity==='transactions'){
        const tx=owned('transactions',entity_id);
        if((action==='reverse')!==Boolean(tx.voided)||db.get('SELECT id FROM transactions WHERE related_id=? AND voided=0',tx.id))throw new Problem('Desfaça primeiro os lançamentos dependentes.');
        db.run('UPDATE transactions SET voided=? WHERE id=?',action==='reverse'?0:1,tx.id);
        if(action==='replace'){
          db.run('UPDATE transactions SET voided=0 WHERE id=?',before.id);
          db.run('UPDATE sources SET tx_id=? WHERE tx_id=?',before.id,entity_id);
          db.run('UPDATE candidates SET tx_id=? WHERE tx_id=?',before.id,entity_id);
        }
      }else if(entity==='snapshots'){
        owned('snapshots',entity_id);db.run('DELETE FROM snapshots WHERE id=?',entity_id);
      }else if(entity==='contributions'){
        const c=owned('contributions',entity_id);
        const total=db.get('SELECT COALESCE(SUM(delta),0) total FROM contributions WHERE goal_id=? AND account_id=? AND voided=0',c.goal_id,c.account_id)?.total||0;
        if(total-c.delta<0)throw new Problem('Desfaça primeiro as retiradas vinculadas.');
        db.run('UPDATE contributions SET voided=1 WHERE id=?',entity_id);
      }else if(entity==='bank_triggers'){
        const current=db.get('SELECT * FROM bank_triggers WHERE id=? AND user_id=?',entity_id,user);
        if(!current||JSON.stringify(current)!==entry.after_data)throw new Problem('Desfaça primeiro alterações posteriores.');
        if(action==='create')db.run('UPDATE bank_triggers SET finished_at=? WHERE id=? AND user_id=?',Date.now(),entity_id,user);
        else db.run('UPDATE bank_triggers SET title=?,account_id=?,amount=?,description_contains=?,repeat=?,finished_at=? WHERE id=? AND user_id=?',
          before.title,before.account_id,before.amount,before.description_contains,before.repeat,before.finished_at,entity_id,user);
      }else if(entity==='reminders'){
        const current=db.get('SELECT * FROM reminders WHERE id=? AND user_id=?',entity_id,user);
        if(!current||JSON.stringify(current)!==entry.after_data)throw new Problem('Desfaça primeiro alterações posteriores.');
        if(action==='create')db.run('UPDATE reminders SET cancelled_at=? WHERE id=? AND user_id=?',Date.now(),entity_id,user);
        else db.run('UPDATE reminders SET title=?,details=?,due_at=?,completed_at=?,cancelled_at=? WHERE id=? AND user_id=?',
          before.title,before.details,before.due_at,before.completed_at,before.cancelled_at,entity_id,user);
      }else if(entity==='bank_plan_payments'){
        const {plan_id,due_date}=JSON.parse(entry.after_data);
        db.run('DELETE FROM bank_plan_payments WHERE user_id=? AND plan_id=? AND due_date=?',user,plan_id,due_date);
      }else if(isResource(entity)){
        if(action!=='delete'){
          const current=owned(entity,entity_id);
          if(entity==='categories'&&current.visible_in_spending===0&&!Object.hasOwn(JSON.parse(entry.after_data),'visible_in_spending'))
            delete current.visible_in_spending;
          if(entity==='plans'){
            const after=JSON.parse(entry.after_data);
            for(const key of ['end_date','occurrences','bank_account_id']){
              if(current[key]===null&&!Object.hasOwn(after,key))delete current[key];
            }
          }
          if(JSON.stringify(current)!==entry.after_data)throw new Problem('Desfaça primeiro alterações posteriores.');
        }
        if(action==='create'){
          if(entity==='plans'&&db.get('SELECT 1 FROM bank_plan_payments WHERE user_id=? AND plan_id=?',user,entity_id))
            throw new Problem('Desfaça os vínculos de pagamento primeiro.');
          db.run('DELETE FROM '+entity+' WHERE id=?',entity_id);
        }
        else{
          const keys=Object.keys(before);
          if(action==='delete')db.run('INSERT INTO '+entity+'('+keys.join(',')+') VALUES('+keys.map(()=>'?').join(',')+')',...keys.map(key=>before[key]));
          else{
            const fields=keys.filter(key=>key!=='id'&&key!=='user_id');
            db.run('UPDATE '+entity+' SET '+fields.map(key=>key+'=?').join(',')+' WHERE id=?',...fields.map(key=>before[key]),entity_id);
          }
        }
      }else throw new Problem('Esta operação não pode ser desfeita.');
      db.run('UPDATE audit SET undone=1 WHERE id=?',operation);
      audit('undo',entity,entity_id,null,{operation});
      return {ok:true};
    });
  }
  function reconcile(accountId:string,reported:number,date:string,apply=false){
    return db.atomic(()=>{
      if(date>today())throw new Problem('Data inválida para a conciliação.');
      const account=postingAccount(accountId,'income');
      const ledger=postingLedger(account);
      if(date<owned('accounts',ledger).start_date)throw new Problem('Data inválida para a conciliação.');
      const provider=account.bank?db.get<{balance:number|null;lastUpdatedAt:string|null;type:string}>(`SELECT a.balance,a.type,l.collected_at lastUpdatedAt
        FROM bank_accounts a JOIN bank_links l ON a.user_id=l.user_id AND a.item_id=l.item_id WHERE a.user_id=? AND a.id=?`,user,account.bank.id):undefined;
      const calculated=account.bank?(linkedBalance(db,user,account.bank.id,ledger,provider,date).balance??0):balance(ledger,date);
      const difference=reported-calculated;
      if(apply&&!account.bank){
        const adjustment=difference?register({account_id:ledger,date,amount:Math.abs(difference),
          kind:difference>0?'adjustment_in':'adjustment_out',description:'Ajuste de saldo informado',origin:'agent'}):null;
        return {calculated,reported,difference,applied:true,account:account.label,operation:adjustment?.operation};
      }
      const lastTx=account.bank?(db.get('SELECT MAX(rowid) last FROM transactions WHERE user_id=? AND account_id=?',user,ledger)?.last??0):null;
      const snapshot=id();
      db.run('INSERT INTO snapshots(id,user_id,account_id,date,reported,calculated,applied_after_tx) VALUES(?,?,?,?,?,?,?)',
        snapshot,user,ledger,date,reported,calculated,lastTx);
      return {calculated,reported,difference,applied:Boolean(account.bank),account:account.label,operation:audit('create','snapshots',snapshot)};
    });
  }
  function statementFilter(filters:schemas.Filters){
    const cardAccount=filters.card_id?owned('cards',filters.card_id).account_id as string:null;
    const conditions=['t.user_id=?','t.voided=0','t.date BETWEEN ? AND ?'];
    const params=[user,filters.from,filters.to];
    for(const account of [filters.account_id,cardAccount]){
      if(account){conditions.push('(t.account_id=? OR t.target_id=?)');params.push(account,account);}
    }
    if(!filters.account_id&&!cardAccount)conditions.push('NOT EXISTS (SELECT 1 FROM linked_ledger_accounts l WHERE l.user_id=t.user_id AND l.account_id=t.account_id)');
    for(const field of ['kind','origin','category_id'] as const){
      if(filters[field]){conditions.push('t.'+field+'=?');params.push(filters[field]!);}
    }
    const conflicting=Boolean(filters.account_id&&cardAccount&&filters.account_id!==cardAccount);
    return {where:conditions.join(' AND '),params,accountId:conflicting?null:filters.account_id||cardAccount,conflicting};
  }
  function transactions(filters:schemas.Filters,limit=50,offset=0){
    const {where,params,accountId}=statementFilter(filters);
    return db.all(`SELECT t.*,a.name account_name,a.type account_type,c.name category_name,c.color category_color,
        destination.name target_name,
        perspective.delta statement_delta,shown.name statement_account_name,
        (SELECT COUNT(*) FROM installments i WHERE i.tx_id=t.id) installment_count
      FROM transactions t JOIN accounts a ON a.id=t.account_id LEFT JOIN categories c ON c.id=t.category_id
      LEFT JOIN accounts destination ON destination.id=t.target_id AND destination.user_id=t.user_id
      LEFT JOIN entries perspective ON perspective.tx_id=t.id AND perspective.account_id=?
      LEFT JOIN accounts shown ON shown.id=perspective.account_id
      WHERE ${where} ORDER BY t.date DESC,t.rowid DESC LIMIT ? OFFSET ?`,accountId,...params,limit,offset);
  }
  function statementOverview(filters:schemas.Filters){
    const {where,params,accountId,conflicting}=statementFilter(filters);
    if(accountId)owned('accounts',accountId);
    const balanceDate=filters.to<today()?filters.to:today();
    const empty=()=>({income:0,benefitCredits:0,received:0,grossSpent:0,refunds:0,spent:0,transferIn:0,transferOut:0});
    const active=conflicting?[]:accounts(balanceDate).filter(a=>accountId?a.id===accountId:a.start_date<=balanceDate);
    const byAccount=active.map(a=>({id:a.id,name:a.name,type:a.type,balance:a.balance as number,...empty()}));
    const lookup=new Map(byAccount.map(a=>[a.id,a]));
    const groups=db.all(`SELECT t.kind,t.account_id,CASE WHEN t.kind='transfer' THEN t.target_id END target_id,SUM(t.amount) amount
      FROM transactions t WHERE ${where} GROUP BY t.kind,t.account_id,CASE WHEN t.kind='transfer' THEN t.target_id END`,...params);
    for(const row of groups){
      const account=lookup.get(row.account_id);
      if(account){
        const spent=expense(row);
        if(row.kind==='income')account.income+=row.amount;
        if(row.kind==='benefit')account.benefitCredits+=row.amount;
        account.received=account.income+account.benefitCredits;
        account.spent+=spent;
        account.grossSpent+=Math.max(0,spent);
        account.refunds+=Math.max(0,-spent);
        if(row.kind==='transfer')account.transferOut+=row.amount;
      }
      const target=lookup.get(row.target_id);
      if(target)target.transferIn+=row.amount;
    }
    const add=(group:typeof byAccount)=>{
      const result={...empty(),balance:0};
      for(const account of group){
        for(const key of Object.keys(result) as (keyof typeof result)[])result[key]+=account[key];
      }
      return result;
    };
    const source=(type:string)=>benefits.includes(type)?'benefits':type==='credit'?'credit':restricted.includes(type)?'other':'cash';
    const bySource=(['cash','credit','benefits','other'] as const).flatMap(key=>{
      const group=byAccount.filter(account=>source(account.type)===key);
      return group.length?[{source:key,...add(group)}]:[];
    });
    const transfers=db.get<{count:number;volume:number;invalid:number}>(`WITH checked AS (
      SELECT t.id,t.amount,COUNT(e.id)=2
        AND SUM(CASE WHEN e.account_id=t.account_id AND e.delta=-t.amount THEN 1 ELSE 0 END)=1
        AND SUM(CASE WHEN e.account_id=t.target_id AND e.delta=t.amount THEN 1 ELSE 0 END)=1
        AND t.account_id<>t.target_id AND src.id IS NOT NULL AND dst.id IS NOT NULL AS valid
      FROM transactions t
      LEFT JOIN accounts src ON src.id=t.account_id AND src.user_id=t.user_id
      LEFT JOIN accounts dst ON dst.id=t.target_id AND dst.user_id=t.user_id
      LEFT JOIN entries e ON e.tx_id=t.id
      WHERE ${where} AND t.kind='transfer' GROUP BY t.id
    ) SELECT COUNT(*) count,COALESCE(SUM(amount),0) volume,
      COALESCE(SUM(CASE WHEN valid THEN 0 ELSE 1 END),0) invalid FROM checked`,...params)!;
    return {period:{from:filters.from,to:filters.to},balanceDate,totals:add(byAccount),accounts:byAccount,sources:bySource,transfers,
      available:availableBalance(active.filter(a=>!restricted.includes(a.type)))};
  }
  function statementTotals(filters:schemas.Filters){
    const {where,params,accountId,conflicting}=statementFilter(filters);
    const groups=db.all(`SELECT t.kind,SUM(t.amount) amount FROM transactions t WHERE ${where} GROUP BY t.kind`,...params);
    const spent=groups.reduce((total,row)=>total+expense(row),0);
    const now=today();
    const balanceDate=filters.to<now?filters.to:now;
    if(!accountId)return {spent,balance:conflicting?null:availableBalance(accounts(balanceDate).filter(a=>!restricted.includes(a.type))),balanceDate,accountFlow:null};
    const account=owned('accounts',accountId);
    const balanceBefore=addDays(filters.from,-1);
    const initialInPeriod=account.start_date>=filters.from&&account.start_date<=balanceDate;
    const opening=balance(accountId,balanceBefore<balanceDate?balanceBefore:balanceDate)+(initialInPeriod?account.initial:0);
    const flow=db.get<{inflow:number;outflow:number}>(`SELECT COALESCE(SUM(CASE WHEN e.delta>0 THEN e.delta ELSE 0 END),0) inflow,
      COALESCE(SUM(CASE WHEN e.delta<0 THEN -e.delta ELSE 0 END),0) outflow
      FROM entries e JOIN transactions t ON t.id=e.tx_id WHERE e.account_id=? AND t.user_id=? AND t.voided=0 AND t.date BETWEEN ? AND ?`,accountId,user,filters.from,balanceDate)!;
    const recorded=db.get<{date:string;reported:number}>('SELECT date,reported FROM snapshots WHERE user_id=? AND account_id=? AND date<=? ORDER BY date DESC,rowid DESC LIMIT 1',user,accountId,balanceDate);
    const reconciliation=recorded?{...recorded,difference:recorded.reported-balance(accountId,recorded.date)}:null;
    return {spent,balance:balance(accountId,balanceDate),balanceDate,accountFlow:{opening,openingDate:initialInPeriod?account.start_date:filters.from<=balanceDate?filters.from:balanceDate,...flow,net:flow.inflow-flow.outflow,reconciliation}};
  }
  function invoices(account:string,asOf=today()){
    owned('accounts',account);
    const rows=db.all(`WITH lines AS (
        SELECT i.invoice,i.due_date,i.amount charge,0 paid FROM installments i JOIN transactions t ON t.id=i.tx_id WHERE t.account_id=? AND t.user_id=? AND t.voided=0 AND t.date<=?
        UNION ALL SELECT invoice,NULL,-amount,0 FROM transactions WHERE account_id=? AND user_id=? AND voided=0 AND kind='refund' AND invoice IS NOT NULL AND date<=?
        UNION ALL SELECT invoice,NULL,0,amount FROM transactions WHERE target_id=? AND user_id=? AND voided=0 AND kind='invoice_payment' AND invoice IS NOT NULL AND date<=?
      ) SELECT invoice,MAX(due_date) due_date,SUM(charge) total,SUM(paid) paid,MAX(0,SUM(charge)-SUM(paid)) open FROM lines GROUP BY invoice ORDER BY invoice`,account,user,asOf,account,user,asOf,account,user,asOf);
    let credit=0;
    return rows.map(row=>{
      const due=row.total-row.paid-credit;
      credit=Math.max(0,-due);
      return {...row,open:Math.max(0,due),credit} as Row;
    });
  }
  function cards(asOf=today()){
    return list('cards').map(c=>{
      const used=Math.max(0,-balance(c.account_id,asOf));
      return {...c,used,available:Math.max(0,c.limit_total-used),configured_available:Math.max(0,c.limit_user-used),
        invoices:invoices(c.account_id,asOf).map(i=>({...i,due_date:i.due_date||monthDate(i.invoice,c.due)}))} as Row;
    });
  }
  function paidSchedules(on='9999-12-31'){
    const local=db.all<{schedule_key:string}>('SELECT schedule_key FROM transactions WHERE user_id=? AND voided=0 AND date<=? AND schedule_key IS NOT NULL',user,on);
    const linked=db.all<{schedule_key:string}>("SELECT plan_id||':'||due_date schedule_key FROM bank_plan_payments WHERE user_id=? AND paid_date<=?",user,on);
    return new Set([...local,...linked].map(row=>row.schedule_key));
  }
  function plans(on=today()){
    const paid=paidSchedules(on);
    return list('plans').map(plan=>{
      const lastDate=plan.bank_account_id&&plan.frequency==='once'?plan.date:
        lastScheduleDate({date:plan.date,frequency:plan.frequency,interval_days:plan.interval_days,end_date:plan.end_date,occurrences:plan.occurrences});
      const ended=lastDate&&(lastDate<on||paid.has(plan.id+':'+lastDate));
      return {...plan,account_id:plan.bank_account_id??plan.account_id,last_date:lastDate,status:ended?'ended':plan.active?'active':'paused'} as Row;
    });
  }
  function scheduled(from:string,to:string){
    const result:Row[]=[];
    for(const plan of list('plans').filter(plan=>plan.active&&plan.date<=to)){
      const schedule={date:plan.date,frequency:plan.frequency,interval_days:plan.interval_days};
      const end=plan.end_date&&plan.end_date<to?plan.end_date:to;
      for(let i=scheduleIndex(schedule,from);i<(plan.occurrences??Infinity);i++){
        const date=scheduleDate(schedule,i);
        if(!date||date>end)break;
        const schedule_key=plan.id+':'+date;
        if(date>=from)result.push({...plan,account_id:plan.bank_account_id??plan.account_id,date,schedule_key});
      }
    }
    return result.sort((a,b)=>a.date.localeCompare(b.date));
  }
  function upcoming(from:string,to:string){
    const settled=paidSchedules();
    return scheduled(from,to).filter(row=>!settled.has(row.schedule_key));
  }
  function bankPaymentOptions(planId:string,date:string){
    const plan=upcoming(date,date).find(row=>row.id===planId&&row.bank_account_id);
    if(!plan)throw new Problem('Compromisso vinculado indisponível.',404);
    return db.all<{id:string;date:string;description:string;amount:number}>(`SELECT t.id,substr(t.date,1,10) date,t.description,t.amount
      FROM bank_transactions t WHERE t.user_id=? AND t.account_id=? AND t.direction=?
      AND t.currency_code='BRL' AND t.status IS NOT 'PENDING' AND t.date>=? AND t.date<?
      AND NOT EXISTS (SELECT 1 FROM bank_plan_payments p WHERE p.user_id=t.user_id AND p.account_id=t.account_id AND p.transaction_id=t.id)
      ORDER BY (t.amount=?) DESC,t.date DESC LIMIT 100`,
      user,plan.bank_account_id,plan.kind==='income'?'in':'out',addDays(date,-30),today()+'T~',plan.amount);
  }
  function realize(planId:string,date:string,amount?:number,bankTransactionId?:string){
    if(bankTransactionId)return db.atomic(()=>{
      const payment=bankPaymentOptions(planId,date).find(row=>row.id===bankTransactionId);
      if(!payment)throw new Problem('Movimentação bancária indisponível para este compromisso.',404);
      const plan=owned('plans',planId);
      db.run('INSERT INTO bank_plan_payments VALUES(?,?,?,?,?,?)',user,planId,date,plan.bank_account_id,payment.id,payment.date);
      return {id:payment.id,operation:audit('create','bank_plan_payments',planId,null,{plan_id:planId,due_date:date,transaction_id:payment.id})};
    });
    const plan=upcoming(date,date).find(row=>row.id===planId);
    if(!plan)throw new Problem('Compromisso indisponível.',404);
    if(plan.bank_account_id)throw new Problem('Selecione o pagamento já recebido no extrato bancário para dar baixa.');
    const fixed=(plan.end_date||plan.occurrences)&&['expense','credit'].includes(plan.kind);
    return register({...plan,amount:amount??plan.amount,origin:'calendar',behavior:fixed?'fixed':plan.frequency==='once'?'exceptional':'recurring'});
  }
  function goals(){
    return db.all(`SELECT g.*,COALESCE(SUM(c.delta),0) saved FROM goals g LEFT JOIN contributions c ON c.goal_id=g.id AND c.voided=0 WHERE g.user_id=? GROUP BY g.id ORDER BY g.rowid DESC`,user)
      .map(g=>{
        const reserveAccount=Boolean(g.account_id&&owned('accounts',g.account_id).type==='reserve');
        const saved=reserveAccount?Math.max(0,balance(g.account_id)):g.saved;
        return {...g,saved,reserveAccount,percent:Math.min(100,Math.round(saved/g.target*100)),estimate:saved>=g.target?today():g.monthly&&g.status==='active'?addMonths(today(),Math.ceil((g.target-saved)/g.monthly)):null,
          contributions:db.all('SELECT * FROM contributions WHERE goal_id=? AND voided=0 ORDER BY date DESC,rowid DESC',g.id)} as Row;
      });
  }
  function contribute(goalId:string,accountId:string,delta:number,date=today()){
    return db.atomic(()=>{
      schemas.cents.parse(delta);schemas.date.parse(date);
      const g=owned('goals',goalId);
      const a=accounts().find(a=>a.id===accountId);
      if(!delta||date>today()||!a||a.archived||restricted.includes(a.type)||date<a.start_date)throw new Problem('Revise a conta, a data e o valor.');
      if(delta>0&&(g.status!=='active'||(g.account_id&&g.account_id!==accountId)||delta>a.balance-a.reserved))throw new Problem('A meta ou o saldo livre não permite este aporte.');
      const total=db.get('SELECT COALESCE(SUM(delta),0) total FROM contributions WHERE goal_id=? AND account_id=? AND voided=0',goalId,accountId)?.total||0;
      if(total+delta<0)throw new Problem('Retirada maior que o valor reservado nesta conta.');
      const contribution=id();
      db.run('INSERT INTO contributions(id,user_id,goal_id,account_id,date,delta) VALUES(?,?,?,?,?,?)',contribution,user,goalId,accountId,date,delta);
      return {operation:audit('create','contributions',contribution)};
    });
  }
  function benefitCycles(on=today()){
    return accounts(on).filter(a=>benefits.includes(a.type)).map(a=>{
      const cycle=cycleBounds(on,a.cycle);
      const calendar=range('month',1,on);
      const spent=(from:string,to:string)=>transactions({from,to,account_id:a.id},-1).reduce((total,row)=>total+expense(row),0);
      const consumption=spent(cycle.from,on);
      const average=Math.round(Math.max(0,consumption)/(1+Math.round((Date.parse(on)-Date.parse(cycle.from))/864e5)));
      const recharge=upcoming(on,addDays(on,62)).find(p=>p.account_id===a.id&&p.kind==='benefit')??null;
      const lastCredit=db.get("SELECT date,amount FROM transactions WHERE user_id=? AND account_id=? AND kind='benefit' AND date<=? AND voided=0 ORDER BY date DESC,rowid DESC LIMIT 1",user,a.id,on)??null;
      return {...a,cycle,calendar,consumption,calendarConsumption:spent(calendar.from,on),average,daysLeft:average?Math.floor(Math.max(0,a.balance)/average):null,recharge,lastCredit,
        spentSinceCredit:lastCredit?spent(lastCredit.date,on):null} as Row;
    });
  }
  function budgets(on=today()){
    return list('budgets').map(b=>{
      const bounds=b.period==='daily'?{from:on,to:on}:range(b.period==='weekly'?'week':'month',1,on);
      const spent=transactions({...bounds,account_id:b.account_id??undefined,category_id:b.category_id??undefined},-1)
        .filter(t=>!benefits.includes(t.account_type)).reduce((total,t)=>total+expense(t),0);
      return {...b,spent,remaining:b.amount-spent,range:bounds} as Row;
    });
  }
  function summary(filters:schemas.Filters){
    const asOf=filters.to<today()?filters.to:today();
    const cardAccount=filters.card_id?owned('cards',filters.card_id).account_id:null;
    const balances=accounts(asOf);
    const benefitBalances=balances.filter(a=>benefits.includes(a.type)&&!a.archived&&a.start_date<=asOf)
      .map(a=>({id:a.id,name:a.name,type:a.type,balance:a.balance}));
    const selected=balances.filter(a=>(!filters.account_id||a.id===filters.account_id)&&(!cardAccount||a.id===cardAccount));
    const selectedIds=new Set(selected.map(a=>a.id));
    const liquid=selected.filter(a=>isLiquidAccountType(a.type));
    const liquidIds=new Set(liquid.map(a=>a.id));
    const rows=transactions(filters,-1);
    const category=new Map<string,Row>();
    const daily=new Map<string,Row>();
    const behavior:Row={fixed:0,variable:0,recurring:0,exceptional:0};
    let income=0,expenses=0,cashIncome=0,cashExpense=0,foodMoney=0,foodCredit=0,foodBenefit=0,foodBenefitCredits=0,groceries=0;
    for(const t of rows){
      const received=t.kind==='income'?t.amount:0;
      const spent=expense(t);
      const freeAccount=liquidIds.has(t.account_id);
      const cashReceived=freeAccount?received:0;
      const cashSpent=freeAccount?(['invoice_payment','loan_payment'].includes(t.kind)?t.amount:['expense','refund'].includes(t.kind)?spent:0):0;
      const point=daily.get(t.date)||{date:t.date,income:0,expenses:0,cashIncome:0,cashExpense:0};
      point.income+=received;point.expenses+=spent;point.cashIncome+=cashReceived;point.cashExpense+=cashSpent;daily.set(t.date,point);
      income+=received;expenses+=spent;cashIncome+=cashReceived;cashExpense+=cashSpent;
      if(t.kind==='benefit')foodBenefitCredits+=t.amount;
      if(spent){
        const name=t.category_name||'Não classificados';
        const entry=category.get(name)||{name,color:t.category_color||'#9bafa6',value:0};
        entry.value+=spent;category.set(name,entry);behavior[t.behavior]+=spent;
        const food=foodCategory(name);
        if(food==='Supermercado')groceries+=spent;
        if(benefits.includes(t.account_type))foodBenefit+=spent;
        else if(food){
          if(t.account_type==='credit')foodCredit+=spent;
          else if(liquidIds.has(t.account_id))foodMoney+=spent;
        }
      }
    }
    const available=availableBalance(liquid);
    const reserved=sum(selected,'reserved')+sum(selected.filter(a=>a.type==='reserve'),'balance');
    const benefit=sum(selected.filter(a=>benefits.includes(a.type)),'balance');
    const assets=selected.filter(a=>!benefits.includes(a.type));
    const netWorth=sum(assets,'balance');
    const debt=-sum(assets.filter(a=>liabilities.includes(a.type)&&a.balance<0),'balance');
    const essential=rows.filter(t=>t.essential).reduce((total,t)=>total+expense(t),0);
    const nonEssential=expenses-essential;
    const invoices=cards(asOf).filter(c=>selectedIds.has(c.account_id)).flatMap(c=>c.invoices.map((i:Row)=>({...i,card:c.name,account_id:c.account_id})));
    const projected=upcoming(asOf<today()?asOf:today(),addDays(asOf,60)).filter(p=>selectedIds.has(p.account_id)&&(!filters.category_id||p.category_id===filters.category_id)&&(!filters.kind||p.kind===filters.kind));
    const nextIncome=projected.find(p=>p.kind==='income'&&liquidIds.has(p.account_id))??null;
    const until=nextIncome?.date||addDays(asOf,30);
    const plannedOut=sum(projected.filter(p=>p.kind==='expense'&&liquidIds.has(p.account_id)&&p.date<=until),'amount');
    const owed=sum(invoices.filter(i=>i.due_date<=until),'open');
    const initial=new Map<string,number>();
    for(const a of assets.filter(a=>a.start_date>=filters.from&&a.start_date<=asOf))initial.set(a.start_date,(initial.get(a.start_date)||0)+a.initial);
    const deltas=new Map<string,number>();
    const assetIds=new Set(assets.map(a=>a.id));
    for(const movement of db.all(`SELECT t.date,e.account_id,SUM(e.delta) delta FROM entries e JOIN transactions t ON t.id=e.tx_id WHERE t.user_id=? AND t.voided=0 AND t.date BETWEEN ? AND ? GROUP BY t.date,e.account_id`,user,filters.from,asOf)){
      if(assetIds.has(movement.account_id))deltas.set(movement.date,(deltas.get(movement.date)||0)+movement.delta);
    }
    let running=netWorth-[...initial.values(),...deltas.values()].reduce((total,n)=>total+n,0);
    const timeline=[];
    const weekly=new Map<string,Row>();
    const monthly=new Map<string,Row>();
    for(let date=filters.from;date<=filters.to;date=addDays(date,1)){
      running+=(initial.get(date)||0)+(deltas.get(date)||0);
      const point={...daily.get(date)||{date,income:0,expenses:0,cashIncome:0,cashExpense:0},balance:date<=asOf?running:null} as Row;
      timeline.push(point);
      for(const [group,period] of [[weekly,range('week',1,date).from],[monthly,date.slice(0,7)]] as const){
        const total=group.get(period)||{date:period,income:0,expenses:0,cashIncome:0,cashExpense:0,balance:null};
        total.income+=point.income;total.expenses+=point.expenses;total.cashIncome+=point.cashIncome;total.cashExpense+=point.cashExpense;
        if(point.balance!==null)total.balance=point.balance;
        group.set(period,total);
      }
    }
    const savingCapacity=income-expenses+foodBenefit;
    const health={liquidity:cashExpense>0?available/cashExpense:null,debtToIncome:income>0?debt/income:null,savingsRate:income>0?savingCapacity/income:null,reserveCoverage:cashExpense>0?reserved/cashExpense:null,commitment:income>0?(plannedOut+owed)/income:null};
    return {filters,income,expenses,cashIncome,cashExpense,essential,nonEssential,available,benefit,benefitBalances,reserved,netWorth,debt,openInvoices:sum(invoices,'open'),plannedOut,projection:available-plannedOut-owed,nextIncome,until,savingCapacity,foodMoney,foodCredit,foodBenefit,foodBenefitCredits,groceries,accounts:selected,goals:goals(),category:[...category.values()].sort((a,b)=>b.value-a.value),behavior,timeline,weekly:[...weekly.values()],monthly:[...monthly.values()],latest:rows.slice(0,8),invoices,projected,budgets:budgets(asOf),health,historyDays:daily.size};
  }
  function foodSpending(filters:schemas.Filters){
    const summaryData=summary(filters);
    const asOf=filters.to<today()?filters.to:today();
    const accountIds=new Set(summaryData.accounts.map(account=>account.id));
    const cycles=benefitCycles(asOf).filter(account=>accountIds.has(account.id)).map(account=>({
      account:account.name,from:account.cycle.from,to:account.cycle.to,through:asOf,spent:account.consumption
    }));
    return {period:{from:filters.from,to:filters.to,through:asOf},inclusive:true,
      spending:{cash:summaryData.foodMoney,credit:summaryData.foodCredit,benefits:summaryData.foodBenefit,total:summaryData.foodMoney+summaryData.foodCredit+summaryData.foodBenefit},currentBenefitCycles:cycles};
  }
  function alertSettings(){
    const configs=new Map(list('alert_rules').map(rule=>[rule.kind,rule]));
    return schemas.alertKind.options.map(kind=>{
      const rule=configs.get(kind);
      return {kind,title:schemas.alertDefaults[kind].title,threshold:rule?.threshold??schemas.alertDefaults[kind].threshold,
        frequency:rule?.frequency??24,enabled:rule?.enabled!==0,customized:Boolean(rule)};
    });
  }
  function changeAlert(kind:schemas.AlertKind,changes:z.infer<typeof schemas.alertChanges>){
    return db.atomic(()=>{
      if(changes.threshold!==undefined&&['goal','reconcile'].includes(kind))
        throw new Problem('Este alerta não utiliza limiar.');
      const rule=list('alert_rules').find(row=>row.kind===kind);
      const saved=save('alert_rules',{
        kind,threshold:rule?.threshold??schemas.alertDefaults[kind].threshold,
        frequency:rule?.frequency??24,enabled:rule?.enabled!==0,...changes
      },rule?.id);
      return {...saved,title:schemas.alertDefaults[kind].title};
    });
  }
  function alerts(){
    const s=summary(range());
    const configs=Object.fromEntries(alertSettings().map(rule=>[rule.kind,rule])) as Record<schemas.AlertKind,ReturnType<typeof alertSettings>[number]>;
    const threshold=(kind:schemas.AlertKind)=>configs[kind].threshold;
    const rows:Row[]=[];
    const emit=(kind:schemas.AlertKind,priority:string,title:string,detail:string,ref='')=>{
      if(configs[kind].enabled)rows.push({id:kind+':'+ref,kind,priority,title,detail,frequency:configs[kind].frequency});
    };
    if(s.accounts.some(a=>!a.archived&&!restricted.includes(a.type))&&s.available<=threshold('cash'))emit('cash','attention','Saldo livre baixo','Confira os compromissos próximos.');
    for(const b of benefitCycles())if(!b.archived&&(b.balance<=threshold('benefit')||(b.daysLeft!==null&&b.daysLeft<4)))emit('benefit','attention',b.name+' pode acabar em breve','Confira a próxima recarga.',b.id);
    for(const b of s.budgets)if(b.spent>b.amount+threshold('budget'))emit('budget','attention','Orçamento excedido',b.name,b.id);
    for(const i of s.invoices)if(i.open>0&&i.due_date<=addDays(today(),threshold('invoice')))emit('invoice',i.due_date<today()?'critical':'attention','Fatura de '+i.card,i.due_date,i.account_id+i.invoice);
    if(s.projection<threshold('projection'))emit('projection','critical','Risco de saldo negativo','A projeção até '+s.until+' ficou abaixo do limite.');
    for(const g of s.goals)if(g.status==='active'&&g.deadline&&g.deadline<today()&&g.saved<g.target)emit('goal','attention','Meta atrasada',g.name,g.id);
    for(const a of s.accounts.filter(a=>!a.archived)){
      if(a.difference)emit('reconcile','attention','Saldo a conciliar',a.name,a.id);
      if((a.reported_date||a.start_date)<addDays(today(),-threshold('stale')))emit('stale','info','Saldo sem atualização recente',a.name,a.id);
    }
    if(s.health.commitment!==null&&s.health.commitment*100>threshold('commitment'))emit('commitment','attention','Renda comprometida','Compare os compromissos com a renda do período.');
    const last=summary(range('month',1,addMonths(today(),-1)+'-15'));
    if(last.historyDays>=7&&s.historyDays>=7&&last.expenses>0&&s.expenses>last.expenses*(1+threshold('unusual')/100))emit('unusual','attention','Despesas acima do mês anterior','Veja a evolução por categoria.');
    if(last.behavior.recurring>0&&s.behavior.recurring>last.behavior.recurring*1.15)emit('recurring','attention','Aumento nas despesas recorrentes','Compare as assinaturas e outros compromissos.');
    for(const p of s.projected.filter(p=>p.kind==='expense'&&p.frequency!=='once'&&p.date<=addDays(today(),threshold('recurring'))).slice(0,12))emit('recurring','info','Despesa recorrente próxima',p.description+' · '+p.date,p.schedule_key);
    if(s.historyDays>=7&&s.savingCapacity>threshold('saving'))emit('saving','info','Possível margem para economizar','Confira os compromissos e o saldo livre.');
    return rows;
  }
  function simulate({purchase=0,monthly=0,months=1,scenario='realistic'}: {purchase?:number;monthly?:number;months?:number;scenario?:string}){
    const s=summary(range());
    const factor=scenario==='optimistic'?90:scenario==='conservative'?115:100;
    return {afterPurchase:s.projection-purchase-Math.round(s.plannedOut*(factor-100)/100),newSavings:monthly*months,goals:s.goals.map(g=>({name:g.name,current:g.saved,target:g.target,simulated:g.saved+monthly*months}))};
  }
  return {owned,list,save,archive,removeMemory,editResource,removeResource,balance,accounts,classify,postingAccount,register,correct,reverse,undo,reconcile,transactions,statementTotals,statementOverview,invoices,cards,plans,scheduled,upcoming,paidSchedules,bankPaymentOptions,realize,goals,contribute,benefitCycles,budgets,summary,foodSpending,alertSettings,changeAlert,alerts,simulate,audit};
}
export type Finance=ReturnType<typeof finance>;

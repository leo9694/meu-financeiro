import {addDays,addMonths,monthDate,range} from './calendar';
import {listBankCache} from './bank-cache';
import {expense,finance,isLiquidAccountType} from './finance';
import {commonExpenseCategory,marketCategories,standardCategories,standardSpendingCategory} from './spending-types';
import {normalize,today,type Db} from './db';
import type {Filters} from './contracts';
import {bankClassification,bankClassificationRules} from './bank-classification';
import {foodCategory} from './food-categories';
import {linkedBalance} from './linked-balance';

type BankRow={id:string;account_id:string;date:string;description:string;amount:number;direction:'in'|'out';status:string|null;
  currency_code:string;operation_type:string|null;category:string|null;reference:string|null};
type Totals={income:number;benefitCredits:number;received:number;grossSpent:number;refunds:number;spent:number;transferIn:number;transferOut:number;balance:number};
type StatementAccount=Totals&{id:string;name:string;type:string};
type LinkedPosting=Record<string,any>&{account_id:string;account_name:string;income:number;grossSpent:number;refunds:number;transferIn:number;transferOut:number;cashExpense:number};
const empty=(balance=0):Totals=>({income:0,benefitCredits:0,received:0,grossSpent:0,refunds:0,spent:0,transferIn:0,transferOut:0,balance});
const genericBankCategories=new Set(['','other','others','outros','uncategorized','unclassified','general','shopping','services','food','food and drink','food and drinks','alimentacao','payment','payments','pix','transfer','transfers']);
export const isGenericBankCategory=(name:string|null|undefined)=>genericBankCategories.has(normalize(name??''));

export function combinedFinance(db:Db,user:string,filters:Filters,includeBank=true,includeLocal=true){
  const f=finance(db,user);
  const bank=listBankCache(db,user);
  const mappings=includeLocal?db.all<{account_id:string;bank_account_id:string;name:string;institution:string}>(`SELECT l.account_id,l.bank_account_id,a.name,a.institution
    FROM linked_ledger_accounts l JOIN accounts a ON a.id=l.account_id AND a.user_id=l.user_id WHERE l.user_id=?`,user):[];
  const selectedBank=bank.accounts.some(a=>a.id===filters.account_id)||mappings.some(a=>a.bank_account_id===filters.account_id);
  const localFilters=selectedBank?{...filters,account_id:undefined}:filters;
  const localRows=selectedBank||!includeLocal?[]:f.transactions(localFilters,-1).map((row):typeof row=>{
    if(row.category_id||!['expense','credit'].includes(row.kind))return row;
    const inferred=commonExpenseCategory(row.merchant||row.description);
    return inferred?{...row,category_name:inferred}:row;
  });
  const balanceDate=filters.to<today()?filters.to:today();
  const hasCurrentBalance=balanceDate===today();
  const relevantMappings=filters.card_id?[]:mappings.filter(mapping=>!filters.account_id||filters.account_id===mapping.bank_account_id);
  const effective=new Map(relevantMappings.map(mapping=>[mapping.bank_account_id,linkedBalance(db,user,mapping.bank_account_id,mapping.account_id,
    bank.accounts.find(account=>account.id===mapping.bank_account_id),balanceDate)]));
  const bankAccounts=includeBank?bank.accounts.filter(a=>(!filters.account_id||a.id===filters.account_id)&&!filters.card_id&&(!filters.origin||filters.origin==='import')):[];
  const bankById=new Map(bankAccounts.map(a=>[a.id,a]));
  const allBankRows=bankAccounts.length?db.all<BankRow>(`SELECT id,account_id,date,description,amount,direction,status,currency_code,
    operation_type,category,reference FROM bank_transactions WHERE user_id=? AND date>=? AND date<?
    ORDER BY date DESC,id DESC`,user,filters.from,filters.to+'T~'):[];
  const references=new Map<string,BankRow[]>();
  for(const row of allBankRows){
    if(!row.reference||!['PIX','TED','DOC','TRANSFERENCIA_MESMA_INSTITUICAO'].includes(row.operation_type??''))continue;
    const key=row.reference+'|'+row.currency_code+'|'+row.amount;
    const group=references.get(key)??[];
    group.push(row);references.set(key,group);
  }
  const transfers=new Map<BankRow,BankRow>();
  for(const pair of references.values()){
    const [a,b]=pair;
    if(pair.length===2&&a.account_id!==b.account_id&&a.direction!==b.direction&&a.date.slice(0,10)===b.date.slice(0,10)){
      transfers.set(a,b);transfers.set(b,a);
    }
  }
  const categories=new Map(f.list('categories').map(c=>[normalize(c.name),c]));
  const categoriesById=new Map([...categories.values()].map(c=>[c.id,c]));
  const bankRules=bankClassificationRules(db,user);
  const classification=bankClassification(db,user,bankRules);
  const ruleKey=(rule:typeof bankRules[number],month:string)=>JSON.stringify([rule.account_id,rule.pattern,rule.amount,month]);
  const localAccounts=new Map(f.list('accounts').map(a=>[a.id,a]));
  const comparable=new Map<string,typeof localRows>();
  const matchedBankPayments=new Map<string,string>();
  const signature=(date:string,amount:number,description:string,institution:string,direction:string)=>
    [date,amount,normalize(description),normalize(institution),direction].join('|');
  const linkedRows:LinkedPosting[]=relevantMappings
    .flatMap(mapping=>f.transactions({...filters,account_id:mapping.account_id},-1).map(row=>{
      const account=bank.accounts.find(a=>a.id===mapping.bank_account_id);
      const income=row.kind==='income'?row.amount:0;
      const grossSpent=row.kind==='expense'?row.amount:0;
      const category_name=row.category_name??(grossSpent?commonExpenseCategory(row.merchant||row.description):null);
      return {...row,account_id:mapping.bank_account_id,account_name:account?account.institution+' · '+account.name:mapping.name,
        category_name,source:'Registro local',currencyCode:'BRL',pending:false,readOnly:false,
        fixedRule:null,income,grossSpent,refunds:0,transferIn:0,transferOut:0,cashExpense:grossSpent};
    }));
  for(const row of localRows){
    const account=localAccounts.get(row.account_id);
    const name=account?.institution||account?.name;
    if(!name||!['income','expense','credit','refund'].includes(row.kind))continue;
    const key=signature(row.date,row.amount,row.description,name,['income','refund'].includes(row.kind)?'in':'out');
    const matches=comparable.get(key)??[];
    matches.push(row);
    comparable.set(key,matches);
  }
  const visibleLinked=new Map(linkedRows.map(row=>[row.id,row]));
  const bankRows=allBankRows.flatMap(row=>{
    const account=bankById.get(row.account_id);
    if(!account)return [];
    const day=row.date.slice(0,10);
    const description=normalize(row.description);
    const operation=normalize(row.operation_type??'');
    const pair=transfers.get(row);
    const isBill=/^pagamento( (de )?(fatura|cartao))?$/.test(operation)
      ||/\b(pagamento|pagto|pgto) ((da|de|do) )?(fatura|cartao)\b/.test(description)
      ||account.type==='CREDIT'&&/^(pagamento|pagto|pgto) (recebido|efetuado)/.test(description);
    const override=classification(row);
    const inferred=pair||normalize(row.category??'')==='same person transfer'?'transfer':isBill?'invoice_payment':/\b(estorno|cashback|reembolso)\b/.test(operation+' '+description)&&row.direction==='in'
      ?'refund':row.direction==='out'?account.type==='CREDIT'?'credit':'expense':account.type==='CREDIT'?'adjustment_in':'income';
    const type=override.treatment==='expense'&&account.type==='CREDIT'?'credit':override.treatment??inferred;
    const canInfer=['expense','credit'].includes(type)&&!override.category_id&&isGenericBankCategory(row.category);
    const inferredCategory=(canInfer?commonExpenseCategory(row.description):null)??foodCategory(row.category)??row.category;
    const category=override.category_id?categoriesById.get(override.category_id):categories.get(normalize(inferredCategory??''));
    if(filters.kind&&type!==filters.kind||filters.category_id&&filters.category_id!==category?.id)return [];
    const key=signature(day,row.amount,row.description,account.institution,row.direction);
    const fixed=override.behavior==='fixed'||standardSpendingCategory(category?.name??inferredCategory)==='fixed';
    const fixedRule=override.rule&&fixed&&row.direction==='out'?ruleKey(override.rule,day.slice(0,7)):null;
    const pairedLocal=effective.get(row.account_id)?.matched.get(row.id);
    const linkedDuplicate=['income','expense'].includes(type)&&pairedLocal?visibleLinked.get(pairedLocal.id):undefined;
    const duplicate=row.currency_code==='BRL'?linkedDuplicate??comparable.get(key)?.pop():undefined;
    if(duplicate){
      if(fixedRule&&['expense','credit'].includes(type))
        matchedBankPayments.set(duplicate.id,fixedRule);
      return [];
    }
    const realized=day<=balanceDate&&(row.status!=='PENDING'||account.type==='CREDIT'&&['credit','refund'].includes(type));
    const target=pair&&bank.accounts.find(a=>a.id===pair.account_id);
    return [{id:'bank:'+account.id+':'+row.id,date:day,description:override.description??row.description,originalDescription:row.description,kind:type,amount:row.amount,
      account_id:account.id,account_name:account.institution+' · '+account.name,account_type:account.type==='CREDIT'?'credit':'bank',category_name:category?.name??inferredCategory,
      target_name:target&&row.direction==='out'?target.institution+' · '+target.name:null,
      category_color:category?.color??'#9bafa6',source:'Open Finance',origin:null,readOnly:true,canClassify:true,currencyCode:row.currency_code,
      category_id:category?.id??null,behavior:override.behavior??'variable',classificationSource:override.classificationSource,note:override.note,matchedTransfer:Boolean(pair),
      pending:row.status==='PENDING',fixedRule,statement_delta:row.direction==='out'?-row.amount:row.amount,
      grossSpent:realized&&['expense','credit'].includes(type)&&row.currency_code==='BRL'?row.amount:0,
      income:realized&&type==='income'&&row.currency_code==='BRL'?row.amount:0,
      refunds:realized&&type==='refund'&&row.currency_code==='BRL'?row.amount:0,
      transferIn:realized&&type==='transfer'&&row.direction==='in'&&row.currency_code==='BRL'?row.amount:0,
      transferOut:realized&&type==='transfer'&&row.direction==='out'&&row.currency_code==='BRL'?row.amount:0,
      cashExpense:realized&&account.type!=='CREDIT'&&row.currency_code==='BRL'
        ?row.direction==='out'&&['expense','invoice_payment'].includes(type)?row.amount:type==='refund'?-row.amount:0:0}];
  });
  const accountRows=[...bankRows,...linkedRows];
  const rows=[...localRows,...accountRows].sort((a,b)=>b.date.localeCompare(a.date));
  function spendingRows(){
    return rows.flatMap(row=>{
      const net=row.readOnly?row.grossSpent-row.refunds:expense(row);
      return net?[{
        id:row.id,description:row.description,date:row.date,amount:row.amount,kind:row.kind,account_name:row.account_name,
        source:row.source,currencyCode:row.currencyCode,statement_delta:row.statement_delta,pending:row.pending,
        category_id:row.category_id,category_name:row.category_name,account_type:row.account_type,
        behavior:row.behavior,net
      }]:[];
    });
  }
  const customCategories=f.list('categories').filter(category=>category.visible_in_spending&&!standardSpendingCategory(category.name));
  const customIds=new Set(customCategories.map(category=>category.id));
  function categorySpendingRows(group?:string){
    return spendingRows().flatMap(row=>{
      const standard=standardSpendingCategory(row.category_name);
      const category=customIds.has(row.category_id)?row.category_id:
        standard==='market_regular'&&['food','meal'].includes(row.account_type)?'market_benefit':
        standard??(row.behavior==='fixed'?'fixed':'variable');
      const parent=category==='market_regular'||category==='market_benefit'?'market':category;
      return !group||group===category||group===parent?[{...row,category,parent}]:[];
    });
  }
  function spendingCategories(){
    const totals=new Map<string,number>();
    for(const row of categorySpendingRows())totals.set(row.category,(totals.get(row.category)??0)+row.net);
    const divider=marketCategories.map(category=>({...category,value:totals.get(category.id)??0}));
    return [
      ...standardCategories.map(group=>group.id==='market'
        ?{...group,value:divider.reduce((total,row)=>total+row.value,0),children:divider}
        :{...group,value:totals.get(group.id)??0,children:[]}),
      ...customCategories.map(category=>({id:category.id,label:category.name,value:totals.get(category.id)??0,children:[]}))
    ];
  }
  function fixedExpenses(){
    type FixedExpense={id:string;description:string;date:string;amount:number|null;paid:boolean;estimated?:boolean};
    const registered=new Map<string,FixedExpense>();
    const cardAccount=filters.card_id?f.owned('cards',filters.card_id).account_id:null;
    const relevantLocalAccount=(account:string)=>(!filters.account_id||account===filters.account_id)&&(!cardAccount||account===cardAccount);
    const localSeriesKey=(row:{account_id:string;description:string})=>JSON.stringify([row.account_id,normalize(row.description)]);
    const localSeries=new Set<string>();
    if(!filters.origin||filters.origin==='calendar'){
      const paid=f.paidSchedules(balanceDate);
      for(const plan of f.scheduled(filters.from,filters.to)){
        if(plan.frequency==='once'||!['expense','credit'].includes(plan.kind))continue;
        if((plan.bank_account_id&&!bankById.has(plan.bank_account_id))||(selectedBank&&!plan.bank_account_id)
          ||(filters.account_id&&plan.account_id!==filters.account_id)||(cardAccount&&plan.account_id!==cardAccount)
          ||(filters.category_id&&plan.category_id!==filters.category_id)||(filters.kind&&plan.kind!==filters.kind))continue;
        registered.set(plan.schedule_key,{id:plan.schedule_key,description:plan.description,date:plan.date,
          amount:plan.amount,paid:paid.has(plan.schedule_key),estimated:Boolean(plan.estimated)});
      }
    }
    if(!selectedBank){
      const existing=new Set(f.list('plans').filter(plan=>plan.account_id&&plan.frequency!=='once').map(plan=>localSeriesKey({account_id:plan.account_id,description:plan.description})));
      const evidence=db.all<{account_id:string;description:string;date:string;kind:string;amount:number;category_id:string;category_name:string;origin:string;behavior:string}>(`SELECT t.account_id,t.description,t.date,t.kind,t.amount,t.category_id,t.origin,t.behavior,c.name category_name
        FROM transactions t LEFT JOIN categories c ON c.user_id=t.user_id AND c.id=t.category_id
        WHERE t.user_id=? AND t.voided=0 AND t.schedule_key IS NULL AND t.kind IN ('expense','credit')
        AND t.date<=? AND (t.behavior='fixed' OR t.category_id IS NOT NULL) ORDER BY t.date,t.rowid`,user,filters.to);
      for(const row of evidence){
        if(!relevantLocalAccount(row.account_id)||(filters.kind&&row.kind!==filters.kind)||(filters.origin&&row.origin!==filters.origin)
          ||(filters.category_id&&row.category_id!==filters.category_id)
          ||(row.behavior!=='fixed'&&standardSpendingCategory(row.category_name)!=='fixed'))continue;
        const key=localSeriesKey(row);
        if(existing.has(key))continue;
        localSeries.add(key);
        const start=(row.date>filters.from?row.date:filters.from).slice(0,7);
        for(let month=start;month<=filters.to.slice(0,7);month=addMonths(month,1)){
          const id=key+month;
          const due=monthDate(month,Number(row.date.slice(-2)));
          if(due<filters.from||due>filters.to)continue;
          registered.set(id,{id,description:row.description,date:due,amount:row.amount,
            paid:false,estimated:!row.date.startsWith(month)});
        }
      }
    }
    const fixedRules=bankRules.filter(rule=>{
      const account=bankById.get(rule.account_id);
      if(!account||account.currencyCode!=='BRL'||rule.direction!=='out'||rule.start_date>filters.to
        ||(rule.treatment&&rule.treatment!=='expense')||(filters.kind&&filters.kind!==(account.type==='CREDIT'?'credit':'expense'))
        ||(filters.category_id&&rule.category_id!==filters.category_id))return false;
      return rule.behavior==='fixed'||standardSpendingCategory(categoriesById.get(rule.category_id)?.name)==='fixed';
    });
    const history=new Map<typeof bankRules[number],{date:string;description:string;amount:number}[]>();
    if(fixedRules.length){
      const selected=new Set(fixedRules);
      const since=fixedRules.reduce((first,rule)=>rule.start_date<first?rule.start_date:first,fixedRules[0].start_date);
      const prior=db.all<BankRow>(`SELECT id,account_id,date,description,amount,direction,status,currency_code,operation_type,category,reference
        FROM bank_transactions WHERE user_id=? AND direction='out' AND currency_code='BRL'
        AND status IS NOT 'PENDING' AND date>=? AND date<? ORDER BY date DESC,id DESC`,user,since,balanceDate+'T~');
      for(const movement of prior){
        const match=classification(movement);
        if(!match.rule||!selected.has(match.rule)||(match.treatment&&match.treatment!=='expense')
          ||(match.behavior&&match.behavior!=='fixed'))continue;
        const previous=history.get(match.rule)??[];
        previous.push({date:movement.date.slice(0,10),description:match.description??movement.description,amount:movement.amount});
        history.set(match.rule,previous);
      }
    }
    for(const rule of fixedRules){
      const start=(rule.start_date>filters.from?rule.start_date:filters.from).slice(0,7);
      for(let month=start;month<=filters.to.slice(0,7);month=addMonths(month,1)){
        const id=ruleKey(rule,month);
        const due=monthDate(month,Number(rule.start_date.slice(-2)));
        const observed=history.get(rule)?.find(row=>row.date.startsWith(month));
        if((due<filters.from||due>filters.to)&&(!observed||observed.date<filters.from||observed.date>filters.to))continue;
        const last=history.get(rule)?.find(row=>row.date<month+'-01');
        registered.set(id,{id,description:rule.description??observed?.description??last?.description??categoriesById.get(rule.category_id)?.name??rule.pattern,
          date:observed?.date??due,amount:rule.amount||last?.amount||null,paid:false,estimated:!rule.amount&&Boolean(last)});
      }
    }
    const linkedRules=new Set<string>();
    const bankSettlements=new Map(db.all<{id:string;schedule_key:string}>(`SELECT 'bank:'||account_id||':'||transaction_id id,
      plan_id||':'||due_date schedule_key FROM bank_plan_payments WHERE user_id=? AND paid_date<=?`,user,balanceDate)
      .map(row=>[row.id,row.schedule_key]));
    for(const row of bankRows){
      const schedule=bankSettlements.get(row.id);
      if(schedule&&registered.has(schedule)&&row.fixedRule&&registered.delete(row.fixedRule))linkedRules.add(row.fixedRule);
    }
    for(const row of localRows){
      const rule=matchedBankPayments.get(row.id);
      if(rule&&registered.has(row.schedule_key)&&registered.delete(rule))linkedRules.add(rule);
    }
    for(const row of rows){
      if(!['expense','credit'].includes(row.kind))continue;
      const paid=row.readOnly?row.grossSpent>0&&!row.pending:row.date<=balanceDate;
      const schedule='schedule_key' in row?row.schedule_key:null;
      const bankSchedule=row.readOnly?bankSettlements.get(row.id):undefined;
      const localKey=row.readOnly||schedule?null:localSeriesKey({account_id:row.account_id,description:row.description});
      const localOccurrence=localKey&&localSeries.has(localKey)?localKey+row.date.slice(0,7):null;
      const enrollment=row.readOnly?(bankSchedule&&registered.has(bankSchedule)?bankSchedule:row.fixedRule):
        registered.has(schedule)?schedule:matchedBankPayments.get(row.id)??localOccurrence;
      if(enrollment&&linkedRules.has(enrollment))continue;
      const item=enrollment?registered.get(enrollment):undefined;
      if(item){
        if(paid||!item.paid){
          item.paid=paid;
          item.amount=row.amount;
          item.estimated=false;
          if(enrollment===row.fixedRule){
            item.date=row.date;
            item.description=row.description;
          }
        }
      }else if((!row.readOnly||row.currencyCode==='BRL')&&(row.behavior==='fixed'||standardSpendingCategory(row.category_name)==='fixed')){
        registered.set(row.id,{id:row.id,description:row.description,date:row.date,amount:row.amount,paid});
      }
    }
    const items=[...registered.values()].sort((a,b)=>Number(a.paid)-Number(b.paid)||a.date.localeCompare(b.date)||a.description.localeCompare(b.description,'pt-BR'));
    return {registered:items.length,paid:items.filter(item=>item.paid).length,items};
  }
  const currentBankAccounts=filters.card_id?[]:bank.accounts.filter(a=>a.currencyCode==='BRL'&&(!filters.account_id||a.id===filters.account_id)
    &&(includeBank||effective.has(a.id)));
  const totalAccounts=new Map(currentBankAccounts.map(account=>[account.id,{...account,confirmed:true}]));
  for(const mapping of relevantMappings){
    if(!totalAccounts.has(mapping.bank_account_id))totalAccounts.set(mapping.bank_account_id,{
      id:mapping.bank_account_id,name:mapping.name,institution:'',type:'BANK',balance:null,confirmed:false,
      currencyCode:'BRL',itemId:'',lastUpdatedAt:'',error:null
    });
  }
  const bankTotals=[...totalAccounts.values()].map(account=>{
    const {balance,bankBalance,bankCollectedAt,manualDate,manualBalance,source:balanceSource,awaitingBank}=
      effective.get(account.id)??linkedBalance(db,user,account.id,undefined,account,balanceDate);
    const totals=empty(balance??0);
    for(const row of accountRows.filter(row=>row.account_id===account.id)){
      for(const key of ['income','grossSpent','refunds','transferIn','transferOut'] as const)totals[key]+=row[key];
    }
    totals.received=totals.income;
    totals.spent=totals.grossSpent-totals.refunds;
    return {id:account.id,name:account.confirmed?account.institution+' · '+account.name:account.name,type:account.type==='CREDIT'?'credit':'bank',
      source:account.confirmed?'Open Finance':'Registro local',balanceAvailable:balance!==null,
      balanceSource,bankBalance,bankCollectedAt,manualDate,manualBalance,awaitingBank,
      bankDifference:balance!==null&&bankBalance!==null?balance-bankBalance:null,
      reported_date:null,reported:null,difference:null,...totals};
  });
  const bankAvailable=bankTotals.filter(a=>a.type==='bank').reduce((n,a)=>n+a.balance,0);
  function statements(){
    const local=f.statementOverview(localFilters);
    const accounts:StatementAccount[]=[...(selectedBank?[]:local.accounts),...bankTotals];
    const totals=empty();
    for(const a of accounts)for(const key of Object.keys(totals) as (keyof Totals)[])totals[key]+=a[key];
    const sources=selectedBank?[]:local.sources.map(source=>({...source}));
    const syncedTransfers=bankRows.filter(row=>row.matchedTransfer&&(row.transferOut||selectedBank&&row.transferIn));
    for(const account of bankTotals){
      const key=account.type==='credit'?'credit':'cash';
      const current=sources.find(source=>source.source===key);
      if(current)for(const field of Object.keys(totals) as (keyof Totals)[])current[field]+=account[field];
      else sources.push({source:key,...Object.fromEntries(Object.keys(totals).map(k=>[k,account[k as keyof Totals]])) as Totals});
    }
    return {...local,totals,accounts,sources,historicalBankBalancesUnavailable:!hasCurrentBalance&&bankAccounts.length>0,
      available:(selectedBank?0:local.available)+bankAvailable,
      transfers:{...local.transfers,count:(selectedBank?0:local.transfers.count)+syncedTransfers.length,
        volume:(selectedBank?0:local.transfers.volume)+syncedTransfers.reduce((n,row)=>n+row.transferIn+row.transferOut,0)}};
  }
  function dashboard(){
    const local=f.summary(localFilters);
    const fixed=fixedExpenses();
    const localCashIds=new Set(selectedBank?[]:local.accounts.filter(account=>isLiquidAccountType(account.type)).map(account=>account.id));
    const plannedExpensesInPeriod=f.upcoming(filters.from,filters.to)
      .filter(plan=>plan.frequency==='once'&&plan.kind==='expense'&&(localCashIds.has(plan.account_id)||bankById.has(plan.bank_account_id))
        &&(!filters.category_id||plan.category_id===filters.category_id)&&(!filters.kind||plan.kind===filters.kind))
      .reduce((total,plan)=>total+plan.amount,0)+fixed.items.reduce((total,item)=>total+(item.paid?0:item.amount??0),0);
    if(!accountRows.length&&!bankTotals.length)return {...local,latest:localRows.slice(0,8),bankAccounts:bank.accounts,bankLinks:bank.links,hasBank:false,
      plannedExpensesInPeriod,historicalBankBalancesUnavailable:false,spendingCategories:spendingCategories(),fixedExpenses:fixed};
    const overview=statements();
    const bankProjected=f.upcoming(balanceDate,addDays(balanceDate,60)).filter(plan=>bankById.has(plan.bank_account_id)
      &&(!filters.category_id||plan.category_id===filters.category_id)&&(!filters.kind||plan.kind===filters.kind));
    const projected=[...(selectedBank?[]:local.projected),...bankProjected].sort((a,b)=>a.date.localeCompare(b.date));
    const until=selectedBank?bankProjected.find(plan=>plan.kind==='income')?.date??addDays(balanceDate,30):local.until;
    const bankPlannedOut=bankProjected.filter(plan=>plan.kind==='expense'&&plan.date<=until).reduce((sum,plan)=>sum+plan.amount,0);
    const netBank=bankTotals.reduce((n,a)=>n+a.balance,0);
    const category=new Map((selectedBank?[]:local.category).map(row=>[row.name,{...row}]));
    const points=new Map((selectedBank?[]:local.timeline).map(row=>[row.date,{...row}]));
    const behavior={...(selectedBank?{fixed:0,variable:0,recurring:0,exceptional:0}:local.behavior)};
    let foodMoney=selectedBank?0:local.foodMoney,foodCredit=selectedBank?0:local.foodCredit,groceries=selectedBank?0:local.groceries;
    for(const row of accountRows){
      const spent=row.grossSpent-row.refunds;
      if(spent){
        const name=row.category_name||'Sem categoria · Open Finance';
        const item=category.get(name)??{name,color:row.category_color,value:0};
        item.value+=spent;category.set(name,item);
        behavior[row.behavior]=(behavior[row.behavior]??0)+spent;
        const food=foodCategory(row.category_name);
        if(food){
          if(row.account_type==='credit')foodCredit+=spent;else foodMoney+=spent;
          if(food==='Supermercado')groceries+=spent;
        }
      }
      const point=points.get(row.date)??{date:row.date,income:0,expenses:0,cashIncome:0,cashExpense:0,balance:null};
      point.income+=row.income;point.expenses+=spent;point.cashIncome+=row.income;point.cashExpense+=row.cashExpense;points.set(row.date,point);
    }
    const timeline=[...points.values()].sort((a,b)=>a.date.localeCompare(b.date));
    function grouped(period:'week'|'month'){
      const output=new Map<string,{date:string;income:number;expenses:number;cashIncome:number;cashExpense:number;balance:number|null}>();
      for(const row of timeline){
        const date=period==='week'?range('week',1,row.date).from:row.date.slice(0,7);
        const group=output.get(date)??{date,income:0,expenses:0,cashIncome:0,cashExpense:0,balance:null};
        group.income+=row.income;group.expenses+=row.expenses;group.cashIncome+=row.cashIncome;group.cashExpense+=row.cashExpense;
        if(row.balance!==null)group.balance=row.balance;
        output.set(date,group);
      }
      return [...output.values()];
    }
    return {...local,income:overview.totals.income,expenses:overview.totals.spent,available:overview.available,
      foodMoney,foodCredit,groceries,foodBenefit:selectedBank?0:local.foodBenefit,
      cashIncome:timeline.reduce((sum,row)=>sum+row.cashIncome,0),cashExpense:timeline.reduce((sum,row)=>sum+row.cashExpense,0),
      netWorth:(selectedBank?0:local.netWorth)+netBank,debt:(selectedBank?0:local.debt)+bankTotals.filter(a=>a.type==='credit'&&a.balance<0).reduce((n,a)=>n-a.balance,0),
      projected,until,plannedExpensesInPeriod,plannedOut:(selectedBank?0:local.plannedOut)+bankPlannedOut,
      projection:(selectedBank?0:local.projection)+bankAvailable-bankPlannedOut,savingCapacity:overview.totals.income-overview.totals.spent+(selectedBank?0:local.foodBenefit),
      latest:rows.slice(0,12),category:[...category.values()].sort((a,b)=>b.value-a.value),behavior,timeline,weekly:grouped('week'),monthly:grouped('month'),
      budgets:selectedBank?[]:consolidatedBudgets(db,user,balanceDate,local.budgets),
      accounts:[...(selectedBank?[]:local.accounts),...bankTotals],bankAccounts:bank.accounts,bankLinks:bank.links,hasBank:bank.accounts.length>0,
      historicalBankBalancesUnavailable:!hasCurrentBalance&&bankAccounts.length>0,spendingCategories:spendingCategories(),fixedExpenses:fixed};
  }
  return {rows,categorySpendingRows,spendingCategories,statements,dashboard,
    accountFlow:()=>selectedBank?null:f.statementTotals(localFilters).accountFlow,bankAccounts:bank.accounts,bankSelected:selectedBank};
}

export function consolidatedBudgets(db:Db,user:string,on=today(),budgets=finance(db,user).budgets(on)){
  return budgets.map(budget=>{
    if(budget.account_id)return budget;
    const bankSpent=combinedFinance(db,user,{...budget.range,category_id:budget.category_id??undefined}).rows
      .reduce((sum,row)=>sum+(row.readOnly?row.grossSpent-row.refunds:0),0);
    return {...budget,spent:budget.spent+bankSpent,remaining:budget.remaining-bankSpent};
  });
}

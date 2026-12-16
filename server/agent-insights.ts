import {z} from 'zod';
import * as c from './contracts';
import {normalize,Problem,today} from './db';
import {range} from './calendar';
import {expense,type Finance} from './finance';

const dimensions=z.object({account_id:c.key.optional(),category_id:c.key.optional(),card_id:c.key.optional()});
const dates=z.object({from:c.date,to:c.date});
const query=z.string().trim().min(2).max(140);
export const transactionSearch=dimensions.extend({
  from:c.date.optional(),to:c.date.optional(),query:query.optional(),
  kind:c.filterInput.shape.kind,origin:c.filterInput.shape.origin,
  min_amount:c.amount.optional(),max_amount:c.amount.optional(),
  offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(40).default(20)
});
export const spendingComparison=dimensions.extend({
  current:dates,baseline:dates,query:query.optional(),
  group_by:z.enum(['category','merchant','account','month','behavior']).default('category'),
  offset:z.number().int().min(0).default(0)
});
export const cashScenarios=z.object({
  scenarios:z.array(z.object({name:c.short,one_time:c.cents.min(0).default(0),monthly_savings:c.cents.min(0).default(0),
    months:z.number().int().min(1).max(120).default(1),target:c.amount.optional()})).min(1).max(10)
});

function verifyDimensions(f:Finance,filters:Pick<c.Filters,'account_id'|'category_id'>){
  if(filters.account_id)f.owned('accounts',filters.account_id);
  if(filters.category_id)f.owned('categories',filters.category_id);
}

function textMatches(row:{description?:string;merchant?:string},terms:string[]){
  const text=normalize(`${row.description||''} ${row.merchant||''}`);
  return terms.every(term=>text.includes(term));
}

export function searchTransactions(f:Finance,{query,min_amount,max_amount,offset,limit,...filter}:z.infer<typeof transactionSearch>,
  readRows?: (filters:c.Filters)=>ReturnType<Finance['transactions']>){
  const bounds={...filter,from:filter.from??'0001-01-01',to:filter.to??today()};
  if(bounds.from>bounds.to||min_amount!==undefined&&max_amount!==undefined&&min_amount>max_amount)
    throw new Problem('Revise o intervalo de datas ou valores.');
  if(!readRows)verifyDimensions(f,bounds);
  const terms=normalize(query??'').split(' ').filter(Boolean);
  const rows=(readRows?readRows(bounds):f.transactions(bounds,-1)).filter(row=>(!terms.length||textMatches({description:[row.description,row.originalDescription].filter(Boolean).join(' '),merchant:row.merchant},terms))
    &&(min_amount===undefined||row.amount>=min_amount)&&(max_amount===undefined||row.amount<=max_amount));
  return {period:bounds,total:rows.length,offset,next_offset:offset+limit<rows.length?offset+limit:null,
    rows:rows.slice(offset,offset+limit).map(row=>({id:row.id,date:row.date,kind:row.kind,description:row.description,
      merchant:row.merchant,amount:row.amount,category:row.category_name,account:row.account_name,
      account_type:row.account_type,origin:row.source??row.origin,behavior:row.behavior,note:row.note,originalDescription:row.originalDescription,
      canClassify:Boolean(row.canClassify),readOnly:Boolean(row.readOnly)}))};
}

export function compareSpending(f:Finance,{current,baseline,query,group_by,offset,...dimensions}:z.infer<typeof spendingComparison>,
  readRows?: (filters:c.Filters)=>ReturnType<Finance['transactions']>){
  if(!readRows)verifyDimensions(f,dimensions);
  const terms=normalize(query??'').split(' ').filter(Boolean);
  function aggregate(period:z.infer<typeof dates>){
    if(period.from>period.to)throw new Problem('Revise os períodos da comparação.');
    const filters={...dimensions,...period};
    const rows=readRows?readRows(filters):f.transactions(filters,-1);
    const groups=new Map<string,{label:string;non_benefit:number;benefits:number}>();
    const totals={non_benefit:0,benefits:0,purchases:0,refunds:0,observed_days:0};
    const days=new Set<string>();
    for(const row of rows){
      days.add(row.date);
      const net=row.readOnly?row.grossSpent-row.refunds:expense(row);
      if(!net||!textMatches({description:row.description,merchant:row.merchant},terms))continue;
      const label=({category:row.category_name,merchant:row.merchant||row.description,account:row.account_name,month:row.date.slice(0,7),behavior:row.behavior}[group_by]||'Não classificado') as string;
      const key=normalize(label)||label;
      const group=groups.get(key)??{label,non_benefit:0,benefits:0};
      const bucket=['food','meal'].includes(row.account_type)?'benefits':'non_benefit';
      group[bucket]+=net;
      totals[bucket]+=net;
      if(net>0)totals.purchases++;else totals.refunds++;
      groups.set(key,group);
    }
    totals.observed_days=days.size;
    return {...totals,groups};
  }
  const {groups:recent,...currentTotals}=aggregate(current);
  const {groups:prior,...baselineTotals}=aggregate(baseline);
  const change=(now:number,before:number)=>({current:now,baseline:before,delta:now-before,
    percent:before>0?Math.round((now-before)*10_000/before)/100:null});
  const groups=[...new Set([...recent.keys(),...prior.keys()])].map(key=>{
    const now=recent.get(key),before=prior.get(key);
    return {label:now?.label??before!.label,non_benefit:change(now?.non_benefit??0,before?.non_benefit??0),
      benefits:change(now?.benefits??0,before?.benefits??0)};
  }).sort((a,b)=>(Math.abs(b.non_benefit.delta)+Math.abs(b.benefits.delta))-(Math.abs(a.non_benefit.delta)+Math.abs(a.benefits.delta)));
  return {group_by,current:{...current,...currentTotals},baseline:{...baseline,...baselineTotals},
    non_benefit:change(currentTotals.non_benefit,baselineTotals.non_benefit),benefits:change(currentTotals.benefits,baselineTotals.benefits),
    total_groups:groups.length,next_offset:offset+20<groups.length?offset+20:null,groups:groups.slice(offset,offset+20)};
}

export function simulateCashScenarios(f:Finance,{scenarios}:z.infer<typeof cashScenarios>){
  const {available,projection,plannedOut,until}=f.summary(range());
  return {as_of:today(),available,projected:projection,projection_until:until,planned_out:plannedOut,
    scenarios:scenarios.map(s=>{
      const accumulated=s.monthly_savings*s.months-s.one_time;
      return {...s,available_after_purchase:available-s.one_time,projection_until_after_purchase:projection-s.one_time,incremental_savings:accumulated,
        missing_to_target:s.target===undefined?null:Math.max(0,s.target-accumulated)};
    })};
}

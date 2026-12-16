import {normalize,today,zone,type Db} from './db';

type BankBalance={balance:number|null;lastUpdatedAt:string|null;type:string};
type LocalPosting={id:string;seq:number;date:string;amount:number;description:string;merchant:string;direction:string};
type BankPosting={id:string;date:string;amount:number;description:string;direction:string;operation_type:string|null};
type Snapshot={date:string;reported:number;created:string;applied_after_tx:number};
const localDay=new Intl.DateTimeFormat('en-CA',{timeZone:zone});
const groupKey=(row:{date:string;amount:number;direction:string})=>JSON.stringify([row.date.slice(0,10),row.amount,row.direction]);
const signed=(row:{amount:number;direction:string})=>row.direction==='in'?row.amount:-row.amount;

function matches(local:LocalPosting[],bank:BankPosting[]){
  const groups=new Map<string,{local:LocalPosting[];bank:BankPosting[]}>();
  const group=(row:{date:string;amount:number;direction:string})=>{
    const key=groupKey(row);
    let current=groups.get(key);
    if(!current){current={local:[],bank:[]};groups.set(key,current);}
    return current;
  };
  for(const row of local)group(row).local.push(row);
  for(const row of bank)group(row).bank.push(row);
  const found=new Map<string,LocalPosting>();
  for(const pair of groups.values()){
    for(const remote of pair.bank){
      const index=pair.local.findIndex(row=>normalize(row.description)===normalize(remote.description));
      if(index>=0)found.set(remote.id,pair.local.splice(index,1)[0]);
    }
    const candidates=pair.bank.filter(row=>!found.has(row.id));
    if(pair.local.length!==1||candidates.length!==1)continue;
    const [entry]=pair.local;
    const [remote]=candidates;
    const merchant=normalize(entry.merchant);
    const detail=normalize(remote.description);
    const bothPix=/\bpix\b/.test(normalize(entry.description))&&/\bpix\b/.test(detail+' '+normalize(remote.operation_type??''));
    if(bothPix||(merchant.length>=5&&detail.includes(merchant)))found.set(remote.id,entry);
  }
  return found;
}

export function linkedBalance(db:Db,user:string,bankId:string,ledgerId:string|undefined,provider:BankBalance|undefined,on=today()){
  const native=on===today()&&provider?.balance!=null?(provider.type==='CREDIT'?-provider.balance:provider.balance):null;
  const snapshot=ledgerId?db.get<Snapshot>(`SELECT date,reported,created,applied_after_tx FROM snapshots
    WHERE user_id=? AND account_id=? AND date<=? AND applied_after_tx IS NOT NULL ORDER BY date DESC,rowid DESC LIMIT 1`,user,ledgerId,on):undefined;
  const local=ledgerId?db.all<LocalPosting>(`SELECT id,COALESCE(balance_sequence,rowid) seq,date,amount,description,merchant,CASE WHEN kind='income' THEN 'in' ELSE 'out' END direction
    FROM transactions WHERE user_id=? AND account_id=? AND voided=0 AND date<=? ORDER BY date,rowid`,user,ledgerId,on):[];
  const from=[snapshot?.date,local[0]?.date].filter((date):date is string=>Boolean(date)).sort()[0];
  const bank=provider&&from?db.all<BankPosting>(`SELECT id,date,amount,description,direction,operation_type FROM bank_transactions
    WHERE user_id=? AND account_id=? AND currency_code='BRL' AND status IS NOT 'PENDING' AND date>=? AND date<?
    ORDER BY date,id`,user,bankId,from,on+'T~'):[];
  const matched=matches(local,bank);
  const confirmed=new Set([...matched.values()].map(row=>row.id));
  const unconfirmed=local.filter(row=>!confirmed.has(row.id));
  if(!snapshot){
    const balance=native===null&&!local.length?null:(native??0)+unconfirmed.reduce((sum,row)=>sum+signed(row),0);
    return {balance,bankBalance:native,bankCollectedAt:provider?.lastUpdatedAt??null,manualDate:null,manualBalance:null,
      source:unconfirmed.length?'estimated':native===null?null:'bank',awaitingBank:unconfirmed.length>0,matched};
  }
  const anchor=new Date(snapshot.created.replace(' ','T')+'Z');
  const sameDay=localDay.format(anchor)===snapshot.date;
  const localAfter=(row:LocalPosting)=>row.date>snapshot.date||(sameDay&&row.date===snapshot.date&&row.seq>snapshot.applied_after_tx);
  const bankAfter=(row:BankPosting)=>row.date.slice(0,10)>snapshot.date||(sameDay&&row.date.slice(0,10)===snapshot.date
      &&/T(?!00:00:00)/.test(row.date)&&Date.parse(row.date)>anchor.getTime());
  const delta=local.filter(localAfter).reduce((sum,row)=>sum+signed(row),0)
    +bank.filter(row=>!matched.has(row.id)&&bankAfter(row)).reduce((sum,row)=>sum+signed(row),0);
  const balance=snapshot.reported+delta;
  const collection=Date.parse(provider?.lastUpdatedAt??'');
  return {balance,bankBalance:native,bankCollectedAt:provider?.lastUpdatedAt??null,manualDate:snapshot.date,
    manualBalance:snapshot.reported,source:'manual',awaitingBank:!Number.isFinite(collection)||collection<anchor.getTime()
      ||unconfirmed.some(localAfter),matched};
}

export function linkedBalanceInfo(db:Db,user:string,account:BankBalance&{id:string}){
  const ledger=db.get<{account_id:string}>('SELECT account_id FROM linked_ledger_accounts WHERE user_id=? AND bank_account_id=?',user,account.id);
  const {balance,bankBalance,manualDate,source,awaitingBank}=linkedBalance(db,user,account.id,ledger?.account_id,account);
  return {balance,bankBalance,manualDate,source,awaitingBank,difference:balance!==null&&bankBalance!==null?balance-bankBalance:null};
}

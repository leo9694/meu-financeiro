import {z} from 'zod';
import {key,date,short} from './contracts';
import {id,Problem,type Db} from './db';
import {createBanking} from './banking';
import {bankClassification} from './bank-classification';

export const bankLinkInput=z.object({itemId:key,label:short});
export const bankCacheQuery=z.object({accountId:key,from:date,to:date,offset:z.coerce.number().int().min(0).max(1_000_000).default(0)})
  .refine(({from,to})=>from<=to,'Revise o período do extrato bancário.');
const checkInterval=60*60*1000;
type Provider=NonNullable<ReturnType<typeof createBanking>>;
type Link={id:string;label:string;lastUpdatedAt:string|null;checkedAt:number|null;error:string|null;detailsVersion:number};
type Account={itemId:string;id:string;name:string;type:string;currencyCode:string;balance:number|null;institution:string;lastUpdatedAt:string;error:string|null};
type Transaction={id:string;date:string;description:string;amount:number;direction:'in'|'out';status:string|null;currencyCode:string};
type DetailedTransaction=Transaction&{operationType:string|null;category:string|null;reference:string|null};
const ownedAccountSql=`SELECT a.id,a.item_id itemId,a.name,a.type,a.currency_code currencyCode,a.balance,
  l.label institution,l.collected_at lastUpdatedAt,l.error FROM bank_accounts a JOIN bank_links l
  ON l.user_id=a.user_id AND l.item_id=a.item_id WHERE a.user_id=?`;

export function listBankCache(db:Db,user:string){
  return {
    links:db.all<Link>('SELECT item_id id,label,collected_at lastUpdatedAt,checked_at checkedAt,error,details_version detailsVersion FROM bank_links WHERE user_id=? ORDER BY label',user),
    accounts:db.all<Account>(ownedAccountSql+' ORDER BY l.label,a.type DESC,a.name',user)
  };
}

export function readBankCache(db:Db,user:string,{accountId,from,to,offset}:z.infer<typeof bankCacheQuery>){
  const account=db.get<Account>(ownedAccountSql+' AND a.id=?',user,accountId);
  if(!account)throw new Problem('Conta vinculada indisponível.',404);
  const where='user_id=? AND account_id=? AND date>=? AND date<?';
  const args=[user,accountId,from,to+'T~'];
  const transactions=db.all<Transaction&{category:string|null}>(`SELECT id,date,description,amount,direction,status,currency_code currencyCode,category
    FROM bank_transactions WHERE ${where} ORDER BY date DESC,id DESC LIMIT 51 OFFSET ?`,...args,offset);
  const totals=db.all<{direction:string;currencyCode:string;amount:number;count:number}>(`SELECT direction,currency_code currencyCode,
    SUM(amount) amount,COUNT(*) count FROM bank_transactions WHERE ${where} AND status IS NOT 'PENDING'
    GROUP BY direction,currency_code`,...args);
  const classify=bankClassification(db,user);
  const categories=new Map(db.all<{id:string;name:string}>('SELECT id,name FROM categories WHERE user_id=?',user).map(c=>[c.id,c.name]));
  return {account,from,to,totals,transactions:transactions.slice(0,50).map(row=>{
    const {rule:_,...details}=classify({...row,account_id:accountId});
    return {...row,editableId:'bank:'+accountId+':'+row.id,canClassify:true,...details,description:details.description??row.description,originalDescription:row.description,
      category:details.category_id?categories.get(details.category_id)??row.category:row.category};
  }),nextOffset:transactions.length>50?offset+50:null};
}

export function registerBankLink(db:Db,user:string,{itemId,label}:z.infer<typeof bankLinkInput>){
  return db.atomic(()=>{
    const inserted=db.run('INSERT OR IGNORE INTO bank_links(user_id,item_id,label) VALUES(?,?,?)',user,itemId,label);
    if(inserted.changes)db.run('INSERT INTO audit(id,user_id,action,entity,entity_id,after_data) VALUES(?,?,?,?,?,?)',
      id(),user,'create','bank_links',itemId,JSON.stringify({label}));
    return {itemId,label};
  });
}

export type NewBankPosting={id:string;date:string};
export function createBankCache(db:Db,provider:Provider,onPostings?:(user:string,rows:NewBankPosting[])=>void){
  const pending=new Map<string,Promise<boolean>>();
  function syncLink(user:string,link:Link){
    const workKey=user+'/'+link.id;
    const old=pending.get(workKey);
    if(old)return old;
    const work=(async()=>{
      db.run('UPDATE bank_links SET checked_at=? WHERE user_id=? AND item_id=?',Date.now(),user,link.id);
      try{
        const item=await provider.item(link.id);
        const collected=item.lastUpdatedAt;
        if(!collected||/UPDATING|IN_PROGRESS/.test(item.status+' '+item.executionStatus))return false;
        if(link.detailsVersion&&link.lastUpdatedAt&&Date.parse(collected)<=Date.parse(link.lastUpdatedAt)){
          db.run('UPDATE bank_links SET error=NULL WHERE user_id=? AND item_id=?',user,link.id);
          return false;
        }
        if(!['UPDATED','SUCCESS','CREATED'].includes(item.status)||item.executionStatus&&item.executionStatus!=='SUCCESS')
          throw new Problem('A coleta bancária ainda não foi concluída.',409);
        const accounts=await provider.accounts(link.id);
        if(!accounts.length)throw new Problem('A coleta não retornou contas autorizadas.',409);
        const snapshots:{account:typeof accounts[number];rows:Map<string,DetailedTransaction>}[]=[];
        for(const account of accounts){
          const rows=new Map<string,DetailedTransaction>();
          const cursors=new Set<string>();
          let cursor:string|undefined;
          do{
            const page=await provider.transactions(account,cursor);
            for(const row of page.transactions)rows.set(row.id,row);
            cursor=page.next??undefined;
            if(cursor&&cursors.has(cursor))throw new Problem('A paginação bancária respondeu de forma inconsistente.',502);
            if(cursor)cursors.add(cursor);
          }while(cursor);
          snapshots.push({account,rows});
        }
        db.atomic(()=>{
          const current=db.get('SELECT collected_at,details_version FROM bank_links WHERE user_id=? AND item_id=?',user,link.id);
          if(!current||current.details_version&&current.collected_at&&Date.parse(current.collected_at)>=Date.parse(collected))return;
          const postings:NewBankPosting[]=[];
          db.run('DELETE FROM bank_accounts WHERE user_id=? AND item_id=?',user,link.id);
          for(const {account,rows} of snapshots){
            db.run('INSERT INTO bank_accounts VALUES(?,?,?,?,?,?,?)',user,link.id,account.id,account.name,account.type,account.currencyCode,account.balance??null);
            for(const row of rows.values()){
              db.run(`INSERT INTO bank_transactions
              (user_id,account_id,id,date,description,amount,direction,status,currency_code,operation_type,category,reference)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,user,account.id,row.id,row.date,row.description,row.amount,row.direction,row.status,
              row.currencyCode,row.operationType,row.category,row.reference);
              if(row.status!==null&&row.status!=='POSTED')continue;
              const saved=db.run('INSERT OR IGNORE INTO bank_seen_postings VALUES(?,?,?)',user,account.id,row.id);
              if(saved.changes&&current.collected_at)postings.push({id:'bank:'+account.id+':'+row.id,date:row.date.slice(0,10)});
            }
          }
          db.run('UPDATE bank_links SET collected_at=?,error=NULL,details_version=1 WHERE user_id=? AND item_id=?',collected,user,link.id);
          if(postings.length)onPostings?.(user,postings);
        });
        return true;
      }catch(error){
        db.run('UPDATE bank_links SET error=? WHERE user_id=? AND item_id=?',
          error instanceof Problem?error.message:'Falha ao salvar a coleta bancária.',user,link.id);
        return false;
      }
    })().finally(()=>pending.delete(workKey));
    pending.set(workKey,work);
    return work;
  }
  return {
    owner:provider.owner,
    seed(user:string){
      if(provider.initialItem)registerBankLink(db,user,{itemId:provider.initialItem,label:process.env.PLUGGY_ITEM_LABEL?.trim()||'Banco vinculado'});
    },
    async sync(user:string){
      const links=listBankCache(db,user).links.filter(link=>link.checkedAt===null||Date.now()-link.checkedAt>=checkInterval);
      const results=await Promise.all(links.map(link=>syncLink(user,link)));
      return {checked:links.length,updated:results.filter(Boolean).length,...listBankCache(db,user)};
    },
    async add(user:string,input:z.infer<typeof bankLinkInput>){
      await provider.item(input.itemId);
      registerBankLink(db,user,input);
      return this.sync(user);
    }
  };
}

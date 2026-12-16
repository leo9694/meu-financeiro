import {z} from 'zod';
import {colors,id,normalize,Problem,type Db} from './db';
import {finance} from './finance';
import {short,txChanges} from './contracts';

export const bankRecordId=z.string().regex(/^bank:[\da-f-]{36}:[\da-f-]{36}$/i);
export const classificationChanges=z.object({
  category_name:short.optional(),description:short.optional(),behavior:txChanges.shape.behavior,
  note:z.string().trim().max(500).optional(),treatment:z.enum(['expense','transfer','income']).optional(),
  monthly:z.object({pattern:short,match_amount:z.boolean().default(false)}).optional()
}).strict().refine(value=>Object.keys(value).some(key=>key!=='monthly'),'Informe a classificação a aplicar.');
type Changes=z.infer<typeof classificationChanges>;
type Fields={category_id:string|null;behavior:string|null;note:string|null;treatment:string|null;description:string|null};
type Rule=Omit<Fields,'note'>&{account_id:string;pattern:string;direction:string;amount:number;start_date:string};
type BankMovement={id:string;account_id:string;date:string;description:string;amount:number;direction:string};
const blank:Fields={category_id:null,behavior:null,note:null,treatment:null,description:null};

export function bankClassificationRules(db:Db,user:string){
  return db.all<Rule>(`SELECT * FROM bank_classification_rules WHERE user_id=?
    ORDER BY (amount>0) DESC,length(pattern) DESC,start_date DESC,pattern`,user);
}

export function bankClassification(db:Db,user:string,rules=bankClassificationRules(db,user)){
  const overrides=db.all<Fields&{account_id:string;transaction_id:string}>('SELECT * FROM bank_classifications WHERE user_id=?',user);
  const saved=new Map(overrides.map(row=>[row.account_id+':'+row.transaction_id,row]));
  return (row:BankMovement)=>{
    const own=saved.get(row.account_id+':'+row.id);
    const description=' '+normalize(row.description)+' ';
    const rule=rules.find(rule=>rule.account_id===row.account_id&&rule.direction===row.direction&&row.date.slice(0,10)>=rule.start_date
      &&(!rule.amount||rule.amount===row.amount)&&description.includes(' '+rule.pattern+' '));
    return {category_id:own?.category_id??rule?.category_id??null,behavior:own?.behavior??rule?.behavior??null,
      note:own?.note??null,treatment:own?.treatment??rule?.treatment??null,
      description:own?.description??rule?.description??null,
      classificationSource:own?'manual':rule?'rule':null,rule};
  };
}

export function applyBankClassification(db:Db,user:string,record:string,changes:Changes){
  const [,accountId,transactionId]=bankRecordId.parse(record).split(':');
  const f=finance(db,user);
  return db.atomic(()=>{
    const row=db.get<BankMovement&{category:string|null;account:string}>(`SELECT t.id,t.account_id,t.date,t.description,t.amount,t.direction,
      t.category,l.label||' · '||a.name AS account FROM bank_transactions t JOIN bank_accounts a
      ON a.user_id=t.user_id AND a.id=t.account_id JOIN bank_links l ON l.user_id=a.user_id AND l.item_id=a.item_id
      WHERE t.user_id=? AND t.account_id=? AND t.id=?`,user,accountId,transactionId);
    if(!row)throw new Problem('Lançamento bancário indisponível. Procure a movimentação atual.',404);
    const before=bankClassification(db,user)(row);
    const prior=db.get<Fields>('SELECT category_id,behavior,note,treatment,description FROM bank_classifications WHERE user_id=? AND account_id=? AND transaction_id=?',
      user,accountId,transactionId)??blank;
    const pattern=changes.monthly?normalize(changes.monthly.pattern):null;
    if(pattern&&(pattern.length<5||!(' '+normalize(row.description)+' ').includes(' '+pattern+' ')))
      throw new Problem('Use na regra mensal um trecho identificável da descrição bancária.');
    if(changes.monthly&&!pattern)throw new Problem('Informe um trecho da descrição para a regra mensal.');
    if((changes.treatment==='expense'&&row.direction!=='out')||(changes.treatment==='income'&&row.direction!=='in'))
      throw new Problem('A classificação escolhida não corresponde à direção do lançamento.');
    const category=changes.category_name?f.list('categories').find(item=>normalize(item.name)===normalize(changes.category_name!))
      ??f.save('categories',{name:changes.category_name,color:colors[0]}):null;
    const next={category_id:category?.id??prior.category_id,behavior:changes.behavior??prior.behavior,
      note:changes.note??prior.note,treatment:changes.treatment??prior.treatment,description:changes.description??prior.description};
    db.run(`INSERT INTO bank_classifications(user_id,account_id,transaction_id,category_id,behavior,note,treatment,description) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(user_id,account_id,transaction_id) DO UPDATE SET category_id=excluded.category_id,
      behavior=excluded.behavior,note=excluded.note,treatment=excluded.treatment,description=excluded.description`,
      user,accountId,transactionId,next.category_id,next.behavior,next.note,next.treatment,next.description);
    if(changes.monthly&&pattern){
      db.run(`INSERT INTO bank_classification_rules(user_id,account_id,pattern,direction,amount,start_date,category_id,behavior,treatment,description)
        VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(user_id,account_id,pattern,direction,amount) DO UPDATE SET
        start_date=min(start_date,excluded.start_date),category_id=COALESCE(excluded.category_id,category_id),
        behavior=COALESCE(excluded.behavior,behavior),treatment=COALESCE(excluded.treatment,treatment),
        description=COALESCE(excluded.description,description)`,
        user,accountId,pattern,row.direction,changes.monthly.match_amount?row.amount:0,row.date.slice(0,10),
        next.category_id??before.category_id,next.behavior??before.behavior,next.treatment??before.treatment,next.description??before.description);
    }
    const after=bankClassification(db,user)(row),operation=id();
    db.run('INSERT INTO audit(id,user_id,action,entity,entity_id,before_data,after_data) VALUES(?,?,?,?,?,?,?)',
      operation,user,'update','bank_classifications',record,JSON.stringify(prior),JSON.stringify({classification:next,monthly:changes.monthly}));
    const snapshot=(fields:Fields)=>({date:row.date.slice(0,10),description:fields.description??row.description,amount:row.amount,account:row.account,
        category:fields.category_id?f.owned('categories',fields.category_id).name:row.category,
        behavior:fields.behavior??'variable',note:fields.note,treatment:fields.treatment,
        monthly:fields===after?changes.monthly?.pattern:undefined});
    const labels:Record<string,string>={category_name:'category_id',description:'description',behavior:'behavior',note:'note',treatment:'treatment',monthly:'monthly'};
    return {previous_id:record,id:record,operation,before:snapshot(before),after:snapshot(after),changed:Object.keys(changes).map(key=>labels[key])};
  });
}

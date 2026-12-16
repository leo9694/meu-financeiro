import {normalize,type Db} from './db';

const stopWords=new Set('ainda agora algum alguma aquele aquilo assim como com compra conta desde dessa desse desta deste documento ela ele essa esse esta este estou feito fazer falou foi foram gasto gastos historico informacao informacoes isso ja mais mesmo minha minhas meus nesta neste nova novo onde para pelo pode poderia porque quando quanto quero quero que quem quais qual recibo recebe receber recebeu sobre tudo voce voces'.split(' '));
const related:Record<string,string[]>={extrato:['importacao','arquivo','pdf'],importacao:['extrato','arquivo'],confirmacao:['confirmado','confirmada','importacao'],confirmado:['confirmacao','importacao'],vale:['beneficio','recarga'],ifood:['beneficio','recarga'],alimentacao:['supermercado','ifood','vale'],recebi:['recebimento','recarga','salario'],mensagem:['conversa'],memoria:['lembro','conversa']};

type Excerpt={id:number;conversation_id:string;title:string;role:string;created:string;content:string;rank?:number};

export function boundedExcerpt(content:string,limit:number){
  const separator='\n[…]\n';
  if(content.length<=limit)return content;
  const head=Math.floor((limit-separator.length)*0.7);
  return content.slice(0,head)+separator+content.slice(-(limit-head-separator.length));
}

function excerpt(row:Excerpt){
  return {conversation:row.title,conversation_id:row.conversation_id,message_id:row.id,date:row.created,role:row.role,text:boundedExcerpt(row.content,650)};
}

function queryTerms(text:string){
  const terms=normalize(text).split(' ').filter(term=>term.length>=3&&!stopWords.has(term)).slice(0,35);
  return [...new Set(terms.flatMap(term=>[term,...(related[term]||[])]))].slice(0,32);
}

export function recallConversationHistory(db:Db,user:string,query:string,excluding:number[]=[],limit=7,activeConversation?:string,offset=0){
  const terms=queryTerms(query);
  const excluded=new Set(excluding);
  const chosen=new Map<number,Excerpt>();
  if(terms.length){
    const search=terms.map(term=>'"'+term+'"').join(' OR ');
    const hits=db.all<Excerpt>(`SELECT m.id,m.conversation_id,c.title,m.role,m.created,
      snippet(conversation_search,0,'','',' […] ',55) content,bm25(conversation_search) rank
      FROM conversation_search JOIN messages m ON m.id=conversation_search.rowid
      JOIN conversations c ON c.id=m.conversation_id
      WHERE c.user_id=? AND conversation_search MATCH ?
      ORDER BY rank,m.id DESC LIMIT ? OFFSET ?`,user,search,limit+excluding.length,offset);
    for(const row of hits.filter(row=>!excluded.has(row.id)).slice(0,limit))chosen.set(row.id,row);
  }
  if(chosen.size<limit&&activeConversation){
    const other=db.all<Excerpt>(`SELECT m.id,m.conversation_id,c.title,m.role,m.created,substr(m.content,1,750) content
      FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE c.user_id=? AND c.id<>? ORDER BY m.id DESC LIMIT 12`,user,activeConversation);
    for(const row of other.filter(row=>!excluded.has(row.id)&&!chosen.has(row.id)).slice(0,Math.min(3,limit-chosen.size)))chosen.set(row.id,row);
  }
  return [...chosen.values()].map(excerpt);
}

export function getConversationMessage(db:Db,user:string,messageId:number,offset:number){
  const row=db.get<Excerpt>(`SELECT m.id,m.conversation_id,c.title,m.role,m.created,m.content
    FROM messages m JOIN conversations c ON c.id=m.conversation_id
    WHERE c.user_id=? AND m.id=?`,user,messageId);
  if(!row)return null;
  const pageSize=5000;
  return {...excerpt(row),text:row.content.slice(offset,offset+pageSize),
    next_offset:offset+pageSize<row.content.length?offset+pageSize:null};
}

export function browseConversations(db:Db,user:string,conversation:string|undefined,offset:number){
  const limit=12;
  if(!conversation){
    const chats=db.all(`SELECT c.id,c.title,c.created,coalesce(max(m.created),c.created) AS last_message
      FROM conversations c LEFT JOIN messages m ON m.conversation_id=c.id WHERE c.user_id=?
      GROUP BY c.id ORDER BY max(m.id) DESC,c.rowid DESC LIMIT ? OFFSET ?`,user,limit+1,offset);
    return {conversations:chats.slice(0,limit),next_offset:chats.length>limit?offset+limit:null};
  }
  const found=db.get('SELECT id,title FROM conversations WHERE user_id=? AND id=?',user,conversation);
  if(!found)return null;
  const rows=db.all<Excerpt>(`SELECT m.id,m.conversation_id,c.title,m.role,m.created,substr(m.content,1,650) AS content
    FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.user_id=? AND c.id=?
    ORDER BY m.id DESC LIMIT ? OFFSET ?`,user,conversation,limit+1,offset);
  return {conversation:found,messages:rows.slice(0,limit).map(excerpt),next_offset:rows.length>limit?offset+limit:null};
}

export function recentConversationInput(history:Excerpt[],mode:'recent'|'matching'|'compact'){
  let budget=mode==='compact'?4000:10500;
  const messages:{id:number;role:'assistant'|'user';content:string;complete:boolean}[]=[];
  for(const row of [...history].reverse()){
    if(budget<300)break;
    const content=boundedExcerpt(row.content,Math.min(budget,mode==='compact'?1100:2300));
    messages.push({id:row.id,role:row.role==='assistant'?'assistant':'user',content,complete:content===row.content});
    budget-=content.length+24;
  }
  return messages.reverse();
}

export function conversationOperations(db:Db,user:string,conversation:string|undefined,offset=0,limit=10){
  return db.all(`SELECT tc.id,tc.name,tc.state,tc.created,c.title conversation,c.id conversation_id,
    coalesce(json_extract(tc.args,'$.title'),json_extract(tc.args,'$.description')) AS subject,
    CASE WHEN tc.name IN ('confirm_import','review_import') THEN json_extract(tc.args,'$.id') END AS document_id,
    CASE WHEN tc.name='propose_transaction_edits' AND tc.state='executed' THEN
      json_array_length(tc.result) END AS edit_count
    FROM tool_calls tc JOIN conversations c ON c.id=tc.conversation_id
    WHERE tc.user_id=? AND c.user_id=? AND (? IS NULL OR c.id=?)
      AND (tc.state IN ('pending','rejected') OR (tc.state='executed' AND
        (tc.name GLOB 'create_*' OR tc.name GLOB 'update_*' OR tc.name GLOB 'register_*'
          OR tc.name IN ('confirm_import','apply_financial_batch','propose_transaction_edits',
          'classify_transaction','reconcile_account','reverse_transaction','undo_operation',
          'contribute_to_goal','withdraw_from_goal','remember_preference','link_bank_account'))))
    ORDER BY tc.rowid DESC LIMIT ? OFFSET ?`,user,user,conversation??null,conversation??null,limit,offset);
}

export function conversationalContext(db:Db,user:string,conversation:string,message:string,history:Excerpt[],mode:'recent'|'matching'|'compact',excluding:number[]){
  const recentUser=history.filter(row=>row.role==='user').slice(-2).map(row=>boundedExcerpt(row.content,320));
  const focus=[boundedExcerpt(message,850),...recentUser].join(' ');
  const recalled=recallConversationHistory(db,user,focus,excluding,mode==='compact'?3:6,conversation);
  const receipts=conversationOperations(db,user,conversation,0,mode==='compact'?3:6);
  return {recalled,receipts};
}

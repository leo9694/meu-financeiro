import {z} from 'zod';
import {date,key} from './contracts';
import {Problem} from './db';

const configSchema=z.object({username:z.string().min(1),clientId:z.string().min(1),clientSecret:z.string().min(1),itemId:key.optional(),
  mode:z.enum(['personal','regulated']).optional()});
const provider='https://api.pluggy.ai';
const timestamp=z.iso.datetime({offset:true}).nullish();
const currency=z.string().regex(/^[A-Z]{3}$/);
const money=z.number().transform(value=>Math.sign(value)*Math.round(Math.abs(value)*100)).pipe(z.number().int());
const itemSchema=z.object({id:key,connector:z.object({name:z.string(),isOpenFinance:z.boolean().optional()}),
  status:z.string(),executionStatus:z.string().nullish(),lastUpdatedAt:timestamp,consentExpiresAt:timestamp});
const accountSchema=z.object({id:key,itemId:key,name:z.string(),type:z.enum(['BANK','CREDIT']),
  currencyCode:currency,balance:money.nullish()});
const transactionSchema=z.object({id:key,accountId:key,description:z.string(),date:z.iso.datetime({offset:true}).or(date),
  amount:money,type:z.enum(['CREDIT','DEBIT']),status:z.string().nullish(),currencyCode:currency.nullish(),
  operationType:z.string().nullish(),category:z.string().nullish(),
  paymentData:z.object({referenceNumber:z.string().nullish()}).nullish()});
const cursor=z.string().min(1).max(1800);
const personalConnector=(name:string)=>/^meu\s*pluggy$/i.test(name.trim());

function ready(item:z.infer<typeof itemSchema>){
  if((item.consentExpiresAt&&Date.parse(item.consentExpiresAt)<=Date.now())||
      [item.status,item.executionStatus].some(status=>status&&/CONSENT_(?:EXPIRED|REVOKED)|USER_AUTHORIZATION_EXPIRED|LOGIN_ERROR|INVALID_CREDENTIALS|WAITING_USER_INPUT/.test(status))){
    throw new Problem('Autorize novamente a conexão no Open Finance para consultar o extrato.',409);
  }
}

export function createBanking(fetchBank:typeof fetch=fetch){
  const config=configSchema.safeParse({username:process.env.PLUGGY_OWNER,clientId:process.env.PLUGGY_CLIENT_ID,
    clientSecret:process.env.PLUGGY_CLIENT_SECRET,itemId:process.env.PLUGGY_ITEM_ID,mode:process.env.PLUGGY_CONNECTION_MODE}).data;
  if(!config)return null;
  const settings=config;
  let token:{key:string;until:number}|undefined;
  let auth:Promise<string>|undefined;

  async function request<T>(schema:z.ZodType<T>,path:string,init:RequestInit={}){
    let response:Response;
    try{
      response=await fetchBank(new URL(path,provider),{...init,redirect:'error',signal:AbortSignal.timeout(12_000)});
    }catch{throw new Problem('Não foi possível consultar o provedor bancário. Tente novamente.',502);}
    if(response.status===429)throw new Problem('O provedor limitou as consultas temporariamente. Aguarde e tente novamente.',429);
    if(response.status===404||response.status===409)throw new Problem('A conexão bancária está indisponível ou em atualização.',409);
    if(!response.ok)throw new Problem('O provedor bancário recusou a consulta. Confira a configuração e o consentimento.',502);
    const result=schema.safeParse(await response.json().catch(()=>null));
    if(!result.success)throw new Problem('O provedor retornou dados incompatíveis com a consulta de Open Finance.',502);
    return result.data;
  }

  async function apiKey(){
    if(token&&token.until>Date.now())return token.key;
    auth??=request(z.object({apiKey:z.string().min(1)}),'/auth',{method:'POST',
      headers:{'content-type':'application/json'},body:JSON.stringify({clientId:settings.clientId,clientSecret:settings.clientSecret})})
      .then(({apiKey})=>{
        token={key:apiKey,until:Date.now()+110*60_000};
        return apiKey;
      }).finally(()=>{auth=undefined;});
    return auth;
  }

  async function authorized<T>(schema:z.ZodType<T>,path:string){
    return request(schema,path,{headers:{'X-API-KEY':await apiKey()}});
  }

  async function item(itemId:string){
    const value=await authorized(itemSchema,'/items/'+itemId);
    if(value.id!==itemId)throw new Problem('O provedor retornou uma conexão diferente da configurada.',502);
    if(!value.connector.isOpenFinance&&!personalConnector(value.connector.name))
      throw new Problem('Use um vínculo MeuPluggy ou um conector de Open Finance.',409);
    ready(value);
    return value;
  }
  async function accounts(itemId:string){
    const data=await authorized(z.object({results:z.array(accountSchema)}),'/accounts?'+new URLSearchParams({itemId}));
    return data.results.filter(account=>account.itemId===itemId);
  }
  async function transactions(account:z.infer<typeof accountSchema>,after?:string){
      const accountId=account.id;
      const query=new URLSearchParams({accountId});
      if(after)query.set('after',after);
      const page=await authorized(z.object({results:z.array(transactionSchema),next:z.string().max(3000).nullable()}),'/v2/transactions?'+query);
      if(page.results.some(row=>row.accountId!==accountId))throw new Problem('O provedor retornou movimentações de outra conta.',502);
      const next=page.next===null?null:cursor.safeParse(new URLSearchParams(page.next).get('after')).data;
      if(next===undefined)throw new Problem('O provedor retornou uma página de extrato inválida.',502);
      return {next,
        transactions:page.results.map(row=>({id:row.id,date:row.date,description:row.description,
          amount:Math.abs(row.amount),direction:row.type==='DEBIT'?'out' as const:'in' as const,
          status:row.status??null,currencyCode:row.currencyCode??account.currencyCode,
          operationType:row.operationType??null,category:row.category??null,reference:row.paymentData?.referenceNumber??null}))};
  };
  return {owner:settings.username,initialItem:settings.itemId,item,accounts,transactions};
}

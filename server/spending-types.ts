import {normalize} from './db';
import {foodCategory} from './food-categories';

export const standardCategories=[
  {id:'fixed',label:'Despesas fixas'},
  {id:'variable',label:'Despesas variáveis'},
  {id:'fuel',label:'Combustível'},
  {id:'market',label:'Mercado'}
] as const;
export const marketCategories=[
  {id:'market_regular',label:'Mercado'},
  {id:'market_benefit',label:'Mercado benefício'}
] as const;
const fuelNames=new Set(['combustivel','combustiveis','gas station','gas stations','fuel','posto de combustivel']);

export function commonExpenseCategory(description:string){
  const name=normalize(description).replace(/^(?:(?:compra(?: no cartao| no debito| no credito| cartao| debito| credito)?|pix(?: enviado)?|pagamento)(?: em| para)? )+/,'');
  if(/\bmercado pago\b/.test(name))return null;
  if(/^(?:auto posto|autoposto|posto) .+/.test(name)
    &&!/^posto (?:de (?:saude|atendimento|servicos?)|fiscal|policial|medico)\b/.test(name))return 'Combustível';
  if(/^(?:supermercados?|hipermercado|mercearia|minimercado|mini mercado|mercadinho|mercado)(?: |$)/.test(name))return 'Mercado';
  return null;
}

export function standardSpendingCategory(name?:string|null){
  const key=normalize(name??'');
  if(key==='despesas fixas'||key==='despesa fixa')return 'fixed';
  if(key==='despesas variaveis'||key==='despesa variavel')return 'variable';
  if(fuelNames.has(key))return 'fuel';
  if(foodCategory(key)==='Supermercado')return key==='mercado beneficio'?'market_benefit':'market_regular';
  return null;
}

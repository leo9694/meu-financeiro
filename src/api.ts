export type Row=Record<string,any>;
export const money=(value:number=0)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(value/100);
export const dateNow=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Cuiaba'}).format(new Date());
export const displayDate=(value?:string)=>value?value.slice(0,10).split('-').reverse().join('/'):'—';
export const displayReminderTime=(value:number|string)=>new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Cuiaba',dateStyle:'short',timeStyle:'short'}).format(new Date(value));
export const decimal=(value:number=0)=>(value/100).toFixed(2).replace('.',',');
export function cents(value:string){
  const clean=value.trim().replace(/[^0-9.,+-]/g,'');
  if(!clean)return 0;
  const normalized=clean.includes(',')?clean.replaceAll('.','').replace(',','.'):clean;
  if(!/^[+-]?\d+(\.\d{1,2})?$/.test(normalized))throw Error('Informe um valor monetário válido.');
  return Math.round(Number(normalized)*100);
}
export async function api<T=any>(path:string,method='GET',data?:unknown):Promise<T>{
  const multipart=data instanceof FormData;
  const response=await fetch('/api'+path,{method,headers:{'x-finance-client':'1',...(data!==undefined&&!multipart?{'content-type':'application/json'}:{})},body:multipart?data:data!==undefined?JSON.stringify(data):undefined});
  const payload=await response.json();
  if(!response.ok){
    if(response.status===401&&!path.startsWith('/auth/'))window.dispatchEvent(new Event('finance-session-expired'));
    throw Error(payload.error||'Falha na solicitação.');
  }
  return payload;
}
export const accountLabels:Record<string,string>={bank:'Conta bancária',digital:'Conta digital',cash:'Dinheiro físico',wallet:'Carteira',food:'Vale-alimentação',meal:'Vale-refeição',investment:'Investimento',reserve:'Conta de reserva',credit:'Conta de crédito',loan:'Empréstimo'};
export const txLabels:Record<string,string>={income:'Receita',expense:'Despesa / débito',transfer:'Transferência',credit:'Compra no crédito',invoice_payment:'Pagamento de fatura',refund:'Estorno / reembolso',adjustment_in:'Ajuste de entrada',adjustment_out:'Ajuste de saída',benefit:'Recarga de benefício',loan:'Empréstimo recebido',loan_payment:'Pagamento de empréstimo'};
export const origins:Record<string,string>={manual:'Manual',agent:'Agente IA',import:'Importação',calendar:'Calendário',onboarding:'Configuração inicial'};
export const periodLabels:Record<string,string>={daily:'Diário',weekly:'Semanal',monthly:'Mensal',yearly:'Anual',custom:'Personalizado',once:'Uma vez'};
export const formatError=(error:unknown)=>error instanceof Error?error.message:'Ocorreu um erro.';
export const outflow=(type:string)=>['expense','credit','invoice_payment','loan_payment','adjustment_out'].includes(type);
export const query=(data:Record<string,string|number|undefined>)=>new URLSearchParams(Object.entries(data).filter(([,value])=>value!==''&&value!==undefined).map(([key,value])=>[key,String(value)])).toString();

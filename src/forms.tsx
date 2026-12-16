import {useState,type ReactNode} from 'react';
import {api,accountLabels,cents,dateNow,decimal,displayDate,money,periodLabels,txLabels,type Row} from './api';
import {Button,Field,Modal,RecordForm,Select,choices,labels,useData} from './ui';

type Option={value:string;label:string};
type Attribute={key:string;label:string;kind?:'amount'|'number'|'text'|'date'|'month'|'color'|'check'|'select';required?:boolean;initial?:string|number|boolean;options?:Option[];empty?:string;min?:number;max?:number;hint?:string};
export type FormContext={accounts:Row[];categories:Row[];cards:Row[];startDate?:string};
export type Editor={title:string;url:string;method?:string;fields:Attribute[];record?:Row;submit?:string};
export type FormOps={edit:(editor:Editor)=>void;after:(message:string,result?:Row)=>void;addTx:(row?:Row)=>void;openImport:()=>void;go:(page:string)=>void};
export const rowField=(key:string,label:string,options:Partial<Attribute>={}):Attribute=>({key,label,...options});
const amountField=(key:string,label:string,options:Partial<Attribute>={}):Attribute=>rowField(key,label,{kind:'amount',required:true,...options});
const selectField=(key:string,label:string,options:Option[],optional?:string):Attribute=>rowField(key,label,{kind:'select',options,empty:optional,required:!optional});
export function accountChoices(accounts:Row[],select?:string){return choices(accounts.filter(a=>!a.archived||a.id===select));}
export function resourceEditor(resource:string,context:FormContext,record?:Row):Editor{
  const a=accountChoices(context.accounts,record?.account_id);
  const c=choices(context.categories);
  const forms:Record<string,{name:string;fields:Attribute[]}>={
    accounts:{name:'conta',fields:[rowField('name','Nome da conta',{required:true}),rowField('institution','Instituição'),selectField('type','Tipo de conta',labels(accountLabels)),amountField('initial','Saldo inicial',{initial:0,hint:'Use valor negativo para representar uma dívida existente.'}),rowField('start_date','Data de início',{kind:'date',initial:context.startDate||dateNow(),required:true}),rowField('color','Cor da conta',{kind:'color',initial:'#0e8a63'}),selectField('icon','Ícone',labels({wallet:'Carteira',bank:'Banco',cash:'Dinheiro',card:'Cartão',food:'Alimentação',investment:'Investimento',reserve:'Reserva'})),rowField('cycle','Dia de início do ciclo',{kind:'number',min:1,max:31,initial:1,required:true}),rowField('restrictions','Restrições de uso')]},
    cards:{name:'cartão',fields:[rowField('name','Nome do cartão',{required:true}),selectField('account_id','Conta de crédito',choices(context.accounts.filter(a=>a.type==='credit'&&!a.archived)),'Selecione'),amountField('limit_total','Limite da instituição',{initial:0}),amountField('limit_user','Limite pessoal',{initial:0}),rowField('closing','Dia de fechamento',{kind:'number',min:1,max:31,initial:20,required:true}),rowField('due','Dia de vencimento',{kind:'number',min:1,max:31,initial:28,required:true})]},
    goals:{name:'meta',fields:[rowField('name','Nome da meta',{required:true}),amountField('target','Valor objetivo'),selectField('account_id','Conta vinculada',choices(context.accounts.filter(a=>['bank','digital','cash','wallet'].includes(a.type)&&!a.archived)),'Vincular depois'),rowField('deadline','Prazo',{kind:'date'}),selectField('priority','Prioridade',labels({normal:'Normal',high:'Alta',low:'Baixa'})),amountField('monthly','Aporte mensal planejado',{initial:0}),selectField('status','Status',labels({active:'Ativa',paused:'Pausada',completed:'Concluída'}))]},
    budgets:{name:'orçamento',fields:[rowField('name','Nome do orçamento',{required:true}),amountField('amount','Limite'),selectField('period','Período',labels({monthly:'Mensal',weekly:'Semanal',daily:'Diário'})),selectField('account_id','Conta',a,'Todas as contas'),selectField('category_id','Categoria',c,'Todas as categorias')]},
    plans:{name:'compromisso',fields:[rowField('description','Descrição',{required:true}),selectField('kind','Tipo',labels({expense:'Despesa',income:'Receita',benefit:'Recarga de benefício',credit:'Compra no crédito'})),amountField('amount','Valor previsto'),selectField('account_id','Conta',a,'Selecione'),selectField('category_id','Categoria',c,'Não classificada'),rowField('date','Primeira data',{kind:'date',initial:dateNow(),required:true}),selectField('frequency','Frequência',labels(periodLabels)),rowField('interval_days','Dias entre ocorrências personalizadas',{kind:'number',initial:1,min:1,max:366,required:true}),rowField('occurrences','Número de ocorrências',{kind:'number',min:1,max:10000,hint:'Opcional. Inclui a primeira cobrança.'}),rowField('end_date','Data final',{kind:'date',hint:'Opcional. Use uma data ou um número de ocorrências.'}),rowField('estimated','Valor estimado',{kind:'check'}),rowField('active','Ativo',{kind:'check',initial:true})]},
    categories:{name:'categoria',fields:[rowField('name','Nome',{required:true}),rowField('color','Cor',{kind:'color',initial:'#0e8a63'}),selectField('parent_id','Categoria principal',choices(context.categories.filter(category=>category.id!==record?.id)),'Categoria de primeiro nível')]},
    rules:{name:'regra',fields:[selectField('field','Campo analisado',labels({description:'Descrição',merchant:'Estabelecimento',account:'Conta',category:'Categoria de origem'})),rowField('pattern','Texto a procurar',{required:true}),selectField('account_scope','Aplicar em',labels({all:'Todas as contas',benefits:'Somente vales e benefícios'})),selectField('category_id','Categoria de destino',c,'Selecione')]},
    memories:{name:'memória',fields:[selectField('kind','Tipo',labels({merchant:'Estabelecimento',preference:'Preferência',income_date:'Data de recebimento',rule:'Regra',restriction:'Restrição',habit:'Hábito',correction:'Correção',account:'Conta'})),rowField('key','Nome ou termo',{required:true}),rowField('value','Informação',{required:true})]},
    alert_rules:{name:'alerta',fields:[selectField('kind','Tipo de alerta',labels({cash:'Saldo livre',benefit:'Benefício',budget:'Orçamento excedido',invoice:'Faturas',projection:'Risco de saldo negativo',goal:'Meta atrasada',stale:'Conta sem atualização',reconcile:'Conciliação',commitment:'Comprometimento da renda',unusual:'Gastos acima do padrão',recurring:'Recorrências',saving:'Economia'})),rowField('threshold','Limiar',{kind:'number',initial:0,hint:'Use centavos para saldo/orçamento, dias para vencimento ou desatualização, e porcentagem inteira para comparação de renda ou gastos.'}),rowField('frequency','Intervalo mínimo do push (horas)',{kind:'number',min:1,max:720,initial:24}),rowField('enabled','Ativo',{kind:'check',initial:true})]}
  };
  const definition=forms[resource];
  return {title:(record?.id?'Editar ':'Cadastrar ')+definition.name,url:'/resources/'+resource+(record?.id?'/'+record.id:''),method:record?.id?'PUT':'POST',fields:definition.fields,record};
}
export function Inputs({fields,record}:{fields:Attribute[];record?:Row}){
  return <>{fields.map(field=>{
    const value=record?.[field.key]??field.initial;
    return <Field label={field.label} hint={field.hint} key={field.key}>
      {field.kind==='select'?<Select name={field.key} initial={value===undefined?undefined:String(value)} placeholder={field.empty} options={field.options||[]} required={field.required}/>:
      field.kind==='check'?<input name={field.key} type="checkbox" defaultChecked={Boolean(value)}/>:
      <input name={field.key} type={field.kind==='amount'?'text':field.kind||'text'} inputMode={field.kind==='amount'?'decimal':undefined} placeholder={field.kind==='amount'?'0,00':undefined} required={field.required} min={field.min} max={field.max} maxLength={field.kind==='text'||!field.kind?field.key==='value'?1000:140:undefined} defaultValue={field.kind==='amount'&&value!==undefined?decimal(Number(value)):value===undefined?'':String(value)}/>}
    </Field>;
  })}</>;
}
function values(fields:Attribute[],data:FormData){
  return Object.fromEntries(fields.map(field=>{
    const value=String(data.get(field.key)||'').trim();
    if(!value&&['end_date','occurrences'].includes(field.key))return [field.key,null];
    return [field.key,field.kind==='amount'?cents(value):field.kind==='number'?Number(value):field.kind==='check'?data.has(field.key):value||(['account_id','category_id','parent_id','deadline','invoice','related_id','target_id'].includes(field.key)?null:'')];
  }));
}
export function ResourceModal({editor,close,after}:{editor:Editor;close:()=>void;after:FormOps['after']}){
  return <Modal title={editor.title} close={close}><RecordForm submit={editor.submit} close={close} action={async data=>{const result=await api(editor.url,editor.method||'POST',values(editor.fields,data));close();after('Alteração salva.',result);}}><div className="form-grid"><Inputs fields={editor.fields} record={editor.record}/></div></RecordForm></Modal>;
}
export function TxModal({context,record,close,after,openImport}:{context:FormContext;record?:Row;close:()=>void;after:FormOps['after'];openImport:()=>void}){
  const [kind,setKind]=useState(record?.kind||'expense');
  const [account,setAccount]=useState(record?.account_id||'');
  const [target,setTarget]=useState(record?.target_id||'');
  const [reversing,setReversing]=useState(false);
  const paired=['transfer','invoice_payment','loan','loan_payment'].includes(kind);
  const card=context.cards.find(card=>card.account_id===target);
  const invoices=card?.invoices.filter((invoice:Row)=>invoice.open>0||invoice.invoice===record?.invoice)||[];
  const bank=useData<{accounts?:Row[]}>('/banking');
  const linked=['income','expense'].includes(kind)?(bank.data?.accounts??[]).filter(a=>a.type==='BANK'&&a.currencyCode==='BRL')
    .map(a=>({id:a.id,name:a.institution+' · '+a.name})): [];
  if(record?.source==='Registro local'&&!linked.some(a=>a.id===record.account_id)&&['income','expense'].includes(kind))
    linked.push({id:record.account_id,name:record.account_name});
  const accountList=[...context.accounts.filter(a=>(!a.archived||a.id===account)&&(kind==='credit'?a.type==='credit':kind==='benefit'?['food','meal'].includes(a.type):kind==='loan'?a.type==='loan':kind==='refund'||kind.startsWith('adjustment')?true:!['credit','loan'].includes(a.type))),...linked];
  const fields=[rowField('description','Descrição',{required:true}),amountField('amount','Valor'),rowField('date','Data',{kind:'date',required:true,initial:dateNow()}),rowField('merchant','Estabelecimento'),selectField('category_id','Categoria',choices(context.categories),'Classificação automática'),selectField('behavior','Comportamento',labels({variable:'Variável',fixed:'Fixo',recurring:'Recorrente',exceptional:'Excepcional'})),rowField('essential','Despesa essencial',{kind:'check'})];
  if(kind==='credit')fields.push(rowField('installment_count','Parcelas',{kind:'number',min:1,max:72,initial:1,required:true}));
  const {data:related}=useData<Row[]>('/transactions?period=year&limit=100');
  const {data:installments}=useData<Row[]>(record?.installment_count?'/transactions/'+record.id+'/installments':'/accounts');
  return <Modal title={record?.id?'Editar movimentação':'Nova movimentação'} close={close} description="Registre uma movimentação já realizada.">
    {reversing?<RecordForm action={async()=>{const result=await api('/transactions/'+record?.id+'/reverse','POST',{});close();after('Movimentação revertida.',result);}} close={()=>setReversing(false)} submit="Confirmar reversão"><p>Reverter {record?.description} atualiza seus saldos e mantém o histórico.</p></RecordForm>:
    <RecordForm close={close} submit={record?.id?'Salvar correção':'Registrar movimentação'} action={async data=>{
      const result=await api(record?.id?'/transactions/'+record.id:'/transactions',record?.id?'PATCH':'POST',{...values(fields,data),kind,account_id:account,target_id:paired?target:null,invoice:kind==='invoice_payment'?String(data.get('invoice')||''):null,related_id:kind==='refund'?String(data.get('related_id')||'')||null:null,installment_count:kind==='credit'?Number(data.get('installment_count')):1});
      close();after(record?.id?'Movimentação corrigida.':'Movimentação registrada.',result);
    }}>
      {!accountList.length?<div className="inline-note">Nenhuma conta disponível para este tipo de movimentação.</div>:null}
      <div className="form-grid">
        <Field label="Tipo"><Select name="kind" value={kind} onChange={next=>{setKind(next);setAccount('');setTarget('');}} options={labels(txLabels)}/></Field>
        <Field label="Conta"><Select name="account_id" value={account} onChange={setAccount} required placeholder="Selecione" options={choices(accountList)}/></Field>
        {paired&&<Field label="Conta de destino"><Select name="target_id" value={target} onChange={setTarget} required placeholder="Selecione" options={choices(context.accounts.filter(a=>a.id!==account&&!a.archived&&(kind==='invoice_payment'?a.type==='credit':kind==='loan_payment'?a.type==='loan':!['credit','loan','food','meal'].includes(a.type))))}/></Field>}
        {kind==='invoice_payment'&&<Field label="Fatura"><Select name="invoice" required initial={record?.invoice} placeholder="Selecione" options={invoices.map((i:Row)=>({value:i.invoice,label:i.invoice+' · '+money(i.open)}))}/></Field>}
        {kind==='refund'&&<Field label="Compra original"><Select name="related_id" initial={record?.related_id} placeholder="Sem vínculo" options={(related||[]).filter(r=>r.account_id===account&&['credit','expense'].includes(r.kind)).map(r=>({value:r.id,label:r.description+' · '+displayDate(r.date)+' · '+money(r.amount)}))}/></Field>}
        <Inputs fields={fields} record={record}/>
      </div>
      {record?.installment_count>1&&installments?.length?<div className="aligned-list">{installments.map(i=><div key={i.number}><span>Parcela {i.number} · {displayDate(i.due_date)}</span><strong>{money(i.amount)}</strong></div>)}</div>:null}
      <div className="inline-actions">{record?.id?<Button variant="danger" size="small" onClick={()=>setReversing(true)}>Reverter movimentação</Button>:<Button variant="ghost" size="small" onClick={openImport}>Importar extrato</Button>}</div>
    </RecordForm>}
  </Modal>;
}
export function Head({title,detail,action}:{title:string;detail:string;action?:ReactNode}){
  return <div className="page-title"><div><h1>{title}</h1><p>{detail}</p></div>{action}</div>;
}

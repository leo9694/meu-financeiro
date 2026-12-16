import {useState} from 'react';
import {RefreshCw} from 'lucide-react';
import type {listBankCache,readBankCache} from '../server/bank-cache';
import type {linkedBalanceInfo} from '../server/linked-balance';
import {api,dateNow,displayDate,formatError,query} from './api';
import {Button,Empty,ErrorBlock,Field,Loading,Panel,RecordForm,Select,useData} from './ui';

type Cache=ReturnType<typeof listBankCache>;
export type BankConnection={configured:false}|{configured:true;links:Cache['links'];accounts:(Cache['accounts'][number]&{
  appBalance?:ReturnType<typeof linkedBalanceInfo>|null
})[]};
type Page=ReturnType<typeof readBankCache>;
const value=(amount:number,currency:string)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency}).format(amount/100);
const updateTime=(date:string)=>new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Cuiaba'}).format(new Date(date));

export function BankStatement({connected,onRefresh}:{connected:Extract<BankConnection,{configured:true}>;onRefresh:()=>void}){
  const [reload,refresh]=useState(0);
  const [selected,select]=useState('');
  const [syncing,setSyncing]=useState(false);
  const [adding,showAdd]=useState(false);
  const [feedback,setFeedback]=useState('');
  const [syncError,setSyncError]=useState('');
  const account=connected.accounts.find(account=>account.id===selected)
    ??connected.accounts.find(account=>account.type==='BANK')??connected.accounts[0];
  async function sync(){
    setSyncing(true);setFeedback('');setSyncError('');
    try{
      const result=await api<Cache&{updated:number;checked:number}>('/banking/refresh','POST',{});
      setFeedback(result.updated?'Nova coleta salva.':result.checked?'Verificação concluída.':'A última verificação foi feita há menos de uma hora.');
      refresh(n=>n+1);onRefresh();
    }catch(error){setSyncError(formatError(error));}
    finally{setSyncing(false);}
  }
  return <>
      <Panel title="Contas vinculadas">
        <div className="panel-section">
        <div className="inline-actions">
          <Button variant="secondary" size="small" disabled={syncing} onClick={()=>void sync()}><RefreshCw size={15}/> Verificar coleta</Button>
          <Button variant="ghost" size="small" onClick={()=>showAdd(value=>!value)}>Vincular outro banco</Button>
        </div>
        {adding&&<RecordForm submit="Vincular banco" close={()=>showAdd(false)} action={async form=>{
          await api('/banking/links','POST',{label:form.get('label'),itemId:form.get('itemId')});
          showAdd(false);refresh(n=>n+1);onRefresh();
        }}>
          <div className="form-grid">
            <Field label="Nome do banco"><input name="label" required maxLength={140}/></Field>
            <Field label="Item ID" hint="Identificador em Itens Conectados no Dashboard da Pluggy."><input name="itemId" required maxLength={36}/></Field>
          </div>
        </RecordForm>}
        {feedback&&<p role="status">{feedback}</p>}
        {syncError&&<ErrorBlock message={syncError}/>}
        {connected.links.filter(link=>link.error).map(link=><ErrorBlock key={link.id} message={link.label+' · '+link.error}/>)}
        {account&&<div className="form-grid">
          <Field label="Conta bancária"><Select name="bankAccount" value={account.id} onChange={select} options={connected.accounts.map(a=>({value:a.id,label:a.institution+' · '+a.name}))}/></Field>
          <p className="muted">Última coleta salva em {updateTime(account.lastUpdatedAt)}</p>
        </div>}
        </div>
      </Panel>
      {account?<BankRows accountId={account.id} appBalance={account.appBalance} refresh={reload}/>:<Empty title="Nenhuma conta disponível" detail="Aguarde a primeira coleta autorizada."/>}
  </>;
}

function BankRows({accountId,appBalance,refresh}:{accountId:string;appBalance?:ReturnType<typeof linkedBalanceInfo>|null;refresh:number}){
  const today=dateNow();
  const [from,setFrom]=useState(today.slice(0,8)+'01');
  const [to,setTo]=useState(today);
  return <>
    <div className="form-grid">
      <Field label="Data inicial"><input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></Field>
      <Field label="Data final"><input type="date" value={to} onChange={e=>setTo(e.target.value)}/></Field>
    </div>
    {from&&to&&from<=to?<BankPage key={accountId+':'+from+':'+to+':'+refresh} accountId={accountId} appBalance={appBalance} from={from} to={to}/>:<p>Selecione um período válido.</p>}
  </>;
}

function BankPage({accountId,appBalance,from,to}:{accountId:string;appBalance?:ReturnType<typeof linkedBalanceInfo>|null;from:string;to:string}){
  const [offset,setOffset]=useState(0);
  const result=useData<Page>('/banking/statement?'+query({accountId,from,to,offset}));
  if(result.error)return <ErrorBlock message={result.error}/>;
  if(result.loading||!result.data)return <Loading/>;
  const {transactions,nextOffset,account,totals}=result.data;
  function flow(direction:'in'|'out'){
    const rows=totals.filter(total=>total.direction===direction);
    return rows.length?rows.map(row=>value(row.amount,row.currencyCode)).join(' · '):value(0,account.currencyCode);
  }
  return <>
    <section className="stat-grid" aria-label="Resumo bancário">
      <div className="stat-card"><h2>Saldo informado pelo banco</h2><strong>{account.balance===null?'—':value(account.balance,account.currencyCode)}</strong><small>Na última coleta</small></div>
      {appBalance?.balance!=null&&<div className="stat-card"><h2>Saldo no app</h2><strong>{value(appBalance.balance,account.currencyCode)}</strong>
        <small>{appBalance.awaitingBank?'Aguardando conferência':appBalance.difference?'Diferença de '+value(appBalance.difference,account.currencyCode):'Conferido com a última coleta'}</small>
      </div>}
      <div className="stat-card"><h2>Entradas do período</h2><strong>{flow('in')}</strong><small>Inclui transferências recebidas</small></div>
      <div className="stat-card"><h2>Saídas do período</h2><strong>{flow('out')}</strong><small>Inclui transferências e pagamentos</small></div>
    </section>
    <Panel title="Movimentações do banco">
    {transactions.length?<div className="table-wrap"><table aria-label="Movimentações do banco">
      <thead><tr><th>Data</th><th>Descrição</th><th className="align-right">Valor</th></tr></thead>
      <tbody>{transactions.map(row=><tr key={row.id}><td>{displayDate(row.date)}</td>
        <td>{row.description}{(row.category||row.behavior||row.note||row.status==='PENDING')&&<small>
          {[row.category,row.behavior==='fixed'?'Fixo':row.behavior==='variable'?'Variável':null,
            row.classificationSource==='rule'?'Regra mensal':null,row.note,row.status==='PENDING'?'Pendente no banco':null].filter(Boolean).join(' · ')}
        </small>}</td>
        <td className="align-right nowrap">{row.direction==='out'?'−':'+ '}{value(row.amount,row.currencyCode)}</td></tr>)}</tbody>
    </table></div>:<Empty title="Nenhuma movimentação neste período"/>}
    {(nextOffset!==null||offset>0)&&<div className="inline-actions">
      <Button variant="secondary" disabled={offset===0} onClick={()=>setOffset(current=>Math.max(0,current-50))}>Página anterior</Button>
      <Button variant="secondary" disabled={nextOffset===null} onClick={()=>{if(nextOffset!==null)setOffset(nextOffset);}}>Próxima página</Button>
    </div>}
    </Panel>
  </>;
}

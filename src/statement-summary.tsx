import {useState} from 'react';
import type {Finance} from '../server/finance';
import {accountLabels,displayDate,money,type Row} from './api';
import {Filters} from './dashboard';
import {Button,Empty,ErrorBlock,Loading,Panel} from './ui';

type Overview=ReturnType<Finance['statementOverview']>&{historicalBankBalancesUnavailable?:boolean;
  accounts:(ReturnType<Finance['statementOverview']>['accounts'][number]&{
    bankBalance?:number|null;manualDate?:string|null;awaitingBank?:boolean;
  })[]};
export type StatementSummary=ReturnType<Finance['statementTotals']>&{overview:Overview;bankAccounts?:{id:string;name:string;institution:string}[]};
const sourceNames={cash:'Contas e dinheiro',credit:'Cartões de crédito',benefits:'Vales',other:'Reservas, investimentos e dívidas'};
type TableRow={id:string;label:string;detail?:string}&Pick<Overview['totals'],'received'|'grossSpent'|'spent'|'balance'>;
const totalColumns=[['received','Recebido bruto'],['grossSpent','Gasto bruto'],['spent','Gasto líquido'],['balance','Saldo']] as const;

export function StatementFilters({accounts,categories,cards,values,onChange}:{
  accounts:Row[];categories:Row[];cards:Row[];values:Record<string,string>;onChange:(value:Record<string,string>)=>void
}){
  const [advanced,setAdvanced]=useState(false);
  const active=['category_id','card_id','kind','origin'].filter(key=>values[key]);
  return <div className="dashboard-tools">
    <Filters accounts={accounts} categories={categories} cards={cards} values={values} extended={advanced} onChange={next=>{
      if(next.account_id&&next.account_id!==values.account_id)next.card_id='';
      if(next.card_id&&next.card_id!==values.card_id)next.account_id='';
      onChange(next);
    }}/>
    <Button size="small" variant="secondary" aria-expanded={advanced} onClick={()=>setAdvanced(open=>!open)}>
      {advanced?'Menos filtros':active.length?`Mais filtros (${active.length})`:'Mais filtros'}
    </Button>
    {active.length>0&&<Button size="small" variant="ghost" onClick={()=>onChange({...values,category_id:'',card_id:'',kind:'',origin:''})}>Limpar filtros extras</Button>}
  </div>;
}

function TotalsTable({rows,label}:{rows:TableRow[];label:string}){
  return <div className="table-wrap statement-totals"><table aria-label={label} role="table">
    <thead><tr><th scope="col">{label}</th>{totalColumns.map(([key,title])=><th key={key} scope="col" className="align-right">{title}</th>)}</tr></thead>
    <tbody role="rowgroup">{rows.map(row=><tr key={row.id} role="row"><th scope="row" role="rowheader">{row.label}{row.detail&&<small>{row.detail}</small>}</th>
      {totalColumns.map(([key,title])=><td key={key} role="cell" className="align-right nowrap"><span aria-hidden="true" className="statement-total-caption">{title}</span>{money(row[key])}</td>)}
    </tr>)}</tbody>
  </table></div>;
}

export function FinancialOverview({summary,error,loading,selected}:{summary?:StatementSummary;error?:string;loading:boolean;selected:boolean}){
  if(error)return <ErrorBlock message={error}/>;
  if(loading||!summary)return <Loading/>;
  const {overview,accountFlow:flow}=summary;
  const {totals,transfers}=overview;
  const selectedAccount=selected&&overview.accounts[0];
  const cards=[
    {label:'Recebido bruto',value:totals.received,detail:`Receitas ${money(totals.income)} · Vales ${money(totals.benefitCredits)}`},
    {label:'Gasto bruto',value:totals.grossSpent,detail:'Compras antes dos estornos'},
    {label:'Gasto líquido',value:totals.spent,detail:`Estornos ${money(totals.refunds)}`},
    {label:selected?'Saldo da conta':'Soma dos saldos',value:totals.balance,detail:selectedAccount&&selectedAccount.bankBalance!=null
      ?`Banco: ${money(selectedAccount.bankBalance)}${selectedAccount.awaitingBank?' · Aguardando conferência':''}`
      :`Em ${displayDate(overview.balanceDate)}${selected?'':' · Livre '+money(overview.available)}`}
  ];
  return <>
    <section className="stat-grid" aria-label="Totais do período">{cards.map(card=><div className="stat-card" key={card.label}><h2>{card.label}</h2><strong>{money(card.value)}</strong><small>{card.detail}</small></div>)}</section>
    {overview.historicalBankBalancesUnavailable&&<p className="muted">O saldo histórico usa os registros locais disponíveis. A última posição informada pelo banco aparece no período atual.</p>}
    {!selected&&<Panel title="Por conta">{overview.accounts.length
      ?<TotalsTable label="Conta" rows={overview.accounts.map(account=>({...account,label:account.name,detail:accountLabels[account.type]}))}/>
      :<Empty title="Nenhuma conta no período"/>}
      {overview.sources.length>0&&<details className="summary-detail"><summary>Totais por meio de pagamento</summary>
        <TotalsTable label="Fonte" rows={overview.sources.map(source=>({...source,id:source.source,label:sourceNames[source.source]}))}/>
      </details>}
    </Panel>}
    <Panel title="Transferências entre contas">
      <div className="summary-transfer"><strong>{money(transfers.volume)}</strong>
        <span>{transfers.count} {transfers.count===1?'transferência':'transferências'}</span>
        {transfers.count>0&&<span>{transfers.invalid===0?'Partidas conferidas':`${transfers.invalid} com divergência nas partidas`}</span>}
        {selected&&overview.accounts[0]&&<span>Recebidas {money(totals.transferIn)} · Enviadas {money(totals.transferOut)}</span>}
      </div>
      {flow&&<details className="summary-detail"><summary>Composição do saldo</summary>
        <dl className="statement-flow"><div><dt>Saldo de partida</dt><dd>{money(flow.opening)}</dd><small>Em {displayDate(flow.openingDate)}</small></div>
          <div><dt>Entradas na conta</dt><dd>{money(flow.inflow)}</dd></div><div><dt>Saídas da conta</dt><dd>{money(flow.outflow)}</dd></div>
          <div><dt>Variação líquida</dt><dd>{money(flow.net)}</dd></div></dl>
        <p className="muted statement-note">As saídas incluem transferências e pagamentos de dívidas e faturas.{flow.reconciliation&&<> Saldo informado em {displayDate(flow.reconciliation.date)} · {money(flow.reconciliation.reported)} · {flow.reconciliation.difference?money(flow.reconciliation.difference)+' de diferença':'conciliado'}</>}</p>
      </details>}
    </Panel>
  </>;
}

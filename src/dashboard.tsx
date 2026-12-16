import {lazy,Suspense,useId,useState} from 'react';
import {ArrowDownLeft,ArrowRight,ArrowUpRight,Banknote,Bell,CalendarDays,ChartNoAxesCombined,ChevronDown,CreditCard,Flag,Landmark,PiggyBank,Plus,ShieldCheck,SlidersHorizontal,Sparkles,Utensils,Wallet} from 'lucide-react';
import {dateNow,displayDate,money,query,accountLabels,type Row} from './api';
import {Button,Empty,ErrorBlock,Loading,Panel,Select,TxTable,choices,labels,useData} from './ui';
import {origins,txLabels} from './api';
import type {combinedFinance} from '../server/combined-finance';

const CashChart=lazy(()=>import('./charts').then(m=>({default:m.CashChart})));
const CategoryChart=lazy(()=>import('./charts').then(m=>({default:m.CategoryChart})));
type FixedExpenses=ReturnType<ReturnType<typeof combinedFinance>['dashboard']>['fixedExpenses'];

function FixedExpenseCard({expenses}:{expenses:FixedExpenses}){
  return <Panel title="Despesas fixas" className="fixed-expense-card"
    action={expenses.registered>0&&<small>{expenses.paid} de {expenses.registered} {expenses.registered===1?'paga':'pagas'}</small>}>
    {expenses.items.length?<ul className="fixed-expense-list">
      {expenses.items.map(item=><li key={item.id} className={item.paid?'fixed-expense-paid':'fixed-expense-open'}>
        <div><strong>{item.description}</strong><small>
          {item.amount!==null&&money(item.amount)+(item.estimated?' estimado':'')+' · '}{displayDate(item.date)}
        </small></div>
        <span className="pill">{item.paid?'Paga':'Em aberto'}</span>
      </li>)}
    </ul>:<p className="fixed-expense-empty">Nenhuma despesa fixa no período.</p>}
  </Panel>;
}
function SpendingDetails({selection,filters,refresh}:{selection:Record<string,string>;filters:Record<string,string>;refresh:number}){
  const rows=useData<Row[]>('/dashboard/spending?'+query({...filters,...selection}),refresh);
  return rows.error?<ErrorBlock message={rows.error}/>:rows.loading||!rows.data?<Loading/>:<TxTable rows={rows.data} compact/>;
}
function CustomDates({initialFrom,initialTo,apply}:{initialFrom:string;initialTo:string;apply:(from:string,to:string)=>void}){
  const [from,setFrom]=useState(initialFrom);
  const [to,setTo]=useState(initialTo);
  const hintId=useId();
  const reversed=Boolean(from&&to&&to<from);
  const tooLong=Date.parse(to)-Date.parse(from)>1000*86_400_000;
  const invalid=reversed||tooLong;
  return <form className="date-filters" aria-label="Período personalizado" onSubmit={event=>{
    event.preventDefault();
    if(from&&to&&!invalid)apply(from,to);
  }}>
    <label><span>De</span><input aria-label="Data inicial" aria-describedby={invalid?hintId:undefined} type="date" value={from} onChange={event=>setFrom(event.target.value)} required/></label>
    <label><span>Até</span><input aria-label="Data final" aria-describedby={invalid?hintId:undefined} type="date" value={to} onChange={event=>setTo(event.target.value)} required/></label>
    <Button type="submit" size="small" variant="secondary" disabled={!from||!to||invalid||(from===initialFrom&&to===initialTo)}>Aplicar período</Button>
    {invalid&&<small id={hintId} role="status">{reversed?'Ajuste as datas para aplicar o período.':'Selecione um período de até 1.001 dias.'}</small>}
  </form>;
}
export function Filters({accounts,categories,cards,values,onChange,extended=false}:{accounts:Row[];categories:Row[];cards?:Row[];values:Record<string,string>;onChange:(value:Record<string,string>)=>void;extended?:boolean}){
  const month=(values.ref||values.from||dateNow()).slice(0,7);
  const first=month+'-01';
  const lastDate=new Date(first+'T00:00:00Z');
  lastDate.setUTCMonth(lastDate.getUTCMonth()+1,0);
  const from=values.from||first;
  const to=values.to||lastDate.toISOString().slice(0,10);
  const change=(key:string,value:string)=>onChange({...values,[key]:value});
  const changePeriod=(period:string)=>onChange({...values,period,from:'',to:'',
    ref:period==='selected-month'||period==='custom'?first:''});
  return <div className="filters">
    <span className="filter-calendar"><CalendarDays size={16} aria-hidden="true"/><Select name="period" value={values.period||'month'} onChange={changePeriod} options={labels({month:'Mês atual','selected-month':'Escolher mês',week:'Esta semana',cycle:'Ciclo financeiro',quarter:'Últimos 3 meses',year:'Este ano',custom:'Período personalizado'})}/></span>
    {values.period==='selected-month'&&<label className="month-filter"><span className="sr-only">Mês e ano</span>
      <input type="month" value={month} onChange={event=>{
        if(/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value))change('ref',event.target.value+'-01');
      }}/></label>}
    {values.period==='custom'&&<CustomDates key={from+'/'+to} initialFrom={from} initialTo={to} apply={(from,to)=>onChange({...values,ref:'',from,to})}/>}
    <Select name="account" value={values.account_id||''} onChange={value=>change('account_id',value)} placeholder="Todas as contas" options={choices(accounts)}/>
    {extended&&<><Select name="category" value={values.category_id||''} onChange={value=>change('category_id',value)} placeholder="Todas as categorias" options={choices(categories)}/>
    <Select name="card" value={values.card_id||''} onChange={value=>change('card_id',value)} placeholder="Todos os cartões" options={choices(cards||[])}/>
    <Select name="type" value={values.kind||''} onChange={value=>change('kind',value)} placeholder="Todos os tipos" options={labels(txLabels)}/>
    <Select name="origin" value={values.origin||''} onChange={value=>change('origin',value)} placeholder="Todas as origens" options={labels(origins)}/></>}
  </div>;
}
export function Dashboard({refresh,go,add,accounts,categories,cards,startDate,newAccount}:{refresh:number;go:(page:string)=>void;add:()=>void;newAccount:()=>void;accounts:Row[];categories:Row[];cards:Row[];startDate?:string}){
  const [filters,setFilters]=useState<Record<string,string>>({period:'month'});
  const [showFilters,toggle]=useState(false);
  const [chart,setChart]=useState<'flow'|'balance'|'expenses'|'projection'>('flow');
  const [interval,setInterval]=useState('weekly');
  const [activityCount,setActivityCount]=useState(6);
  const {data:s,error,loading}=useData<Row>('/dashboard?'+query(filters),refresh);
  if(error)return <ErrorBlock message={error}/>;
  if(!s)return <Loading/>;
  const allowance:Row[]=s.benefitBalances??[];
  const stats=[
    ['Receitas do período',s.income,ArrowDownLeft,'mint'],
    ['Despesas do período',s.expenses,ArrowUpRight,'peach'],
    ['Despesas previstas',s.plannedExpensesInPeriod,CalendarDays,'indigo'],
    ['Dinheiro reservado',s.reserved,PiggyBank,'amber']
  ] as const;
  const overviewLink='agent?prompt='+encodeURIComponent('Gere um resumo financeiro de '+s.filters.from+' a '+s.filters.to+' com os dados reais e os alertas ativos.');
  const activityFilters=query(filters);
  return <div className="page dashboard" aria-busy={loading}>
    <div className="page-title dashboard-title"><h1>Visão geral</h1><Button onClick={add}><Plus size={18}/> Nova movimentação</Button></div>
    <div className="dashboard-tools overview-filters"><Filters accounts={[...accounts,...(s.bankAccounts??[]).map((a:Row)=>({...a,name:a.institution+' · '+a.name}))]} categories={categories} cards={cards} values={filters} onChange={next=>{setFilters(next);setActivityCount(6);}} extended={showFilters}/><Button size="small" variant="ghost" aria-expanded={showFilters} onClick={()=>toggle(!showFilters)}><SlidersHorizontal size={15}/>{showFilters?'Menos filtros':'Mais filtros'}</Button></div>
    <div className="overview-balances">
      <section className="hero-balance" aria-labelledby="available-title">
        <div className="hero-main"><h2 id="available-title" className="hero-caption"><Wallet size={17}/> Saldo disponível</h2><strong>{money(s.available)}</strong></div>
        {allowance.length>0&&<section className="hero-allowances" aria-labelledby="allowance-title">
          <h3 id="allowance-title"><Utensils size={15}/>{allowance.some(account=>account.type==='meal')?'Alimentação e refeição':'Vale-alimentação'}</h3>
          <dl>{allowance.map(account=><div key={account.id}><dt>{account.name}</dt><dd>{money(account.balance)}</dd></div>)}</dl>
        </section>}
      </section>
      <div className="overview-balance-details">
        <Panel title="Patrimônio líquido" action={<Landmark size={17}/>}><strong>{money(s.netWorth)}</strong></Panel>
        <Panel title="Saldo projetado" action={<ChartNoAxesCombined size={17}/>}><strong>{money(s.projection)}</strong><small>Até {displayDate(s.until)}</small></Panel>
      </div>
    </div>
    <div className="stat-grid overview-stats">{stats.map(([title,value,Icon,theme])=><article key={title} className="stat-card"><div className={'metric-icon '+theme}><Icon size={17}/></div><div><h2>{title}</h2><strong>{money(value)}</strong></div></article>)}</div>
    {s.historicalBankBalancesUnavailable&&<p className="muted">O banco disponibiliza o saldo da última coleta. Os saldos de datas anteriores incluem as contas locais.</p>}
    {s.bankLinks?.some((link:Row)=>link.error)&&<p className="muted">Uma conexão bancária está com falha. A Visão geral mostra os últimos dados salvos.</p>}
    {!startDate&&!accounts.length&&!s.bankAccounts?.length&&<section className="setup-strip"><div className="metric-icon mint"><ShieldCheck size={20}/></div><div><strong>Comece pelo seu saldo atual</strong><p>Cadastre suas contas ou revise o perfil de referência no assistente inicial.</p></div><Button variant="secondary" size="small" onClick={()=>go('onboarding')}>Configurar <ArrowRight size={16}/></Button></section>}
    <div className="overview-columns">
      <Panel title="Gastos por categoria"><div className="spending-groups">{s.spendingCategories.map((row:Row)=><SpendingGroup key={row.id} item={row} filters={filters} refresh={refresh}/>)}</div></Panel>
      <FixedExpenseCard expenses={s.fixedExpenses}/>
    </div>
    <div className="overview-columns">
      <Panel title="Últimas movimentações" action={<Button variant="ghost" size="small" onClick={()=>go('transactions?'+activityFilters)}>Ver extrato <ArrowRight size={15}/></Button>}>
        <TxTable rows={s.latest.slice(0,activityCount)} compact/>
        {s.latest.length>activityCount&&<div className="panel-section"><Button variant="ghost" size="small" onClick={()=>setActivityCount(s.latest.length)}>Ver mais movimentações</Button></div>}
      </Panel>
      <Panel title="Evolução financeira" action={<Select name="granularity" value={interval} onChange={setInterval} options={labels({timeline:'Diário',weekly:'Semanal',monthly:'Mensal'})}/>} className="finance-chart">
        <div className="chart-tabs" aria-label="Indicador do gráfico">{([['flow','Receitas e despesas'],['balance',s.hasBank?'Patrimônio local':'Patrimônio'],['expenses','Gastos'],['projection','Projeção']] as const).map(([key,label])=><button type="button" className={chart===key?'active':''} key={key} onClick={()=>setChart(key)}>{label}</button>)}</div>
        <Suspense fallback={<Loading/>}><CashChart data={chart==='projection'?s.projected.filter((p:Row)=>p.kind==='expense'||p.kind==='credit'):s[interval]} mode={chart}/></Suspense>
      </Panel>
    </div>
    <div className="overview-columns">
      <Panel title="Distribuição dos gastos"><Suspense fallback={<Loading/>}><CategoryChart data={s.spendingCategories.map((row:Row)=>({name:row.label,value:row.value}))}/></Suspense></Panel>
      <Panel title="Compromissos e economia">
        <div className="aligned-list overview-commitments">{([[Landmark,'Dívidas',s.debt],[CreditCard,'Faturas abertas',s.openInvoices],[Banknote,'Capacidade de economia',s.savingCapacity]] as const).map(([Icon,label,value])=><div key={label}><span><Icon size={17}/>{label}</span><strong>{money(value)}</strong></div>)}</div>
      </Panel>
    </div>
    <div className="lower-grid equal"><Panel title="Contas e carteiras" action={<Button variant="ghost" size="small" onClick={()=>go('accounts')}>Ver contas <ArrowRight size={15}/></Button>}>
      {s.accounts.length?<div className="aligned-list">{s.accounts.map((a:Row)=><div key={a.id}><span><i style={{background:a.color||'#0e8a63'}}/>{a.name}<small>{accountLabels[a.type]}{a.source?' · '+a.source:''}</small></span><strong>{a.balanceAvailable===false?'—':money(a.balance)}</strong></div>)}</div>:<Empty title="Adicione uma conta" action={<Button variant="secondary" size="small" onClick={newAccount}><Plus size={15}/> Nova conta</Button>}/>}
    </Panel><Panel title="Metas financeiras" action={<Button variant="ghost" size="small" onClick={()=>go('goals')}>Ver metas <ArrowRight size={15}/></Button>}>
      {s.goals.length?<div className="progress-list">{s.goals.slice(0,5).map((g:Row)=><div key={g.id}><span><strong>{g.name}</strong><small>{g.percent}%</small></span><progress value={g.percent} max={100}/><small>{money(g.saved)} de {money(g.target)}</small></div>)}</div>:<Empty title="Nenhuma meta cadastrada" icon={Flag}/>}
    </Panel></div>
    <div className="overview-columns">
      <Panel title="Orçamento" action={<Button variant="ghost" size="small" onClick={()=>go('planning')}>Planejamento <ArrowRight size={15}/></Button>}>
        {s.budgets.length?<div className="progress-list">{s.budgets.map((b:Row)=><div key={b.id}><span><strong>{b.name}</strong><small>{money(b.spent)} / {money(b.amount)}</small></span><progress value={Math.max(0,Math.min(b.spent,b.amount))} max={b.amount}/></div>)}</div>:<p className="panel-section muted">Nenhum orçamento cadastrado.</p>}
      </Panel>
      <Panel title="Alertas" action={<Button variant="ghost" size="small" onClick={()=>go('alerts')}>Ver alertas <ArrowRight size={15}/></Button>}>
        {s.alerts.length?<div className="aligned-list">{s.alerts.slice(0,5).map((a:Row)=><div key={a.id}><span><Bell size={16}/>{a.title}</span><small>{a.detail}</small></div>)}</div>:<p className="panel-section muted">Sem alertas.</p>}
      </Panel>
    </div>
    <Panel title="Resumo do Zod" action={<Button variant="ghost" size="small" onClick={()=>go(overviewLink)}><Sparkles size={15}/> Gerar resumo</Button>}>
      {s.brief&&<p className="panel-section">{s.brief.content.replace(/[#*]/g,'').slice(0,270)}{s.brief.content.length>270?'…':''}</p>}
    </Panel>
  </div>;
}

function SpendingGroup({item,filters,refresh}:{item:Row;filters:Record<string,string>;refresh:number}){
  const [open,setOpen]=useState(false);
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary><span><ChevronDown size={15}/>{item.label}</span><strong>{money(item.value)}</strong></summary>
    {open&&(item.children?.length?<div className="spending-subgroups">
      {item.children.map((child:Row)=><SpendingGroup key={child.id} item={child} filters={filters} refresh={refresh}/>)}
    </div>:<SpendingDetails selection={{group:item.id}} filters={filters} refresh={refresh}/>)}
  </details>;
}

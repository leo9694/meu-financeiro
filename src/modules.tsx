import {useEffect,useState} from 'react';
import {AlertTriangle,ArrowRight,Bell,CalendarDays,ChevronLeft,ChevronRight,CreditCard,Flag,Landmark,Plus,ReceiptText,Upload,Wallet} from 'lucide-react';
import {api,accountLabels,cents,dateNow,decimal,displayDate,displayReminderTime,formatError,money,periodLabels,query,txLabels,type Row} from './api';
import {Button,Empty,ErrorBlock,Field,Loading,Modal,Panel,RecordForm,Select,TxTable,choices,labels,useData} from './ui';
import {Head,resourceEditor,rowField,type FormContext,type FormOps} from './forms';
import {FinancialOverview,StatementFilters,type StatementSummary} from './statement-summary';
import {BankStatement,type BankConnection} from './bank-statement';

type Props={context:FormContext;ops:FormOps;refresh:number;initialFilters?:Record<string,string>};
export function Transactions({context,ops,refresh,initialFilters}:Props){
  const [source,setSource]=useState<'bank'|'manual'|null>(null);
  const [bankVersion,reloadBank]=useState(0);
  const [bankMessage,setBankMessage]=useState(false);
  const bank=useData<BankConnection>('/banking',refresh+bankVersion);
  const connection=bank.data?.configured?bank.data:null;
  const showBank=source==='bank';
  return <div className="page">
    <Head title="Extrato" detail={showBank?'Saldos e movimentações recebidos pelo Open Finance.':'Consulte os lançamentos locais e do Open Finance.'} action={<div className="statement-actions">
      <div className={'statement-sources'+(connection?' linked':'')} role="group" aria-label="Fontes do extrato">
        {connection&&<Button variant={source===null?'primary':'secondary'} aria-pressed={source===null} onClick={()=>setSource(null)}>Todas as fontes</Button>}
        <Button variant={showBank?'primary':'secondary'} aria-pressed={showBank} onClick={()=>{
          if(connection)setSource('bank');else setBankMessage(true);
        }}><Landmark size={16}/> Extrato bancário</Button>
        {connection&&<Button variant={source==='manual'?'primary':'secondary'} aria-pressed={source==='manual'} onClick={()=>setSource('manual')}>Extrato manual</Button>}
      </div>
      {!showBank&&<div className="statement-commands"><Button variant="secondary" onClick={ops.openImport}><Upload size={16}/> Importar</Button><Button onClick={()=>ops.addTx()}><Plus size={17}/> Nova movimentação</Button></div>}
    </div>}/>
    {!bank.data&&bank.loading&&source===null?<Loading/>:showBank&&connection
      ?<BankStatement connected={connection} onRefresh={()=>reloadBank(n=>n+1)}/>
      :<ConsolidatedStatement key={source??'all'} context={context} ops={ops} refresh={refresh} initialFilters={initialFilters} manual={source==='manual'}/>}
    {bankMessage&&<Modal title="Extrato bancário" close={()=>setBankMessage(false)}>{bank.error
      ?<ErrorBlock message={bank.error}/>
      :<Empty title="Conexão pendente" detail="Configure um vínculo de Open Finance autorizado para consultar sua conta."/>}</Modal>}
  </div>;
}

function ConsolidatedStatement({context,ops,refresh,initialFilters,manual}:Props&{manual:boolean}){
  const [filters,setFilters]=useState<Record<string,string>>(initialFilters||{period:'month'});
  const [offset,setOffset]=useState(0);
  const [classifying,setClassifying]=useState<Row>();
  const source=manual?'manual':'all';
  const {data,error,loading}=useData<Row[]>('/transactions?'+query({...filters,offset,limit:25,source}),refresh);
  const totals=useData<StatementSummary>('/transactions/summary?'+query({...filters,source}),refresh);
  const accounts=[...context.accounts,...(totals.data?.bankAccounts??[]).map(a=>({...a,name:a.institution+' · '+a.name}))];
  return <>
    <StatementFilters accounts={accounts} categories={context.categories} cards={context.cards} values={filters} onChange={values=>{setOffset(0);setFilters(values);}}/>
    <FinancialOverview summary={totals.data} error={totals.error} loading={totals.loading} selected={Boolean(filters.account_id||filters.card_id)}/>
    <Panel title="Movimentações" action={<div className="inline-actions"><Button variant="secondary" size="icon" aria-label="Página anterior" disabled={offset===0} onClick={()=>setOffset(offset-25)}><ChevronLeft size={17}/></Button><Button variant="secondary" size="icon" aria-label="Próxima página" disabled={(data?.length||0)<25} onClick={()=>setOffset(offset+25)}><ChevronRight size={17}/></Button></div>}>
      {error?<ErrorBlock message={error}/>:loading&&!data?<Loading/>:<TxTable rows={data||[]} onClick={row=>row.canClassify?setClassifying(row):ops.addTx(row)}/>}
    </Panel>
    {classifying&&<BankClassificationForm row={classifying} close={()=>setClassifying(undefined)} saved={()=>ops.after('Classificação salva no app.')}/>}
  </>;
}
function BankClassificationForm({row,close,saved}:{row:Row;close:()=>void;saved:()=>void}){
  const [monthly,setMonthly]=useState(false);
  return <Modal title="Classificar lançamento" description={row.description+' · '+money(row.amount)} close={close}>
    <RecordForm submit="Salvar classificação" close={close} action={async form=>{
      const category=String(form.get('category')||'').trim();
      const description=String(form.get('description')||'').trim();
      const treatment=form.get('treatment')||undefined;
      const changes={category_name:category||undefined,description:description||undefined,behavior:form.get('behavior'),note:form.get('note'),treatment,
        ...(monthly?{monthly:{pattern:form.get('pattern'),match_amount:form.get('exactAmount')==='on'}}:{})};
      await api('/banking/classification','PATCH',{id:row.id,changes});
      close();saved();
    }}>
      <div className="form-grid">
        <Field label="Descrição da compra"><input name="description" maxLength={140} defaultValue={row.description}/></Field>
        <Field label="Assunto"><input name="category" maxLength={140} defaultValue={row.category_id?row.category_name:''}/></Field>
        <Field label="Tipo de gasto"><Select name="behavior" initial={row.behavior||'variable'} options={labels({variable:'Variável',fixed:'Fixo',recurring:'Recorrente',exceptional:'Excepcional'})}/></Field>
        <Field label="Movimentação"><Select name="treatment" placeholder="Manter classificação" options={labels(row.statement_delta<0?{expense:'Despesa',transfer:'Transferência'}:{income:'Receita',transfer:'Transferência'})}/></Field>
        <Field label="Observação"><input name="note" maxLength={500} defaultValue={row.note||''}/></Field>
      </div>
      <label className="checkbox"><input type="checkbox" checked={monthly} onChange={e=>setMonthly(e.target.checked)}/> Aplicar às próximas cobranças mensais</label>
      {monthly&&<><Field label="Trecho da descrição"><input name="pattern" required minLength={5} maxLength={140}/></Field>
        <label className="checkbox"><input name="exactAmount" type="checkbox"/> Exigir o mesmo valor</label></>}
    </RecordForm>
  </Modal>;
}
function LinkedAccounts({refresh,ops,credit=false}:{refresh:number;ops:FormOps;credit?:boolean}){
  const bank=useData<BankConnection>('/banking',refresh);
  const [updating,setUpdating]=useState<{id:string;name:string}>();
  if(!bank.data?.configured)return null;
  const accounts=bank.data.accounts.filter(account=>!credit||account.type==='CREDIT');
  if(!accounts.length)return null;
  return <Panel title={credit?'Cartões vinculados':'Contas vinculadas pelo Open Finance'}>
    <div className="aligned-list">{accounts.map(account=><div key={account.id}>
      <span>{account.institution} · {account.name}<small>Última coleta em {displayDate(account.lastUpdatedAt)}
        {account.appBalance?.bankBalance!=null&&account.appBalance.balance!==account.appBalance.bankBalance&&' · Banco '+money(account.appBalance.bankBalance)}</small></span>
      <strong>{account.appBalance?.balance!=null?money(account.appBalance.balance):account.balance===null?'—':
        new Intl.NumberFormat('pt-BR',{style:'currency',currency:account.currencyCode}).format(account.balance/100)}</strong>
      {account.type==='BANK'&&account.currencyCode==='BRL'&&<Button size="small" variant="secondary"
        onClick={()=>setUpdating({id:account.id,name:account.institution+' · '+account.name})}>Informar saldo</Button>}
      <Button size="small" variant="ghost" onClick={()=>ops.go('transactions?account_id='+account.id)}>Extrato <ArrowRight size={14}/></Button>
    </div>)}</div>
    {updating&&<Modal title={'Informar saldo · '+updating.name} close={()=>setUpdating(undefined)}>
      <RecordForm submit="Atualizar saldo" close={()=>setUpdating(undefined)} action={async form=>{
        const result=await api('/accounts/'+updating.id+'/reconcile','POST',{date:form.get('date'),reported:cents(String(form.get('reported'))),apply:true});
        setUpdating(undefined);ops.after('Saldo atualizado no app.',result);
      }}>
        <div className="form-grid">
          <Field label="Saldo informado"><input name="reported" inputMode="decimal" placeholder="0,00" required/></Field>
          <Field label="Data do saldo"><input name="date" type="date" defaultValue={dateNow()} required/></Field>
        </div>
      </RecordForm>
    </Modal>}
  </Panel>;
}
export function Accounts({context,ops,refresh}:Props){
  const [history,setHistory]=useState<Row>();
  const [archiving,setArchiving]=useState<Row>();
  const {data:snapshots}=useData<Row[]>(history?'/accounts/'+history.id+'/snapshots':'/accounts',refresh);
  return <div className="page"><Head title="Contas e carteiras" detail="Gerencie saldos, reservas e conciliações." action={<Button onClick={()=>ops.edit(resourceEditor('accounts',context))}><Plus size={17}/> Nova conta</Button>}/>
    <LinkedAccounts refresh={refresh} ops={ops}/>
    {!context.accounts.length?<Panel title="Suas contas"><Empty title="Nenhuma conta cadastrada" detail="Cadastre a primeira conta para registrar seus saldos." icon={Wallet}/></Panel>:
    <div className="card-grid">{context.accounts.map(a=><article className="panel account-card" key={a.id}><div className="account-top"><span className="metric-icon" style={{color:a.color,background:a.color+'19'}}>{a.icon==='bank'?<Landmark size={19}/>:a.icon==='card'?<CreditCard size={19}/>:<Wallet size={19}/>}</span><span className="pill">{a.archived?'Arquivada':accountLabels[a.type]}</span></div><h2>{a.name}</h2>{a.institution&&<p>{a.institution}</p>}<strong className="account-value">{money(a.balance)}</strong>
      <dl><div><dt>Saldo inicial</dt><dd>{money(a.initial)}</dd></div><div><dt>Reservado</dt><dd>{money(a.reserved)}</dd></div><div><dt>Último valor informado</dt><dd>{a.reported===null?'—':money(a.reported)}</dd></div><div><dt>Conciliação</dt><dd>{a.reported===null?'Pendente':a.difference===0?'Conciliada':money(a.difference)+' de diferença'}</dd></div><div><dt>Atualização</dt><dd>{displayDate(a.reported_date||a.start_date)}</dd></div></dl>
      {a.restrictions&&<p className="muted">{a.restrictions}</p>}
      <div className="inline-actions"><Button size="small" variant="secondary" onClick={()=>ops.edit(resourceEditor('accounts',context,a))}>Editar</Button><Button size="small" variant="secondary" onClick={()=>setHistory(a)}>Conciliação</Button><Button size="small" variant="ghost" onClick={()=>setArchiving(a)}>{a.archived?'Reativar':'Arquivar'}</Button><Button size="small" variant="ghost" onClick={()=>ops.go('transactions?account_id='+a.id)}>Extrato <ArrowRight size={14}/></Button></div>
    </article>)}</div>}
    {history&&<Modal title={'Conciliação · '+history.name} description="Compare o saldo informado com os lançamentos da conta." close={()=>setHistory(undefined)}>
      <RecordForm submit="Registrar saldo informado" close={()=>setHistory(undefined)} action={async form=>{
        const result=await api('/accounts/'+history.id+'/reconcile','POST',{date:form.get('date'),reported:cents(String(form.get('reported')))});
        setHistory(undefined);ops.after(result.difference?'Saldo informado registrado. Diferença de '+money(result.difference)+'.':'Saldo conciliado.',result);
      }}>
        <div className="form-grid"><Field label="Data do saldo"><input name="date" type="date" defaultValue={dateNow()} required/></Field><Field label="Saldo informado"><input name="reported" inputMode="decimal" placeholder="0,00" required/></Field></div>
        <div className="aligned-list">{snapshots?.filter(s=>s.date).slice(0,8).map(s=><div key={s.id}><span>{displayDate(s.date)}</span><strong>{money(s.reported)} · calculado {money(s.calculated)}</strong></div>)}</div>
      </RecordForm></Modal>}
    {archiving&&<Modal title={archiving.archived?'Reativar conta':'Arquivar conta'} close={()=>setArchiving(undefined)}><RecordForm submit="Confirmar" close={()=>setArchiving(undefined)} action={async()=>{const result=await api('/accounts/'+archiving.id+'/archive','POST',{archived:!archiving.archived});setArchiving(undefined);ops.after('Status da conta atualizado.',result);}}><p>{archiving.name}</p></RecordForm></Modal>}
  </div>;
}
export function Cards({context,ops,refresh}:Props){
  return <div className="page"><Head title="Cartões de crédito" detail="Acompanhe limites, compras parceladas e vencimentos." action={<Button onClick={()=>ops.edit(resourceEditor('cards',context))}><Plus size={17}/> Novo cartão</Button>}/>
    <LinkedAccounts refresh={refresh} ops={ops} credit/>
    {!context.cards.length?<Panel title="Seus cartões"><Empty title="Nenhum cartão cadastrado" detail="Crie uma conta do tipo crédito e vincule seu cartão." action={<Button variant="secondary" onClick={()=>ops.edit(resourceEditor('accounts',context,{type:'credit'}))}>Cadastrar conta de crédito</Button>} icon={CreditCard}/></Panel>:
    <div className="lower-grid equal">{context.cards.map(c=><Panel key={c.id} title={c.name} description={'Fechamento dia '+c.closing+' · Vencimento dia '+c.due} action={<Button variant="secondary" size="small" onClick={()=>ops.edit(resourceEditor('cards',context,c))}>Editar</Button>}>
      <dl className="detail-grid">{[['Limite da instituição',c.limit_total],['Limite pessoal',c.limit_user],['Utilizado',c.used],['Disponível na instituição',c.available],['Disponível no limite pessoal',c.configured_available]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}</dl>
      <div className="panel-section"><h3>Faturas</h3>{c.invoices.length?<div className="aligned-list">{c.invoices.map((f:Row)=><div key={f.invoice}><span>{displayDate(f.due_date)}<small>{money(f.paid)} pagos</small></span><strong>{money(f.open)} em aberto</strong></div>)}</div>:<p className="muted">Nenhuma fatura registrada.</p>}</div>
      <div className="panel-section inline-actions"><Button size="small" variant="secondary" onClick={()=>ops.addTx({kind:'credit',account_id:c.account_id})}>Registrar compra</Button><Button size="small" variant="secondary" onClick={()=>ops.addTx({kind:'invoice_payment',target_id:c.account_id})}>Registrar pagamento</Button></div>
    </Panel>)}</div>}
  </div>;
}
export function Benefits({ops,refresh,context}:Props){
  const {data,error,loading}=useData<Row[]>('/benefits',refresh);
  return <div className="page"><Head title="Benefícios alimentares" detail="Acompanhe o saldo e compare o consumo do ciclo com o mês." action={<Button onClick={()=>ops.addTx({kind:'benefit'})}><Plus size={17}/> Registrar recarga</Button>}/>
    {error?<ErrorBlock message={error}/>:loading&&!data?<Loading/>:!data?.length?<Panel title="Seus benefícios"><Empty title="Nenhum vale cadastrado" detail="Cadastre uma conta de vale-alimentação ou vale-refeição." action={<Button variant="secondary" onClick={()=>ops.edit(resourceEditor('accounts',context,{type:'food'}))}>Nova conta de benefício</Button>}/></Panel>:
    <div className="card-grid">{data.map(a=><Panel key={a.id} title={a.name} description={accountLabels[a.type]} action={<span className="pill">{money(a.balance)}</span>}>
      <dl className="detail-grid">{[['Ciclo',displayDate(a.cycle.from)+' a '+displayDate(a.cycle.to)],['Consumo no ciclo',money(a.consumption)],['Consumo no mês',money(a.calendarConsumption)],['Média diária no ciclo',money(a.average)],['Duração estimada',a.daysLeft===null?'Histórico insuficiente':a.daysLeft+' dias'],['Próxima recarga',a.recharge?displayDate(a.recharge.date)+' · '+money(a.recharge.amount):'Sem previsão']].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <div className="panel-section inline-actions"><Button size="small" variant="secondary" onClick={()=>ops.addTx({kind:'expense',account_id:a.id})}>Registrar compra</Button><Button size="small" variant="ghost" onClick={()=>ops.go('transactions?account_id='+a.id)}>Histórico</Button></div>
    </Panel>)}</div>}
  </div>;
}
export function Goals({context,ops,refresh}:Props){
  const {data,error,loading}=useData<Row[]>('/goals',refresh);
  const [active,setActive]=useState<{goal:Row;withdraw:boolean}>();
  return <div className="page"><Head title="Metas financeiras" detail="Reserve dinheiro para o que você quer realizar." action={<Button onClick={()=>ops.edit(resourceEditor('goals',context))}><Plus size={17}/> Nova meta</Button>}/>
    {error?<ErrorBlock message={error}/>:loading&&!data?<Loading/>:!data?.length?<Panel title="Suas metas"><Empty title="Nenhuma meta cadastrada" detail="Defina um objetivo, prazo e valor para começar." icon={Flag}/></Panel>:
    <div className="card-grid">{data.map(g=><Panel key={g.id} title={g.name} description={{active:'Ativa',paused:'Pausada',completed:'Concluída'}[String(g.status)]} action={<Button variant="secondary" size="small" onClick={()=>ops.edit(resourceEditor('goals',context,g))}>Editar</Button>}>
      <div className="progress-list"><div><span><strong>{money(g.saved)} de {money(g.target)}</strong><small>{g.percent}%</small></span><progress value={g.percent} max={100}/><small>Prazo {displayDate(g.deadline)} · Previsão {g.estimate||'—'}</small></div></div>
      <div className="aligned-list">{g.contributions.slice(0,5).map((c:Row)=><div key={c.id}><span>{c.delta>0?'Aporte':'Retirada'} · {displayDate(c.date)}</span><strong>{money(c.delta)}</strong></div>)}</div>
      <div className="panel-section inline-actions">{g.reserveAccount?<Button size="small" variant="secondary" onClick={()=>ops.addTx({kind:'transfer',target_id:g.account_id})}>Transferir para a reserva</Button>:<><Button size="small" variant="secondary" onClick={()=>setActive({goal:g,withdraw:false})}>Aportar</Button><Button size="small" variant="ghost" onClick={()=>setActive({goal:g,withdraw:true})}>Retirar</Button></>}</div>
    </Panel>)}</div>}
    {active&&<Modal title={(active.withdraw?'Retirada':'Aporte')+' · '+active.goal.name} close={()=>setActive(undefined)}><RecordForm close={()=>setActive(undefined)} action={async form=>{
      const amount=cents(String(form.get('amount')));if(amount<=0)throw Error('Informe um valor positivo.');
      const result=await api('/goals/'+active.goal.id+'/contributions','POST',{account_id:form.get('account_id'),date:form.get('date'),delta:active.withdraw?-amount:amount});
      setActive(undefined);ops.after(active.withdraw?'Retirada registrada.':'Aporte registrado.',result);
    }}><div className="form-grid"><Field label="Conta"><Select name="account_id" options={choices(context.accounts.filter(a=>!a.archived&&['bank','digital','cash','wallet'].includes(a.type)))} initial={active.goal.account_id} placeholder="Selecione" required/></Field><Field label="Valor"><input name="amount" inputMode="decimal" required/></Field><Field label="Data"><input name="date" type="date" required defaultValue={dateNow()}/></Field></div></RecordForm></Modal>}
  </div>;
}
export function Planning({context,ops,refresh}:Props){
  const {data:budgets,error}=useData<Row[]>('/budgets',refresh);
  const {data:overview}=useData<Row>('/dashboard',refresh);
  const [purchase,setPurchase]=useState('0,00');
  const [monthly,setMonthly]=useState('0,00');
  const [months,setMonths]=useState('12');
  const [scenario,setScenario]=useState('realistic');
  const [result,setResult]=useState<Row>();
  const [failure,setFailure]=useState('');
  useEffect(()=>{
    let current=true;
    const timer=setTimeout(async()=>{
      try{
        setFailure('');
        const data=await api('/simulate','POST',{purchase:cents(purchase),monthly:cents(monthly),months:Number(months),scenario});
        if(current)setResult(data);
      }catch(e){if(current)setFailure(formatError(e));}
    },250);
    return ()=>{current=false;clearTimeout(timer);};
  },[purchase,monthly,months,scenario,refresh]);
  return <div className="page"><Head title="Planejamento" detail="Defina limites e simule o impacto de novos planos." action={<Button onClick={()=>ops.edit(resourceEditor('budgets',context))}><Plus size={17}/> Novo orçamento</Button>}/>
    <div className="lower-grid equal"><Panel title="Orçamentos" description="Planejado e realizado no período de cada limite.">
      {error?<ErrorBlock message={error}/>:budgets?.length?<div className="progress-list">{budgets.map(b=><div key={b.id}><span><strong>{b.name}</strong><Button variant="ghost" size="small" onClick={()=>ops.edit(resourceEditor('budgets',context,b))}>Editar</Button></span><progress value={Math.max(0,Math.min(b.spent,b.amount))} max={b.amount}/><small>{periodLabels[b.period]} · {money(b.spent)} de {money(b.amount)} · {money(b.remaining)} restantes</small></div>)}</div>:<Empty title="Nenhum orçamento configurado"/>}
    </Panel><Panel title="Simulador financeiro" description="A projeção usa seu saldo livre, faturas e despesas previstas.">
      <div className="panel-section form-grid"><Field label="Compra simulada"><input value={purchase} onChange={e=>setPurchase(e.target.value)} inputMode="decimal"/></Field><Field label="Economia mensal"><input value={monthly} onChange={e=>setMonthly(e.target.value)} inputMode="decimal"/></Field><Field label="Quantidade de meses"><input type="number" min={1} max={120} value={months} onChange={e=>setMonths(e.target.value)}/></Field><Field label="Cenário"><Select name="scenario" options={labels({realistic:'Realista',optimistic:'Otimista',conservative:'Conservador'})} value={scenario} onChange={setScenario}/></Field></div>
      {failure?<ErrorBlock message={failure}/>:result&&<div className="aligned-list"><div><span>Saldo após a compra</span><strong>{money(result.afterPurchase)}</strong></div><div><span>Economia no intervalo</span><strong>{money(result.newSavings)}</strong></div>{result.goals.map((g:Row,index:number)=><div key={index}><span>{g.name}</span><strong>{money(g.simulated)} de {money(g.target)}</strong></div>)}</div>}
      <p className="panel-section muted">O cenário otimista reduz as despesas previstas em 10%. O conservador as aumenta em 15%.</p>
    </Panel></div>
    <Panel title="Planejamento do próximo recebimento" description="Use o valor previsto e os limites mensais para distribuir a renda." action={<Button variant="secondary" size="small" onClick={()=>ops.go('calendar')}>Calendário <ArrowRight size={15}/></Button>}>
      {overview?.nextIncome?<div className="aligned-list"><div><span>{overview.nextIncome.description} · {displayDate(overview.nextIncome.date)}<small>Receita prevista</small></span><strong>{money(overview.nextIncome.amount)}</strong></div>
        <div><span>Saldo livre projetado até o recebimento</span><strong>{money(overview.projection)}</strong></div>
        <div><span>Recebimento menos o orçamento mensal geral<small>Considera o maior limite geral configurado. Limites específicos podem se sobrepor.</small></span><strong>{money(overview.nextIncome.amount-Math.max(0,...(budgets||[]).filter(b=>b.period==='monthly'&&!b.account_id&&!b.category_id).map(b=>b.amount)))}</strong></div>
      </div>:<Empty title="Nenhum recebimento previsto" detail="Cadastre seu próximo salário no calendário financeiro."/>}
    </Panel></div>;
}
export function Calendar({context,ops,refresh}:Props){
  const [period,setPeriod]=useState('month');
  const [ref,setRef]=useState(dateNow());
  const [active,setActive]=useState<Row>();
  const {data,error}=useData<Row>('/calendar?'+query({period,ref}),refresh);
  const plans=useData<Row[]>('/resources/plans',refresh);
  const bank=useData<BankConnection>('/banking',refresh);
  const linked=(bank.data?.configured?bank.data.accounts:[]).filter(a=>a.type==='BANK'&&a.currencyCode==='BRL')
    .map(a=>({...a,name:a.institution+' · '+a.name}));
  const planContext={...context,accounts:[...context.accounts,...linked]};
  const current=plans.data?.filter(plan=>plan.status!=='ended')??[];
  const ended=plans.data?.filter(plan=>plan.status==='ended')??[];
  const planRows=(rows:Row[])=><div className="aligned-list">{rows.map(p=><div key={p.id}>
    <span>{p.description}<small>{periodLabels[p.frequency]}{p.last_date?' · Última cobrança '+displayDate(p.last_date):''}{p.status==='paused'?' · Pausado':''}{p.bank_account_id?' · '+(linked.find(a=>a.id===p.bank_account_id)?.name??'Open Finance'):''}</small></span>
    <strong>{money(p.amount)}</strong><Button size="small" variant="secondary" onClick={()=>ops.edit(resourceEditor('plans',planContext,p))}>Editar</Button>
  </div>)}</div>;
  return <div className="page"><Head title="Calendário financeiro" detail="Organize vencimentos, recebimentos e compromissos futuros." action={<Button onClick={()=>ops.edit(resourceEditor('plans',planContext))}><Plus size={17}/> Novo compromisso</Button>}/>
    <div className="filters"><Select name="period" options={labels({month:'Mês',week:'Semana',quarter:'Três meses',year:'Ano'})} value={period} onChange={setPeriod}/><input aria-label="Data de referência" type="date" value={ref} onChange={e=>setRef(e.target.value)}/></div>
    <Panel title="Agenda" description="Confirme os valores quando a movimentação for realizada.">{error?<ErrorBlock message={error}/>:!data?<Loading/>:data.planned.length+data.invoices.length?<div className="aligned-list">
      {data.planned.map((p:Row)=><div key={p.schedule_key}><span><CalendarDays size={16}/>{displayDate(p.date)} · {p.description}<small>{txLabels[p.kind]}{p.estimated?' · Estimado':''}{p.bank_account_id?' · '+(linked.find(a=>a.id===p.bank_account_id)?.name??'Open Finance'):''}</small></span><strong>{money(p.amount)}</strong>{p.date<=dateNow()&&<Button size="small" variant="secondary" onClick={()=>setActive(p)}>{p.bank_account_id?'Vincular movimentação':'Realizar'}</Button>}</div>)}
      {data.invoices.map((i:Row)=><div key={i.card+i.invoice}><span><CreditCard size={16}/>{displayDate(i.due_date)} · {i.card}</span><strong>{money(i.open)}</strong><Button size="small" variant="ghost" onClick={()=>ops.go('cards')}>Ver fatura</Button></div>)}
    </div>:<Empty title="Nenhum compromisso no período" icon={CalendarDays}/>}</Panel>
    {data&&data.recent?.length>0&&<Panel title="Movimentações do período" action={<Button size="small" variant="ghost" onClick={()=>ops.go('transactions?'+query({period:'custom',...data.period}))}>Ver extrato <ArrowRight size={15}/></Button>}>
      <TxTable rows={data.recent} compact/>
    </Panel>}
    <Panel title="Regras e recorrências">
      {plans.error?<ErrorBlock message={plans.error}/>:plans.loading?<Loading/>:current.length?planRows(current):<Empty title="Nenhum compromisso ativo"/>}
      {ended.length>0&&<details className="panel-section"><summary>Encerrados ({ended.length})</summary>{planRows(ended)}</details>}
    </Panel>
    {active&&(active.bank_account_id
      ?<BankPlanPayment plan={active} refresh={refresh} close={()=>setActive(undefined)} after={ops.after}/>
      :<Modal title={'Confirmar · '+active.description} close={()=>setActive(undefined)}><RecordForm submit="Confirmar realização" close={()=>setActive(undefined)} action={async form=>{const result=await api('/plans/'+active.id+'/realize','POST',{date:active.date,amount:cents(String(form.get('amount')))});setActive(undefined);ops.after('Compromisso registrado no extrato.',result);}}><Field label="Valor realizado"><input name="amount" inputMode="decimal" defaultValue={decimal(active.amount)} required/></Field></RecordForm></Modal>)}
  </div>;
}
function BankPlanPayment({plan,refresh,close,after}:{plan:Row;refresh:number;close:()=>void;after:FormOps['after']}){
  const result=useData<Row[]>('/plans/'+plan.id+'/bank-payments?'+query({date:plan.date}),refresh);
  return <Modal title={'Vincular · '+plan.description} close={close}>{result.error?<ErrorBlock message={result.error}/>:!result.data?<Loading/>:
    result.data.length?<RecordForm submit="Confirmar vínculo" close={close} action={async form=>{
      const saved=await api('/plans/'+plan.id+'/realize','POST',{date:plan.date,bank_transaction_id:form.get('payment')});
      close();
      after('Movimentação bancária vinculada ao compromisso.',saved);
    }}>
      <Field label="Movimentação no extrato"><Select name="payment" placeholder="Selecione" required
        options={result.data.map(row=>({value:row.id,label:displayDate(row.date)+' · '+row.description+' · '+money(row.amount)}))}/></Field>
    </RecordForm>:<Empty title="Nenhuma movimentação disponível" detail="Consulte novamente após a próxima atualização bancária."/>}
  </Modal>;
}
export function Alerts({context,ops,refresh}:Props){
  const {data,error}=useData<Row[]>('/alerts',refresh);
  const rules=useData<Row[]>('/resources/alert_rules',refresh);
  const tasks=useData<Row[]>('/reminders',refresh);
  const [completing,setCompleting]=useState<string>();
  async function complete(id:string){
    setCompleting(id);
    try{ops.after('Tarefa concluída.',await api('/reminders/'+id+'/complete','POST',{}));}
    catch(e){ops.after(formatError(e));}
    finally{setCompleting(undefined);}
  }
  return <div className="page"><Head title="Alertas" detail="Acompanhe mudanças e compromissos que pedem atenção." action={<Button onClick={()=>ops.edit(resourceEditor('alert_rules',context))}><Plus size={17}/> Configurar alerta</Button>}/>
    <BankNotices ops={ops} refresh={refresh}/>
    <Panel title="Tarefas e lembretes">{tasks.error?<ErrorBlock message={tasks.error}/>:!tasks.data?<Loading/>:tasks.data.length?
      <div className="aligned-list">{tasks.data.map(task=><div key={task.id}>
        <span><Bell size={16}/>{task.title}<small>{task.due_at===null?'Sem data':displayReminderTime(task.due_at)}{task.details?' · '+task.details:''}</small></span>
        {task.completed_at?<span className="pill">Concluída</span>:<>
          {task.due_at!==null&&task.due_at<=Date.now()&&<span className="pill attention">Na hora</span>}
          <Button size="small" variant="secondary" disabled={Boolean(completing)} onClick={()=>void complete(task.id)}>Concluir</Button>
        </>}
      </div>)}</div>:<Empty title="Nenhuma tarefa ou lembrete" action={<Button variant="secondary" size="small" onClick={()=>ops.go('agent')}>Pedir ao Zod</Button>}/>}</Panel>
    <Panel title="Alertas atuais">{error?<ErrorBlock message={error}/>:!data?<Loading/>:data.length?<div className="aligned-list">{data.map(a=><div key={a.id}><span><AlertTriangle size={16}/>{a.title}<small>{a.detail}</small></span><span className={'pill '+a.priority}>{{critical:'Crítico',attention:'Atenção',info:'Informativo'}[String(a.priority)]}</span></div>)}</div>:<Empty title="Nenhum alerta no momento" icon={Bell}/>}</Panel>
    <Panel title="Configurações personalizadas">{rules.data?.length?<div className="aligned-list">{rules.data.map(rule=><div key={rule.id}><span>{resourceEditor('alert_rules',context).fields[0].options?.find(o=>o.value===rule.kind)?.label}<small>{rule.enabled?'Ativo':'Desativado'} · {rule.frequency}h</small></span><Button variant="secondary" size="small" onClick={()=>ops.edit(resourceEditor('alert_rules',context,rule))}>Editar</Button></div>)}</div>:<Empty title="Limiares padrão em uso"/>}</Panel>
  </div>;
}
function BankNotices({ops,refresh}:{ops:FormOps;refresh:number}){
  const data=useData<{notices:Row[];triggers:Row[]}>('/bank-notices',refresh);
  const [saving,setSaving]=useState(false);
  async function update(path:string,message:string){
    setSaving(true);
    try{ops.after(message,await api(path,'POST',{}));}
    catch(e){ops.after(formatError(e));}
    finally{setSaving(false);}
  }
  return <Panel title="Avisos bancários do Zod" action={<Button size="small" variant="ghost" onClick={()=>ops.go('settings')}>Notificações</Button>}>
    {data.error?<ErrorBlock message={data.error}/>:!data.data?<Loading/>:<>
      {data.data.notices.length?<div className="bank-notices">{data.data.notices.map(notice=><details key={notice.id}>
        <summary><strong>{notice.title}</strong>{!notice.read_at&&<span className="pill">Novo</span>}<small>{notice.body} · {displayReminderTime(notice.created_at)}</small></summary>
        <div className="aligned-list">{notice.items.map((row:Row,index:number)=><div key={index}>
          <span>{row.description}<small>{row.account} · {row.category??'Para categorizar'}</small></span><strong>{money(row.amount)}</strong>
        </div>)}</div>
        {!notice.read_at&&<Button variant="ghost" size="small" disabled={saving} onClick={()=>void update('/bank-notices/'+notice.id+'/read','Aviso marcado como lido.')}>Marcar como lido</Button>}
      </details>)}</div>:<Empty title="Nenhum aviso bancário ainda" detail="Os novos gastos aparecem após a sincronização do banco."/>}
      {data.data.triggers.length>0&&<details className="panel-section"><summary>Gatilhos de pagamento</summary>
        <div className="aligned-list">{data.data.triggers.map(trigger=><div key={trigger.id}>
          <span>{trigger.title}<small>{trigger.finished_at?'Encerrado':trigger.repeat?'A cada pagamento correspondente':'Próximo pagamento correspondente'}</small></span>
          {!trigger.finished_at&&<Button variant="ghost" size="small" disabled={saving} onClick={()=>void update('/bank-triggers/'+trigger.id+'/close','Gatilho desativado.')}>Desativar</Button>}
        </div>)}</div>
      </details>}
    </>}
  </Panel>;
}
export function Categories({context,ops,refresh}:Props){
  const rules=useData<Row[]>('/resources/rules',refresh);
  return <div className="page"><Head title="Categorias e classificação" detail="Organize os gastos e configure regras para novos lançamentos." action={<Button onClick={()=>ops.edit(resourceEditor('categories',context))}><Plus size={17}/> Nova categoria</Button>}/>
    <div className="lower-grid equal"><Panel title="Categorias"><div className="aligned-list">{context.categories.map(c=><div key={c.id}><span><i style={{background:c.color}}/>{c.name}{c.parent_id&&<small>{context.categories.find(a=>a.id===c.parent_id)?.name}</small>}</span><Button variant="ghost" size="small" onClick={()=>ops.edit(resourceEditor('categories',context,c))}>Editar</Button></div>)}</div></Panel>
    <Panel title="Regras automáticas" action={<Button variant="secondary" size="small" onClick={()=>ops.edit(resourceEditor('rules',context))}><Plus size={15}/> Nova regra</Button>}>
      {rules.data?.length?<div className="aligned-list">{rules.data.map(r=><div key={r.id}><span>{r.pattern}<small>{context.categories.find(c=>c.id===r.category_id)?.name}</small></span><Button variant="ghost" size="small" onClick={()=>ops.edit(resourceEditor('rules',context,r))}>Editar</Button></div>)}</div>:<Empty title="Nenhuma regra cadastrada" icon={ReceiptText}/>}
    </Panel></div></div>;
}

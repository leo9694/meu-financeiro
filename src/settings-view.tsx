import {useEffect,useState} from 'react';
import {Bell,Download,FileDown,HardDrive,KeyRound,Plus,RefreshCw,ShieldCheck} from 'lucide-react';
import {api,displayDate,formatError,money,query,type Row} from './api';
import {Button,Empty,ErrorBlock,Field,Panel,RecordForm,Select,labels,useData} from './ui';
import {Head,resourceEditor,type FormContext,type FormOps} from './forms';
import {FinancialOverview,StatementFilters,type StatementSummary} from './statement-summary';
import {appRefreshParam,updateApp} from './update-app';

type Props={context:FormContext;ops:FormOps;refresh:number};
const usd=(n:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'USD',maximumFractionDigits:4}).format(n);
const entities:Record<string,string>={accounts:'Conta',cards:'Cartão',transactions:'Movimentação',contributions:'Aporte ou retirada',snapshots:'Conciliação',plans:'Compromisso',goals:'Meta',budgets:'Orçamento',memories:'Memória',documents:'Importação',alert_rules:'Alerta',bank_links:'Vínculo bancário',bank_classifications:'Classificação bancária',categories:'Categoria',rules:'Regra'};
const verbs:Record<string,string>={create:'Criação',update:'Atualização',replace:'Correção',reverse:'Reversão',delete:'Exclusão',undo:'Desfazer',prepare:'Revisão',confirm:'Confirmação'};
export function ReportView({context,ops,refresh}:Props){
  const [filters,setFilters]=useState<Record<string,string>>({period:'month'});
  const s=useData<StatementSummary>('/transactions/summary?'+query(filters),refresh);
  const selected=Boolean(filters.account_id||filters.card_id);
  function analyze(){
    const overview=s.data?.overview;
    if(!overview)return;
    const {from,to}=overview.period;
    const account=selected&&overview.accounts[0];
    const filterQuery=query(filters);
    const prompt='Gere um resumo financeiro. De '+from+' a '+to+', confira recebido bruto, gasto bruto e líquido, estornos, saldos finais e transferências internas. Mostre o total e os valores por conta.'
      +(account?' A conta selecionada é '+account.name+'.':'')+' Filtros selecionados no relatório: '+filterQuery;
    ops.go('agent?prompt='+encodeURIComponent(prompt));
  }
  return <div className="page">
    <Head title="Relatórios financeiros" detail="Recebimentos, gastos e saldos por período." action={<Button variant="secondary" disabled={s.loading||!s.data} onClick={analyze}>Analisar com IA</Button>}/>
    <StatementFilters accounts={[...context.accounts,...(s.data?.bankAccounts??[]).map(a=>({...a,name:a.institution+' · '+a.name}))]} categories={context.categories} cards={context.cards} values={filters} onChange={setFilters}/>
    <FinancialOverview summary={s.data} error={s.error} loading={s.loading} selected={selected}/>
    <Panel title="Exportar período" action={<FileDown size={20}/>}><div className="panel-section inline-actions">{['pdf','csv','json'].map(format=><Button key={format} asChild variant="secondary" size="small"><a href={'/api/export?'+query({...filters,format})}><Download size={15}/> {format.toUpperCase()}</a></Button>)}</div></Panel>
  </div>;
}

export function SettingsView({context,ops,refresh,config,localAccess,theme,setTheme}:{config:Row;localAccess:boolean;theme:string;setTheme:(value:string)=>void}&Props){
  const [section,select]=useState('general');
  const [error,setError]=useState('');
  const [updating,setUpdating]=useState(false);
  const [updated,setUpdated]=useState(()=>new URL(window.location.href).searchParams.has(appRefreshParam));
  useEffect(()=>{
    const url=new URL(window.location.href);
    if(url.searchParams.has(appRefreshParam)){
      url.searchParams.delete(appRefreshParam);
      window.history.replaceState(window.history.state,'',url);
    }
  },[]);
  const usage=useData<Row[]>('/usage',refresh);
  const backups=useData<Row[]>('/backup',refresh);
  const audit=useData<Row[]>('/audit',refresh);
  const memories=useData<Row[]>('/resources/memories',refresh);
  async function refreshApp(){
    setUpdating(true);
    setUpdated(false);
    setError('');
    try{await updateApp();}
    catch(error){setError(formatError(error));setUpdating(false);}
  }
  async function push(action:'enable'|'disable'|'test'){
    try{
      setError('');
      if(!('serviceWorker' in navigator)||!('PushManager' in window))throw Error('Este navegador não oferece notificações Web Push.');
      if(action==='enable'&&await Notification.requestPermission()!=='granted')throw Error('O navegador não autorizou notificações.');
      const registration=await navigator.serviceWorker.getRegistration();
      if(!registration?.active)throw Error('Abra a versão instalada ou aguarde a ativação do serviço do aplicativo.');
      const current=await registration.pushManager.getSubscription();
      if(action==='disable'){
        if(current){await api('/push','DELETE',{endpoint:current.endpoint});await current.unsubscribe();}
        ops.after('Notificações desativadas.');return;
      }
      if(action==='test'){
        if(!current)throw Error('Ative as notificações neste navegador primeiro.');
        await api('/push/test','POST',{endpoint:current.endpoint});ops.after('Notificação de teste enviada.');return;
      }
      const {publicKey}=await api('/push');
      if(!publicKey)throw Error('Configure as chaves VAPID no servidor para ativar notificações.');
      const subscription=current||await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey});
      await api('/push','POST',subscription.toJSON());ops.after('Notificações ativadas.');
    }catch(e){setError(formatError(e));}
  }
  const tabs:Record<string,string>={general:'Aplicativo',ai:'Agente e consumo',memory:'Memória',backup:'Backups',audit:'Histórico'};
  return <div className="page"><Head title="Configurações" detail="Gerencie preferências, segurança e dados locais."/>
    <div className="chart-tabs settings-tabs">{Object.entries(tabs).map(([key,label])=><button type="button" key={key} className={key===section?'active':''} onClick={()=>{select(key);setError('');}}>{label}</button>)}</div>
    {error&&<ErrorBlock message={error}/>}
    {section==='general'&&<div className="lower-grid equal"><Panel title="Preferências"><RecordForm action={async form=>{await api('/settings','PUT',{cycle:Number(form.get('cycle'))});ops.after('Preferências salvas.');}}>
      <div className="form-grid"><Field label="Tema"><Select name="theme" value={theme} onChange={setTheme} options={labels({auto:'Automático',light:'Claro',dark:'Escuro'})}/></Field><Field label="Dia de início do ciclo financeiro"><input type="number" name="cycle" min={1} max={31} defaultValue={config.cycle||1} required/></Field></div>
    </RecordForm><div className="panel-section inline-actions"><Button variant="secondary" size="small" onClick={()=>ops.go('onboarding')}>Configuração inicial</Button><Button variant="secondary" size="small" onClick={()=>ops.go('categories')}>Categorias e regras</Button></div></Panel>
      <Panel title="Notificações e instalação" action={<Bell size={20}/>}><div className="panel-section"><p>Ative as notificações neste navegador para receber os avisos do Zod com o app fechado. No Safari do iPhone, adicione o app à Tela de Início primeiro.</p><div className="inline-actions"><Button variant="secondary" size="small" onClick={()=>void push('enable')}>Ativar notificações</Button><Button variant="secondary" size="small" onClick={()=>void push('test')}>Enviar teste</Button><Button variant="ghost" size="small" onClick={()=>void push('disable')}>Desativar</Button></div></div></Panel>
      <Panel title="Atualização do aplicativo"><div className="panel-section">
        <Button variant="secondary" aria-busy={updating} disabled={updating} onClick={()=>void refreshApp()}>
          <RefreshCw size={17}/>{updating?'Atualizando…':'Atualizar aplicativo'}
        </Button>
        {updated&&<p role="status">Versão atual carregada.</p>}
      </div></Panel>
      {!localAccess&&<Panel title="Trocar senha" action={<ShieldCheck size={20}/>}><RecordForm submit="Atualizar senha" action={async form=>{await api('/auth/password','POST',Object.fromEntries(form));ops.after('Senha atualizada.');}}><div className="form-grid"><Field label="Senha atual"><input type="password" name="oldPassword" required autoComplete="current-password"/></Field><Field label="Nova senha"><input type="password" name="password" minLength={12} required autoComplete="new-password"/></Field></div></RecordForm></Panel>}</div>}
    {section==='ai'&&<><Panel title="OpenAI" description={config.configured?'Chave configurada no backend.':'Adicione a chave ou configure OPENAI_API_KEY no .env.'} action={<KeyRound size={20}/>}>
      <RecordForm action={async form=>{
        const values=Object.fromEntries(form);
        for(const field of ['inputRate','outputRate'])Object.assign(values,{[field]:Number(values[field])});
        Object.assign(values,{temperature:values.temperature===''?null:Number(values.temperature),autoReport:form.has('autoReport'),clearKey:form.has('clearKey')});
        if(!values.apiKey)delete values.apiKey;
        await api('/settings','PUT',values);ops.after('Configuração da IA atualizada.');
      }}><div className="form-grid">
        <Field label="Nova chave da OpenAI"><input name="apiKey" type="password" placeholder="sk-…" autoComplete="off"/></Field><Field label="Remover chave salva no aplicativo"><input name="clearKey" type="checkbox"/></Field>
        {([['chatModel','Modelo econômico'],['visionModel','Modelo de visão'],['analysisModel','Modelo de análise']] as const).map(([key,label])=><Field label={label} key={key}><input name={key} required defaultValue={config[key]}/></Field>)}
        <Field label="Preço de entrada por milhão de tokens (US$)"><input name="inputRate" type="number" min={0} step="0.01" defaultValue={config.inputRate}/></Field><Field label="Preço de saída por milhão de tokens (US$)"><input name="outputRate" type="number" min={0} step="0.01" defaultValue={config.outputRate}/></Field>
        <Field label="Temperatura (se o modelo aceitar)"><input name="temperature" type="number" min={0} max={2} step="0.1" defaultValue={config.temperature??''}/></Field>
        <Field label="Estratégia de contexto"><Select name="context" initial={config.context} options={labels({matching:'Histórico e memórias relevantes',recent:'Histórico e memórias recentes',compact:'Contexto compacto'})}/></Field><Field label="Gerar relatório mensal automaticamente"><input name="autoReport" type="checkbox" defaultChecked={config.autoReport}/></Field>
      </div></RecordForm></Panel>
      <Panel title="Consumo por mês e funcionalidade" description="O custo é estimado pelas tarifas configuradas. A cobrança efetiva é registrada pela OpenAI.">
        {usage.data?.length?<div className="table-wrap"><table><thead><tr><th>Mês</th><th>Uso</th><th>Requisições</th><th>Tokens entrada / saída</th><th>Estimativa</th></tr></thead><tbody>{usage.data.map(r=><tr key={r.month+r.feature+r.model}><td>{r.month}</td><td>{({chat:'Conversa',report:'Relatório',document:'Documento'} as Row)[r.feature]||r.feature}<small>{r.model}</small></td><td>{r.requests}</td><td>{r.input} / {r.output}</td><td>{usd(r.cost/1e6)}</td></tr>)}</tbody></table></div>:<Empty title="Sem consumo registrado"/>}
      </Panel></>}
    {section==='memory'&&<Panel title="Memórias do agente" description="Consulte, corrija ou remova preferências persistentes." action={<Button variant="secondary" size="small" onClick={()=>ops.edit(resourceEditor('memories',context))}><Plus size={15}/> Nova memória</Button>}>
      {memories.data?.length?<div className="aligned-list">{memories.data.map(m=><div key={m.id}><span>{m.key}<small>{context.categories.find(c=>c.id===m.value)?.name||m.value}</small></span><div className="inline-actions"><Button size="small" variant="secondary" onClick={()=>ops.edit(resourceEditor('memories',context,m))}>Editar</Button><Button size="small" variant="danger" onClick={async()=>{if(!window.confirm('Excluir esta memória?'))return;try{const result=await api('/memories/'+m.id,'DELETE');ops.after('Memória excluída.',result);}catch(e){setError(formatError(e));}}}>Excluir</Button></div></div>)}</div>:<Empty title="Nenhuma memória registrada"/>}
    </Panel>}
    {section==='backup'&&<><Panel title="Backup criptografado" description="Crie uma cópia consistente do banco. Consulte o README para restaurar em um novo arquivo." action={<HardDrive size={20}/>}>
      <RecordForm submit="Salvar política de backup" action={async form=>{await api('/settings','PUT',{backupDays:Number(form.get('days')),retention:Number(form.get('retention'))});ops.after('Política de backup salva.');}}><div className="form-grid"><Field label="Intervalo automático em dias (0 desativa)"><input type="number" min={0} max={90} name="days" defaultValue={config.backupDays}/></Field><Field label="Quantidade de cópias mantidas"><input type="number" min={1} max={100} name="retention" defaultValue={config.retention}/></Field></div></RecordForm>
      <div className="panel-section inline-actions"><Button variant="secondary" size="small" onClick={async()=>{try{const backup=await api('/backup','POST',{});ops.after('Backup criado: '+backup.file);}catch(e){setError(formatError(e));}}}>Criar backup agora</Button><Button asChild size="small" variant="secondary"><a href="/api/export?format=full"><Download size={16}/> Exportar todos os dados</a></Button></div>
    </Panel><Panel title="Histórico de backups">{backups.data?.length?<div className="aligned-list">{backups.data.map(backup=><div key={backup.id}><span>{backup.file}</span><small>{displayDate(backup.created)}</small></div>)}</div>:<Empty title="Nenhum backup criado"/>}</Panel></>}
    {section==='audit'&&<Panel title="Histórico de alterações" description="Operações financeiras e alterações de configuração dos módulos.">{audit.data?.length?<div className="aligned-list">{audit.data.map(row=><div key={row.id}><span>{verbs[row.action]||row.action} · {entities[row.entity]||row.entity}<small>{displayDate(row.created)}{row.undone?' · Desfeita':''}</small></span>{!['bank_links','bank_classifications'].includes(row.entity)&&!row.undone&&!['undo','prepare','confirm'].includes(row.action)&&<Button variant="secondary" size="small" onClick={async()=>{try{await api('/audit/'+row.id+'/undo','POST',{});ops.after('Operação desfeita.');}catch(e){setError(formatError(e));}}}>Desfazer</Button>}</div>)}</div>:<Empty title="Nenhuma alteração registrada"/>}</Panel>}
  </div>;
}

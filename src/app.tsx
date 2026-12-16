import {lazy,Suspense,useCallback,useEffect,useState} from 'react';
import {ArrowRight,Bell,CalendarDays,ChartNoAxesCombined,ChevronDown,ChevronsLeft,CircleHelp,CreditCard,Download,Ellipsis,Flag,LayoutGrid,LogOut,Menu,PanelLeftOpen,ReceiptText,Settings,SlidersHorizontal,Sparkles,Tags,Upload,Utensils,Wallet,WifiOff,X} from 'lucide-react';
import {Auth} from './auth';
import {Dashboard} from './dashboard';
import {api,formatError,type Row} from './api';
import {Brand,Button,ErrorBlock,Loading,Modal,Notice,useData} from './ui';
import {resourceEditor,ResourceModal,TxModal,type Editor,type FormContext,type FormOps} from './forms';
const showModule=(name:keyof typeof import('./modules'))=>lazy(()=>import('./modules').then(m=>({default:m[name]})));
const Transactions=showModule('Transactions');
const Accounts=showModule('Accounts');
const Cards=showModule('Cards');
const Benefits=showModule('Benefits');
const Goals=showModule('Goals');
const Planning=showModule('Planning');
const Calendar=showModule('Calendar');
const Alerts=showModule('Alerts');
const Categories=showModule('Categories');
const Agent=lazy(()=>import('./agent-view').then(m=>({default:m.AgentView})));
const Import=lazy(()=>import('./import-view').then(m=>({default:m.ImportView})));
const Reports=lazy(()=>import('./settings-view').then(m=>({default:m.ReportView})));
const Preferences=lazy(()=>import('./settings-view').then(m=>({default:m.SettingsView})));
const Setup=lazy(()=>import('./setup-view').then(m=>({default:m.SetupView})));

const mainNav=[['dashboard','Visão geral',LayoutGrid],['transactions','Extrato',ReceiptText],['accounts','Contas e carteiras',Wallet],['cards','Cartões',CreditCard],['benefits','Benefícios',Utensils],['agent','Zod',Sparkles]] as const;
const planNav=[['goals','Metas',Flag],['planning','Planejamento',SlidersHorizontal],['calendar','Calendário',CalendarDays],['reports','Relatórios',ChartNoAxesCombined]] as const;
const extraNav=[['imports','Importar documentos',Upload],['categories','Categorias',Tags],['alerts','Alertas',Bell],['settings','Configurações',Settings],['onboarding','Configuração inicial',CircleHelp]] as const;
const navigation=[...mainNav,...planNav,...extraNav];
const navTitle=(key:string)=>navigation.find(item=>item[0]===key)?.[1]||'Visão geral';
type InstallEvent=Event&{prompt:()=>Promise<void>;userChoice:Promise<{outcome:string}>};
function locationRoute(){return window.location.hash.slice(1).replace(/^\//,'')||'dashboard';}
export function App(){
  const [auth,setAuth]=useState<Row>();
  const [error,setError]=useState('');
  const [theme,themeValue]=useState(()=>localStorage.getItem('finance_theme')||'auto');
  useEffect(()=>{
    document.documentElement.dataset.theme=theme;
    localStorage.setItem('finance_theme',theme);
  },[theme]);
  useEffect(()=>{
    const load=()=>{setError('');api('/auth/status').then(setAuth,e=>setError(formatError(e)));};
    load();window.addEventListener('finance-session-expired',load);
    return ()=>window.removeEventListener('finance-session-expired',load);
  },[]);
  useEffect(()=>{
    if(!auth?.user)return;
    let active=true;
    const renew=()=>{
      if(document.visibilityState!=='visible')return;
      void api<Row>('/auth/status').then(status=>{
        if(active&&!status.user)setAuth(status);
      }).catch(()=>{});
    };
    document.addEventListener('visibilitychange',renew);
    const timer=window.setInterval(renew,86_400_000);
    return ()=>{active=false;window.clearInterval(timer);document.removeEventListener('visibilitychange',renew);};
  },[auth?.user?.id]);
  if(error)return <main className="offline-screen"><Brand/><ErrorBlock message={error}/><Button onClick={()=>window.location.reload()}>Tentar novamente</Button></main>;
  if(!auth)return <main className="offline-screen"><Brand/><Loading/></main>;
  if(!auth.user)return <Auth setup={auth.setup} localAccess={auth.localAccess} onAuth={user=>setAuth({...auth,user,setup:false})}/>;
  return <Shell user={auth.user} localAccess={Boolean(auth.localAccess)} theme={theme} setTheme={themeValue} onLogout={()=>setAuth({...auth,user:null,setup:false})}/>;
}

function Shell({user,localAccess,theme,setTheme,onLogout}:{user:Row;localAccess:boolean;theme:string;setTheme:(value:string)=>void;onLogout:()=>void}){
  const [route,setRoute]=useState(locationRoute);
  const [agentVisited,setAgentVisited]=useState(()=>locationRoute().split('?')[0]==='agent');
  const [collapsed,setCollapsed]=useState(()=>localStorage.getItem('finance_sidebar')==='closed');
  const [mobileMenu,showMobile]=useState(false);
  const [more,showMore]=useState(false);
  const [profile,showProfile]=useState(false);
  const [refresh,update]=useState(0);
  const [modal,setModal]=useState<{type:'tx';record?:Row}|{type:'resource';editor:Editor}>();
  const [toast,setToast]=useState<{message:string;operation?:string}>();
  const [offline,setOffline]=useState(!navigator.onLine);
  const [install,setInstall]=useState<InstallEvent>();
  const accounts=useData<Row[]>('/accounts',refresh);
  const categories=useData<Row[]>('/resources/categories',refresh);
  const cards=useData<Row[]>('/cards',refresh);
  const config=useData<Row>('/settings',refresh);
  const alerts=useData<Row[]>('/alerts',refresh);
  const bankNotices=useData<{notices:Row[]}>('/bank-notices',refresh);
  const [reminderDue,setReminderDue]=useState(false);
  const [page,search]=route.split('?');
  useEffect(()=>{if(page==='agent')setAgentVisited(true);},[page]);
  useEffect(()=>{
    let active=true;
    async function check(){
      if(document.visibilityState==='hidden')return;
      try{
        const rows=await api<Row[]>('/reminders');
        if(!active)return;
        const due=rows.filter(row=>row.due_at!==null&&row.due_at<=Date.now()&&!row.completed_at);
        setReminderDue(due.length>0);
        const pending=due.filter(row=>!localStorage.getItem('zod_reminder_'+user.id+'_'+row.id));
        if(!pending.length)return;
        for(const row of pending)localStorage.setItem('zod_reminder_'+user.id+'_'+row.id,'1');
        setToast({message:pending.length===1?'Zod lembra: '+pending[0].title:`Zod tem ${pending.length} lembretes para você em Alertas.`});
        update(n=>n+1);
      }catch{/* A lista de lembretes exibe os erros da consulta. */}
    }
    void check();
    const timer=setInterval(()=>void check(),20_000);
    document.addEventListener('visibilitychange',check);
    return ()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',check);};
  },[refresh,user.id]);
  useEffect(()=>{
    let active=true;
    let previous:string|undefined;
    async function readCollection(){
      if(document.visibilityState==='hidden')return;
      try{
        const bank=await api<{configured:boolean;links?:{id:string;lastUpdatedAt:string|null;error:string|null}[]}>('/banking');
        if(!active)return;
        const version=JSON.stringify(bank.links?.map(link=>[link.id,link.lastUpdatedAt,link.error])??[]);
        if(previous!==undefined&&previous!==version)update(n=>n+1);
        previous=version;
      }catch{/* A consulta da página exibe erros de conexão. */}
    }
    void readCollection();
    const timer=setInterval(()=>void readCollection(),60_000);
    document.addEventListener('visibilitychange',readCollection);
    return ()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',readCollection);};
  },[]);
  const params=new URLSearchParams(search);
  const context:FormContext={accounts:accounts.data||[],categories:categories.data||[],cards:cards.data||[],startDate:config.data?.startDate};
  const clearToast=useCallback(()=>setToast(undefined),[]);
  useEffect(()=>{
    const change=()=>{setRoute(locationRoute());showMobile(false);showMore(false);showProfile(false);window.scrollTo(0,0);document.querySelector('.main-shell')?.scrollTo(0,0);};
    const internet=()=>setOffline(!navigator.onLine);
    const before=(event:Event)=>{event.preventDefault();setInstall(event as InstallEvent);};
    window.addEventListener('hashchange',change);window.addEventListener('online',internet);window.addEventListener('offline',internet);window.addEventListener('beforeinstallprompt',before);
    return ()=>{window.removeEventListener('hashchange',change);window.removeEventListener('online',internet);window.removeEventListener('offline',internet);window.removeEventListener('beforeinstallprompt',before);};
  },[]);
  const go=(destination:string)=>{showMobile(false);showMore(false);showProfile(false);if(window.location.hash!=='#'+destination)window.location.hash=destination;};
  const collapse=()=>{setCollapsed(!collapsed);localStorage.setItem('finance_sidebar',collapsed?'open':'closed');};
  const after:FormOps['after']=(message,result)=>{update(n=>n+1);setToast({message,operation:result?.operation});};
  const ops:FormOps={go,after,edit:editor=>setModal({type:'resource',editor}),addTx:record=>setModal({type:'tx',record}),openImport:()=>{setModal(undefined);go('imports');}};
  const props={context,ops,refresh};
  async function logout(){
    try{await api('/auth/logout','POST',{});window.location.hash='dashboard';onLogout();}
    catch(e){after(formatError(e));}
  }
  async function installApp(){
    if(!install)return;
    try{await install.prompt();await install.userChoice;setInstall(undefined);}catch(e){after(formatError(e));}
  }
  const modules:Record<string,React.ReactNode>={
    transactions:<Transactions {...props} key={route} initialFilters={Object.fromEntries(params)}/>,
    accounts:<Accounts {...props}/>,cards:<Cards {...props}/>,benefits:<Benefits {...props}/>,goals:<Goals {...props}/>,planning:<Planning {...props}/>,calendar:<Calendar {...props}/>,reports:<Reports {...props}/>,
    alerts:<Alerts {...props}/>,categories:<Categories {...props}/>,imports:<Import {...props}/>,
    settings:config.data?<Preferences {...props} config={config.data} localAccess={localAccess} theme={theme} setTheme={setTheme}/>:<Loading/>,onboarding:<Setup ops={ops} done={Boolean(context.startDate)}/>
  };
  function navGroup(items:readonly (readonly [string,string,typeof Wallet])[],title:string){
    return <div className="nav-group"><span>{title}</span>{items.map(([key,label,Icon])=><button key={key} type="button" title={collapsed?label:undefined} aria-current={page===key?'page':undefined} className={(page===key?'nav-active ':'')+(key==='agent'?'agent-nav':'')} onClick={()=>go(key)}><Icon size={18}/><span>{label}</span>{key==='agent'&&<i/>}</button>)}</div>;
  }
  return <div className={'app-shell '+(collapsed?'collapsed':'')}>
    {mobileMenu&&<button type="button" className="sidebar-overlay" aria-label="Fechar menu" onClick={()=>showMobile(false)}/>}
    <aside className={'sidebar '+(mobileMenu?'mobile-open':'')}>
      <div className="sidebar-top"><button type="button" className="brand-button" onClick={()=>go('dashboard')} aria-label="Zod, início"><Brand small={collapsed}/></button><Button aria-label={collapsed?'Expandir menu':'Recolher menu'} size="icon" variant="ghost" className="collapse-button" onClick={collapse}>{collapsed?<PanelLeftOpen size={16}/>:<ChevronsLeft size={16}/>}</Button><Button aria-label="Fechar menu" size="icon" variant="ghost" className="mobile-close" onClick={()=>showMobile(false)}><X size={19}/></Button></div>
      <nav aria-label="Menu principal">{navGroup(mainNav,'FINANÇAS')}{navGroup(planNav,'PLANEJAMENTO')}{navGroup(extraNav.slice(0,4),'PREFERÊNCIAS')}</nav>
      <div className="side-bottom"><span className="online-dot"/><span>{offline?'Sem conexão':'Ambiente local'}</span></div>
    </aside>
    <div className="main-shell">
      <header className="topbar"><div className="breadcrumb"><Button variant="ghost" size="icon" className="mobile-menu" onClick={()=>showMobile(true)} aria-label="Abrir menu"><Menu size={20}/></Button><div className="mobile-brand"><Brand/></div><span className="desktop-crumb"><span>Zod</span><ArrowRight size={13}/><strong>{navTitle(page)}</strong></span></div>
        <div className="top-actions">{install&&<Button variant="secondary" size="small" onClick={()=>void installApp()}><Download size={16}/><span>Instalar</span></Button>}<Button variant="ghost" size="icon" className="notification-button" onClick={()=>go('alerts')} aria-label="Alertas"><Bell size={19}/>{(reminderDue||Boolean(alerts.data?.length)||bankNotices.data?.notices.some(notice=>!notice.read_at))&&<i/>}</Button>
          <button type="button" className="profile-button" onClick={()=>showProfile(!profile)} aria-haspopup="menu" aria-expanded={profile}><span className="avatar">{user.name.trim().split(/\s+/).slice(0,2).map((part:string)=>part[0]).join('').toUpperCase()}</span><span className="profile-name">{user.name}</span><ChevronDown size={15}/></button>
          {profile&&<div className="profile-menu" role="menu"><button type="button" role="menuitem" onClick={()=>go('settings')}><Settings size={16}/> Configurações</button><button type="button" role="menuitem" onClick={()=>void logout()}><LogOut size={16}/> Sair</button></div>}
        </div>
      </header>
      {offline&&<div className="offline-banner"><WifiOff size={17}/> Você está offline. Os dados financeiros precisam de conexão com o servidor local.</div>}
      <main id="content">
        {page!=='agent'&&<Suspense fallback={<Loading/>}>{modules[page]||<Dashboard refresh={refresh} go={go} add={()=>ops.addTx()} newAccount={()=>ops.edit(resourceEditor('accounts',context))} {...context}/>}</Suspense>}
        {(agentVisited||page==='agent')&&<div hidden={page!=='agent'}><Suspense fallback={<Loading/>}><Agent {...props} active={page==='agent'} configured={Boolean(config.data?.configured)} initialPrompt={page==='agent'?params.get('prompt')||undefined:undefined} shareToken={page==='agent'?params.get('share')??undefined:undefined}/></Suspense></div>}
      </main>
    </div>
    <nav className="mobile-nav" aria-label="Navegação inferior">
      {([['dashboard','Início',LayoutGrid],['transactions','Extrato',ReceiptText],['agent','Zod',Sparkles],['goals','Metas',Flag],['more','Mais',Ellipsis]] as const).map(([key,label,Icon])=><button key={key} type="button" aria-current={page===key?'page':undefined} className={(page===key?'selected ':'')+(key==='agent'?'mobile-agent':'')} onClick={()=>key==='more'?showMore(true):go(key)}><span aria-hidden="true"><Icon size={21}/></span>{label}</button>)}
    </nav>
    {more&&<Modal title="Mais opções" close={()=>showMore(false)}><div className="more-menu">{[...mainNav.slice(2,5),...planNav.slice(1),...extraNav].map(([key,label,Icon])=><button type="button" key={key} onClick={()=>go(key)}><Icon size={19}/>{label}<ArrowRight size={15}/></button>)}<button type="button" onClick={()=>void logout()}><LogOut size={19}/>Sair<ArrowRight size={15}/></button></div></Modal>}
    {modal?.type==='resource'&&<ResourceModal editor={modal.editor} close={()=>setModal(undefined)} after={after}/>}
    {modal?.type==='tx'&&<TxModal context={context} record={modal.record} close={()=>setModal(undefined)} after={after} openImport={ops.openImport}/>}
    {toast&&<Notice message={toast.message} clear={clearToast} undo={toast.operation?async()=>{try{await api('/audit/'+toast.operation+'/undo','POST',{});after('Operação desfeita.');}catch(e){after(formatError(e));}}:undefined}/>}
  </div>;
}

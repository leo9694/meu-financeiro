import {useState} from 'react';
import {ArrowRight,ChartNoAxesCombined,LockKeyhole,ShieldCheck,Sparkles,Target,Wallet} from 'lucide-react';
import {api,type Row} from './api';
import {Brand,Field,RecordForm} from './ui';

export function Auth({setup,localAccess,onAuth}:{setup:boolean;localAccess?:boolean;onAuth:(user:Row)=>void}){
  const [token,setToken]=useState(false);
  return <main className="auth-layout">
    <section className="auth-story">
      <Brand/>
      <div className="auth-copy"><div className="auth-kicker"><span/> FINANÇAS PESSOAIS</div><h1>Um lugar para<br/>cuidar do seu <em>dinheiro.</em></h1><p>Veja o que entra, acompanhe o que sai e reserve para os planos que importam.</p></div>
      <div className="abstract-finance" aria-hidden="true">
        <div className="abstract-grid"/><div className="abstract-card card-back"><Wallet size={22}/><div/><div/></div>
        <div className="abstract-card card-front"><span className="abstract-icon"><ChartNoAxesCombined size={25}/></span><div className="abstract-lines"><i/><i/></div><div className="abstract-bars">{[30,45,37,60,52,80,70,97,86,110].map((height,i)=><i key={i} style={{height}}/>)}</div></div>
        <div className="abstract-bubble bubble-star"><Sparkles size={26}/></div><div className="abstract-bubble bubble-target"><Target size={23}/></div>
      </div>
      <div className="auth-foot"><ShieldCheck size={17}/> Ambiente financeiro pessoal</div>
    </section>
    <section className="auth-form"><div className="mobile-brand"><Brand/></div><div className="auth-box"><span className="metric-icon mint"><LockKeyhole size={22}/></span><h2>{localAccess?'Acesse seu painel':setup?'Crie sua conta':'Acesse sua conta'}</h2><p>{localAccess?'Digite sua senha para abrir o Meu Financeiro.':setup?'Configure o primeiro acesso ao seu espaço financeiro.':'Entre para continuar no Meu Financeiro.'}</p>
      <RecordForm submit={setup&&!localAccess?'Criar conta e continuar':'Entrar'} action={async data=>{
        const {user}=await api('/auth/'+(localAccess?'local':setup?'setup':'login'),'POST',Object.fromEntries(data));
        onAuth(user);
      }}>
      {setup&&!localAccess&&<Field label="Seu nome"><input name="name" autoComplete="name" placeholder="Como podemos chamar você?" required maxLength={140}/></Field>}
      {!localAccess&&<Field label="Usuário"><input name="username" autoComplete="username" placeholder="Seu usuário" required minLength={3} maxLength={80} pattern="[a-zA-Z0-9._\-]+"/></Field>}
      <Field label="Senha" hint={setup&&!localAccess?'Use pelo menos 12 caracteres.':undefined}><input name="password" type="password" autoComplete={setup&&!localAccess?'new-password':'current-password'} inputMode={localAccess?'numeric':undefined} placeholder="Digite sua senha" required minLength={setup&&!localAccess?12:1} maxLength={150}/></Field>
      {setup&&!localAccess&&(token?<Field label="Token de configuração"><input name="setupToken" type="password" autoComplete="off" maxLength={300}/></Field>:<button type="button" className="text-button" onClick={()=>setToken(true)}>Tenho um token de configuração <ArrowRight size={14}/></button>)}
      </RecordForm>
    </div></section>
  </main>;
}

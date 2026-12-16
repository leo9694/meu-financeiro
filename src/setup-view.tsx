import {useState} from 'react';
import {Check,Plus,Wallet} from 'lucide-react';
import {api,cents,dateNow,decimal,type Row} from './api';
import {Button,Field,Panel,RecordForm,Select,labels} from './ui';
import {Head,type FormOps} from './forms';
import {accountLabels} from './api';

const referenceAccounts=[
  {name:'Banco Aurora',type:'bank',initial:100000},{name:'Conta Horizonte',type:'digital',initial:0},
  {name:'Cartão Jardim',type:'credit',initial:0},{name:'Vale Jardim',type:'food',initial:25000},
  {name:'Vale Estação',type:'food',initial:10000},{name:'Carteira',type:'wallet',initial:5000}
];
const recurring=[
  {description:'Salário',amount:350000,kind:'income',account:0},{description:'Recarga Jardim',amount:25000,kind:'benefit',account:3},
  {description:'Recarga Estação',amount:10000,kind:'benefit',account:4,estimated:true},{description:'Internet',amount:9900,kind:'expense',account:0},
  {description:'Academia',amount:8000,kind:'expense',account:0},{description:'Streaming',amount:2500,kind:'credit',account:2},
  {description:'Outras assinaturas',amount:3500,kind:'credit',account:2,estimated:true}
];
export function SetupView({ops,done}:{ops:FormOps;done:boolean}){
  const [profile,setProfile]=useState(false);
  const [others,setOthers]=useState(0);
  const [reservationAccount,setReservationAccount]=useState('');
  const [includeGoal,setIncludeGoal]=useState(false);
  return <div className="page"><Head title="Configuração inicial" detail="Escolha a data de início e confirme somente os valores que deseja usar."/>
  <Panel title="Ponto de partida" description="Saldos iniciais são registrados sem gerar receitas ou despesas.">
    {done?<div className="panel-section inline-note"><Check size={17}/> Configuração inicial concluída. <Button variant="secondary" size="small" onClick={()=>ops.go('accounts')}>Abrir contas</Button></div>:<RecordForm submit="Confirmar configuração" action={async form=>{
      const startDate=String(form.get('startDate'));
      const indexMap=new Map<number,number>();
      const accounts=[];
      const cards=[];
      const plans=[];
      const movements=[];
      const goals=[];
      const list=profile?[...referenceAccounts,...Array.from({length:others},()=>({name:'',type:'bank',initial:0}))]:Array.from({length:others},()=>({name:'',type:'bank',initial:0}));
      for(const [index] of list.entries()){
        const name=String(form.get('name'+index)||'').trim();
        if(!name||!form.has('account'+index))continue;
        const type=String(form.get('type'+index));
        const initial=cents(String(form.get('initial'+index)));
        indexMap.set(index,accounts.length);
        accounts.push({name,type,initial,start_date:startDate,cycle:Number(form.get('cycle'+index)||1)});
        if(type==='credit'&&form.has('card'+index))cards.push({name,account:accounts.length-1,limit_total:cents(String(form.get('total'+index))),limit_user:cents(String(form.get('personal'+index))),closing:Number(form.get('closing'+index)),due:Number(form.get('due'+index))});
      }
      if(profile){
        for(const [index,row] of recurring.entries()){
          if(!form.has('plan'+index))continue;
          const account=indexMap.get(Number(form.get('planAccount'+index)));
          if(account===undefined)throw Error('Inclua a conta vinculada a '+row.description+'.');
          plans.push({...row,description:String(form.get('planName'+index)),amount:cents(String(form.get('planAmount'+index))),account,date:form.get('planDate'+index),frequency:'monthly'});
        }
        if(form.has('purchase')){
          const account=indexMap.get(2);if(account===undefined||!cards.some(card=>card.account===account))throw Error('Inclua a conta e o cartão de exemplo para confirmar a compra.');
          movements.push({kind:'credit',description:String(form.get('purchaseName')),date:form.get('purchaseDate'),amount:cents(String(form.get('purchaseAmount'))),account});
        }
        if(form.has('goal')){
          const account=reservationAccount===''?undefined:indexMap.get(Number(reservationAccount));
          if(reservationAccount!==''&&account===undefined)throw Error('Inclua a conta escolhida para a reserva.');
          goals.push({name:form.get('goalName'),target:cents(String(form.get('goalTarget'))),saved:account===undefined?0:cents(String(form.get('goalSaved'))),account});
        }
      }
      await api('/onboarding','POST',{startDate,accounts,cards,plans,movements,goals});ops.after('Configuração inicial concluída.');ops.go('dashboard');
    }}>
      <div className="form-grid"><Field label="Data de início"><input type="date" name="startDate" defaultValue={dateNow()} max={dateNow()} required/></Field><Field label="Revisar perfil financeiro de referência"><input type="checkbox" checked={profile} onChange={e=>setProfile(e.target.checked)}/></Field></div>
      {profile&&<div className="inline-note">As contas e os valores deste exemplo são fictícios. Marque cada item que deseja confirmar.</div>}
      {(profile?[...referenceAccounts,...Array.from({length:others},()=>({name:'',type:'bank',initial:0}))]:Array.from({length:others},()=>({name:'',type:'bank',initial:0}))).map((a,i)=><fieldset className="setup-record" key={i+'-'+profile}>
        <legend><Wallet size={16}/> {a.name||'Conta personalizada'}</legend>
        <div className="form-grid"><Field label="Incluir conta"><input name={'account'+i} type="checkbox" defaultChecked={!a.name}/></Field><Field label="Nome"><input name={'name'+i} defaultValue={a.name}/></Field>
        <Field label="Tipo"><Select name={'type'+i} initial={a.type} options={labels(accountLabels)}/></Field><Field label="Saldo inicial"><input name={'initial'+i} defaultValue={decimal(a.initial)} inputMode="decimal"/></Field><Field label="Início do ciclo (dia)"><input name={'cycle'+i} type="number" min={1} max={31} defaultValue={1}/></Field></div>
        {a.type==='credit'&&<div className="form-grid"><Field label="Cadastrar cartão vinculado"><input type="checkbox" name={'card'+i}/></Field><Field label="Limite da instituição"><input name={'total'+i} inputMode="decimal" defaultValue="0,00"/></Field><Field label="Limite pessoal"><input name={'personal'+i} inputMode="decimal" defaultValue="0,00"/></Field><Field label="Fechamento"><input name={'closing'+i} type="number" min={1} max={31} defaultValue={20}/></Field><Field label="Vencimento"><input name={'due'+i} type="number" min={1} max={31} defaultValue={28}/></Field></div>}
      </fieldset>)}
      <Button variant="secondary" size="small" onClick={()=>setOthers(n=>Math.min(n+1,10))}><Plus size={15}/> Adicionar conta personalizada</Button>
      {profile&&<><h3>Previsões mensais editáveis</h3>{recurring.map((row,i)=><fieldset className="setup-record" key={i}><legend>{row.description}{row.estimated?' · estimado':''}</legend><div className="form-grid">
        <Field label="Incluir previsão"><input name={'plan'+i} type="checkbox"/></Field><Field label="Descrição"><input name={'planName'+i} defaultValue={row.description}/></Field><Field label="Valor"><input name={'planAmount'+i} defaultValue={decimal(row.amount)} inputMode="decimal"/></Field><Field label="Primeira data"><input type="date" name={'planDate'+i}/></Field><Field label="Conta"><Select name={'planAccount'+i} initial={String(row.account)} options={referenceAccounts.map((a,index)=>({value:String(index),label:a.name}))}/></Field>
      </div></fieldset>)}
      <fieldset className="setup-record"><legend>Compra no cartão de exemplo</legend><div className="form-grid"><Field label="Confirmar lançamento"><input type="checkbox" name="purchase"/></Field><Field label="Descrição"><input name="purchaseName" defaultValue="Livraria"/></Field><Field label="Data real"><input name="purchaseDate" type="date"/></Field><Field label="Valor"><input name="purchaseAmount" inputMode="decimal" defaultValue="45,00"/></Field></div></fieldset>
      <fieldset className="setup-record"><legend>Meta inicial</legend><div className="form-grid"><Field label="Incluir meta"><input name="goal" type="checkbox" checked={includeGoal} onChange={e=>setIncludeGoal(e.target.checked)}/></Field><Field label="Nome"><input name="goalName" defaultValue="Viagem"/></Field><Field label="Valor objetivo"><input name="goalTarget" inputMode="decimal" defaultValue="2.000,00"/></Field><Field label="Reserva de referência"><input name="goalSaved" inputMode="decimal" defaultValue="100,00"/></Field><Field label="Conta que contém a reserva" hint="Selecione somente se o saldo informado já inclui a reserva."><Select name="reservationAccount" value={reservationAccount} onChange={setReservationAccount} placeholder="Vincular em outro momento" options={referenceAccounts.map((a,i)=>({a,i})).filter(({a})=>['bank','digital','wallet'].includes(a.type)).map(({a,i})=>({value:String(i),label:a.name}))}/></Field></div></fieldset></>}
    </RecordForm>}
  </Panel></div>;
}

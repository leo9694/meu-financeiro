import {lazy,Suspense,useEffect,useLayoutEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowUp,Bot,Check,FileText,History,Paperclip,Sparkles,X} from 'lucide-react';
import {api,displayDate,displayReminderTime,formatError,money,periodLabels,txLabels,type Row} from './api';
import {Button,Empty,ErrorBlock,Field,Modal,Select,choices,useData} from './ui';
import type {FormContext,FormOps} from './forms';
import {copyChatFile,encodeChatImage,isChatImage,prepareChatImage} from './chat-images';
import {ChatConnectionError,readChatResponse,retryChatConnection} from './chat-connection';
import {takeSharedContent} from './shared-content';

const CashChart=lazy(()=>import('./charts').then(m=>({default:m.CashChart})));
const prompts=['Quanto gastei com alimentação?','Posso gastar R$ 200 hoje?','Mostre meus gastos dos últimos três meses.','Organize meu próximo salário.'];
const isStatement=(file:File)=>/\.(pdf|csv|ofx|txt)$/i.test(file.name);

function fitComposer(field:HTMLTextAreaElement){
  field.style.height='auto';
  const borders=field.offsetHeight-field.clientHeight;
  field.style.height=`${field.scrollHeight+borders}px`;
}
const actionStates:Record<string,string>={pending:'Aguardando',executed:'Executada',rejected:'Recusada',failed:'Falhou'};
const actionNames:Record<string,string>={apply_financial_batch:'Prévia de importação financeira',create_transaction:'Registrar movimentação',create_account:'Criar conta',update_account:'Atualizar conta',reconcile_account:'Conciliar conta',update_transaction:'Corrigir movimentação',reverse_transaction:'Reverter movimentação',classify_transaction:'Classificar movimentação',create_transfer:'Registrar transferência',register_credit_purchase:'Registrar compra',register_invoice_payment:'Registrar pagamento',register_benefit_credit:'Registrar recarga',create_recurring_transaction:'Criar recorrência',update_recurring_transaction:'Editar recorrência',create_budget:'Criar orçamento',update_budget:'Editar orçamento',create_goal:'Criar meta',update_goal:'Atualizar meta',contribute_to_goal:'Aportar em meta',withdraw_from_goal:'Retirar de meta',create_alert:'Configurar alerta',remember_preference:'Salvar memória',undo_operation:'Desfazer operação',confirm_import:'Revisão de extrato'};
actionNames.reconcile_account='Atualizar saldo da conta';

actionNames.propose_transaction_edits='Revisão de lançamentos';
actionNames.create_reminder='Salvar tarefa ou lembrete';
actionNames.complete_reminder='Concluir tarefa';
actionNames.create_bank_trigger='Ativar gatilho bancário';
actionNames.update_bank_trigger='Editar gatilho bancário';
actionNames.close_bank_trigger='Desativar gatilho bancário';
actionNames.update_reminder='Editar lembrete';
actionNames.cancel_reminder='Cancelar lembrete';
actionNames.update_alert='Editar alerta';
actionNames.remove_alert='Desativar alerta';
actionNames.edit_local_record='Editar cadastro';
actionNames.remove_local_record='Remover cadastro';
actionNames.link_bank_account='Vincular banco';
actionNames.create_card='Cadastrar cartão';
actionNames.create_category='Criar categoria';
actionNames.create_classification_rule='Criar regra automática';
const editLabels:Record<string,string>={date:'Data',description:'Descrição',merchant:'Estabelecimento',amount:'Valor',
  category_id:'Categoria',essential:'Essencial',behavior:'Tipo de gasto',note:'Observação',treatment:'Movimentação',monthly:'Regra mensal'};

function editValue(row:Row,field:string){
  if(field==='category_id')return row.category||'Sem categoria';
  if(field==='amount')return money(row.amount);
  if(field==='essential')return row.essential?'Sim':'Não';
  if(field==='date')return String(row.date).split('-').reverse().join('/');
  if(field==='behavior')return ({variable:'Variável',fixed:'Fixo',recurring:'Recorrente',exceptional:'Excepcional'} as Record<string,string>)[row.behavior];
  if(field==='treatment')return ({expense:'Despesa',transfer:'Transferência',income:'Receita'} as Record<string,string>)[row.treatment]||'Classificação automática';
  return row[field]||'—';
}

function EditDetails({records}:{records:Row[]}){
  return <ul>{records.map(item=><li key={item.previous_id}>
    <strong>{item.before.description}</strong> · {item.before.account} · {editValue(item.before,'date')}
    <dl>{item.changed.map((field:string)=><div key={field}>
      <dt>{editLabels[field]}</dt><dd>{editValue(item.before,field)} → {editValue(item.after,field)}</dd>
    </div>)}</dl>
  </li>)}</ul>;
}

function Markdown({text}:{text:string}){
  const inline=(line:string)=>line.split(/(\*\*[^*]+\*\*)/g).map((part,i)=>part.startsWith('**')&&part.endsWith('**')?<strong key={i}>{part.slice(2,-2)}</strong>:part);
  const lines=text.split('\n');
  const blocks=[];
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    if(line.startsWith('|')&&/^\s*\|[ :|-]+\|\s*$/.test(lines[i+1]||'')){
      const headings=line.replace(/^\||\|$/g,'').split('|');
      const rows=[];i+=2;
      while(i<lines.length&&lines[i].startsWith('|')){rows.push(lines[i].replace(/^\||\|$/g,'').split('|'));i++;}
      blocks.push(<div className="table-wrap" key={'table-'+i}><table><thead><tr>{headings.map((cell,j)=><th key={j}>{inline(cell.trim())}</th>)}</tr></thead><tbody>{rows.map((row,j)=><tr key={j}>{row.map((cell,k)=><td key={k}>{inline(cell.trim())}</td>)}</tr>)}</tbody></table></div>);i--;continue;
    }
    if(line.trim())blocks.push(line.startsWith('#')?<h3 key={i}>{inline(line.replace(/^#+\s*/,''))}</h3>:<p key={i}>{inline(line.replace(/^[-*]\s/,'• '))}</p>);
  }
  return <div className="markdown">{blocks}</div>;
}
export function AgentView({context,ops,refresh,configured,initialPrompt,shareToken,active}:{context:FormContext;ops:FormOps;refresh:number;configured:boolean;initialPrompt?:string;shareToken?:string;active:boolean}){
  const bank=useData<{accounts?:Row[]}>('/banking',refresh);
  const [reload,bump]=useState(0);
  const [draft,setDraft]=useState(initialPrompt||'');
  const [pending,setPending]=useState('');
  const [live,setLive]=useState('');
  const [chart,setChart]=useState<Row[]>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [files,setFiles]=useState<File[]>([]);
  const [readingFiles,setReadingFiles]=useState(false);
  const [readingShare,setReadingShare]=useState(false);
  const [imageUrls,setImageUrls]=useState<Record<number,string>>({});
  const [account,setAccount]=useState('');
  const hasStatements=files.some(isStatement);
  const [actionHistoryOpen,setActionHistoryOpen]=useState(false);
  const fileInput=useRef<HTMLInputElement>(null);
  const lastShare=useRef<string>(undefined);
  const composerInput=useRef<HTMLTextAreaElement>(null);
  const lastSend=useRef<{id:string;chat:string;text:string;files:File[];created:number}|null>(null);
  const end=useRef<HTMLDivElement>(null);
  const history=useData<Row>('/agent/chat',refresh+reload);
  const messages=history.data?.messages||[];
  const actions=(history.data?.actions||[]).filter((a:Row)=>actionNames[a.name]);
  const pendingActions=actions.filter((action:Row)=>action.state==='pending');
  const finishedActions=actions.filter((action:Row)=>action.state!=='pending');
  useLayoutEffect(()=>{
    const field=composerInput.current;
    if(active&&field)fitComposer(field);
  },[draft,active]);
  useEffect(()=>{
    const field=composerInput.current;
    if(!active||!field)return;
    let width=field.offsetWidth;
    const observer=new ResizeObserver(()=>{
      if(width===field.offsetWidth)return;
      width=field.offsetWidth;
      fitComposer(field);
    });
    observer.observe(field);
    return ()=>observer.disconnect();
  },[active]);
  useEffect(()=>setActionHistoryOpen(false),[active]);
  useEffect(()=>{if(initialPrompt)setDraft(current=>current||initialPrompt);},[initialPrompt]);
  useEffect(()=>{
    if(!shareToken||lastShare.current===shareToken)return;
    lastShare.current=shareToken;
    setReadingShare(true);
    void takeSharedContent(shareToken).then(content=>{
      if(!content)throw Error('Não consegui abrir o compartilhamento. Volte ao outro app e compartilhe com o Zod novamente.');
      if(content.text)setDraft(current=>[current,content.text].filter(Boolean).join('\n\n').slice(0,12000));
      setFiles(current=>[...content.files,...current].slice(0,4));
      if(content.skipped)setError('Nem todos os arquivos puderam ser anexados. Confira o que chegou e compartilhe os demais separadamente.');
    }).catch(error=>setError(formatError(error))).finally(()=>{
      setReadingShare(false);
      if(new URLSearchParams(window.location.hash.split('?')[1]).get('share')===shareToken)
        window.location.replace('#agent');
    });
  },[shareToken]);
  useEffect(()=>{if(active&&(live||pending||error||messages.length))end.current?.scrollIntoView({block:'nearest'});},[active,live,pending,error,messages.length]);
  useEffect(()=>{
    const urls=Object.fromEntries(files.map((file,index)=>[index,isChatImage(file)?URL.createObjectURL(file):'']));
    setImageUrls(urls);
    return ()=>Object.values(urls).filter(Boolean).forEach(URL.revokeObjectURL);
  },[files]);
  async function addFiles(selected:File[],input?:HTMLInputElement){
    if(readingFiles||busy||!selected.length)return;
    setReadingFiles(true);
    setError('');
    try{
      const results=await Promise.allSettled(selected.slice(0,4-files.length).map(copyChatFile));
      const copied=results.flatMap(result=>result.status==='fulfilled'?[result.value]:[]);
      setFiles(current=>[...current,...copied].slice(0,4));
      const failed=results.find(result=>result.status==='rejected');
      if(failed)setError(formatError(failed.reason));
    }finally{
      if(input)input.value='';
      setReadingFiles(false);
    }
  }
  async function send(event:FormEvent){
    event.preventDefault();
    let text=draft.trim();
    if((!text&&!files.length)||busy||readingFiles||readingShare)return;
    setBusy(true);setError('');setLive('');setChart(undefined);
    setDraft('');
    try{
      const statements=account?files.filter(isStatement):[];
      const direct=files.filter(file=>!statements.includes(file));
      if(direct.length&&!configured)throw Error('Configure uma chave da OpenAI em Configurações.');
      if(statements.length&&account){
        const form=new FormData();form.set('account_id',account);
        for(const file of statements)form.append('files',file);
        const documents=await api<Row[]>('/imports','POST',form);
        setFiles(current=>current.filter(file=>!statements.includes(file)));
        ops.after(documents.length===1?'O documento está pronto para revisar.':`${documents.length} documentos estão prontos para revisar.`);
        if(!configured){ops.go('imports');return;}
        text=(text||'Revise os documentos anexados e aponte possíveis inconsistências antes da importação.')+'\n\nDocumentos anexados para consulta pela ferramenta review_import: '+documents.map(document=>document.id).join(', ');
      }
      if(!configured)throw Error('Configure uma chave da OpenAI em Configurações.');
      text ||= direct.every(isChatImage)?'Analise a imagem anexada.':'Leia os arquivos anexados.';
      const chat=history.data?.id??(await retryChatConnection(async()=>{
        try{return await api<{id:string}>('/agent/chat','POST',{});}
        catch(error){if(error instanceof TypeError)throw new ChatConnectionError();throw error;}
      })).id;
      setPending(text);
      const payload={text,feature:/^Gere um resumo financeiro/i.test(text)?'report':'chat'};
      const ready=await Promise.all(direct.map(file=>isChatImage(file)?prepareChatImage(file):file));
      let body:FormData|string;
      if(ready.length&&direct.every(isChatImage)){
        body=JSON.stringify({...payload,images:await Promise.all(ready.map(encodeChatImage))});
      }else if(ready.length){
        const form=new FormData();
        for(const [key,value] of Object.entries(payload))form.append(key,value);
        ready.forEach((file,index)=>form.append(isChatImage(direct[index])?'images':'files',file));
        body=form;
      }else body=JSON.stringify(payload);
      const previous=lastSend.current;
      const matches=previous&&Date.now()-previous.created<5*60_000&&previous.chat===chat
        &&previous.text===text&&previous.files.length===direct.length&&previous.files.every((file,i)=>file===direct[i]);
      const attempt=matches?previous:{id:crypto.randomUUID(),chat,text,files:direct,created:Date.now()};
      lastSend.current=attempt;
      await retryChatConnection(()=>{
        setLive('');setChart(undefined);
        return readChatResponse('/api/agent/conversations/'+chat+'/message',body,attempt.id,(type,data)=>{
          if(type==='delta')setLive(current=>current+data);
          if(type==='chart')setChart(data.chart);
        });
      });
      lastSend.current=null;
      if(direct.length)setFiles(current=>current.filter(file=>!direct.includes(file)));
    }catch(e){
      if(!(e instanceof ChatConnectionError))lastSend.current=null;
      setDraft(current=>current||draft);
      setError(formatError(e));
    }
    finally{setBusy(false);setPending('');setLive('');bump(n=>n+1);}
  }
  async function confirm(action:Row,approved:boolean){
    setBusy(true);setError('');
    try{
      const response=await api('/agent/actions/'+action.id,'POST',{approved});
      ops.after(approved?(response.result?.alreadyRecorded?'Este depósito já estava registrado.':'Pronto, ficou salvo.'):'Tudo bem, descartei a proposta.',response.result);
      bump(n=>n+1);
    }
    catch(e){setError(formatError(e));}
    finally{setBusy(false);}
  }
  return <div className="page agent-page">
    {!configured&&<div className="inline-note">Configure uma chave da OpenAI para conversar com o agente. CSV e OFX podem ser preparados localmente.<Button variant="secondary" size="small" onClick={()=>ops.go('settings')}>Configurações</Button></div>}
    <section className="panel chat-panel"><div className="chat-head"><span className="metric-icon mint"><Sparkles size={20}/></span><div><h1>Zod</h1><small>{configured?'Seu mordomo financeiro':'Configuração pendente'}</small></div>
      {finishedActions.length>0&&<Button size="small" variant="ghost" className="chat-history-trigger" onClick={()=>setActionHistoryOpen(true)}><History size={16}/> Histórico de ações</Button>}
    </div>
      <div className="chat-history">
        {!messages.length&&!pending?<div className="chat-welcome"><span className="empty-icon"><Bot size={28}/></span><h2>Como posso ajudar?</h2><div className="prompt-grid">{prompts.map(prompt=><button type="button" key={prompt} onClick={()=>setDraft(prompt)}>{prompt}</button>)}</div></div>:messages.map((message:Row)=><div className={'message '+message.role} key={message.id}><Markdown text={message.content}/></div>)}
        {pending&&<div className="message user"><Markdown text={pending}/></div>}
        {busy&&pending&&<div className="message assistant">{live?<Markdown text={live}/>:
          <span className="typing-indicator" role="status"><span className="sr-only">Zod está preparando a resposta.</span><i aria-hidden="true"/><i aria-hidden="true"/><i aria-hidden="true"/></span>}
        </div>}
        {chart&&<Suspense fallback={null}><CashChart data={chart}/></Suspense>}
        {pendingActions.map((action:Row)=><div className="agent-action" key={action.id}><strong>{actionNames[action.name]}</strong><span className="pill">{actionStates[action.state]}</span>
          {action.name==='apply_financial_batch'&&<>
            <p>{action.args.title}</p>
            <p>{action.result?.transactions??action.args.transactions.length} movimentações · {action.result?.plans??action.args.plans.length} recorrências · {action.result?.goals??action.args.goals.length} metas</p>
            {!!action.args.notes.length&&<ul>{action.args.notes.map((note:string)=><li key={note}>{note}</li>)}</ul>}
            <ul>{action.result?.reconciliation?.map((row:Row)=><li key={row.account}>{row.account}: saldo calculado {money(row.calculated)}, informado {money(row.reported)}{row.difference?' · diferença '+money(row.difference):''}</li>)}</ul>
            <details><summary>Revisar registros do lote</summary><ul>{action.args.accounts.map((entry:Row)=><li key={entry.ref}>{entry.id?'Atualizar':'Criar'}: {entry.data.name}</li>)}{action.args.transactions.map((entry:Row,index:number)=><li key={index}>{entry.date} · {entry.description} · {money(entry.amount)}</li>)}{action.args.plans.map((entry:Row)=><li key={entry.description}>{entry.description} · previsto desde {entry.date} · {money(entry.amount)}</li>)}{action.args.goals.map((entry:Row)=><li key={entry.name}>{entry.name} · {money(entry.target)}</li>)}</ul></details>
            <div className="inline-actions"><Button size="small" disabled={busy} onClick={()=>void confirm(action,true)}><Check size={15}/> Confirmar lote</Button><Button size="small" variant="secondary" disabled={busy} onClick={()=>void confirm(action,false)}>Recusar</Button></div>
          </>}
          {action.name==='confirm_import'&&action.result?.preview&&<p>{action.result.preview.inserted} novas · {action.result.preview.linked} vínculos · {action.result.preview.skipped} ignoradas</p>}
          {action.name!=='apply_financial_batch'&&<>{action.name==='propose_transaction_edits'
            ?<EditDetails records={action.result?.preview??[]}/>
            :action.name==='reconcile_account'?<dl>
              <div><dt>Conta</dt><dd>{action.result?.preview?.account??context.accounts.find(a=>a.id===action.args.id)?.name
                ??bank.data?.accounts?.filter(a=>a.id===action.args.id).map(a=>a.institution+' · '+a.name)[0]??'Conta vinculada'}</dd></div>
              <div><dt>Saldo informado</dt><dd>{money(action.args.reported)}</dd></div>
              <div><dt>Data</dt><dd>{displayDate(action.args.date)}</dd></div>
            </dl>
            :action.name==='create_transaction'?<dl>
              <div><dt>Descrição</dt><dd>{action.args.description}</dd></div>
              <div><dt>Tipo</dt><dd>{txLabels[action.args.kind]??action.args.kind}</dd></div>
              <div><dt>Valor</dt><dd>{money(action.args.amount)}</dd></div>
              <div><dt>Data</dt><dd>{displayDate(action.args.date)}</dd></div>
              <div><dt>Conta</dt><dd>{action.result?.preview?.account??context.accounts.find(a=>a.id===action.args.account_id)?.name
                ??bank.data?.accounts?.filter(a=>a.id===action.args.account_id).map(a=>a.institution+' · '+a.name)[0]??'Conta indisponível'}</dd></div>
              {action.args.merchant&&<div><dt>Origem ou estabelecimento</dt><dd>{action.args.merchant}</dd></div>}
            </dl>
            :action.result?.preview?.label?<dl>
              <div><dt>Registro</dt><dd>{action.result.preview.label}</dd></div>
              {Object.entries(action.args.changes??{}).map(([field,value])=><div key={field}>
                <dt>{editLabels[field]??({title:'Título',description_contains:'Descrição contém',repeat:'Aviso recorrente',details:'Detalhes',due_at:'Quando',account_id:'Conta',name:'Nome',enabled:'Ativo',threshold:'Limiar',frequency:'Intervalo'} as Record<string,string>)[field]??field}</dt>
                <dd>{value===null?'Remover configuração':field==='due_at'?displayReminderTime(String(value)):
                  action.name==='update_alert'&&field==='frequency'?`${value} h`:
                  action.name==='update_alert'&&field==='threshold'&&['invoice','stale','recurring'].includes(action.args.kind)?`${value} dias`:
                  action.name==='update_alert'&&field==='threshold'&&['commitment','unusual'].includes(action.args.kind)?`${value}%`:
                  typeof value==='boolean'?(value?'Sim':'Não'):typeof value==='number'&&['amount','initial','target','monthly','limit_total','limit_user','threshold'].includes(field)?money(value):
                  context.accounts.find(a=>a.id===value)?.name??bank.data?.accounts?.find(a=>a.id===value)?.name??String(value)}</dd>
              </div>)}
            </dl>
            :action.name==='create_classification_rule'?<dl>
              <div><dt>{action.args.field==='category'?'Categoria de origem':'Correspondência'}</dt><dd>{action.args.pattern}</dd></div>
              <div><dt>Categoria de destino</dt><dd>{action.args.category_name}</dd></div>
              <div><dt>Aplicar em</dt><dd>{action.args.account_scope==='benefits'?'Compras pagas com vale ou benefício':'Todas as contas'}</dd></div>
            </dl>:action.name==='create_bank_trigger'?<dl>
              <div><dt>Aviso</dt><dd>{action.args.title}</dd></div>
              <div><dt>Conta</dt><dd>{action.args.account_id?(bank.data?.accounts?.find(a=>a.id===action.args.account_id)?.name??'Conta vinculada selecionada'):'Qualquer conta vinculada'}</dd></div>
              {action.args.amount!=null&&<div><dt>Valor</dt><dd>{money(action.args.amount)}</dd></div>}
              {action.args.description_contains&&<div><dt>Descrição contém</dt><dd>{action.args.description_contains}</dd></div>}
              <div><dt>Frequência</dt><dd>{action.args.repeat?'A cada pagamento correspondente':'Uma vez'}</dd></div>
            </dl>:action.name==='create_reminder'?<dl>
              <div><dt>Tarefa</dt><dd>{action.args.title}</dd></div>
              {action.args.details&&<div><dt>Detalhes</dt><dd>{action.args.details}</dd></div>}
              <div><dt>Quando</dt><dd>{action.args.due_at?displayReminderTime(action.args.due_at):'Sem data'}</dd></div>
            </dl>:['create_recurring_transaction','update_recurring_transaction'].includes(action.name)?<dl>
              <div><dt>Descrição</dt><dd>{action.args.description}</dd></div>
              <div><dt>Valor por ocorrência</dt><dd>{money(action.args.amount)}</dd></div>
              <div><dt>Conta</dt><dd>{context.accounts.find(a=>a.id===action.args.account_id)?.name
                ??bank.data?.accounts?.filter(a=>a.id===action.args.account_id).map(a=>a.institution+' · '+a.name)[0]??'Conta indisponível'}</dd></div>
              <div><dt>Primeira data</dt><dd>{displayDate(action.args.date)}</dd></div>
              <div><dt>Frequência</dt><dd>{periodLabels[action.args.frequency]}</dd></div>
              {action.args.occurrences!=null&&<div><dt>Total de ocorrências</dt><dd>{action.args.occurrences}</dd></div>}
              {action.args.end_date&&<div><dt>Data final</dt><dd>{displayDate(action.args.end_date)}</dd></div>}
            </dl>
            :<dl>{Object.entries(action.args).filter(([,v])=>v!==null&&v!=='').map(([key,value])=><div key={key}><dt>{{account_id:'Conta',target_id:'Destino',category_id:'Categoria',amount:'Valor',reported:'Saldo',date:'Data',description:'Descrição',name:'Nome'}[key]||key}</dt><dd>{(['amount','reported','target','initial','monthly'].includes(key)&&typeof value==='number')?money(value):typeof value==='object'?JSON.stringify(value):context.accounts.find(a=>a.id===value)?.name||context.categories.find(c=>c.id===value)?.name||String(value)}</dd></div>)}</dl>}
          <div className="inline-actions"><Button size="small" disabled={busy} onClick={()=>void confirm(action,true)}><Check size={15}/> Confirmar</Button><Button size="small" variant="secondary" disabled={busy} onClick={()=>void confirm(action,false)}>Recusar</Button></div></>}
        </div>)}
        {(error||history.error)&&<ErrorBlock message={error||history.error!}/>}<div ref={end}/>
      </div>
      <input ref={fileInput} className="chat-file-input" type="file" hidden multiple
        onChange={e=>void addFiles(Array.from(e.currentTarget.files??[]),e.currentTarget)}/>
      <form className="composer" onSubmit={send}>
        {(readingFiles||readingShare)&&<span role="status">{readingShare?'Abrindo compartilhamento…':'Lendo anexos…'}</span>}
        {files.length>0&&<div className="attachment-list">{files.map((file,i)=><span key={i}>{imageUrls[i]?<img src={imageUrls[i]} alt="Prévia"/>:<FileText size={16}/>} {file.name}<Button size="icon" variant="ghost" onClick={()=>setFiles(current=>current.filter((_,index)=>i!==index))} aria-label={'Remover '+file.name}><X size={15}/></Button></span>)}</div>}
        {hasStatements&&<Field label="Conta para importar (opcional)"><Select name="account" options={choices(context.accounts.filter(a=>!a.archived))} value={account} onChange={setAccount} placeholder="Enviar só para leitura"/></Field>}
        <div className="composer-line"><Button size="icon" type="button" variant="ghost" disabled={readingFiles||readingShare||busy||files.length>=4} aria-label="Anexar arquivo" onClick={()=>fileInput.current?.click()}><Paperclip size={20}/></Button>
          <textarea ref={composerInput} aria-label="Mensagem ao agente" rows={1} placeholder="Escreva para o Zod…" value={draft} onChange={e=>setDraft(e.target.value)} maxLength={12000} onPaste={e=>{const images=Array.from(e.clipboardData.files).filter(isChatImage);if(images.length){e.preventDefault();void addFiles(images);}}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}}}/>
          <Button size="icon" type="submit" disabled={busy||readingFiles||readingShare||(!draft.trim()&&!files.length)} aria-label="Enviar mensagem"><ArrowUp size={20}/></Button>
        </div>
      </form>
    </section>
    {active&&actionHistoryOpen&&<Modal title="Histórico de ações" close={()=>setActionHistoryOpen(false)}>
      <div className="chat-action-log">
        {finishedActions.map((action:Row)=><div className="agent-action" key={action.id}>
          <strong>{actionNames[action.name]}</strong><span className="pill">{actionStates[action.state]}</span>
          {action.name==='confirm_import'&&action.state==='executed'&&action.result?.summary&&<p>{action.result.summary.imported} lançadas · {action.result.summary.linked} vinculadas · {action.result.summary.skipped} ignoradas{action.result.summary.sameDateAmountDirection?' · '+action.result.summary.sameDateAmountDirection+' coincidências no extrato atual':''}</p>}
          {action.name==='propose_transaction_edits'&&Array.isArray(action.result)&&<details><summary>Ver {action.result.length} correções</summary><EditDetails records={action.result}/></details>}
        </div>)}
      </div>
    </Modal>}
  </div>;
}

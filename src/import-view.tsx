import {useState,type ClipboardEvent} from 'react';
import {FileText,Upload,X} from 'lucide-react';
import {api,displayDate,money,txLabels,type Row} from './api';
import {Button,Empty,ErrorBlock,Field,Loading,Modal,Panel,RecordForm,Select,choices,useData} from './ui';
import {Head,type FormContext,type FormOps} from './forms';

export function ImportView({context,ops,refresh}:{context:FormContext;ops:FormOps;refresh:number}){
  const {data,error,loading}=useData<Row[]>('/imports',refresh);
  const [files,setFiles]=useState<File[]>([]);
  const [opening,setOpening]=useState(false);
  const [preview,setPreview]=useState<Row[]>([]);
  const [index,setIndex]=useState(0);
  const [checked,setChecked]=useState<Record<string,boolean>>({});
  const [categories,setCategories]=useState<Record<string,string>>({});
  const [linked,setLinked]=useState<Record<string,string>>({});
  const accept='.csv,.ofx,.pdf,.png,.jpg,.jpeg,.webp,.txt';
  const batch=preview[index];
  function paste(event:ClipboardEvent){
    const items=Array.from(event.clipboardData.files).filter(file=>file.type.startsWith('image/'));
    if(items.length){
      event.preventDefault();
      const named=items.map(file=>file.name.includes('.')?file:new File([file],'captura.'+file.type.split('/')[1],{type:file.type}));
      setFiles(current=>[...current,...named].slice(0,4));
    }
  }
  function previews(items:Row[]){
    setPreview(items);setIndex(0);setChecked({});setCategories({});setLinked({});setOpening(false);
  }
  return <div className="page"><Head title="Importar documentos" detail="Revise extratos, comprovantes e capturas antes de registrar." action={<Button onClick={()=>setOpening(true)}><Upload size={17}/> Importar documento</Button>}/>
    <Panel title="Histórico de importações">{error?<ErrorBlock message={error}/>:loading&&!data?<Loading/>:data?.length?<div className="aligned-list">{data.map(item=><div key={item.id}><span><FileText size={17}/>{item.name}<small>{item.source==='agent_batch'?'Lote do agente · '+item.transactions+' movimentações':item.status==='confirmed'?'Arquivo confirmado':'Em revisão'} · {displayDate(item.created)}</small></span><Button variant="secondary" size="small" onClick={async()=>{if(item.source==='agent_batch'){ops.go('agent?conversation='+item.conversation_id);return;}try{previews([await api('/imports/'+item.id)]);}catch(e){ops.after(e instanceof Error?e.message:'Falha ao abrir o documento.');}}}>{item.source==='agent_batch'?'Ver conversa':'Abrir'}</Button></div>)}</div>:<Empty title="Nenhum documento importado" detail="Envie CSV, OFX, PDF, imagens ou cole um texto." icon={Upload}/>}</Panel>
    {opening&&<Modal title="Importar documentos" description="Selecione a conta do extrato e até quatro arquivos de 8 MB." close={()=>setOpening(false)}><RecordForm submit="Analisar documentos" close={()=>setOpening(false)} action={async form=>{
      const account_id=String(form.get('account_id')||'');
      const text=String(form.get('text')||'').trim();
      if(files.length){
        const data=new FormData();data.set('account_id',account_id);
        for(const file of files)data.append('files',file);
        previews(await api('/imports','POST',data));
      }else if(text)previews(await api('/imports','POST',{text,account_id}));
      else throw Error('Adicione arquivos ou cole um texto.');
      setFiles([]);ops.after('Documentos analisados.');
    }}><div onPaste={paste}>
      <Field label="Conta"><Select name="account_id" options={choices(context.accounts.filter(a=>!a.archived))} required placeholder="Selecione"/></Field>
      <label className="drop-zone" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();setFiles(current=>[...current,...Array.from(e.dataTransfer.files)].slice(0,4));}}><Upload size={24}/><strong>Selecionar ou arrastar arquivos</strong><span>CSV, OFX, PDF, PNG, JPG, WEBP ou TXT</span><input type="file" multiple accept={accept} onChange={e=>setFiles(Array.from(e.target.files||[]).slice(0,4))}/></label>
      <div className="attachment-list">{files.map((file,i)=><span key={i}><FileText size={16}/>{file.name}<Button variant="ghost" size="icon" type="button" aria-label={'Remover '+file.name} onClick={()=>setFiles(files.filter((_,index)=>index!==i))}><X size={14}/></Button></span>)}</div>
      <Field label="Ou cole um texto ou imagem"><textarea name="text" placeholder="Cole o extrato ou uma captura de tela" rows={4} maxLength={100000}/></Field>
    </div></RecordForm></Modal>}
    {batch&&<Modal wide title={batch.name} description={(batch.repeated?'Este arquivo já está no histórico. ':'')+(batch.status==='confirmed'?'Importação confirmada.':'Revise possíveis duplicidades e confirme as linhas corretas.')} close={()=>setPreview([])}>
      <RecordForm close={()=>setPreview([])} submit={batch.status==='confirmed'?'Fechar':'Confirmar importação'} action={async form=>{
        if(batch.status==='confirmed'){setPreview([]);return;}
        const result=await api('/imports/'+batch.id+'/confirm','POST',{reconcile:form.has('reconcile'),choices:batch.rows.map((item:Row)=>({id:item.id,accept:!linked[item.id]&&(checked[item.id]??(item.confidence==='none'&&item.status==='pending')),category_id:categories[item.id]||item.data.category_id||null,existing_tx_id:linked[item.id]||undefined}))});
        setPreview(current=>current.map((item,i)=>i===index?result:item));ops.after(result.summary.imported+' lançadas · '+result.summary.linked+' vinculadas · '+result.summary.skipped+' ignoradas.');
      }}>
        {preview.length>1&&<Field label="Documento"><Select name="document" value={String(index)} onChange={value=>setIndex(Number(value))} options={preview.map((p,i)=>({value:String(i),label:p.name}))}/></Field>}
        {batch.status==='confirmed'&&batch.summary&&<p>{batch.summary.imported} lançadas · {batch.summary.linked} vinculadas · {batch.summary.skipped} ignoradas{batch.summary.sameDateAmountDirection?' · '+batch.summary.sameDateAmountDirection+' com mesma conta, data, valor e direção no extrato':''}</p>}
        {batch.metadata.issues?.length>0&&<div className="inline-note">{batch.metadata.issues.slice(0,10).join(' ')}</div>}
        <div className="aligned-list import-meta">{[['Instituição',batch.metadata.institution],['Conta identificada',batch.metadata.account],['Saldo informado',batch.metadata.reported!=null?money(batch.metadata.reported):null],['Limite',batch.metadata.limit!=null?money(batch.metadata.limit):null],['Fatura',batch.metadata.invoice!=null?money(batch.metadata.invoice):null]].filter(([,v])=>v!=null).map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
        {batch.metadata.reported!=null&&batch.status!=='confirmed'&&<Field label="Comparar saldo informado com o saldo calculado"><input name="reconcile" type="checkbox"/></Field>}
        {batch.rows.length?<div className="table-wrap"><table><thead><tr><th>Importar</th><th>Movimentação</th><th>Revisão</th><th>Categoria</th><th>Valor</th></tr></thead><tbody>{batch.rows.map((item:Row)=><tr key={item.id}>
          <td><input type="checkbox" aria-label={'Importar '+item.data.description} checked={batch.status==='confirmed'?item.status==='imported':!linked[item.id]&&(checked[item.id]??(item.confidence==='none'&&item.status==='pending'))} disabled={batch.status==='confirmed'||!!linked[item.id]||item.status==='invalid'||['exact','repeated_id'].includes(item.confidence)} onChange={e=>setChecked({...checked,[item.id]:e.target.checked})}/></td>
          <td><strong>{item.data.description}</strong><small>{displayDate(item.data.date)} · {txLabels[item.data.kind]}</small></td>
          <td>{batch.status==='confirmed'?({duplicate:'Duplicada',imported:'Importada',skipped:'Ignorada'}[String(item.status)]||item.status):item.status==='invalid'?'Fora do período':({exact:'ID já registrado',high:'Alta semelhança',possible:'Possível duplicação',repeated_id:'ID repetido no arquivo',none:'Sem duplicação indicada'}[String(item.confidence)])}{item.matches?.length>0&&<small>{item.matches.map((m:Row)=>m.description+' · '+displayDate(m.date)).join('; ')}</small>}{batch.status!=='confirmed'&&item.status!=='invalid'&&['high','possible'].includes(item.confidence)&&item.matches.some((m:Row)=>m.date===item.data.date)&&<Select name={'link-'+item.id} placeholder="Vincular a lançamento existente" options={item.matches.filter((m:Row)=>m.date===item.data.date).map((m:Row)=>({value:m.id,label:m.description+' · '+displayDate(m.date)}))} value={linked[item.id]||''} onChange={value=>setLinked({...linked,[item.id]:value})}/>}</td>
          <td>{batch.status==='confirmed'?context.categories.find(c=>c.id===(categories[item.id]||item.data.category_id))?.name||'—':<Select name={'category-'+item.id} options={choices(context.categories)} placeholder="Automática" value={categories[item.id]||item.data.category_id||''} onChange={value=>setCategories({...categories,[item.id]:value})}/>}</td>
          <td className="nowrap">{money(item.data.amount)}</td>
        </tr>)}</tbody></table></div>:<Empty title="Nenhuma movimentação extraída"/>}
      </RecordForm></Modal>}
  </div>;
}

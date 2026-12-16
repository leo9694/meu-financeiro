import {cloneElement,isValidElement,useEffect,useId,useRef,useState,type ButtonHTMLAttributes,type ReactNode,type FormEvent} from 'react';
import {Slot} from '@radix-ui/react-slot';
import {cva} from 'class-variance-authority';
import {clsx} from 'clsx';
import {twMerge} from 'tailwind-merge';
import {ArrowDownLeft,ArrowRight,ArrowUpRight,Check,ChevronDown,CircleAlert,LoaderCircle,X,Wallet,ChartNoAxesCombined,ReceiptText,ArrowLeftRight} from 'lucide-react';
import {api,displayDate,formatError,money,outflow,txLabels,type Row} from './api';

const buttonVariants=cva('btn',{variants:{variant:{primary:'btn-primary',secondary:'btn-secondary',ghost:'btn-ghost',danger:'btn-danger'},size:{normal:'',small:'btn-sm',icon:'btn-icon'}},defaultVariants:{variant:'primary',size:'normal'}});
export function Button({variant,size,asChild=false,className,type='button',...props}:ButtonHTMLAttributes<HTMLButtonElement>&{variant?:'primary'|'secondary'|'ghost'|'danger';size?:'small'|'normal'|'icon';asChild?:boolean}){
  const Component=asChild?Slot:'button';
  return <Component type={asChild?undefined:type} className={twMerge(clsx(buttonVariants({variant,size}),className))} {...props}/>;
}
export function Brand({small=false}:{small?:boolean}){
  return <div className="brand"><span className="brand-icon"><ChartNoAxesCombined size={20}/></span>{!small&&<span>Zod</span>}</div>;
}
export function Field({label,children,hint}:{label:string;children:ReactNode;hint?:string}){
  const fieldId=useId();
  const hintId=fieldId+'-hint';
  const labelId=fieldId+'-label';
  return <div className="field"><label htmlFor={fieldId}><span id={labelId}>{label}</span>{isValidElement<{id?:string;'aria-labelledby'?:string;'aria-describedby'?:string}>(children)?cloneElement(children,{id:fieldId,'aria-labelledby':labelId,'aria-describedby':hint?hintId:undefined}):children}</label>{hint&&<small id={hintId}>{hint}</small>}</div>;
}
export function Select({name,initial,options,placeholder,required=false,onChange,value,id,'aria-labelledby':labelId,'aria-describedby':hintId}:{name:string;initial?:string;options:{value:string;label:string}[];placeholder?:string;required?:boolean;onChange?:(value:string)=>void;value?:string;id?:string;'aria-labelledby'?:string;'aria-describedby'?:string}){
  return <span className="select-wrap"><select id={id} aria-labelledby={labelId} aria-describedby={hintId} aria-label={labelId?undefined:placeholder||({period:'Período',granularity:'Granularidade',document:'Documento'} as Record<string,string>)[name]||name} name={name} defaultValue={value===undefined?initial:undefined} value={value} required={required} onChange={onChange?e=>onChange(e.target.value):undefined}>
    {placeholder&&<option value="">{placeholder}</option>}{options.map(o=><option value={o.value} key={o.value}>{o.label}</option>)}
  </select><ChevronDown size={15}/></span>;
}
export const labels=(values:Record<string,string>)=>Object.entries(values).map(([value,label])=>({value,label}));
export const choices=(items:Row[])=>items.map(item=>({value:item.id as string,label:item.name as string}));
export function Loading(){return <div className="loading" role="status"><LoaderCircle className="spin" size={21}/> Carregando…</div>;}
export function ErrorBlock({message}:{message:string}){return <div className="error" role="alert"><CircleAlert size={17}/>{message}</div>;}
export function Empty({title,detail,action,icon:Icon=Wallet}:{title:string;detail?:string;action?:ReactNode;icon?:typeof Wallet}){
  return <div className="empty"><span className="empty-icon"><Icon size={23}/></span><strong>{title}</strong>{detail&&<p>{detail}</p>}{action}</div>;
}
export function Panel({title,description,action,children,className=''}:{title:string;description?:string;action?:ReactNode;children:ReactNode;className?:string}){
  return <section className={'panel '+className}><div className="panel-head"><div><h2>{title}</h2>{description&&<p>{description}</p>}</div>{action}</div>{children}</section>;
}
export function Modal({title,description,close,children,wide=false}:{title:string;description?:string;close:()=>void;children:ReactNode;wide?:boolean}){
  const ref=useRef<HTMLDialogElement>(null);
  const titleId=useId();
  useEffect(()=>{const dialog=ref.current;dialog?.showModal();return ()=>dialog?.close();},[]);
  return <dialog ref={ref} aria-labelledby={titleId} className={wide?'dialog wide':'dialog'} onCancel={event=>{event.preventDefault();close();}} onClick={event=>{if(event.target===event.currentTarget){const box=event.currentTarget.getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)close();}}}>
    <div className="dialog-head"><div><h2 id={titleId}>{title}</h2>{description&&<p>{description}</p>}</div><Button variant="ghost" size="icon" onClick={close} aria-label="Fechar"><X size={21}/></Button></div>{children}
  </dialog>;
}
export function RecordForm({children,action,submit='Salvar',close}:{children:ReactNode;action:(data:FormData)=>Promise<void>;submit?:string;close?:()=>void}){
  const [busy,working]=useState(false);
  const [error,setError]=useState('');
  async function handle(e:FormEvent<HTMLFormElement>){
    e.preventDefault();working(true);setError('');
    try{await action(new FormData(e.currentTarget));}
    catch(error){setError(formatError(error));}
    finally{working(false);}
  }
  return <form className="record-form" onSubmit={handle}><div className="form-body">{children}{error&&<ErrorBlock message={error}/>}</div>
    <div className="form-actions">{close&&<Button variant="secondary" onClick={close}>Cancelar</Button>}<Button type="submit" disabled={busy}>{busy&&<LoaderCircle size={16} className="spin"/>}{submit}</Button></div></form>;
}
export function useData<T>(path:string,refresh=0){
  const [state,setState]=useState<{data?:T;error?:string;loading:boolean}>({loading:true});
  useEffect(()=>{
    let active=true;setState(prev=>({...prev,loading:true,error:undefined}));
    api<T>(path).then(data=>{if(active)setState({data,loading:false});},e=>{if(active)setState({error:formatError(e),loading:false});});
    return ()=>{active=false;};
  },[path,refresh]);
  return state;
}
export function TxTable({rows,onClick,compact=false}:{rows:Row[];onClick?:(row:Row)=>void;compact?:boolean}){
  if(!rows.length)return <Empty title="Nenhuma movimentação" detail="As movimentações do período aparecem aqui." icon={ReceiptText}/>;
  return <div className="table-wrap transaction-table"><table><thead><tr><th>Descrição</th>{!compact&&<th>Conta</th>}<th>Data</th><th className="align-right">Valor</th>{onClick&&<th><span className="sr-only">Editar</span></th>}</tr></thead><tbody>
    {rows.map(row=>{
      const hasPerspective=typeof row.statement_delta==='number';
      const negative=hasPerspective?row.statement_delta<0:outflow(row.kind);
      const internal=['transfer','invoice_payment','loan','loan_payment'].includes(row.kind);
      const signed=hasPerspective||!internal;
      const Icon=internal?ArrowLeftRight:negative?ArrowUpRight:ArrowDownLeft;
      const amount=hasPerspective?Math.abs(row.statement_delta):row.amount;
      const formatted=row.currencyCode&&row.currencyCode!=='BRL'?new Intl.NumberFormat('pt-BR',{style:'currency',currency:row.currencyCode}).format(amount/100):money(amount);
      const detail=[row.category_name||txLabels[row.kind],row.behavior==='fixed'&&'Fixo',row.classificationSource==='rule'&&'Regra mensal',
        row.source,compact&&row.account_name,row.pending&&'Pendente',row.note].filter(Boolean).join(' · ');
      return <tr key={row.id}><td><div className="tx-label"><span className={'tx-icon '+(internal?'neutral':negative?'out':'in')}><Icon size={16}/></span><span><strong>{row.description}</strong><small>{detail}</small></span></div></td>{!compact&&<td>{row.kind==='transfer'&&row.target_name?row.account_name+' → '+row.target_name:row.statement_account_name||row.account_name}</td>}<td className="nowrap">{displayDate(row.date)}</td><td className={'align-right nowrap '+(!negative&&signed?'positive':'')}><strong>{signed?(negative?'−':'+ '):''}{formatted}</strong></td>{onClick&&<td>{(!row.readOnly||row.canClassify)&&<Button variant="ghost" size="icon" onClick={()=>onClick(row)} aria-label={(row.canClassify?'Classificar ':'Editar ')+row.description}><ArrowRight size={15}/></Button>}</td>}</tr>;
    })}
  </tbody></table></div>;
}
export function Notice({message,clear,undo}:{message:string;clear:()=>void;undo?:()=>void}){
  useEffect(()=>{const timer=setTimeout(clear,undo?12000:6500);return ()=>clearTimeout(timer);},[message,clear,undo]);
  return <div className="toast" role="status"><span><Check size={18}/></span>{message}{undo&&<Button size="small" variant="ghost" onClick={undo}>Desfazer</Button>}<Button size="icon" variant="ghost" onClick={clear} aria-label="Dispensar"><X size={17}/></Button></div>;
}

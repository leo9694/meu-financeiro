export class ChatConnectionError extends Error{
  constructor(){
    super('A conexão com o Zod caiu. Seu texto e os arquivos continuam aqui. Tente enviar novamente quando a conexão voltar.');
  }
}

export async function retryChatConnection<T>(send:()=>Promise<T>){
  for(const delay of [0,700,1800]){
    if(delay)await new Promise(resolve=>window.setTimeout(resolve,delay));
    try{return await send();}
    catch(error){
      if(!(error instanceof ChatConnectionError))throw error;
    }
  }
  throw new ChatConnectionError();
}

export async function readChatResponse(url:string,body:FormData|string,requestId:string,onEvent:(type:string,data:any)=>void){
  let response:Response;
  try{
    response=await fetch(url,{method:'POST',
      headers:{'x-finance-client':'1','x-zod-request-id':requestId,...(typeof body==='string'?{'content-type':'application/json'}:{})},body});
  }catch{throw new ChatConnectionError();}
  if(!response.ok){
    const result=await response.json().catch(()=>null);
    if(!result&&[502,503,504].includes(response.status))throw new ChatConnectionError();
    if(response.status===401)window.dispatchEvent(new Event('finance-session-expired'));
    throw Error(result?.error||(response.status===413?'O arquivo é grande demais para enviar.':'Não consegui enviar a mensagem. Tente novamente.'));
  }
  const reader=response.body?.getReader();
  if(!reader)throw new ChatConnectionError();
  const decoder=new TextDecoder();
  let buffer='';
  while(true){
    const {value,done}=await reader.read().catch(()=>{throw new ChatConnectionError();});
    buffer+=decoder.decode(value,{stream:!done});
    const events=buffer.split('\n\n');
    buffer=events.pop()||'';
    for(const block of events){
      const [eventLine,dataLine]=block.split('\n');
      if(!eventLine?.startsWith('event: ')||!dataLine?.startsWith('data: '))continue;
      const type=eventLine.slice(7);
      const data=JSON.parse(dataLine.slice(6));
      if(type==='error')throw Error(data);
      if(type==='done')return;
      onEvent(type,data);
    }
    if(done)throw new ChatConnectionError();
  }
}

type SharedContent={text:string;files:File[];skipped:number};

export async function takeSharedContent(token:string):Promise<SharedContent|null>{
  if(token==='unavailable'||!('serviceWorker' in navigator))return null;
  const worker=navigator.serviceWorker.controller??(await navigator.serviceWorker.getRegistration())?.active;
  if(!worker)return null;
  const channel=new MessageChannel();
  return new Promise(resolve=>{
    const timeout=window.setTimeout(()=>finish(null),5000);
    function finish(data:SharedContent|null){
      window.clearTimeout(timeout);
      channel.port1.close();
      resolve(data);
    }
    channel.port1.onmessage=event=>finish(event.data);
    channel.port1.onmessageerror=()=>finish(null);
    try{worker.postMessage({type:'zod-take-share',id:token},[channel.port2]);}
    catch{finish(null);}
  });
}

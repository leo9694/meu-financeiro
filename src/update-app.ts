export const appRefreshParam='zod-refresh';

function waitForActivation(worker:ServiceWorker){
  return new Promise<void>((resolve,reject)=>{
    const timeout=window.setTimeout(()=>finish(new Error('A atualização demorou. Tente novamente.')),30000);
    function finish(error?:Error){
      window.clearTimeout(timeout);
      worker.removeEventListener('statechange',check);
      if(error)reject(error);
      else resolve();
    }
    function check(){
      if(worker.state==='activated')finish();
      if(worker.state==='redundant')finish(new Error('A versão mais recente não foi instalada. Tente novamente.'));
    }
    worker.addEventListener('statechange',check);
    check();
  });
}

export async function updateApp(){
  const next=new URL(window.location.href);
  next.searchParams.set(appRefreshParam,String(Date.now()));
  const check=await fetch(next,{cache:'reload',headers:{Accept:'text/html'}}).catch(()=>null);
  if(!check?.ok||!check.headers.get('content-type')?.includes('text/html'))
    throw Error('Não consegui baixar a versão mais recente. Confira sua conexão e tente novamente.');
  if('serviceWorker' in navigator){
    const registration=await navigator.serviceWorker.getRegistration();
    if(registration){
      await registration.update().catch(()=>{throw Error('Não consegui verificar a atualização do aplicativo. Tente novamente.');});
      const worker=registration.installing??registration.waiting;
      if(worker)await waitForActivation(worker);
    }
  }
  window.location.replace(next);
}

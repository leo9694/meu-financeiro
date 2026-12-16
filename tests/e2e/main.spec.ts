import {expect,test,devices} from '@playwright/test';
test.describe.configure({mode:'serial'});
test('primeiro acesso, contas, lançamentos, dashboard e persistência no navegador',async({page})=>{
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Crie sua conta'})).toBeVisible();
  await page.getByLabel('Seu nome').fill('Pessoa Teste');
  await page.getByLabel('Usuário').fill('teste-e2e');
  await page.getByLabel('Senha',{exact:true}).fill('senha-sintetica-2026');
  await page.getByRole('button',{name:'Criar conta e continuar'}).click();
  await expect(page.getByRole('heading',{name:'Visão geral',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Contas e carteiras',exact:true}).click();
  await page.getByRole('button',{name:'Nova conta',exact:true}).click();
  await page.getByLabel('Nome da conta').fill('Conta de teste');
  await page.getByLabel('Saldo inicial').fill('100,00');
  await page.getByRole('button',{name:'Salvar',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Conta de teste'})).toBeVisible();
  await page.getByRole('button',{name:'Extrato',exact:true}).first().click();
  await page.getByRole('button',{name:'Extrato bancário',exact:true}).click();
  const bankDialog=page.getByRole('dialog',{name:'Extrato bancário'});
  await expect(bankDialog.getByText('Conexão pendente')).toBeVisible();
  await bankDialog.getByRole('button',{name:'Fechar'}).click();
  await page.getByRole('button',{name:'Nova movimentação'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('combobox',{name:'Conta',exact:true}).selectOption({label:'Conta de teste'});
  await dialog.getByLabel('Descrição',{exact:true}).fill('Despesa de teste');
  await dialog.getByLabel('Valor',{exact:true}).fill('10,25');
  await dialog.getByRole('button',{name:'Registrar movimentação'}).click();
  await expect(page.getByText('Despesa de teste',{exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByText('Despesa de teste',{exact:true})).toBeVisible();
  for(const [name,initial] of [['Vale Norte QA',3500],['Vale Sul QA',1700]] as const){
    await api(page,'/resources/accounts','POST',{name,initial,type:'food',start_date:localDate()});
  }
  await page.getByRole('button',{name:'Visão geral',exact:true}).click();
  await expect(page.locator('.hero-main strong')).toContainText('89,75');
  const allowances=page.getByRole('region',{name:'Vale-alimentação',exact:true});
  await expect(allowances.locator('dt')).toHaveText(['Vale Norte QA','Vale Sul QA']);
  await expect(allowances.locator('dd')).toHaveText([/35,00/,/17,00/]);
  const fixed=page.locator('.panel').filter({has:page.getByRole('heading',{name:'Despesas fixas',exact:true})});
  await expect(fixed.getByText('Nenhuma despesa fixa no período.')).toBeVisible();
  await expect(page.getByLabel('Gráfico interativo financeiro')).toBeVisible();
  await page.screenshot({path:'test-results/desktop.png'});

  const period=page.locator('select[name="period"]');
  await period.selectOption('selected-month');
  const selectedMonth=page.waitForResponse(response=>response.url().includes('/api/dashboard?')&&
    new URL(response.url()).searchParams.get('ref')==='2027-01-01');
  await page.getByLabel('Mês e ano').fill('2027-01');
  expect(await (await selectedMonth).json()).toMatchObject({filters:{from:'2027-01-01',to:'2027-01-31'}});
  await period.selectOption('custom');
  await page.getByLabel('Data inicial').fill('2027-02-01');
  await expect(page.getByRole('button',{name:'Aplicar período'})).toBeDisabled();
  await expect(page.getByRole('heading',{name:'Despesas fixas',exact:true})).toBeVisible();
  await page.getByLabel('Data final').fill('2027-02-28');
  const custom=page.waitForResponse(response=>response.url().includes('/api/dashboard?')&&
    new URL(response.url()).searchParams.get('from')==='2027-02-01');
  await page.getByRole('button',{name:'Aplicar período'}).click();
  expect(await (await custom).json()).toMatchObject({filters:{from:'2027-02-01',to:'2027-02-28'}});

  await page.route('**/api/dashboard?*',async route=>{
    const response=await route.fetch();
    const data=await response.json();
    await route.fulfill({response,json:{...data,fixedExpenses:{registered:2,paid:1,items:[
      {id:'open',description:'Seguro QA',date:'2027-02-10',amount:7500,paid:false},
      {id:'paid',description:'Internet QA',date:'2027-02-11',amount:9900,paid:true}
    ]}}});
  });
  await page.reload();
  const open=fixed.getByRole('listitem').filter({hasText:'Seguro QA'});
  const paid=fixed.getByRole('listitem').filter({hasText:'Internet QA'});
  await expect(open.getByText('Em aberto',{exact:true})).toBeVisible();
  await expect(paid.getByText('Paga',{exact:true})).toBeVisible();
  await expect(open).toHaveClass('fixed-expense-open');
  await expect(paid).toHaveClass('fixed-expense-paid');
});
test('viewport mobile, navegação e PWA com cache estático',async({browser})=>{
  const context=await browser.newContext({...devices['iPhone 13'],defaultBrowserType:'chromium'} as any);
  let page=await context.newPage();
  await page.goto('/');
  await page.getByLabel('Usuário').fill('teste-e2e');
  await page.getByLabel('Senha',{exact:true}).fill('senha-sintetica-2026');
  await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(page.getByRole('navigation',{name:'Navegação inferior'})).toBeVisible();
  await page.getByRole('navigation',{name:'Navegação inferior'}).getByRole('button',{name:'Zod',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Zod',exact:true})).toBeVisible();
  const nav=page.getByRole('navigation',{name:'Navegação inferior'});
  await expect(nav.locator('button svg')).toHaveCount(5);
  await page.getByRole('button',{name:'Abrir menu'}).click();
  await expect(page.getByRole('navigation',{name:'Menu principal'}).getByText('Contas e carteiras',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Fechar menu'}).last().click();
  await page.setViewportSize({width:360,height:530});
  await expect(nav.getByRole('button',{name:'Zod'})).toBeInViewport();
  await nav.getByRole('button',{name:'Extrato'}).click();
  await expect(page.getByRole('heading',{name:'Extrato',exact:true})).toBeVisible();
  await page.locator('.main-shell').evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect(nav.getByRole('button',{name:'Extrato'})).toBeInViewport();
  await nav.getByRole('button',{name:'Zod'}).click();
  await page.setViewportSize({width:390,height:844});
  await expect(page.getByRole('heading',{name:'Conversas',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Nova conversa'})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const composer=page.getByRole('textbox',{name:'Mensagem ao agente'});
  const composerHeight=()=>composer.evaluate(field=>field.getBoundingClientRect().height);
  const emptyHeight=await composerHeight();
  const draft='Despesas da semana para revisar com o Zod. '.repeat(3);
  await composer.fill(draft);
  const expandedHeight=await composerHeight();
  expect(expandedHeight).toBeGreaterThan(emptyHeight);
  await page.setViewportSize({width:320,height:530});
  await expect.poll(composerHeight).toBeGreaterThan(expandedHeight);
  await composer.fill(draft.repeat(20));
  expect(await composerHeight()).toBeLessThanOrEqual(140);
  expect(await composer.evaluate(field=>field.scrollHeight>field.clientHeight)).toBe(true);
  await expect(page.getByRole('button',{name:'Enviar mensagem'})).toBeInViewport();
  await expect(nav).toBeInViewport();
  await composer.clear();
  await expect.poll(composerHeight).toBe(emptyHeight);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'test-results/mobile.png'});
  const manifest=await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest.display).toBe('standalone');
  expect(manifest).toMatchObject({name:'Zod',short_name:'Zod'});
  expect(manifest.share_target).toMatchObject({action:'/compartilhar',method:'POST',enctype:'multipart/form-data',
    params:{title:'title',text:'text',url:'url',files:[{name:'files',accept:['*/*']}]}});
  const session=(await context.cookies()).find(cookie=>cookie.name==='finance_session');
  expect(session?.expires).toBeGreaterThan(Date.now()/1000+89*86400);
  const cdp=await context.newCDPSession(page);
  const installability=await cdp.send('Page.getInstallabilityErrors');
  expect(installability.installabilityErrors.filter((error:{errorId:string})=>!error.errorId.includes('incognito'))).toEqual([]);
  for(const icon of manifest.icons)expect((await page.request.get(icon.src)).ok()).toBeTruthy();
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await page.reload();
  await expect.poll(()=>page.evaluate(()=>Boolean(navigator.serviceWorker.controller))).toBe(true);
  expect(await page.evaluate(async()=>{
    const cacheNames=await caches.keys();
    const keys=await Promise.all(cacheNames.map(async key=>(await (await caches.open(key)).keys()).map(item=>item.url)));
    return keys.flat().some(url=>new URL(url).pathname.startsWith('/api/'));
  })).toBe(false);
  await page.goto('/#settings');
  const update=page.getByRole('button',{name:'Atualizar aplicativo'});
  await expect(update).toBeVisible();
  const probe='**/?zod-refresh=*';
  const blockUpdate=(route:import('@playwright/test').Route)=>route.abort('internetdisconnected');
  await page.route(probe,blockUpdate);
  await update.click();
  await expect(page.getByText('Não consegui baixar a versão mais recente.',{exact:false})).toBeVisible();
  await expect(update).toBeEnabled();
  await page.unroute(probe,blockUpdate);
  const refreshed=page.waitForResponse(response=>response.request().isNavigationRequest()&&new URL(response.url()).searchParams.has('zod-refresh'));
  await update.click();
  expect((await refreshed).fromServiceWorker()).toBe(false);
  await expect(page.getByRole('heading',{name:'Configurações',exact:true})).toBeVisible();
  await expect(page.getByText('Versão atual carregada.')).toBeVisible();
  const reopenedSession=(await context.cookies()).find(cookie=>cookie.name==='finance_session');
  expect(reopenedSession?.value).toBe(session?.value);
  await page.close();
  page=await context.newPage();
  await page.goto('/#agent');
  await expect(page.getByRole('heading',{name:'Zod',exact:true})).toBeVisible();
  const composerAfterShare=page.getByRole('textbox',{name:'Mensagem ao agente'});
  let agentPosts=0;
  page.on('request',request=>{if(request.method()==='POST'&&request.url().includes('/api/agent/conversations/'))agentPosts++;});
  await page.evaluate(()=>{
    const form=document.createElement('form');
    form.method='POST';
    form.action='/compartilhar';
    form.enctype='multipart/form-data';
    for(const [name,value] of Object.entries({text:'Texto compartilhado QA',url:'https://example.test/referencia'})){
      const field=document.createElement('input');
      field.type='hidden';
      field.name=name;
      field.value=value;
      form.append(field);
    }
    const field=document.createElement('input');
    field.type='file';
    field.name='files';
    field.multiple=true;
    const data=new DataTransfer();
    data.items.add(new File(['conteudo ficticio'],'captura-compartilhada.jpg',{type:'image/jpeg'}));
    data.items.add(new File(['texto ficticio'],'documento-compartilhado.txt',{type:'text/plain'}));
    field.files=data.files;
    const trigger=document.createElement('button');
    trigger.textContent='Simular compartilhamento do celular';
    form.append(field,trigger);
    document.body.append(form);
  });
  const share=page.waitForResponse(response=>response.url().endsWith('/compartilhar')&&response.status()===303);
  await page.getByRole('button',{name:'Simular compartilhamento do celular'}).click();
  expect((await share).fromServiceWorker()).toBe(true);
  await expect(composerAfterShare).toHaveValue('Texto compartilhado QA\n\nhttps://example.test/referencia');
  await expect(page.getByRole('button',{name:'Remover captura-compartilhada.jpg'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Remover documento-compartilhado.txt'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Enviar mensagem'})).toBeEnabled();
  await expect(page).toHaveURL(/\/#agent$/);
  expect(agentPosts).toBe(0);
  await page.reload();
  await expect(composerAfterShare).toHaveValue('');
  await expect(page.getByRole('button',{name:'Remover captura-compartilhada.jpg'})).toHaveCount(0);
  await context.close();
});

async function enter(page:import('@playwright/test').Page,route='/'){
  await page.goto(route);
  await page.getByLabel('Usuário').fill('teste-e2e');
  await page.getByLabel('Senha',{exact:true}).fill('senha-sintetica-2026');
  await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(page.getByRole('navigation',{name:'Menu principal'})).toBeVisible();
}
async function api(page:import('@playwright/test').Page,path:string,method='GET',data?:unknown){
  const response=await page.request.fetch('/api'+path,{method,headers:{'X-Finance-Client':'1'},data});
  expect(response.ok(),await response.text()).toBe(true);
  return response.json();
}
const localDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Cuiaba'}).format(new Date());

test('anexa foto e documento no celular sem pedir conta de extrato',async({page})=>{
  await page.route('**/api/settings',route=>route.fulfill({json:{configured:true}}));
  let posted=false;
  const attempts:string[]=[];
  let release!:()=>void;
  const waitForIndicator=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/agent/conversations/*/message',async route=>{
    const request=route.request();
    expect(request.headers()['content-type']).toContain('multipart/form-data');
    expect(request.postDataBuffer()?.includes(Buffer.from('name="images"; filename="teste.jpg"\r\nContent-Type: image/jpeg'))).toBe(true);
    expect(request.postDataBuffer()?.includes(Buffer.from('name="images"; filename="foto.jpg"\r\nContent-Type: image/jpeg'))).toBe(true);
    expect(request.postDataBuffer()!.length).toBeLessThan(2*1024*1024);
    expect(request.postDataBuffer()?.includes(Buffer.from('name="files"; filename="teste.xlsx"'))).toBe(true);
    expect(request.postDataBuffer()?.includes(Buffer.from('account_id'))).toBe(false);
    attempts.push(request.headers()['x-zod-request-id']);
    if(attempts.length===1)return route.abort('failed');
    if(attempts.length===2)return route.fulfill({contentType:'text/event-stream',body:'event: delta\ndata: "Resposta interrompida."\n\n'});
    posted=true;
    await waitForIndicator;
    return route.fulfill({contentType:'text/event-stream',body:'event: delta\ndata: "Imagem recebida."\n\nevent: done\ndata: true\n\n'});
  });
  await enter(page,'/#agent');
  await page.setViewportSize({width:390,height:844});
  await expect(page.getByText('Seu mordomo financeiro')).toBeVisible();
  const chooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Anexar arquivo'}).click();
  const picker=await chooser;
  expect(await picker.element().getAttribute('accept')).toBeNull();
  const screenshot=Buffer.from(await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=720;
    canvas.height=3160;
    const context=canvas.getContext('2d')!;
    context.fillStyle='white';
    context.fillRect(0,0,720,3160);
    context.font='32px sans-serif';
    context.fillStyle='black';
    context.fillText('Captura de teste',24,3100);
    return canvas.toDataURL('image/png').split(',')[1];
  }),'base64');
  const width=1920,height=1600,photo=Buffer.alloc(54+width*height*3);
  photo.write('BM');
  photo.writeUInt32LE(photo.length,2);
  photo.writeUInt32LE(54,10);
  photo.writeUInt32LE(40,14);
  photo.writeInt32LE(width,18);
  photo.writeInt32LE(height,22);
  photo.writeUInt16LE(1,26);
  photo.writeUInt16LE(24,28);
  await picker.setFiles([
    {name:'teste.png',mimeType:'image/png',buffer:screenshot},
    {name:'foto.bmp',mimeType:'image/bmp',buffer:photo},
    {name:'teste.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('Simulação de upload XLSX')}
  ]);
  await expect(page.getByText('teste.png',{exact:false})).toBeVisible();
  await expect(page.getByText('teste.xlsx',{exact:false})).toBeVisible();
  await expect(page.getByText('Conta para importar (opcional)',{exact:true})).toHaveCount(0);
  const indicator=page.getByRole('status').filter({hasText:'Zod está preparando a resposta.'});
  const composer=page.getByRole('textbox',{name:'Mensagem ao agente'});
  await composer.fill('Confira os anexos de teste.');
  try {
    await page.getByRole('button',{name:'Enviar mensagem'}).click();
    await expect.poll(()=>posted).toBe(true);
    await expect(indicator).toBeVisible();
    await expect(composer).toHaveValue('');
    await expect(page.locator('.message.user').last()).toContainText('Confira os anexos de teste.');
    await composer.fill('Rascunho da próxima mensagem.');
    await expect(indicator.locator('i')).toHaveCount(3);
    await expect(indicator.locator('i').first()).toHaveCSS('animation-name','typing-dot');
    await page.emulateMedia({reducedMotion:'reduce'});
    await expect(indicator.locator('i').first()).toHaveCSS('animation-name','none');
  } finally {release();}
  await expect(indicator).toHaveCount(0);
  await expect(composer).toHaveValue('Rascunho da próxima mensagem.');
  await composer.clear();
  expect(attempts).toHaveLength(3);
  expect(new Set(attempts).size).toBe(1);
  expect(attempts[0]).toMatch(/^[a-f0-9-]{36}$/);
  await expect(page.getByText('Resposta interrompida.',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Remover teste.png'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Remover foto.bmp'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Remover teste.xlsx'})).toHaveCount(0);
  await page.unroute('**/api/agent/conversations/*/message');
  let photoPosted=false;
  await page.route('**/api/agent/conversations/*/message',route=>{
    const request=route.request();
    expect(request.headers()['content-type']).toContain('application/json');
    expect(request.postDataJSON()).toMatchObject({images:[{name:'Screenshot_com.android.chrome.jpg',data:expect.stringMatching(/^\/9j\//)}]});
    expect(Buffer.from(request.postDataJSON().images[0].data,'base64').length).toBeLessThanOrEqual(768*1024);
    photoPosted=true;
    return route.fulfill({contentType:'text/event-stream',body:'event: delta\ndata: "Foto recebida pelo Zod."\n\nevent: done\ndata: true\n\n'});
  });
  const input=picker.element();
  await page.evaluate(()=>{
    const read=File.prototype.arrayBuffer;
    File.prototype.arrayBuffer=function(){
      if(this.name==='foto-indisponivel.jpg')return Promise.reject(new DOMException('Arquivo indisponível','NotReadableError'));
      return read.call(this);
    };
  });
  await input.setInputFiles({name:'foto-indisponivel.jpg',mimeType:'image/jpeg',buffer:Buffer.from('foto')});
  await expect(page.getByText(/Não consegui ler “foto-indisponivel.jpg”/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Enviar mensagem'})).toBeDisabled();
  await input.setInputFiles({name:'print-invalido.jpg',mimeType:'image/jpeg',buffer:Buffer.from('captura inválida')});
  await composer.fill('Texto para recuperar após a falha.');
  await page.getByRole('button',{name:'Enviar mensagem'}).click();
  await expect(page.getByText(/Não consegui abrir ou converter “print-invalido.jpg”/)).toBeVisible();
  await expect(composer).toHaveValue('Texto para recuperar após a falha.');
  expect(photoPosted).toBe(false);
  await page.getByRole('button',{name:'Remover print-invalido.jpg'}).click();
  await composer.clear();
  await input.setInputFiles({name:'Screenshot_com.android.chrome.jpg',mimeType:'image/jpeg',buffer:screenshot});
  await expect(page.getByRole('button',{name:'Remover Screenshot_com.android.chrome.jpg'})).toBeVisible();
  let pickerReopened=false;
  page.once('filechooser',()=>{pickerReopened=true;});
  await page.getByRole('button',{name:'Enviar mensagem'}).click();
  await expect.poll(()=>photoPosted).toBe(true);
  await expect(page.getByRole('button',{name:'Remover Screenshot_com.android.chrome.jpg'})).toHaveCount(0);
  expect(pickerReopened).toBe(false);
});

test('mostra os dados de Open Finance na visão geral e permite alternar para o extrato bancário',async({page})=>{
  const link='1769c588-c3cd-46c9-8a49-300a92019471';
  const account={id:'af920d62-f7fb-4697-af76-b0d1e6a7e4f8',itemId:link,name:'Conta corrente QA',
    institution:'Aurora QA',type:'BANK',currencyCode:'BRL',balance:12345,lastUpdatedAt:localDate()+'T12:00:00Z',error:null};
  await page.route('**/api/banking',route=>route.fulfill({json:{configured:true,links:[],accounts:[account]}}));
  await page.route('**/api/banking/statement?*',route=>route.fulfill({json:{account,nextOffset:null,
    transactions:[{id:'linha-qa',date:localDate(),description:'Movimentação bancária QA',amount:789,direction:'out',currencyCode:'BRL'}],
    totals:[{direction:'out',amount:789,currencyCode:'BRL'}]}}));
  await page.route('**/api/dashboard?*',async route=>{
    const original=await route.fetch();
    const payload=await original.json();
    await route.fulfill({response:original,json:{...payload,bankAccounts:[account],hasBank:true,
      spendingCategories:payload.spendingCategories.map((row:{id:string;value:number})=>row.id==='fixed'?{...row,value:789}:row),
      accounts:[...payload.accounts,{...account,name:'Aurora QA · Conta corrente QA',source:'Open Finance'}],
      latest:[{id:'linha-qa',date:localDate(),description:'Movimentação bancária QA',amount:789,statement_delta:-789,kind:'expense',source:'Open Finance',account_name:account.name}]}});
  });
  await page.route('**/api/dashboard/spending?*',route=>route.fulfill({json:[
    {id:'fixed-qa',date:localDate(),description:'Internet QA',kind:'expense',amount:789,source:'Open Finance'}
  ]}));
  let classified=false;
  await page.route('**/api/transactions?*',route=>{
    const manual=new URL(route.request().url()).searchParams.get('source')==='manual';
    return route.fulfill({json:manual?[]:[{id:'linha-qa',date:localDate(),description:'Movimentação bancária QA',amount:789,
      kind:'expense',source:'Open Finance',account_name:account.name,readOnly:true,canClassify:true,
      category_name:classified?'Internet QA':null,behavior:classified?'fixed':'variable'}]});
  });
  await page.route('**/api/banking/classification',route=>{
    expect(route.request().postDataJSON()).toMatchObject({id:'linha-qa',changes:{category_name:'Internet QA',description:'Plano de internet QA',behavior:'fixed',
      monthly:{pattern:'Movimentação bancária',match_amount:false}}});
    classified=true;
    return route.fulfill({json:{ok:true}});
  });
  await enter(page);
  await expect(page.getByText('Movimentação bancária QA')).toBeVisible();
  const categories=page.locator('.panel').filter({has:page.getByRole('heading',{name:'Gastos por categoria',exact:true})});
  await expect(categories.locator('.spending-groups > details > summary')).toHaveCount(4);
  await expect(categories.getByRole('heading',{name:'Categorias cadastradas'})).toHaveCount(0);
  await categories.getByText('Mercado',{exact:true}).click();
  await expect(categories.getByText('Mercado benefício',{exact:true})).toBeVisible();
  await categories.getByText('Despesas fixas',{exact:true}).click();
  await expect(categories.getByText('Internet QA',{exact:true})).toBeVisible();
  await page.getByRole('navigation',{name:'Menu principal'}).getByRole('button',{name:'Extrato',exact:true}).click();
  await page.getByRole('button',{name:'Classificar Movimentação bancária QA'}).click();
  const classification=page.getByRole('dialog',{name:'Classificar lançamento'});
  await classification.getByLabel('Assunto').fill('Internet QA');
  await classification.getByLabel('Descrição da compra').fill('Plano de internet QA');
  await classification.getByLabel('Tipo de gasto').selectOption('fixed');
  await classification.getByRole('checkbox',{name:'Aplicar às próximas cobranças mensais'}).check();
  await classification.getByLabel('Trecho da descrição').fill('Movimentação bancária');
  await classification.getByRole('button',{name:'Salvar classificação'}).click();
  await expect(page.getByText(/Internet QA · Fixo/)).toBeVisible();
  await page.getByRole('button',{name:'Extrato bancário',exact:true}).click();
  await expect(page.getByRole('button',{name:'Extrato bancário',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('region',{name:'Resumo bancário'}).getByText(/123,45/)).toBeVisible();
  await expect(page.getByRole('table',{name:'Movimentações do banco'}).getByText('Movimentação bancária QA')).toBeVisible();
  await page.getByRole('button',{name:'Extrato manual',exact:true}).click();
  await expect(page.getByRole('region',{name:'Totais do período'})).toBeVisible();
  await expect(page.getByRole('table',{name:'Movimentações do banco'})).toHaveCount(0);
});

test('importa extrato CSV, exibe todas as origens e mantém arquivo no histórico',async({page})=>{
  await enter(page,'/#imports');
  const file={name:'extrato-sintetico.csv',mimeType:'text/csv',buffer:Buffer.from('data;descricao;valor;id\n'+localDate()+';Despesa de extrato;-17,90;csv-qa-1\n')};
  const upload=async()=>{
    await page.getByRole('button',{name:'Importar documento',exact:true}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByRole('combobox',{name:'Conta'}).selectOption({label:'Conta de teste'});
    await dialog.locator('input[type=file]').setInputFiles(file);
    await dialog.getByRole('button',{name:'Analisar documentos'}).click();
    await expect(page.getByRole('heading',{name:file.name})).toBeVisible();
  };
  await upload();
  await expect(page.getByRole('dialog').getByText('Despesa de extrato',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Confirmar importação'}).click();
  await expect(page.getByRole('dialog').getByText('Importação confirmada.')).toBeVisible();
  await page.getByRole('dialog').getByRole('button',{name:'Fechar',exact:true}).last().click();
  await expect(page.getByText(/Arquivo confirmado/)).toBeVisible();
  await upload();
  await expect(page.getByRole('dialog').getByText(/Este arquivo já está no histórico/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button',{name:'Fechar',exact:true}).last().click();
  await page.getByRole('button',{name:'Extrato',exact:true}).click();
  await expect(page.getByRole('row').filter({hasText:'Despesa de extrato'})).toHaveCount(1);
  const summary=page.getByRole('region',{name:'Totais do período'});
  const gross=summary.locator('.stat-card').filter({has:page.getByRole('heading',{name:'Gasto bruto'})});
  await expect(gross.getByText('R$ 28,15')).toBeVisible();
  await page.getByRole('button',{name:'Mais filtros',exact:true}).click();
  const origin=page.getByRole('combobox',{name:'Todas as origens'});
  await origin.selectOption({label:'Manual'});
  await expect(page.getByRole('row').filter({hasText:'Despesa de extrato'})).toHaveCount(0);
  await origin.selectOption({label:'Importação'});
  await expect(page.getByRole('row').filter({hasText:'Despesa de extrato'})).toBeVisible();
  await expect(page.getByRole('row').filter({hasText:'Despesa de teste'})).toHaveCount(0);
  await expect(gross.getByText('R$ 17,90')).toBeVisible();
  await page.getByRole('combobox',{name:'Todas as contas'}).selectOption({label:'Conta de teste'});
  await page.getByText('Composição do saldo',{exact:true}).click();
  await expect(page.getByText('Saídas da conta',{exact:true})).toBeVisible();
  await expect(page.getByText('R$ 28,15',{exact:true})).toBeVisible();
});

test('cartões, vales, metas, orçamento, calendário, alertas, relatórios e backup',async({page})=>{
  await enter(page);
  const day=localDate();
  const first=(await api(page,'/accounts')).find((a:{name:string})=>a.name==='Conta de teste');
  const account=(name:string,type:string,initial=0)=>api(page,'/resources/accounts','POST',{name,type,start_date:day,initial});
  const credit=await account('Crédito QA','credit');
  const benefit=await account('Vale QA','food');
  const savings=await account('Poupança QA','bank',50000);
  await api(page,'/resources/cards','POST',{name:'Cartão QA',account_id:credit.id,limit_total:50000,limit_user:45000,closing:20,due:28});
  const purchase=await api(page,'/transactions','POST',{kind:'credit',date:day,description:'Compra em duas parcelas QA',amount:5000,installment_count:2,account_id:credit.id});
  expect(await api(page,'/transactions/'+purchase.id+'/installments')).toHaveLength(2);
  await api(page,'/transactions','POST',{kind:'benefit',date:day,description:'Recarga QA',amount:12200,account_id:benefit.id});
  const goal=await api(page,'/resources/goals','POST',{name:'Meta QA',target:20000,account_id:savings.id});
  await api(page,'/goals/'+goal.id+'/contributions','POST',{account_id:savings.id,date:day,delta:5000});
  await api(page,'/resources/budgets','POST',{name:'Limite QA',amount:50000,period:'monthly'});
  const plan=await api(page,'/resources/plans','POST',{description:'Despesa de calendário QA',kind:'expense',date:day,amount:1077,account_id:first.id,frequency:'once'});
  const nextMonth=new Date(day+'T00:00:00Z');
  nextMonth.setUTCMonth(nextMonth.getUTCMonth()+1,8);
  await api(page,'/resources/plans','POST',{description:'Vencimento do próximo mês QA',kind:'expense',
    date:nextMonth.toISOString().slice(0,10),amount:9000,account_id:first.id,frequency:'once'});
  await api(page,'/resources/alert_rules','POST',{kind:'cash',threshold:999999,frequency:24,enabled:true});
  const snapshot=await api(page,'/accounts/'+savings.id+'/reconcile','POST',{date:day,reported:50000});
  expect(snapshot.difference).toBe(0);
  const category=await api(page,'/resources/categories','POST',{name:'Categoria QA',color:'#116644'});
  await api(page,'/resources/rules','POST',{field:'description',pattern:'calendário QA',category_id:category.id});
  const memory=await api(page,'/resources/memories','POST',{kind:'preference',key:'separacao',value:'Registro sintético de teste'});

  await page.reload();
  const nav=page.getByRole('navigation',{name:'Menu principal'});
  const go=(name:string)=>nav.getByRole('button',{name,exact:true}).click();
  await go('Visão geral');
  const planned=page.locator('.stat-card').filter({has:page.getByRole('heading',{name:'Despesas previstas',exact:true})});
  await expect(planned.locator('strong')).toContainText('10,77');
  await page.locator('select[name="period"]').selectOption('selected-month');
  await page.getByLabel('Mês e ano').fill(nextMonth.toISOString().slice(0,7));
  await expect(planned.locator('strong')).toContainText('90,00');
  await go('Cartões');
  await expect(page.getByRole('heading',{name:'Cartão QA'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Faturas'})).toBeVisible();
  await go('Benefícios');
  const benefitPanel=page.locator('.panel').filter({has:page.getByRole('heading',{name:'Vale QA',exact:true})});
  await expect(benefitPanel.getByText('Consumo no ciclo',{exact:true})).toBeVisible();
  await go('Metas');
  await expect(page.getByRole('heading',{name:'Meta QA'})).toBeVisible();
  await expect(page.getByText('25%',{exact:true})).toBeVisible();
  await go('Planejamento');
  await expect(page.getByText('Limite QA',{exact:true})).toBeVisible();
  await expect(page.getByText('Saldo após a compra',{exact:true})).toBeVisible();
  await go('Calendário');
  await page.getByRole('button',{name:'Realizar',exact:true}).click();
  await page.getByRole('button',{name:'Confirmar realização'}).click();
  await expect(page.getByText('Compromisso registrado no extrato.')).toBeVisible();
  expect((await api(page,'/calendar')).planned.some((item:{id:string})=>item.id===plan.id)).toBe(false);
  await page.getByRole('button',{name:'Novo compromisso'}).click();
  const temporary=page.getByRole('dialog',{name:'Cadastrar compromisso'});
  await temporary.getByLabel('Descrição').fill('Despesa temporária QA');
  await temporary.getByLabel('Valor previsto').fill('12,00');
  await temporary.getByLabel('Conta',{exact:true}).selectOption(first.id);
  await temporary.getByLabel('Frequência').selectOption('monthly');
  await temporary.getByLabel('Número de ocorrências').fill('1');
  await temporary.getByRole('button',{name:'Salvar',exact:true}).click();
  await page.getByRole('button',{name:'Realizar',exact:true}).click();
  await page.getByRole('button',{name:'Confirmar realização'}).click();
  const closed=page.getByText('Encerrados (1)',{exact:true});
  await expect(closed).toBeVisible();
  const history=closed.locator('..');
  await expect(history.getByText('Despesa temporária QA')).toBeHidden();
  await closed.click();
  await expect(history.getByText('Despesa temporária QA')).toBeVisible();
  await go('Categorias');
  await expect(page.getByText('Categoria QA',{exact:true}).first()).toBeVisible();
  await go('Alertas');
  await expect(page.getByText(/Saldo livre baixo/)).toBeVisible();
  await go('Relatórios');
  for(const format of ['CSV','PDF','JSON']){
    const started=page.waitForEvent('download');
    await page.getByRole('link',{name:format,exact:true}).click();
    const file=await started;
    expect(file.suggestedFilename()).toMatch(new RegExp('\.'+format.toLowerCase()+'$'));
  }
  await go('Configurações');
  await page.getByRole('button',{name:'Memória',exact:true}).click();
  await expect(page.getByText('Registro sintético de teste',{exact:true})).toBeVisible();
  await api(page,'/memories/'+memory.id,'DELETE');
  await page.getByRole('button',{name:'Backups',exact:true}).click();
  await page.getByRole('button',{name:'Criar backup agora',exact:true}).click();
  await expect(page.getByText(/Backup criado/)).toBeVisible();
  expect((await api(page,'/backup')).length).toBeGreaterThan(0);
  await page.getByRole('button',{name:'Histórico',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Histórico de alterações'})).toBeVisible();
});

test('deixa ações concluídas no histórico e mantém no chat só o que aguarda confirmação',async({page})=>{
  const chat='09654d97-8eab-4be6-8dba-f6d1697b49ec';
  let state='pending';
  await page.route('**/api/agent/chat',route=>route.fulfill({json:{id:chat,
    messages:[{id:1,role:'assistant',content:'Revisão disponível para consulta.'}],
    actions:[
      {id:'extrato',name:'confirm_import',state:'executed',args:{},result:{summary:{imported:0,linked:0,skipped:3}}},
      {id:'conta',name:'create_account',state,args:{name:'Conta de revisão QA'},result:null}
    ]
  }}));
  await page.route('**/api/agent/actions/conta',async route=>{
    state='executed';
    await route.fulfill({json:{state,result:{}}});
  });
  await enter(page,'/#agent?conversation='+chat);
  const messages=page.locator('.chat-history');
  await expect(messages.getByText('Criar conta',{exact:true})).toBeVisible();
  await expect(messages.getByText('Revisão de extrato',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Histórico de ações',exact:true}).click();
  const history=page.getByRole('dialog',{name:'Histórico de ações'});
  await expect(history.getByText('Revisão de extrato',{exact:true})).toBeVisible();
  await expect(history.getByText(/3 ignoradas/)).toBeVisible();
  await history.getByRole('button',{name:'Fechar'}).click();
  await messages.getByRole('button',{name:'Confirmar',exact:true}).click();
  await expect(messages.getByText('Criar conta',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Histórico de ações',exact:true}).click();
  await expect(history.getByText('Criar conta',{exact:true})).toBeVisible();
});

test('confirma correções e agenda um lembrete no chat único do Zod',async({page})=>{
  await enter(page);
  const {user}=await api(page,'/auth/status');
  const {id:chat}=await api(page,'/agent/chat','POST',{});
  const bank=(await api(page,'/accounts')).find((account:{name:string})=>account.name==='Conta de teste');
  const date=localDate();
  const create=(description:string,amount:number)=>api(page,'/transactions','POST',{date,description,amount,account_id:bank.id,kind:'expense'});
  const first=await create('Compra fictícia A',1234);
  const second=await create('Compra fictícia B',5678);
  await api(page,'/test-fixture/transaction-edits','POST',{user:user.id,chat,proposal:{edits:[
    {id:first.id,changes:{amount:1250}},{id:second.id,changes:{description:'Compra fictícia revisada B'}}
  ]}});
  await page.goto('/#agent?conversation='+chat);
  const history=page.locator('.chat-history');
  await expect(history.getByText('Revisão de lançamentos',{exact:true})).toBeVisible();
  await expect(history.getByText(/12,34 → R.*12,50/)).toBeVisible();
  await expect(history.getByText('Compra fictícia B → Compra fictícia revisada B')).toBeVisible();
  await history.getByRole('button',{name:'Confirmar',exact:true}).click();
  await expect(history.getByText('Ajustei 2 lançamentos no seu extrato.')).toBeVisible();
  await expect(history.getByText('Revisão de lançamentos',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Histórico de ações',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Histórico de ações'});
  await dialog.getByText('Ver 2 correções',{exact:true}).click();
  await expect(dialog.getByText(/12,34 → R.*12,50/)).toBeVisible();
  await dialog.getByRole('button',{name:'Fechar'}).click();
  expect(await api(page,'/agent/chat','POST',{})).toEqual({id:chat});
  const due=Date.now()+120_000;
  const title='Pagar internet QA';
  await api(page,'/test-fixture/reminder','POST',{user:user.id,chat,proposal:{title,due_at:new Date(due).toISOString()}});
  await page.reload();
  const proposal=page.locator('.chat-history .agent-action').filter({hasText:title});
  await expect(proposal.getByText('Salvar tarefa ou lembrete')).toBeVisible();
  expect(await api(page,'/reminders')).toEqual([]);
  await proposal.getByRole('button',{name:'Confirmar',exact:true}).click();
  await expect(page.locator('.chat-history').getByText(/Agendei “Pagar internet QA”/)).toBeVisible();
  await page.getByRole('button',{name:'Alertas',exact:true}).first().click();
  const tasks=page.locator('.panel').filter({has:page.getByRole('heading',{name:'Tarefas e lembretes'})});
  await expect(tasks.getByText(title)).toBeVisible();
  await expect(tasks.getByText('Na hora')).toHaveCount(0);
  await page.clock.setFixedTime(due+1000);
  await page.reload();
  await expect(page.getByText('Zod lembra: '+title)).toBeVisible();
  await expect(tasks.getByText('Na hora')).toBeVisible();
  await tasks.getByRole('button',{name:'Concluir',exact:true}).click();
  await expect(tasks.getByText('Concluída')).toBeVisible();
});

test('extrato e relatório usam o mesmo total e mostram os dois lados da transferência',async({page})=>{
  await enter(page);
  const date=localDate();
  const bank=await api(page,'/resources/accounts','POST',{name:'Origem QA',type:'bank',start_date:date,initial:10000});
  const target=await api(page,'/resources/accounts','POST',{name:'Destino QA',type:'bank',start_date:date,initial:5000});
  const tx=(kind:string,description:string,amount:number,target_id?:string)=>
    api(page,'/transactions','POST',{kind,description,date,amount,account_id:bank.id,target_id});
  await tx('income','Receita de transferência QA',8000);
  await tx('expense','Despesa de referência QA',3000);
  await tx('transfer','Transferência entre contas QA',4500,target.id);
  await page.reload();
  const nav=page.getByRole('navigation',{name:'Menu principal'});
  await nav.getByRole('button',{name:'Extrato',exact:true}).click();
  await expect(page.getByRole('combobox',{name:'Todos os tipos'})).toHaveCount(0);
  const row=page.getByRole('row').filter({hasText:'Transferência entre contas QA'});
  await expect(row.getByText('Origem QA → Destino QA')).toBeVisible();
  await expect(page.getByRole('table',{name:'Conta',exact:true}).getByRole('row',{name:/Origem QA/})).toContainText(/105,00/);
  const summary=page.getByRole('region',{name:'Totais do período'});
  const original=await summary.innerText();
  await nav.getByRole('button',{name:'Relatórios',exact:true}).click();
  await expect(summary).toHaveText(original.replace(/\s+/g,' ').trim(),{useInnerText:true});
  const json=await api(page,'/export?format=json');
  expect(json.overview.transfers).toEqual({count:1,volume:4500,invalid:0});
  await page.getByText('Totais por meio de pagamento',{exact:true}).click();
  await expect(page.getByRole('table',{name:'Fonte',exact:true}).getByRole('row',{name:/Cartões de crédito/})).toBeVisible();
  await page.getByRole('combobox',{name:'Todas as contas'}).selectOption({label:'Destino QA'});
  await expect(summary.getByText('R$ 95,00')).toBeVisible();
  await expect(page.getByText(/Recebidas R\$\s*45,00/)).toBeVisible();
});

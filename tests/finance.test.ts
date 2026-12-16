import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import PDFDocument from 'pdfkit';
import {openDb,today,id,type Db} from '../server/db';
import {finance} from '../server/finance';
import {cycleBounds,range,scheduleDate} from '../server/calendar';
import {imports} from '../server/imports';
import {createBackup,restoreBackup} from '../server/backup';
import {registerBankLink} from '../server/bank-cache';
import {combinedFinance} from '../server/combined-finance';

describe('motor financeiro',()=>{
  let db:Db;let user:string;let f:ReturnType<typeof finance>;
  const day=today();
  const start='2025-01-01';
  beforeEach(()=>{
    db=openDb(':memory:');user=id();db.run('INSERT INTO users VALUES(?,?,?,?)',user,'sintetico','Pessoa Teste','unused');f=finance(db,user);
  });
  afterEach(()=>db.sqlite.close());
  function account(name:string,type='bank',initial=0,cycle=1){return f.save('accounts',{name,type,initial,cycle,start_date:start});}
  const tx=(account_id:string,kind:string,amount:number,extra:Record<string,unknown>={})=>f.register({account_id,kind,amount,date:day,description:kind,...extra});
  it('consolida compras, vales e extrato bancário sem contar fatura e transferência como gasto',()=>{
    const wallet=account('Dinheiro','cash',10000),benefit=account('Vale','food',15000);
    tx(wallet.id,'expense',1250);
    tx(benefit.id,'expense',2000);
    const itemId=id(),bank=id(),card=id(),savings=id();
    registerBankLink(db,user,{itemId,label:'Banco fictício'});
    db.run('UPDATE bank_links SET collected_at=? WHERE user_id=?',day+'T00:00:00Z',user);
    for(const [id,name,type,balance] of [[bank,'Corrente','BANK',48000],[card,'Cartão','CREDIT',4000],[savings,'Poupança','BANK',9000]] as const)
      db.run('INSERT INTO bank_accounts VALUES(?,?,?,?,?,?,?)',user,itemId,id,name,type,'BRL',balance);
    const movement=(account:string,text:string,amount:number,direction:string,operation:string,reference:string|null=null,status='POSTED')=>
      db.run(`INSERT INTO bank_transactions(user_id,account_id,id,date,description,amount,direction,status,currency_code,operation_type,reference)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`,user,account,id(),day,text,amount,direction,status,'BRL',operation,reference);
    movement(bank,'Salário',50000,'in','FOLHA_PAGAMENTO');
    movement(bank,'Compra débito',1600,'out','CARTAO');
    movement(card,'Compra crédito',4000,'out','OUTROS',null,'PENDING');
    movement(card,'Estorno',500,'in','ESTORNO');
    movement(bank,'Pagamento de fatura',12000,'out','BOLETO');
    movement(card,'Pagamento recebido',12000,'in','PAGAMENTO_FATURA');
    movement(bank,'Pix enviado',10000,'out','PIX','mesma-referencia');
    movement(savings,'Pix recebido',10000,'in','PIX','mesma-referencia');
    db.run("UPDATE bank_transactions SET category='Groceries' WHERE user_id=? AND description IN ('Compra débito','Compra crédito','Estorno')",user);
    const view=combinedFinance(db,user,range());
    expect(view.statements()).toMatchObject({totals:{received:50000,grossSpent:8850,refunds:500,spent:8350},
      transfers:{count:1,volume:10000}});
    expect(view.dashboard()).toMatchObject({available:65750,netWorth:61750,expenses:8350,income:50000,debt:4000,
      groceries:5100,foodMoney:1600,foodCredit:3500,
      category:expect.arrayContaining([expect.objectContaining({name:'Supermercado',value:5100})])});
    expect(view.rows.filter(row=>row.source==='Open Finance')).toHaveLength(8);
    expect(combinedFinance(db,user,{...range(),account_id:savings}).statements()).toMatchObject({totals:{received:0,transferIn:10000},transfers:{count:1,volume:10000}});
  });
  it('registra saldos iniciais, receitas, despesas e transferências com partidas balanceadas',()=>{
    const a=account('Banco',undefined,10000);const b=account('Carteira','cash',1000);
    tx(a.id,'income',8000);tx(a.id,'expense',3000);tx(a.id,'transfer',5000,{target_id:b.id});
    expect(f.balance(a.id)).toBe(10000);expect(f.balance(b.id)).toBe(6000);
    const s=f.summary(range());
    expect(s).toMatchObject({income:8000,expenses:3000,netWorth:16000,available:16000});
    expect(f.statementTotals({...range(),account_id:a.id})).toMatchObject({spent:3000,balance:10000});
    expect(f.statementTotals({...range(),account_id:a.id,kind:'income'})).toMatchObject({spent:0,balance:10000,accountFlow:{opening:10000,inflow:8000,outflow:8000,net:0}});
    expect(f.transactions({...range(),account_id:b.id})[0]).toMatchObject({kind:'transfer',statement_delta:5000,statement_account_name:'Carteira'});
    expect(db.all('SELECT tx_id FROM entries GROUP BY tx_id HAVING SUM(delta)<>0')).toHaveLength(0);
  });
  it('apresenta o saldo de partida de uma conta aberta durante o período',()=>{
    const a=f.save('accounts',{name:'Abertura QA',type:'bank',initial:1234,start_date:day});
    tx(a.id,'expense',210);
    f.reconcile(a.id,1024,day);
    expect(f.statementTotals({from:start,to:day,account_id:a.id})).toMatchObject({balance:1024,accountFlow:{opening:1234,openingDate:day,inflow:0,outflow:210,net:-210,reconciliation:{reported:1024,difference:0}}});
  });
  it('reparte centavos e trata pagamento parcial da fatura como baixa da dívida',()=>{
    const a=account('Banco',undefined,100000);const b=account('Crédito','credit');
    f.save('cards',{name:'Cartão',account_id:b.id,limit_total:300000,limit_user:250000,closing:20,due:28});
    const purchase=tx(b.id,'credit',10001,{installment_count:3});
    expect(db.all('SELECT amount FROM installments WHERE tx_id=? ORDER BY number',purchase.id).map(row=>row.amount)).toEqual([3334,3334,3333]);
    const invoice=f.invoices(b.id)[0].invoice;
    tx(a.id,'invoice_payment',1000,{target_id:b.id,invoice});
    expect(f.invoices(b.id)[0]).toMatchObject({total:3334,paid:1000,open:2334});
    expect(f.summary(range())).toMatchObject({expenses:10001,cashExpense:1000,debt:9001,netWorth:89999,available:99000});
    expect(f.statementTotals(range()).spent).toBe(10001);
    expect(()=>tx(a.id,'invoice_payment',5000,{target_id:b.id,invoice})).toThrow();
  });
  it('preserva parcelas, origem e classificação em correções parciais',()=>{
    const a=account('Crédito','credit');
    f.save('cards',{name:'Cartão',account_id:a.id,limit_total:80000,limit_user:60000,closing:20,due:28});
    const purchase=tx(a.id,'credit',3000,{installment_count:3,origin:'import',external_id:'fit-1',merchant:'Loja',essential:true,behavior:'exceptional'});
    const revised=f.correct(purchase.id,{amount:3600});
    expect(revised).toMatchObject({amount:3600,origin:'import',external_id:'fit-1',merchant:'Loja',essential:1,behavior:'exceptional'});
    expect(db.all('SELECT amount FROM installments WHERE tx_id=? ORDER BY number',revised.id).map(row=>row.amount)).toEqual([1200,1200,1200]);
  });
  it('separa ciclo móvel, mês de calendário, vale e dinheiro livre',()=>{
    const a=account('Vale','food',10000,20);
    tx(a.id,'benefit',10000,{date:'2026-01-20'});tx(a.id,'expense',2000,{date:'2026-01-23'});tx(a.id,'expense',3000,{date:'2026-02-03'});
    expect(cycleBounds('2026-02-04',20)).toEqual({from:'2026-01-20',to:'2026-02-19'});
    expect(f.benefitCycles('2026-02-04')[0]).toMatchObject({balance:15000,consumption:5000,calendarConsumption:3000});
    const s=f.summary({from:'2026-02-01',to:'2026-02-04'});
    expect(s).toMatchObject({available:0,netWorth:0,benefit:15000,foodBenefit:3000,expenses:3000});
  });
  it('calcula alimentação por meio de pagamento e separa o ciclo do vale do mês',()=>{
    const bank=account('Banco');const card=account('Crédito','credit');const benefit=account('Vale','food',9000,20);
    const category=f.save('categories',{name:'Alimentação',color:'#000000'});
    f.save('cards',{name:'Cartão',account_id:card.id,limit_total:10000,limit_user:10000,closing:20,due:28});
    tx(benefit.id,'expense',1300,{date:'2026-01-25',category_id:category.id});
    tx(benefit.id,'expense',2700,{date:'2026-02-01',category_id:category.id});
    tx(bank.id,'expense',3300,{date:'2026-02-01',category_id:category.id});
    tx(card.id,'credit',1900,{date:'2026-02-02',category_id:category.id});
    const filters={from:'2026-02-01',to:'2026-02-04'};
    expect(f.foodSpending(filters)).toMatchObject({period:{from:'2026-02-01',to:'2026-02-04'},spending:{cash:3300,credit:1900,benefits:2700,total:7900},currentBenefitCycles:[{from:'2026-01-20',spent:4000}]});
    expect(f.summary(filters).monthly[0]).toMatchObject({expenses:7900,cashExpense:3300});
  });
  it('mantém a reserva vinculada sem duplicar patrimônio e permite retirada e desfazer',()=>{
    const a=account('Conta',undefined,20000);
    const g=f.save('goals',{name:'Viagem',target:40000,account_id:a.id,monthly:5000});
    const deposit=f.contribute(g.id,a.id,10000);
    expect(f.summary(range())).toMatchObject({available:10000,reserved:10000,netWorth:20000,expenses:0});
    expect(f.goals()[0]).toMatchObject({saved:10000,percent:25});
    const withdrawal=f.contribute(g.id,a.id,-1000);
    expect(()=>f.undo(deposit.operation)).toThrow();
    f.undo(withdrawal.operation);f.undo(deposit.operation);
    expect(f.goals()[0].saved).toBe(0);
  });
  it('mantém diferenças de conciliação fora do extrato e desfaz correções e reversões',()=>{
    const a=account('Banco',undefined,10000);const payment=tx(a.id,'expense',1500);
    expect(f.reconcile(a.id,8200,day)).toMatchObject({calculated:8500,difference:-300});
    const corrected=f.correct(payment.id,{amount:1800});
    expect(f.accounts()[0].difference).toBe(0);
    f.undo(corrected.operation);expect(f.balance(a.id)).toBe(8500);
    const reversed=f.reverse(payment.id);expect(f.balance(a.id)).toBe(10000);
    f.undo(reversed.operation);expect(f.balance(a.id)).toBe(8500);
  });
  it('realiza uma recorrência apenas uma vez, compara orçamento e preserva o dia mensal',()=>{
    const a=account('Conta',undefined,80000);
    const plan=f.save('plans',{description:'Internet',kind:'expense',amount:14000,date:day,frequency:'monthly',account_id:a.id});
    f.save('budgets',{name:'Geral',amount:10000,period:'monthly',account_id:a.id});
    expect(f.upcoming(day,day)).toHaveLength(1);expect(f.balance(a.id)).toBe(80000);
    f.realize(plan.id,day);
    expect(()=>f.realize(plan.id,day)).toThrow();
    expect(f.budgets()[0]).toMatchObject({spent:14000,remaining:-4000});
    expect(scheduleDate({date:'2026-01-31',frequency:'monthly',interval_days:1},1)).toBe('2026-02-28');
    expect(scheduleDate({date:'2026-01-31',frequency:'monthly',interval_days:1},2)).toBe('2026-03-31');
  });
  it('prepara CSV, vincula ids repetidos e preserva compras iguais sem id',async()=>{
    const a=account('Conta');
    const source=imports(db,user);
    const first=Buffer.from('data;descricao;valor;id\n'+day+';Mercado;-10,00;x1\n'+day+';Padaria;-4,00;\n'+day+';Padaria;-4,00;');
    const batch=await source.prepare('extrato.csv',first,a.id);
    expect(batch.rows).toHaveLength(3);
    const confirm=(document:typeof batch,accept=true)=>source.confirm(document.id,document.rows.map(row=>({id:row.id,accept})),false);
    confirm(batch);expect(f.transactions(range())).toHaveLength(3);
    expect(await source.prepare('outro.csv',first,a.id)).toMatchObject({id:batch.id,repeated:true,status:'confirmed'});
    const second=await source.prepare('extra.csv',Buffer.from('data;descricao;valor;id\n'+day+';Mercado;-10,00;x1\n'+day+';Padaria;-4,00;'),a.id);
    expect(second.rows.map(row=>row.confidence)).toEqual(['exact','possible']);
    expect(second.rows[1].matches).toHaveLength(2);
    confirm(second,false);confirm(second);expect(f.transactions(range())).toHaveLength(3);
    expect(db.all('SELECT * FROM sources')).toHaveLength(4);
  });
  it('trata sobreposição de capturas com texto e horário como duplicidade revisável',async()=>{
    const a=account('Conta');
    tx(a.id,'expense',3500,{description:'Mercado Teste',time:'10:10'});
    const source=imports(db,user);
    const batch=await source.prepare('sobreposicao.csv',Buffer.from('data;descricao;valor;hora\n'+day+';Mercado Teste;-35,00;10:10\n'+day+';Mercado Teste;-35,00;16:20'),a.id);
    expect(batch.rows.map(row=>row.confidence)).toEqual(['high','possible']);
    source.confirm(batch.id,batch.rows.map((row,i)=>({id:row.id,accept:i===1})),false);
    expect(f.transactions(range())).toHaveLength(2);
  });
  it('compara um Pix a uma transferência existente e exige efeito na confirmação',async()=>{
    const a=account('Banco',undefined,10000),b=account('Carteira','cash');
    const transfer=tx(a.id,'transfer',2500,{description:'Transferência para conta própria',target_id:b.id});
    const source=imports(db,user);
    const batch=await source.prepare('pix.csv',Buffer.from('data;descricao;valor\n'+day+';PIX ENVIADO;-25,00'),a.id);
    const row=batch.rows[0];
    expect(batch.summary.compatible).toBe(1);
    expect(row.matches[0]).toMatchObject({id:transfer.id,kind:'transfer'});
    expect(()=>source.confirm(batch.id,[{id:row.id,accept:false}],false)).toThrow('Nenhuma linha selecionada');
    expect(source.review(batch.id).status).toBe('review');
    expect(source.confirm(batch.id,[{id:row.id,accept:false,existing_tx_id:transfer.id}],false).summary).toMatchObject({imported:0,linked:1,skipped:0});
    expect(f.transactions(range())).toHaveLength(1);
  });
  it('extrai texto tabular de PDF localmente sem consultar IA',async()=>{
    const a=account('Conta');
    const pdf=new PDFDocument();
    const buffers:Buffer[]=[];
    const finished=new Promise<Buffer>((resolve,reject)=>{pdf.on('data',chunk=>buffers.push(chunk));pdf.on('error',reject);pdf.on('end',()=>resolve(Buffer.concat(buffers)));});
    pdf.font('Courier').text('data;descricao;valor').text(day+';Transacao PDF;-5,00');
    pdf.end();
    const document=await imports(db,user).prepare('extrato.pdf',await finished,a.id);
    expect(document.rows[0].data).toMatchObject({amount:500,kind:'expense',description:'Transacao PDF'});
  });
  it('lê OFX local e conserva saldo e identificador externos',async()=>{
    const a=account('Conta');
    const raw='<OFX><STMTTRN><TRNAMT>-18.50<DTPOSTED>'+day.replaceAll('-','')+'<FITID>id1<NAME>Loja</STMTTRN><LEDGERBAL><BALAMT>25.30</LEDGERBAL></OFX>';
    const document=await imports(db,user).prepare('extrato.ofx',Buffer.from(raw),a.id);
    expect(document.metadata.reported).toBe(2530);
    expect(document.rows[0].data).toMatchObject({kind:'expense',amount:1850,external_id:'id1'});
  });
  it('impede acesso cruzado por identificador de conta',()=>{
    const a=account('Conta');
    const other=id();db.run('INSERT INTO users VALUES(?,?,?,?)',other,'outro','Outro','unused');
    expect(()=>finance(db,other).balance(a.id)).toThrow('Registro não encontrado.');
  });
  it('persiste após reabrir e restaura backup criptografado com verificação real',async()=>{
    const folder=mkdtempSync(join(tmpdir(),'meu-financeiro-test-'));
    const previous=process.env.DATA_DIR;process.env.DATA_DIR=folder;
    let file:Db|undefined;let restored:Db|undefined;
    try{
      const original=join(folder,'original.sqlite');
      file=openDb(original);
      file.run('INSERT INTO users VALUES(?,?,?,?)',user,'sintetico','Pessoa Teste','unused');
      const account=finance(file,user).save('accounts',{name:'Persistente',type:'cash',initial:7654,start_date:day});
      file.sqlite.close();file=openDb(original);
      expect(finance(file,user).balance(account.id)).toBe(7654);
      const result=await createBackup(file);
      const target=join(folder,'restaurado.sqlite');
      await restoreBackup(join(folder,'backups',result.file),target);
      restored=openDb(target);
      expect(finance(restored,user).balance(account.id)).toBe(7654);
      await expect(restoreBackup(join(folder,'backups',result.file),target)).rejects.toThrow('novo caminho');
    }finally{
      restored?.sqlite.close();file?.sqlite.close();
      if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;
      rmSync(folder,{recursive:true,force:true});
    }
  });
});

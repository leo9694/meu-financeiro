import {id,type Db} from '../server/db';
import {finance} from '../server/finance';

export function seedAgentFixture(db:Db){
  const user=id();
  db.run('INSERT INTO users VALUES(?,?,?,?)',user,'agente-sintetico','Pessoa de teste','unused');
  const f=finance(db,user);
  const account=(name:string,type:string,initial=0)=>f.save('accounts',{name,type,initial,start_date:'2025-01-01'});
  const bank=account('Conta Aurora','bank',200_000);
  const reserve=account('Reserva Aurora','reserve');
  const benefit=account('Vale Aurora','food');
  const card=account('Cartão Aurora','credit',-10_000);
  f.save('cards',{name:card.name,account_id:card.id,limit_total:200_000,limit_user:180_000,closing:20,due:5});
  const food=f.save('categories',{name:'Alimentação',color:'#0e8a63'});
  const home=f.save('categories',{name:'Casa',color:'#6378c2'});
  const april={from:'2025-04-01',to:'2025-04-30'};
  const may={from:'2025-05-01',to:'2025-05-31'};
  const prior={date:'2025-04-12',kind:'expense',account_id:bank.id,category_id:food.id};
  const recent={...prior,date:'2025-05-12'};
  f.register({...prior,description:'Compra no Café Ipê',merchant:'Café Ipê',amount:20_000});
  f.register({...prior,description:'Fatura de água',amount:10_000,category_id:home.id});
  f.register({...prior,description:'Almoço com vale',amount:3_000,account_id:benefit.id});
  const cafe=f.register({...recent,description:'Compra no Café Ipê',merchant:'Café Ipê',amount:25_000,origin:'import',external_id:'sintetico-ipe-01'});
  const homeExpense=f.register({...recent,description:'Fatura de água',amount:12_000,category_id:home.id});
  const purchase=f.register({...recent,description:'Compra no Café Ipê pelo cartão',merchant:'Café Ipê',amount:8_000,kind:'credit',account_id:card.id});
  f.register({...recent,description:'Estorno parcial no Café Ipê',merchant:'Café Ipê',amount:3_000,kind:'refund',account_id:card.id,related_id:purchase.id});
  f.register({...recent,description:'Almoço com vale',amount:6_000,account_id:benefit.id});
  f.register({...recent,description:'Recarga de vale',amount:30_000,kind:'benefit',account_id:benefit.id});
  f.register({...recent,description:'Reserva mensal',amount:30_000,kind:'transfer',target_id:reserve.id});
  f.register({...recent,description:'Pagamento de fatura antiga',amount:10_000,kind:'invoice_payment',target_id:card.id});
  f.register({...recent,description:'Salário fictício',amount:300_000,kind:'income'});
  const document=id(),candidate=id();
  db.run("INSERT INTO documents(id,user_id,hash,name,mime,account_id,status) VALUES(?,?,?,?,?,?,?)",
    document,user,'sintetico-hash','extrato-sintetico.csv','text/csv',bank.id,'confirmed');
  db.run("INSERT INTO candidates(id,document_id,position,data,confidence,matches,status,tx_id) VALUES(?,?,?,?,?,?,?,?)",
    candidate,document,0,JSON.stringify({date:cafe.date,description:cafe.description,amount:cafe.amount,direction:'out'}),'exact','[]','imported',cafe.id);
  db.run('INSERT INTO sources VALUES(?,?,?)',document,candidate,cafe.id);
  const conversation=(title:string)=>{
    const chat=id();
    db.run('INSERT INTO conversations(id,user_id,title) VALUES(?,?,?)',chat,user,title);
    return chat;
  };
  return {user,f,bank,card,food,home,april,may,cafe,homeExpense,document,candidate,conversation};
}

import {z} from 'zod';
import {short} from './contracts';
import {id,Problem,type Db} from './db';

export const reminderInput=z.object({title:short,details:z.string().trim().max(500).default(''),
  due_at:z.iso.datetime({offset:true}).nullish().describe('Data e hora com fuso. Para tarefa sem agendamento, omita.')});
export const reminderChanges=reminderInput.extend({details:reminderInput.shape.details.removeDefault()}).partial().strict();

export function reminders(db:Db,user:string){
  function getReminder(key:string){
    const row=db.get('SELECT * FROM reminders WHERE id=? AND user_id=? AND cancelled_at IS NULL',key,user);
    if(!row)throw new Problem('Lembrete indisponível.',404);
    return row;
  }
  function update(key:string,changes:z.infer<typeof reminderChanges>,cancel=false){
    return db.atomic(()=>{
      const before=getReminder(key),operation=id();
      const due_at=changes.due_at===undefined?before.due_at:changes.due_at===null?null:Date.parse(changes.due_at);
      if(due_at!==null&&due_at!==before.due_at&&due_at<=Date.now())throw new Problem('Escolha uma data e hora futuras.');
      if(changes.due_at&&before.completed_at!==null)throw new Problem('Este lembrete já foi concluído.');
      db.run('UPDATE reminders SET title=?,details=?,due_at=?,cancelled_at=? WHERE id=? AND user_id=?',
        changes.title??before.title,changes.details??before.details,due_at,cancel?Date.now():null,key,user);
      const saved=db.get('SELECT * FROM reminders WHERE id=? AND user_id=?',key,user)!;
      db.run('INSERT INTO audit(id,user_id,action,entity,entity_id,before_data,after_data) VALUES(?,?,?,?,?,?,?)',
        operation,user,'update','reminders',key,JSON.stringify(before),JSON.stringify(saved));
      return {...saved,operation};
    });
  }
  function list(){
    return db.all('SELECT * FROM reminders WHERE user_id=? AND cancelled_at IS NULL ORDER BY completed_at IS NOT NULL,due_at IS NULL,due_at,rowid DESC',user);
  }
  function create(input:z.infer<typeof reminderInput>){
    const due=input.due_at?Date.parse(input.due_at):null;
    if(due!==null&&due<=Date.now())throw new Problem('O horário desse lembrete passou. Escolha uma data e hora futuras.');
    return db.atomic(()=>{
      const key=id(),operation=id();
      db.run('INSERT INTO reminders(id,user_id,title,details,due_at) VALUES(?,?,?,?,?)',key,user,input.title,input.details,due);
      const saved=db.get('SELECT * FROM reminders WHERE id=? AND user_id=?',key,user)!;
      db.run('INSERT INTO audit(id,user_id,action,entity,entity_id,after_data) VALUES(?,?,?,?,?,?)',
        operation,user,'create','reminders',key,JSON.stringify(saved));
      return {...saved,operation};
    });
  }
  function complete(key:string){
    return db.atomic(()=>{
      const before=getReminder(key);
      if(before.completed_at!==null)return {ok:true};
      const completed=Date.now(),operation=id();
      db.run('UPDATE reminders SET completed_at=? WHERE id=? AND user_id=?',completed,key,user);
      db.run('INSERT INTO audit(id,user_id,action,entity,entity_id,before_data,after_data) VALUES(?,?,?,?,?,?,?)',
        operation,user,'update','reminders',key,JSON.stringify(before),JSON.stringify({...before,completed_at:completed}));
      return {ok:true,operation};
    });
  }
  return {list,getReminder,create,complete,update,cancel:(key:string)=>update(key,{},true)};
}

export async function sendDueReminders(db:Db,send:(subscription:string,reminder:string)=>Promise<void>,now=Date.now()){
  const pending=db.all<{id:string;subscription:string;data:string}>(`SELECT r.id,s.id subscription,s.data
    FROM reminders r JOIN push_subscriptions s ON s.user_id=r.user_id
    LEFT JOIN reminder_deliveries d ON d.reminder_id=r.id AND d.subscription_id=s.id
    WHERE r.due_at<=? AND r.completed_at IS NULL AND r.cancelled_at IS NULL AND (d.sent_at IS NULL OR d.sent_at<r.due_at)
    ORDER BY r.due_at LIMIT 50`,now);
  for(const row of pending){
    if(!db.get(`SELECT 1 FROM reminders r JOIN push_subscriptions s ON s.user_id=r.user_id
      WHERE r.id=? AND s.id=? AND r.completed_at IS NULL AND r.cancelled_at IS NULL AND r.due_at<=?`,row.id,row.subscription,now))continue;
    try{
      await send(row.data,row.id);
      db.run('INSERT INTO reminder_deliveries VALUES(?,?,?) ON CONFLICT(reminder_id,subscription_id) DO UPDATE SET sent_at=MAX(sent_at,excluded.sent_at)',row.id,row.subscription,now);
    }catch(error){
      if([404,410].includes((error as {statusCode?:number}).statusCode??0))db.run('DELETE FROM push_subscriptions WHERE id=?',row.subscription);
    }
  }
}

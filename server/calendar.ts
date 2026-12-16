import {today} from './db';
export function addDays(date:string,days:number){
  const value=new Date(date+'T00:00:00Z');
  value.setUTCDate(value.getUTCDate()+days);
  return value.toISOString().slice(0,10);
}
export function monthDate(month:string,day:number){
  const [year,m]=month.split('-').map(Number);
  const last=new Date(Date.UTC(year,m,0)).getUTCDate();
  return month+'-'+String(Math.min(day,last)).padStart(2,'0');
}
export function addMonths(month:string,number:number){
  const [y,m]=month.slice(0,7).split('-').map(Number);
  return new Date(Date.UTC(y,m-1+number,1)).toISOString().slice(0,7);
}
export function cycleBounds(date:string,day:number){
  const month=date.slice(0,7);
  const from=monthDate(date>=monthDate(month,day)?month:addMonths(month,-1),day);
  return {from,to:addDays(monthDate(addMonths(from,1),day),-1)};
}
export function range(period='month',day=1,reference=today()){
  if(period==='cycle')return cycleBounds(reference,day);
  if(period==='week'){
    const weekDay=new Date(reference+'T00:00:00Z').getUTCDay()||7;
    return {from:addDays(reference,1-weekDay),to:addDays(reference,7-weekDay)};
  }
  if(period==='year')return {from:reference.slice(0,4)+'-01-01',to:reference.slice(0,4)+'-12-31'};
  if(period==='quarter')return {from:addMonths(reference,-2)+'-01',to:monthDate(reference.slice(0,7),31)};
  return cycleBounds(reference,1);
}
type Schedule={date:string;frequency:string;interval_days:number};
const intervalDays=(plan:Schedule)=>plan.frequency==='weekly'?7:plan.frequency==='custom'?plan.interval_days:1;
export function scheduleDate(plan:Schedule,index:number){
  if(plan.frequency==='once')return index?null:plan.date;
  if(plan.frequency==='monthly'||plan.frequency==='yearly'){
    return monthDate(addMonths(plan.date,index*(plan.frequency==='yearly'?12:1)),Number(plan.date.slice(-2)));
  }
  return addDays(plan.date,index*intervalDays(plan));
}
export function scheduleIndex(plan:Schedule,from:string){
  if(from<=plan.date)return 0;
  if(plan.frequency==='once')return 1;
  if(plan.frequency==='monthly'||plan.frequency==='yearly'){
    const months=(Number(from.slice(0,4))-Number(plan.date.slice(0,4)))*12+Number(from.slice(5,7))-Number(plan.date.slice(5,7));
    const index=Math.floor(months/(plan.frequency==='yearly'?12:1));
    const due=scheduleDate(plan,index);
    return due&&due<from?index+1:index;
  }
  return Math.ceil((Date.parse(from)-Date.parse(plan.date))/(864e5*intervalDays(plan)));
}
export function lastScheduleDate(plan:Schedule&{end_date?:string|null;occurrences?:number|null}){
  if(plan.occurrences!=null)return scheduleDate(plan,plan.occurrences-1);
  if(!plan.end_date)return null;
  const index=scheduleIndex(plan,plan.end_date);
  const date=scheduleDate(plan,index);
  return date===plan.end_date?date:scheduleDate(plan,index-1);
}
export function invoiceTerms(date:string,closing:number,due:number){
  let closeMonth=date.slice(0,7);
  if(date>monthDate(closeMonth,closing))closeMonth=addMonths(closeMonth,1);
  const dueMonth=addMonths(closeMonth,due<=closing?1:0);
  return {invoice:dueMonth,due_date:monthDate(dueMonth,due)};
}

import {z} from 'zod';
import {kinds,types} from './db';
export const date=z.iso.date();
export const key=z.uuid();
export const short=z.string().trim().min(1).max(140);
export const amount=z.number().int().min(1).max(10_000_000_000);
export const cents=z.number().int().min(-10_000_000_000).max(10_000_000_000);
export const day=z.number().int().min(1).max(31);
export const color=z.string().regex(/^#[0-9a-f]{6}$/i);
export const accountInput=z.object({name:short,institution:z.string().trim().max(140).default(''),type:z.enum(types),initial:cents.default(0),start_date:date,color:color.default('#0e8a63'),icon:z.enum(['wallet','bank','cash','card','food','investment','reserve']).default('wallet'),restrictions:z.string().max(500).default(''),cycle:day.default(1)});
export const txInput=z.object({date,kind:z.enum(kinds),description:short,merchant:z.string().max(140).default(''),amount,account_id:key,target_id:key.nullish(),category_id:key.nullish(),origin:z.enum(['manual','agent','import','calendar','onboarding']).default('manual'),external_id:z.string().max(200).nullish(),time:z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).nullish(),document_id:key.nullish(),invoice:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullish(),schedule_key:z.string().max(100).nullish(),related_id:key.nullish(),installment_count:z.number().int().min(1).max(72).default(1),essential:z.boolean().default(false),behavior:z.enum(['variable','fixed','recurring','exceptional']).default('variable')});
export const importChoice=z.object({id:key,accept:z.boolean(),category_id:key.nullish(),schedule_key:z.string().max(100).optional(),existing_tx_id:key.optional()});
export const txChanges=txInput.partial().extend({merchant:z.string().max(140).optional(),origin:txInput.shape.origin.removeDefault().optional(),installment_count:txInput.shape.installment_count.removeDefault().optional(),essential:z.boolean().optional(),behavior:txInput.shape.behavior.removeDefault().optional()});
export const cardInput=z.object({name:short,account_id:key,limit_total:cents.min(0),limit_user:cents.min(0),closing:day,due:day});
export const planFields=z.object({
  description:short,amount,account_id:key,category_id:key.nullish(),kind:z.enum(['income','expense','credit','benefit']),
  date,frequency:z.enum(['once','daily','weekly','monthly','yearly','custom']),interval_days:z.number().int().min(1).max(366).default(1),
  estimated:z.boolean().default(false),active:z.boolean().default(true),
  end_date:date.nullish().describe('Data final inclusiva da recorrência. Use esta data ou occurrences.'),
  occurrences:z.number().int().positive().max(10_000).nullish().describe('Número total de cobranças, contando a primeira data.')
});
export const planInput=planFields
  .refine(plan=>!plan.end_date||plan.end_date>=plan.date,{path:['end_date'],message:'A data final precisa ser igual ou posterior à primeira data.'})
  .refine(plan=>!plan.end_date||plan.occurrences==null,{path:['occurrences'],message:'Informe a data final ou o número de ocorrências.'})
  .refine(plan=>plan.frequency!=='once'||(!plan.end_date&&plan.occurrences==null),{path:['frequency'],message:'O término se aplica a compromissos recorrentes.'});
export const budgetInput=z.object({name:short,amount,period:z.enum(['daily','weekly','monthly']),account_id:key.nullish(),category_id:key.nullish()});
export const goalInput=z.object({name:short,target:amount,account_id:key.nullish(),deadline:date.nullish(),priority:z.enum(['low','normal','high']).default('normal'),monthly:cents.min(0).default(0),status:z.enum(['active','paused','completed']).default('active')});
export const categoryInput=z.object({name:short,color,parent_id:key.nullish(),visible_in_spending:z.boolean().optional()});
export const ruleInput=z.object({field:z.enum(['merchant','description','account','category']),pattern:short,category_id:key,
  account_scope:z.enum(['all','benefits']).default('all')});
export const memoryInput=z.object({kind:z.enum(['merchant','preference','income_date','rule','restriction','habit','correction','account']),key:short,value:z.string().trim().min(1).max(1000)});
export const alertDefaults={
  cash:{title:'Saldo livre baixo',threshold:10000},benefit:{title:'Benefício',threshold:3000},
  budget:{title:'Orçamento excedido',threshold:0},invoice:{title:'Faturas',threshold:5},
  projection:{title:'Risco de saldo negativo',threshold:0},goal:{title:'Meta atrasada',threshold:0},
  stale:{title:'Saldo sem atualização recente',threshold:30},reconcile:{title:'Saldo a conciliar',threshold:0},
  commitment:{title:'Renda comprometida',threshold:65},unusual:{title:'Despesas acima do mês anterior',threshold:20},
  recurring:{title:'Recorrências',threshold:5},saving:{title:'Possível margem para economizar',threshold:10000}
};
export type AlertKind=keyof typeof alertDefaults;
export const alertKind=z.enum(Object.keys(alertDefaults) as AlertKind[]);
const alertSettings=z.object({threshold:cents,enabled:z.boolean(),frequency:z.number().int().min(1).max(720)});
export const alertInput=alertSettings.extend({kind:alertKind,enabled:z.boolean().default(true),frequency:alertSettings.shape.frequency.default(24)});
export const alertChanges=alertSettings.partial().strict().refine(changes=>Object.keys(changes).length>0,{message:'Informe o que deve mudar no alerta.'});
export const filterInput=z.object({from:date,to:date,account_id:key.optional(),category_id:key.optional(),card_id:key.optional(),kind:z.enum(kinds).optional(),origin:z.enum(['manual','agent','import','calendar','onboarding']).optional()}).refine(v=>v.from<=v.to && Date.parse(v.to)-Date.parse(v.from)<=1000*864e5,{message:'Selecione um período de até 1.001 dias.'});
export type Filters=z.infer<typeof filterInput>;

import 'dotenv/config';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

export const zone = 'America/Cuiaba';
export const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:zone}).format(new Date());
export const id = () => randomUUID();
export const users = sqliteTable('users',{id:text().primaryKey(),username:text().notNull(), name:text().notNull(),password:text().notNull()});
export const sessions = sqliteTable('sessions',{id:text().primaryKey(),userId:text('user_id').notNull().references(()=>users.id),expires:integer().notNull()});

export function openDb(path: string) {
  if(path!==':memory:') mkdirSync(resolve(path,'..'),{recursive:true});
  const sqlite = new DatabaseSync(path);
  sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS migrations(version TEXT PRIMARY KEY)');
  const directory = new URL('./migrations/',import.meta.url);
  for(const file of readdirSync(directory).filter(f=>f.endsWith('.sql')).sort()){
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      if(!sqlite.prepare('SELECT version FROM migrations WHERE version=?').get(file)){
        sqlite.exec(readFileSync(new URL(file,directory),'utf8'));
        sqlite.prepare('INSERT INTO migrations VALUES(?)').run(file);
      }
      sqlite.exec('COMMIT');
    } catch(error){sqlite.exec('ROLLBACK');throw error}
  }
  const raw = {
    all: <T = Record<string, any>>(sql:string,...values:SQLInputValue[]) => sqlite.prepare(sql).all(...values) as T[],
    get: <T = Record<string, any>>(sql:string,...values:SQLInputValue[]) => sqlite.prepare(sql).get(...values) as T|undefined,
    run: (sql:string,...values:SQLInputValue[]) => sqlite.prepare(sql).run(...values)
  };
  let depth=0;
  function atomic<T>(work:()=>T):T{
    const level=depth++;
    try {
      sqlite.exec(level ? 'SAVEPOINT finance_'+level : 'BEGIN IMMEDIATE');
      try{
        const result=work();
        sqlite.exec(level ? 'RELEASE finance_'+level : 'COMMIT');
        return result;
      }catch(error){
        sqlite.exec(level ? 'ROLLBACK TO finance_'+level+'; RELEASE finance_'+level : 'ROLLBACK');
        throw error;
      }
    }finally{depth--}
  }
  return {sqlite,orm:drizzle(async (query, params, method) => { const stmt = sqlite.prepare(query); if (method === 'run') { stmt.run(...params); return {rows:[]}; } const result = stmt.all(...params).map(row => Object.values(row)); return {rows:method === 'get' ? result[0] || [] : result}; }),...raw,atomic};
}
export type Db = ReturnType<typeof openDb>;
export const dataDir = () => resolve(process.env.DATA_DIR || 'data');
export const dbPath = () => process.env.DB_FILE || resolve(dataDir(),'finance.sqlite');
export class Problem extends Error {
  constructor(message:string,public statusCode=400){super(message)}
}
export const types = ['bank','digital','cash','wallet','food','meal','investment','reserve','credit','loan'] as const;
export const kinds = ['income','expense','transfer','credit','invoice_payment','refund','adjustment_in','adjustment_out','benefit','loan','loan_payment'] as const;
export const categoryNames = ['Alimentação','Supermercado','Restaurantes','Moradia','Água','Energia','Internet','Transporte','Combustível','Saúde','Educação','Lazer','RPG','Assinaturas','Roupas','Eletrônicos','Utensílios domésticos','Empréstimos','Dívidas','Impostos','Investimentos','Outros','Não classificados'];
export const colors = ['#0e8a63','#6378c2','#d08952','#8066ab','#4c9698','#bc6679'];
export function normalize(value:string){
  return value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
}

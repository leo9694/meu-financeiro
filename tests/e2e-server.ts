import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {id,openDb} from '../server/db';
import {buildApp} from '../server/app';
import {stageTransactionEdits} from '../server/agent-edits';
const folder=mkdtempSync(join(tmpdir(),'meu-financeiro-e2e-'));
delete process.env.OPENAI_API_KEY;
delete process.env.SETUP_TOKEN;
delete process.env.LOCAL_ACCESS_PIN_HASH;
delete process.env.PLUGGY_CLIENT_ID;
process.env.SECURE_COOKIES='false';
process.env.PORT='3108';
process.env.DATA_DIR=folder;
const db=openDb(join(folder,'test.sqlite'));
const app=await buildApp(db,{serveFrontend:true,apiRateLimit:1000});
app.post<{Body:{user:string;chat:string;proposal:unknown}}>('/api/test-fixture/transaction-edits',req=>
  stageTransactionEdits(db,req.body.user,req.body.chat,req.body.proposal));
app.post<{Body:{user:string;chat:string;proposal:unknown}}>('/api/test-fixture/reminder',req=>{
  const request=id();
  db.run("INSERT INTO tool_calls(id,user_id,conversation_id,name,args,state) VALUES(?,?,?,'create_reminder',?,'pending')",
    request,req.body.user,req.body.chat,JSON.stringify(req.body.proposal));
  return {id:request};
});
await app.listen({port:3108,host:'127.0.0.1'});

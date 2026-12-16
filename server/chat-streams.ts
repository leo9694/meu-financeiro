import type {FastifyReply} from 'fastify';
import {Problem} from './db';

export function chatStreams(){
  type Stream={
    events:string[];
    listeners:Set<(event:string)=>void>;
    expires:number;
  };
  const streams=new Map<string,Stream>();
  function attach(reply:FastifyReply,stream:Stream){
    reply.hijack();
    const raw=reply.raw;
    raw.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform',
      'X-Accel-Buffering':'no','X-Content-Type-Options':'nosniff'});
    raw.write(': conectado\n\n');
    for(const event of stream.events)raw.write(event);
    if(stream.expires!==Infinity){raw.end();return;}

    const deliver=(event:string)=>{
      if(raw.destroyed)return;
      if(event)raw.write(event);
      else raw.end();
    };
    const heartbeat=setInterval(()=>deliver(': aguardando\n\n'),5000);
    heartbeat.unref();
    stream.listeners.add(deliver);
    raw.once('close',()=>{
      clearInterval(heartbeat);
      stream.listeners.delete(deliver);
    });
  }
  return {
    resume(key:string,reply:FastifyReply){
      const stream=streams.get(key);
      if(!stream||stream.expires<=Date.now())return false;
      attach(reply,stream);
      return true;
    },
    start(key:string|undefined,reply:FastifyReply){
      for(const [id,stream] of streams)if(stream.expires<=Date.now())streams.delete(id);
      if(key&&streams.size>=250){
        const complete=[...streams].find(([,stream])=>stream.expires!==Infinity);
        if(complete)streams.delete(complete[0]);
        else throw new Problem('Muitas mensagens em processamento. Tente novamente em instantes.',503);
      }
      const stream:Stream={events:[],listeners:new Set(),expires:Infinity};
      if(key)streams.set(key,stream);
      attach(reply,stream);
      return {
        event(type:string,data:unknown){
          const message='event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n';
          if(key)stream.events.push(message);
          for(const deliver of stream.listeners)deliver(message);
        },
        end(){
          stream.expires=Date.now()+5*60_000;
          for(const deliver of stream.listeners)deliver('');
        }
      };
    }
  };
}

import {createBridge} from './bridge.mjs';
import {stale} from '../http.mjs';
import {clock} from '../runtime.mjs';

export const groups=['health','screen','accounts','decisions','rotation','chips','feeds','alarms','deep','channels'];
const timestamp=()=>clock().slice(0,19);
function safeMessage(error){
  const text=error?.message;
  if(error?.name==='AbortError'||error?.name==='TimeoutError')return '查询已取消或超时，请重试。';
  return typeof text==='string'&&/[\u4e00-\u9fff]/.test(text)&&text.length<=180&&!/[\\/<>@]|token|secret|password|https?:|key=/i.test(text)?text:'研究暂不可用，请检查数据或稍后重试。';
}
export function dsaApi({post,market,state,preview,storage,...services}){
  const bridge=createBridge(),memory=new Map(),events=new Map(),inflight=new Set();
  const store=preview?key=>({load:async()=>structuredClone(memory.get(key)??null),save:async v=>memory.set(key,structuredClone(v))}):storage;
  const disabled=new Set((process.env.ZHISHI_DISABLE_DSA||'').split(','));
  const context=(group,input,snapshot,stocks,signal)=>({
    ...services,op:input.op,input,snapshot,stocks,signal,preview,market,storage:store,
    python:(op,payload,taskSignal=signal)=>bridge.call(group,op,payload,taskSignal),
    diagnostics:()=>({worker:bridge.status(),events:Object.fromEntries(events),disabled:groups.filter(k=>disabled.has(k))})
  });
  post('dsa',async({input,snapshot,stocks,res,send})=>{
    const {group,op}=input;
    if(!groups.includes(group)||typeof op!=='string'||!/^[a-zA-Z][\w-]{0,39}$/.test(op))return send({},400);
    if(disabled.has(group)||disabled.has('all')||(op==='draft'&&disabled.has('deep')))return send({problem:'该研究模块已关闭。'},503);
    const key=group+':'+op,exclusive=['screen','confirm','rerank','start','fetch','backtest'].includes(op);
    if(exclusive&&inflight.has(key))return send({problem:'该任务正在运行，请勿重复提交。'},409);
    if(exclusive)inflight.add(key);
    const abort=new AbortController();res.once('close',()=>{if(!res.writableEnded)abort.abort()});
    const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(180000)]);
    const ctx=context(group,input,snapshot,stocks,signal);
    try{
      if(group==='screen'&&op==='config')return send({...await services.codex.config(),date:snapshot.date,revision:snapshot.revision,decisionId:snapshot.decisionId});
      if(group==='screen'&&!preview&&!disabled.has('deep'))ctx.rerank=async({record})=>(await import('./deep.mjs')).rerank({...ctx,record,python:(op,payload)=>bridge.call('deep',op,payload,signal)});
      const {run}=await import(`./${group}.mjs`);
      const result=await run(ctx);
      if(snapshot!==market())return send(stale,409);
      events.set(group,{...events.get(group),ok:timestamp()});
      return send({...result,date:snapshot.date,revision:snapshot.revision,decisionId:snapshot.decisionId});
    }catch(error){
      if(abort.signal.aborted)return;
      const problem=safeMessage(error);
      events.set(group,{...events.get(group),failed:timestamp()});
      return send({problem},422);
    }finally{if(exclusive)inflight.delete(key)}
  },{versioned:true,limit:1024*1024});
  if(!preview&&!disabled.has('all')&&!disabled.has('alarms')){
    setInterval(async()=>{
      try{
        const {tick}=await import('./alarms.mjs'),{data,stocks}=state();
        await tick(context('alarms',{},data,stocks,AbortSignal.timeout(14000)));
      }catch{events.set('alarms',{...events.get('alarms'),failed:timestamp()})}
    },15000).unref();
  }
  return bridge;
}

import {createHash} from 'node:crypto';
import {writeFile,unlink,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {clock} from '../src/runtime.mjs';
import {createQuoteService} from '../src/flow.mjs';
import {position,inSession,evaluate,alertText} from '../src/monitor.mjs';
import {sendTo,validConfig} from '../src/notify.mjs';

// Private, persistent NAS directory, shared by cold starts. Never put hooks or costs in marker names.
export function markers(dir){
  return {
    async reserve(key){
      try{await writeFile(join(dir,key),'reserved',{flag:'wx',mode:0o600});return true}
      catch(e){if(e.code==='EEXIST')return false;throw e}
    },
    release:key=>unlink(join(dir,key))
  };
}
export async function runWatch(event,{env=process.env,now=clock,wait=pause,fetchPrices=createQuoteService({now}),send=sendTo,store}={}){
  const start=now(),day=start.slice(0,10);
  const trigger=Date.parse(event.triggerTime),delta=Date.parse(start.slice(0,19)+'+08:00')-trigger;
  if(event.triggerName!=='stock-watch'||event.payload!=='positions'||!inSession(start)||!Number.isFinite(delta)||delta< -5000||delta>=60000)return {sent:0};
  if(!env.STOCK_POSITIONS)return {sent:0};
  const config={hook:(env.FEISHU_WEBHOOK||'').trim(),secret:(env.FEISHU_SECRET||'').trim()};
  if(!validConfig(config))throw Error('请检查飞书配置');
  let items;
  try{items=JSON.parse(env.STOCK_POSITIONS).map(p=>position(p,day))}catch{throw Error('持仓设置无效，请核对股票代码、成本和日期')}
  if(items.length>30||new Set(items.map(x=>x.id)).size!==items.length)throw Error('持仓重复或超过 30 只');
  if(!items.length)return {sent:0};
  if(!store){
    const dir='/mnt/nas/stock-watch';
    if(!(await stat(dir)).isDirectory())throw Error('请挂载持久存储');
    store=markers(dir);
  }
  let sent=0;
  for(const offset of [0,15000,30000,45000]){
    const delay=trigger+offset-Date.parse(now().slice(0,19)+'+08:00');
    if(offset>0&&delay< -4000)continue;
    if(delay>0)await wait(delay);
    if(!inSession(now())||now().slice(0,10)!==day)break;
    let result;
    try{result=await fetchPrices(items.map(p=>p.id))}catch{continue}
    const hits=[],keys=[];
    for(const p of items){
      const e=evaluate(p,result.get(p.id),now());if(!e?.side)continue;
      const hash=createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0,32);
      const key=`${day}-${hash}-${e.side}`;
      if(await store.reserve(key)){keys.push(key);hits.push(e)}
    }
    if(!hits.length)continue;
    let problem;
    try{problem=await send(config,alertText(hits))}catch{throw Error('飞书送达状态未确认，请检查群消息')}
    if(problem){await Promise.all(keys.map(key=>store.release(key)));throw Error(problem)}
    sent+=hits.length;
  }
  return {sent};
}

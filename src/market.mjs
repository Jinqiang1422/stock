import {stockId} from './storage.mjs';
import {closeReadyAt} from './calendar.mjs';
import {setTimeout as pause} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
export const pathTo=(file)=>resolve(root,file);
const qq='https://web.ifzq.gtimg.cn/appstock/app/';
const codes=['sh000001','sz399001','sz399006','sh000300'];
const dayString=s=>s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6,8);
export const clock=()=>new Date(Date.now()+8*3600000).toISOString();
export async function json(url){
  for(let i=0;i<3;i++){
    try{
      const res=await fetch(url,{signal:AbortSignal.timeout(9000)});
      if(!res.ok){await res.body?.cancel();throw Error('HTTP '+res.status)}
      return await res.json();
    }catch(e){if(i===2)throw e; await pause((i+1)*650);}
  }
}
async function mapLimit(items,n,fn){
  let pos=0; const out=[];
  await Promise.all(Array.from({length:n},async()=>{while(pos<items.length){const idx=pos++;out[idx]=await fn(items[idx]);if(pos<items.length)await pause(130);}}));return out;
}
export async function intraday(id){
  const d=(await json(qq+'minute/query?code='+id)).data[id], q=d.qt[id];
  if(!d.data?.data?.length || !q || d.data.date!==q[30].slice(0,8))throw Error('分时日期不匹配');
  return {id,date:dayString(d.data.date),time:q[30].slice(8,12),name:q[1],close:+q[3],prev:+q[4],pct:+q[32],line:d.data.data.map(p=>{const [time,val,vol]=p.split(' ');return [time,+val,+vol]})};
}
export async function daily(id,date,stock){
  const {candles,alignBars}=await import('./strategy.mjs');
  const {adjusted}=await import('./model.mjs');
  const bars=await candles(id,date);
  if(bars.at(-1)?.[0]!==date)throw Error('缺少当日行情');
  return adjusted((stock?alignBars(bars,stock,date):bars).slice(-280));
}
// The same dated Eastmoney section supplies the universe, returns and
// fundamentals to the live plan, AI features, pulse and historical replay.
export function closeRows(values,body,date){
  const rows=new Map();
  for(const [,id,text] of body.matchAll(/var hq_str_((?:sh6|sz[03]|bj[498])\d{5})="([^"\r\n]+)"/g)){
    if(rows.has(id))throw Error('收盘行情重复 '+id);
    rows.set(id,text.split(','));
  }
  return values.map(v=>{
    const id=stockId(v.SECURITY_CODE);
    const q=rows.get(id);
    if(!q||q[30]!==date||!/^(?:1[5-9]|2[0-3]):[0-5]\d:[0-5]\d$/.test(q[31])||
       v.TRADE_DATE?.slice(0,10)!==date||!v.SECURITY_NAME_ABBR||![1,2,3,4,5,8,9].every(i=>q[i]?.trim()&&Number.isFinite(+q[i])))
      throw Error('收盘日期或字段不完整 '+id);
    const [open,previous,trade,high,low,volume,amountYuan]=[1,2,3,4,5,8,9].map(i=>+q[i]);
    const close=v.CLOSE_PRICE,pct=v.CHANGE_RATE,shares=v.FREE_SHARES_A;
    const traded=volume>0;
    if(!Number.isFinite(close)||close<=0||!Number.isFinite(pct)||!Number.isSafeInteger(volume)||volume<0||
      (traded? !(trade===close&&previous>0&&low>0&&low<=Math.min(open,trade)&&high>=Math.max(open,trade)&&
        amountYuan>0&&Math.abs(100*(trade/previous-1)-pct)<.0001):
        !(amountYuan===0&&pct===0&&(trade===0||trade===close)&&previous===close)))
      throw Error('收盘量价核验失败 '+id);
    return {id,name:v.SECURITY_NAME_ABBR,close,pct,previous,traded,volume,amountYuan,amount:amountYuan/10000,
      open:traded?open:null,high:traded?high:null,low:traded?low:null,
      shares,turn:shares>0?100*volume/shares:null,sector:v.BOARD_NAME,pe:v.PE_TTM,pb:v.PB_MRQ};
  });
}

export async function sinaBody(ids,request=fetch,timeout=3000){
  if(!ids.length||ids.some(id=>!/^(sh|sz|bj)[0-9]{6}$/.test(id)))throw Error('行情代码无效');
  const res=await request('https://hq.sinajs.cn/list='+ids.join(','),{
    headers:{Referer:'https://finance.sina.com.cn/'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(timeout)});
  if(!res.ok){await res.body?.cancel();throw Error('新浪行情暂不可用')}
  return new TextDecoder('gb18030').decode(await res.arrayBuffer());
}

export async function closeBatch(values,date,request=fetch){
  const ids=values.map(v=>stockId(v.SECURITY_CODE));
  if(ids.some(id=>!/^(sh6|sz[03]|bj[498])\d{5}$/.test(id)))throw Error('行情代码无效');
  for(let i=0;i<3;i++){
    try{
      return closeRows(values,await sinaBody(ids,request,9000),date);
    }catch(error){if(i===2)throw error;await pause(350*(i+1))}
  }
}
async function pool(values,date){
  if(values.length<4000||new Set(values.map(v=>v.SECURITY_CODE)).size!==values.length)throw Error('收盘股票池不完整');
  const batches=Array.from({length:Math.ceil(values.length/250)},(_,i)=>values.slice(i*250,i*250+250));
  const stocks=(await mapLimit(batches,2,items=>closeBatch(items,date))).flat();
  if(stocks.filter(s=>s.traded).length<.98*stocks.length)throw Error('有效成交覆盖不足');
  return stocks;
}
export async function refresh(force=false,{persist=true,last}={}){
  const now=clock(),today=now.slice(0,10);
  const indices=await Promise.all(codes.map(intraday));
  const date=indices[0].date;
  if(indices.some(x=>x.date!==date||x.time<'1500'||x.line.at(-1)[0]<'1500')||date>today||(date===today&&now.slice(11,16)<closeReadyAt))throw Error('等待完整收盘行情');
  if(!persist && date!==today)return null;
  if(last?.date>date)throw Error('行情源日期落后');
  const reuse=last?.date===date&&last.unified===1&&!force;
  if(reuse && last.plan?.version===3 && last.plan.risk.originalCap!=null && !last.plan.incomplete && !last.plan.risk.policy.missing.length)return last;

  const {valuations,saveValuations}=await import('./history.mjs');
  const values=await valuations(date,persist&&!force);
  const stocks=await pool(values,date);
  const {enrich}=await import('./strategy.mjs');
  const snapshot=await enrich({date,updated:clock().slice(0,19),indices,stocks,history:{},unified:1},persist,values);
  if(force&&persist)await saveValuations(date,values);
  return snapshot;
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  async function update(){
    const {current}=await import('./publication.mjs');
    const {publish}=await import('./dashboard.mjs');
    const {market,manifest}=await current({allowEmpty:true});
    const snapshot=await refresh(true,{last:market});
    const data=await publish(snapshot,manifest?.viewId??null);
    if(data.exportPending)throw Error('收盘已发布，离线导出待重试');
    console.log(data.date,'收盘股票',data.stocks.length,'核验日线',Object.keys(data.history).length);
  }
  update().catch(error=>{console.error(error.message);process.exitCode=1});
}

import {mkdir,readFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
export const pathTo=(file)=>resolve(root,file);
const sina='https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.';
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
export async function daily(id,date){
  const {candles}=await import('./strategy.mjs');
  const {adjusted}=await import('./model.mjs');
  const bars=await candles(id,date);
  if(bars.at(-1)?.[0]!==date)throw Error('缺少当日行情');
  return adjusted(bars.slice(-280));
}
// HTTP 200 can carry a cached empty list. Retry only the affected page.
export async function quotePage(page,expected,load=json){
  const url=sina+`getHQNodeData?page=${page}&num=100&sort=symbol&asc=1&node=hs_a&symbol=&_s_r_a=page`;
  for(let attempt=0;attempt<3;attempt++){
    const rows=await load(attempt?url+'&_='+Date.now()+'-'+attempt:url);
    if(Array.isArray(rows)&&rows.length>=expected)return rows;
    if(attempt<2)await pause(150*(attempt+1));
  }
  throw Error(`行情列表第 ${page} 页不完整`);
}
async function pool(){
  const count=Number(await json(sina+'getHQNodeStockCount?node=hs_a'));
  if(count<4000||count>15000||!Number.isInteger(count))throw Error('市场数量异常');
  const pages=await mapLimit(Array.from({length:Math.ceil(count/100)},(_,i)=>i+1),4,i=>quotePage(i,Math.min(100,count-(i-1)*100)));
  const stocks=pages.flat().filter(x=>/^(sh6|sz[03]|bj[498])\d{5}$/.test(x?.symbol)).map(x=>({id:x.symbol,name:x.name,close:+x.trade,pct:+x.changepercent,amount:Math.round(x.amount/10000),volume:+x.volume,turn:+x.turnoverratio,open:+x.open,high:+x.high,low:+x.low}));
  if(new Set(stocks.map(s=>s.id)).size!==stocks.length||stocks.length<count*.985)throw Error(`列表不完整 ${stocks.length}/${count}`);
  return stocks;
}
export async function refresh(force=false,{persist=true}={}){
  const now=clock(),today=now.slice(0,10);
  const indices=await Promise.all(codes.map(intraday));
  const date=indices[0].date;
  if(indices.some(x=>x.date!==date||x.time<'1500'||x.line.at(-1)[0]<'1500')||date>today||(date===today&&now.slice(11,16)<'15:10'))throw Error('等待完整收盘行情');
  if(!persist && date!==today)return null;
  const last=persist?await readFile(pathTo('data/market.json'),'utf8').then(JSON.parse,()=>null):null;
  if(last?.date>date)throw Error('行情源日期落后');
  const reuse=last?.date===date&&!force;
  if(reuse && last.plan?.version===3 && !last.plan.incomplete && !last.plan.risk.policy.missing.length)return last;

  const stocks=reuse?last.stocks:await pool();
  const {enrich}=await import('./strategy.mjs');
  const snapshot=await enrich({date,updated:clock().slice(0,19),indices,stocks,history:{}},persist);
  if(!persist)return snapshot;
  await mkdir(pathTo('data'),{recursive:true});
  const {saveJson}=await import('./research.mjs');
  await saveJson(pathTo('data/market.json'),snapshot);
  console.log(date, '收盘股票',stocks.length,'核验日线',Object.keys(snapshot.history).length);
  return snapshot;
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  refresh(true).catch(error=>{console.error(error.message);process.exitCode=1});
}

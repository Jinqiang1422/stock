import {mkdir,writeFile,readFile,rename} from 'node:fs/promises';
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
      if(!res.ok)throw Error('HTTP '+res.status);
      return await res.json();
    }catch(e){if(i===2)throw e; await pause((i+1)*650);}
  }
}
async function mapLimit(items,n,fn){
  let pos=0; const out=[];
  await Promise.all(Array.from({length:n},async()=>{while(pos<items.length){const idx=pos++;out[idx]=await fn(items[idx]);await pause(130);}}));return out;
}
export async function intraday(id){
  const d=(await json(qq+'minute/query?code='+id)).data[id], q=d.qt[id];
  if(!d.data?.data?.length || !q || d.data.date!==q[30].slice(0,8))throw Error('分时日期不匹配');
  return {id,date:dayString(d.data.date),time:q[30].slice(8,12),name:q[1],close:+q[3],prev:+q[4],pct:+q[32],line:d.data.data.map(p=>{const [time,val,vol]=p.split(' ');return [time,+val,+vol]})};
}
export async function daily(id,date){
  const d=(await json(qq+'fqkline/get?param='+id+',day,,,280,qfq')).data[id];
  const bars=(d.qfqday||d.day).map(([t,o,c,h,l,v])=>[t,+o,+c,+h,+l,+v]).filter(b=>b[0]<=date&&b.slice(1).every(n=>Number.isFinite(n)&&n>0));
  if(bars.at(-1)?.[0]!==date)throw Error('缺少当日行情');
  return bars;
}
async function pool(){
  const count=Number(await json(sina+'getHQNodeStockCount?node=hs_a'));
  if(count<4000||count>15000||!Number.isInteger(count))throw Error('市场数量异常');
  const pages=await mapLimit(Array.from({length:Math.ceil(count/100)},(_,i)=>i+1),4,i=>json(sina+`getHQNodeData?page=${i}&num=100&sort=symbol&asc=1&node=hs_a&symbol=&_s_r_a=page`));
  const stocks=pages.flat().filter(x=>/^(sh6|sz[03]|bj[498])\d{5}$/.test(x?.symbol)).map(x=>({id:x.symbol,name:x.name,close:+x.trade,pct:+x.changepercent,amount:Math.round(x.amount/10000),turn:+x.turnoverratio,open:+x.open,high:+x.high,low:+x.low}));
  if(new Set(stocks.map(s=>s.id)).size<count*.985)throw Error(`列表不完整 ${stocks.length}/${count}`);
  return stocks;
}
export function shortlist(stocks){
  return stocks.filter(x=>!/(ST|退)|^[NC]/i.test(x.name)&&x.amount>=20000&&x.turn>=.35&&x.turn<15&&x.pct>=.2&&x.pct<=6&&x.close>x.open&&x.high>x.low&&x.close>=4)
    .sort((a,b)=>b.amount-a.amount).slice(0,120);
}
export async function refresh(force=false,{persist=true}={}){
  const now=clock(),today=now.slice(0,10);
  const indices=await Promise.all(codes.map(intraday));
  const date=indices[0].date;
  if(indices.some(x=>x.date!==date||x.time<'1500'||x.line.at(-1)[0]<'1500')||date>today||(date===today&&now.slice(11,16)<'15:10'))throw Error('等待完整收盘行情');
  if(!persist && date!==today)return null;
  const last=persist?await readFile(pathTo('data/market.json'),'utf8').then(JSON.parse,()=>null):null;
  if(last?.date>date)throw Error('行情源日期落后');
  if(last?.date===date&&!force)return last;

  const stocks=await pool(),candidates=shortlist(stocks);
  console.log(date,indices.map(a=>[a.name,a.close]),'股票数',stocks.length,'初筛',candidates.length);
  if(candidates.length<3)throw Error('有效样本太少');
  const history={};
  await mapLimit(candidates,5,async s=>{
    try{
      const bars=await daily(s.id,date);
      if(bars.length>=120&&[s.open,s.close,s.high,s.low].every((v,j)=>Math.abs(bars.at(-1)[j+1]-v)<.006))history[s.id]=bars;
    }catch(e){console.warn(s.id,e.message)}
  });
  if(Object.keys(history).length<Math.max(3,candidates.length*.8))throw Error('日线核验未通过');
  const snapshot={date,updated:clock().slice(0,19),indices,stocks,history};
  if(!persist)return snapshot;
  await mkdir(pathTo('data'),{recursive:true});
  await writeFile(pathTo('data/market.tmp'),JSON.stringify(snapshot));
  await rename(pathTo('data/market.tmp'),pathTo('data/market.json'));
  console.log('完成日线校验',Object.keys(history).length);return snapshot;
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url))await refresh(true);





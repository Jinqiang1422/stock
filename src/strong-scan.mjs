import {mkdir,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {clock,pathTo} from './runtime.mjs';
import {readJson,saveJson} from './storage.mjs';
import {revision} from './snapshots.mjs';
import {exclusive} from './local-lock.mjs';
import {adjusted} from './model.mjs';
import {download} from './history.mjs';
import {alignBars,candles} from './strategy.mjs';
import {advanceStrongStart,isGain,isSetup} from './strong-start.mjs';

const ruleVersion='1.0';
const source=(stock,date)=>candles(stock.id,date,false);
const same=(a,b)=>a?.date===b.date&&a?.revision===b.revision;
class Gap extends Error {}

// A verified window is in lots. Never splice in an unverified replay cache or
// compare raw highs and volume across an ex-date or a missing market session.
function verify(bars,dates,startDate){
  if(bars.length!==dates.length||bars.some((b,i)=>b[0]!==dates[i]))throw new Gap('日线不足或交易日不连续');
  for(const [i,b] of bars.entries()){
    const [,open,close,high,low,volume,,,reference]=b;
    if(!b.slice(1,6).every(Number.isFinite)||!(low>0&&volume>0&&high>=Math.max(open,close)&&low<=Math.min(open,close)))throw new Gap('日线量价无效');
    if(!i)continue;
    const prior=bars[i-1];
    if(!Number.isFinite(reference)||reference<=0)throw new Gap('复权基准缺失');
    if(Math.abs(reference-prior[2])>.006&&(i>=bars.length-6||startDate&&b[0]>startDate))throw new Gap('量比或跟踪区间内复权基准变化');
    if(Math.max(volume,prior[5])>=50*Math.min(volume,prior[5]))throw new Gap('相邻日量差异常，单位待核验');
  }
}

async function evaluate(stock,dates,prior,load,history){
  if(!stock?.traded)throw new Gap('缺少当日有效成交');
  const {open,close,high,low,previous,volume}=stock,date=dates.at(-1);
  const last=prior?.bars.at(-1);
  const offset=last?dates.lastIndexOf(last[0]):-1;
  const steps=last?dates.length-1-offset:1;
  if(last&&(offset<0||steps<1||steps>20))throw new Gap('跟踪间隔超出核验窗口');
  let bars;
  if(!last&&history?.length>=20){
    try{
      const window=alignBars(history,stock,date).slice(-20);
      verify(window,dates.slice(-20));
      bars=window;
    }catch{bars=null}
  }
  if(!bars){
    if(last&&steps===1){
      bars=[...prior.bars.slice(-19),[date,open,close,high,low,volume/100,null,null,previous]];
    }else{
      const raw=await load(stock,date);
      try{bars=alignBars(raw,stock,date).slice(-19-steps)}
      catch{throw new Gap('日线与收盘快照量价不符')}
      if(last&&(bars[18]?.[2]!==last[2]||Math.abs(bars[18][5]-last[5])>1))throw new Gap('跟踪衔接日量价不符');
    }
    verify(bars,dates.slice(-19-steps),prior?.row.startDate);
  }
  // Only today's close carries a verified turnover. Missing scan days can
  // advance an existing observation but can never invent a new launch.
  let row=prior?.row,started;
  for(let end=20;end<=bars.length;end++){
    const window=bars.slice(end-20,end);
    const prices=adjusted(window);
    prices[19]=window[19];
    ({row,started}=advanceStrongStart(row,prices,end===bars.length&&isSetup(stock)?stock:null));
  }
  return {row,started,bars:bars.slice(-20)};
}

export async function scanStrongStart(snapshot,{prior,retry,load=source,progress=()=>{},current=()=>true}={}){
  const {date,revision,stocks,plan}=snapshot,dates=plan?.sessionDates;
  if(snapshot.unified!==1||!revision||!Array.isArray(dates)||dates.length<20||dates.at(-1)!==date||
     dates.some((d,i)=>i&&d<=dates[i-1]))throw new Gap('等待完整收盘快照和基准交易日');
  const pool=new Map(stocks.map(s=>[s.id,s])),gain=stocks.filter(isGain),turn=gain.filter(isSetup);
  const ids=new Set([...turn.map(s=>s.id),...Object.keys(prior?.active??{})]);
  const old=retry?.result,active={...retry?.active},rows=[...old?.rows??[]];
  const funnel=old?{...old.funnel}:{universe:pool.size,gain:gain.length,turn:turn.length,verified:0,starts:0};
  const missing=new Map(gain.filter(s=>!Number.isFinite(s.turn)).map(({id,name})=>[id,{id,name,reason:'当日换手率缺失'}]));
  const failed=new Set(old?.missing.map(r=>r.id));
  const work=old?[...ids].filter(id=>failed.has(id)&&!rows.some(r=>r.id===id)):[...ids];
  let done=0;
  progress(done,work.length);
  await download(work,async id=>{
    if(!current())return;
    const stock=pool.get(id),previous=prior?.active[id];
    delete active[id];
    try{
      const expired=previous&&!dates.slice(-21,-1).includes(previous.row.lastDate);
      const track=expired&&isSetup(stock)?null:previous;
      const {row,started,bars}=await evaluate(stock,dates,track,load,snapshot.history?.[id]);
      if(isSetup(stock))funnel.verified++;
      if(started)funnel.starts++;
      if(row){
        const {name,sector,pct}=stock;
        rows.push({...row,id,name,sector,pct});
        if(row.stage!=='S7')active[id]={row,bars,name};
      }
    }catch(e){
      missing.set(id,{id,name:stock?.name??previous?.name,reason:e instanceof Gap?e.message:'日线获取失败，待重试'});
      if(previous&&dates.slice(-20).includes(previous.bars.at(-1)[0]))active[id]=previous;
    }
    progress(++done,work.length);
  },3);
  const previousDate=prior?.result.date??null;
  const gapDays=previousDate?dates.filter(day=>day>previousDate&&day<date).length:0;
  const byCode=(a,b)=>a.id.localeCompare(b.id);
  const result={date,revision,ruleVersion,updated:clock().slice(0,19),since:prior?.result.since??date,previousDate,gapDays,
    funnel,missing:[...missing.values()].sort(byCode),rows:rows.sort(byCode)};
  return {result,active};
}

export function createStrongScan({market,preview=false,root=pathTo('data/strong-start'),load=source}){
  const file=day=>join(root,day+'.json');
  let archive;
  async function read(day){
    const data=await readJson(file(day)).catch(e=>{if(e.code!=='ENOENT')throw e});
    if(!data)return null;
    if(!data.result?.ruleVersion)throw Error('跟踪记录版本缺失');
    if(data.result.ruleVersion!==ruleVersion)return null;
    if(data.result.date!==day||!data.active||!Array.isArray(data.result.rows))throw Error('跟踪记录格式异常');
    return data;
  }
  let job,task;
  function start(snapshot,auto=false){
    if(task)return task;
    const current=()=>same(snapshot,market());
    job={date:snapshot.date,revision:snapshot.revision,done:0,total:0,problem:null};
    const progress=(done,total)=>Object.assign(job,{done,total});
    task=exclusive(root,async()=>{
      await mkdir(root,{recursive:true});
      const saved=await read(snapshot.date);
      const retry=same(saved?.result,snapshot)?saved:null;
      if(retry&&(auto||!retry.result.missing.length))return;
      const previous=(await readdir(root)).filter(n=>/^\d{4}-\d\d-\d\d\.json$/.test(n)&&n<snapshot.date).sort().at(-1);
      const prior=previous?await read(previous.slice(0,10)):null;
      const data=await scanStrongStart(snapshot,{prior,retry,progress,load,current});
      if(current())await saveJson(file(snapshot.date),data);
    }).catch(e=>{
      job.problem=e instanceof Gap?e.message:e.code==='EADDRINUSE'?'另一进程正在扫描，请稍后刷新':'强势启动扫描或归档失败，请重试';
    }).finally(()=>{task=null});
    return task;
  }
  async function request(op){
    const snapshot=market();
    if(op==='scan'&&!preview)start(snapshot);
    const pending=task;
    const key=await revision([file(snapshot.date)],true);
    if(archive?.key!==key){
      const value=read(snapshot.date).catch(error=>{
        if(archive?.value===value)archive=null;
        throw error;
      });
      archive={key,value};
    }
    const saved=await archive.value;
    const state=same(job,snapshot)?job:null;
    return {running:!!(pending||task),done:state?.done??0,total:state?.total??0,
      problem:preview?'预览模式只读，请打开正式看板扫描。':state?.problem??null,
      result:same(saved?.result,snapshot)?saved.result:null};
  }
  function daily(){
    const snapshot=market();
    if(!preview&&!same(job,snapshot))return start(snapshot,true);
  }
  return {request,daily};
}

import assert from 'node:assert/strict';
import {cp,copyFile,mkdir,mkdtemp,rm,utimes,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {readMarket} from '../src/publication.mjs';
import {digest,readJson} from '../src/storage.mjs';
import {readReplay} from '../src/history.mjs';
import {loadReports,reportKeys,shortlistForDate} from '../src/strategy.mjs';
import {pathTo} from '../src/runtime.mjs';
import {replayDays} from '../src/ai-screen.mjs';

const snapshot=await readMarket(),{date}=snapshot;
assert.ok(snapshot.unified&&snapshot.plan?.pool,'须先取得统一收盘行情及初筛结果');
const calendar=(await readReplay('benchmark-'+date)).slice(-replayDays);
const reports=await loadReports(calendar[19].date,date,true,readReplay);
const files=['benchmark-'+date,...calendar.slice(59,-1).map(d=>'values-'+d.date),
  ...reportKeys(calendar[19].date,date).map(r=>r.key)];
const root=await mkdtemp(join(tmpdir(),'zhishi-bench-'));
const round=n=>+n.toFixed(2);
async function instance(name){
  const dir=join(root,name),replay=join(dir,'data/replay');
  await mkdir(replay,{recursive:true});
  await cp(pathTo('src'),join(dir,'src'),{recursive:true});
  for(const key of files)await copyFile(pathTo('data/replay/'+key+'.gz'),join(replay,key+'.gz'));
  const {aiScreen}=await import(pathToFileURL(join(dir,'src/ai-screen.mjs')));
  const samples=[];
  const source=join(replay,files[1]+'.gz');
  async function run(s){
    if(name==='full')await utimes(source,new Date(),new Date());
    const start=performance.now(),result=await aiScreen(s);
    samples.push(performance.now()-start);
    const {fit}=await readJson(join(dir,'data/ai-fit.json'));
    assert.deepEqual(fit.model.weights,result.model.weights);
    return {result,fit};
  }
  return {run,aiScreen,samples,source};
}
try{
  const full=await instance('full'),fast=await instance('incremental');
  const distinct=new Set(),models=new Set(),checks=[];
  console.log({date,stocks:snapshot.stocks.length,priorDays:calendar.length-60});
  for(const [i,change] of [null,-7,-3,1,4,8].entries()){
    const s=structuredClone(snapshot);
    if(i){
      for(const stock of s.stocks.filter(r=>r.traded).filter((_,j)=>j%11===0)){
        stock.close=+(stock.previous*(1+change/100)).toFixed(2);
        stock.low=Math.min(stock.low,stock.close);stock.high=Math.max(stock.high,stock.close);
        stock.pct=100*(stock.close/stock.previous-1);
      }
      s.revision=digest([date,s.unified,s.indices,s.stocks]);
      const values=s.stocks.map(r=>({SECURITY_CODE:r.id.slice(2),SECURITY_NAME_ABBR:r.name,TRADE_DATE:date,
        BOARD_NAME:r.sector,CLOSE_PRICE:r.close,CHANGE_RATE:r.pct,PE_TTM:r.pe,FREE_SHARES_A:r.shares}));
      s.plan.pool=shortlistForDate(date,values,reports,calendar.slice(-60).map(d=>d.close)).pool;
    }
    const a=await (i%2?fast:full).run(s),b=await (i%2?full:fast).run(s);
    assert.deepStrictEqual(a,b);
    assert.ok(a.result.comparable,'初筛与模型特征不能对齐');
    assert.deepStrictEqual(await fast.aiScreen(s),a.result);
    checks.push([s,a.result]);
    distinct.add(digest(a));models.add(digest(a.fit.model.weights));
    console.log({i,fullMs:round(full.samples.at(-1)),incrementalMs:round(fast.samples.at(-1)),trials:a.fit.validation.trials.length,equal:true});
  }
  assert.ok(models.size>1&&distinct.size===6,'修订必须改变权重与结果');
  const median=a=>a.slice(1).sort((x,y)=>x-y)[2],sum=a=>a.reduce((x,y)=>x+y,0);
  console.log({distinct:distinct.size,models:models.size,fullMedianMs:round(median(full.samples)),incrementalMedianMs:round(median(fast.samples)),
    speedup:round(median(full.samples)/median(fast.samples)),includingFirst:round(sum(full.samples)/sum(fast.samples))});
  const concurrent=[checks[0],checks[1],checks[0],checks.at(-1)];
  const results=await Promise.all(concurrent.map(([s])=>fast.aiScreen(s)));
  assert.deepStrictEqual(results,concurrent.map(([,expected])=>expected));
  console.log('overlapping revisions equal');
  await writeFile(fast.source,'corrupt');
  await assert.rejects(fast.aiScreen(snapshot));
  console.log('corrupt history rejected');
  await copyFile(full.source,fast.source);
  assert.deepStrictEqual(await fast.aiScreen(snapshot),checks[0][1]);
  console.log('recovered after repair');
}finally{await rm(root,{recursive:true,force:true})}

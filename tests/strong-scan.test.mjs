import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createStrongScan,scanStrongStart} from '../src/strong-scan.mjs';
import market from './fixtures/market.mjs';

const days=market.history.sh600000.slice(-24).map(b=>b[0]);
const bars=days.map((day,i)=>{
  const close=i<19?8.2+i/10:[10.4,10.18,10.38,10.45,10.6][i-19];
  return [day,close-.02,close,close+.04,i===20?9.98:close-.06,i===19?250:100,null,null,0];
});
for(let i=1;i<bars.length;i++)bars[i][8]=bars[i-1][2];
function snapshot(i=19){
  const [date,open,close,high,low,lots,,,previous]=bars[i];
  const stock={id:'sh600000',name:'样本',sector:'测试',open,close,high,low,volume:lots*100,previous,traded:true,pct:100*(close/previous-1),turn:5};
  return {date,revision:date,unified:1,stocks:[stock],plan:{pool:[],sessionDates:days.slice(0,i+1)}};
}
const load=async(stock,date)=>structuredClone(bars.slice(0,days.indexOf(date)+1));

test('independent all-market funnel uses only qualifying closes and keeps failed checks separate',async()=>{
  const data=snapshot(),s=data.stocks[0];
  data.stocks.push({...s,id:'sh600001',turn:2},{...s,id:'sh600002',pct:1},{...s,id:'sh600003',turn:null});
  const calls=[];
  const {result}=await scanStrongStart(data,{load:(stock,date)=>{calls.push(stock.id);return load(stock,date)}});
  assert.deepEqual(calls,[s.id]);
  assert.deepEqual(result.funnel,{universe:4,gain:3,turn:1,verified:1,starts:1});
  assert.equal(result.rows[0].startRatio,2.5);
  assert.equal(result.rows[0].stage,'S2');
  assert.deepEqual(result.missing.map(r=>r.id),['sh600003']);
  assert.equal(result.since,data.date);
});

test('misaligned dates, volume units and corporate actions do not become launches',async()=>{
  for(const change of [a=>a.shift(),a=>a.pop(),a=>a[16][5]*=100,a=>a[18][8]-=.02,a=>a[19][5]*=100,a=>a[17][5]=null,a=>a[4][0]=days[2]]){
    const {result}=await scanStrongStart(snapshot(),{load:async(...args)=>{const a=await load(...args);change(a);return a}});
    assert.equal(result.missing.length,1);
    assert.equal(result.funnel.verified,0);
    assert.deepEqual(result.rows,[]);
  }
  const broken=snapshot();broken.plan.sessionDates.pop();
  await assert.rejects(scanStrongStart(broken,{load}),/基准交易日/);
});

test('a verified close advances the watch even after it leaves the gain filter; a missed scan can replay that watch only',async()=>{
  const prior=await scanStrongStart(snapshot(),{load});
  const next=await scanStrongStart(snapshot(20),{prior,load:async()=>{throw Error('unnecessary')}});
  assert.equal(next.result.funnel.gain,0);
  assert.equal(next.result.rows[0].stage,'S3');
  const regular=await scanStrongStart(snapshot(21),{prior:next,load});
  const gap=await scanStrongStart(snapshot(21),{prior,load});
  assert.equal(gap.result.gapDays,1);
  assert.equal(gap.result.rows[0].stage,'S4');
  assert.equal(gap.result.rows[0].pullbackDate,days[20]);
  assert.deepEqual(gap.result.rows,regular.result.rows);
  const stopped=snapshot(20);stopped.stocks[0].traded=false;
  const unavailable=await scanStrongStart(stopped,{prior,load});
  assert.equal(unavailable.result.rows.length,0);
  assert.equal(unavailable.result.missing.length,1);
});

test('retries only request missing histories, never double-count successful launches',async()=>{
  const data=snapshot();data.stocks.push({...data.stocks[0],id:'sz000002'});
  const retry=await scanStrongStart(data,{load:async(s,d)=>{if(s.id==='sz000002')throw Error('offline');return load(s,d)}});
  assert.equal(retry.result.missing.length,1);
  const calls=[];
  const {result}=await scanStrongStart(data,{retry,load:async(s,d)=>{calls.push(s.id);return load(s,d)}});
  assert.deepEqual(calls,['sz000002']);
  assert.equal(result.rows.length,2);
  assert.equal(result.funnel.starts,2);
  assert.equal(result.funnel.verified,2);
  assert.equal(result.missing.length,0);
});

async function folder(t){
  const root=await mkdtemp(join(tmpdir(),'strong-scan-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}
test('duplicate requests, process restarts and same-day revisions never advance twice',async t=>{
  const root=await folder(t);
  let data=snapshot(),calls=0;
  const service=()=>createStrongScan({root,market:()=>data,load:async(...args)=>{calls++;await wait(15);return load(...args)}});
  const scanner=service();
  await Promise.all([scanner.daily(),scanner.request('scan'),scanner.request('scan')]);
  assert.equal((await scanner.request('status')).result.rows.length,1);
  await service().daily();
  assert.equal(calls,1);
  data=snapshot(20);
  assert.equal((await scanner.request('status')).result,null);
  await scanner.daily();
  assert.equal((await scanner.request('status')).result.rows[0].stage,'S3');
  data={...data,revision:'revised'};
  data.stocks[0].volume=25000;
  assert.equal((await scanner.request('status')).result,null);
  await scanner.daily();
  const status=await scanner.request('status');
  assert.equal(status.result.rows[0].stage,'S2');
  assert.equal(status.result.since,days[19]);
  assert.equal(status.result.previousDate,days[19]);
  assert.equal(calls,1);
});

test('preview never writes and a snapshot replaced during a download cannot publish',async t=>{
  const root=await folder(t);
  let data=snapshot();
  const options={root,market:()=>data,load:async(...args)=>{data=snapshot(20);return load(...args)}};
  const preview=createStrongScan({...options,preview:true});
  assert.match((await preview.request('scan')).problem,/只读/);
  await preview.daily();
  assert.equal(data.date,days[19]);
  const scanner=createStrongScan(options);
  await scanner.daily();
  assert.deepEqual(await readdir(root),[]);
  assert.equal((await scanner.request('status')).result,null);
});
test('an older known adjustment rebases moving averages without changing the recent volume ratio',async()=>{
  const {result}=await scanStrongStart(snapshot(),{load:async(...args)=>{
    const a=await load(...args);a[8][8]=a[7][2]*.95;return a;
  }});
  const expected=bars.slice(0,20).reduce((sum,b,i)=>sum+b[2]*(i<8 ? .95 : 1),0)/20;
  assert.equal(result.rows[0].startRatio,2.5);
  assert.ok(Math.abs(result.rows[0].ma20-expected)<1e-8);
});

test('启动扫描优先共享已核验的快照原始日线，成交单位不符时重新取数',async()=>{
  const data=snapshot(),stock=data.stocks[0];
  let loads=0;
  const run=()=>scanStrongStart(data,{load:(...args)=>{loads++;return load(...args)}});
  data.history={[stock.id]:await load(stock,data.date)};
  const direct=await run();
  assert.equal(loads,0);
  assert.equal(direct.result.rows.length,1);
  data.history[stock.id].at(-1)[5]*=100;
  assert.deepEqual((await run()).result.rows,direct.result.rows);
  assert.equal(loads,1);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flowSnapshot,createFlowMonitor} from '../src/flow.mjs';

const morning='2026-12-21T09:30:12';
function input(time=morning){
  const ids=Array.from({length:12},(_,i)=>'sh'+(600000+i));
  const rows=[...ids,'sh000001'].map((id,i)=>({f13:1,f12:id.slice(2),f14:id,
    f2:10,f3:2,f64:100+i,f70:i===0?100:10,f62:i===0?-120:i,f124:Date.parse(time+'+08:00')/1000}));
  return {ids,rows};
}

test('大单与超大单按买入额合计，净流入独立排序，指数不参与',()=>{
  const s=flowSnapshot(input(),morning);
  assert.equal(s.market.length,1);
  for(const list of Object.values(s.tracked)){
    assert.equal(Object.keys(list).length,10);
    assert.ok(!list.sh000001);
  }
  assert.equal(s.tracked.inflow.sh600000.rank,1);
  assert.equal(s.tracked.inflow.sh600000.quote.inflow,200);
  assert.ok(!s.tracked.net.sh600000);
  assert.equal(s.tracked.net.sh600011.rank,1);
  const data=input();data.rows.forEach(q=>q.f62=-1);
  assert.deepEqual(flowSnapshot(data,morning).tracked.net,{});
});

test('出榜继续更新、回榜保留首次时间、趋势最多 15 次且不跨日',()=>{
  const first=flowSnapshot(input(),morning),next='2026-12-21T09:31:12';
  const data=input(next);data.rows[0].f70=0;
  let s=flowSnapshot(data,next,first);
  const out=s.tracked.inflow.sh600000;
  assert.equal(out.rank,null);assert.equal(out.priorRank,1);
  assert.deepEqual(out.trend,[200,100]);assert.equal(out.hits,1);
  for(let i=32;i<50;i++){
    const at='2026-12-21T09:'+i+':12';s=flowSnapshot(input(at),at,s);
  }
  const back=s.tracked.inflow.sh600000;
  assert.equal(back.first,'09:30');assert.equal(back.rank,1);assert.equal(back.hits,19);assert.equal(back.trend.length,15);
  const tomorrow='2026-12-22T10:00:00';
  const reset=flowSnapshot(input(tomorrow),tomorrow,s);
  assert.equal(reset.samples,1);assert.equal(reset.tracked.inflow.sh600000.first,'10:00');
});

test('过滤时间错误、缺失资金和非交易时段，覆盖不足不发布',()=>{
  for(const patch of [{f124:0},{f124:input().rows[0].f124+60},{f64:'-'},{f2:0},{f70:-1}]){
    const data=input();Object.assign(data.rows[0],patch);
    assert.throws(()=>flowSnapshot(data,morning),/覆盖/);
  }
  assert.throws(()=>flowSnapshot(input(),'2026-12-21T09:32:00'),/覆盖/);
  for(const at of ['2026-12-21T12:00:00','2026-12-21T15:01:00','2026-12-20T13:08:00']){
    assert.throws(()=>flowSnapshot(input(at),at),/非交易/);
  }
});

test('只在交易时段按分钟运行，重启去重、失败留存、恢复后续采',async()=>{
  let time=morning,saved=null,calls=0,fail=false;
  const start=()=>createFlowMonitor({stocks:()=>[],now:()=>time,load:async()=>saved,save:async s=>{saved=s},
    fetchData:async()=>{calls++;if(fail)throw Error();return input(time)}});
  let job=await start();await Promise.all([job.tick(),job.tick()]);
  job=await start();await job.tick();assert.equal(calls,1);
  time='2026-12-21T09:31:01';fail=true;await job.tick();assert.match(job.status().warning,/缺失/);
  assert.equal(job.status().snapshot.at,morning);
  time='2026-12-21T11:31:00';await job.tick();assert.equal(calls,2);assert.ok(!job.status().active);
  time='2026-12-21T13:00:01';fail=false;await job.tick();assert.equal(job.status().warning,'');
  assert.equal(saved.samples,2);
  time='2026-12-22T08:00:00';await job.tick();assert.equal(calls,3);assert.equal(job.status().snapshot,null);
});

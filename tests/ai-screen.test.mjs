import {test} from 'node:test';
import assert from 'node:assert/strict';
import {features,ranks,rankIC,ridge,train,label,observation,validate,stableLeaders} from '../src/ai-screen.mjs';

test('rank IC uses average ranks for ties and omits constant samples',()=>{
  assert.deepEqual(ranks([7,7,1]),[.5,.5,-1]);
  assert.equal(rankIC([2,2,1],[3,3,4]),-1);
  assert.equal(rankIC([2,2],[3,4]),null);
});
test('ridge solves the penalized normal equations for correlated variables',()=>{
  const rows=[{x:[1,2],y:3},{x:[2,1],y:2},{x:[0,1],y:1}];
  const [a,b]=ridge(rows,2);
  assert.ok(Math.abs(7*a+4*b-7)<1e-12);
  assert.ok(Math.abs(4*a+8*b-9)<1e-12);
});
test('training ends six sessions before each signal, pending labels cannot change the fit',()=>{
  const days=Array.from({length:150},(_,i)=>({date:i,examples:[{x:[1],y:1}]}));
  assert.equal(train(days,84),null);
  const original=train(days,140);
  assert.deepEqual([original.start,original.end,original.days],[15,134,120]);
  assert.deepEqual(original.halves.map(h=>[h.start,h.end]),[[15,74],[75,134]]);
  for(const day of days.slice(135))day.examples[0].y=-100;
  assert.deepEqual(train(days,140),original);
});
test('label uses only t+2 to t+6 changes, missing quotes are never zero',()=>{
  const day={rows:[{id:'sz000001'},{id:'sz000002'}]};
  const changes=[50,10,-10,0,0,0].map(n=>new Map([['000001',n],['000002',n]]));
  changes[4].delete('000002');
  label(day,changes);
  assert.ok(Math.abs(day.rows[0].outcome+1)<1e-12);
  assert.equal(day.rows[1].outcome,null);
  assert.throws(()=>label(day,changes.slice(1)),/不完整/);
});
test('empty or discontinuous factor history is not a low volatility observation',()=>{
  const s={id:'sh600001',growth:1,revenueGrowth:1,pe:5,cap:1e9,strength:1,pct:1};
  const history=Array.from({length:20},()=>new Map([['600001',1]]));
  const [row]=features([s],history);
  assert.equal(row.raw[8],0);
  assert.equal(row.direction,null);
  assert.equal(features([{...s,cap:null}],history).length,0);
  history[0].clear();
  assert.equal(features([s],history).length,0);
});
test('双期确认拒绝分段反向、跨行业高联动、零波动和分段样本不足',()=>{
  const model={halves:[{weights:[1,0]},{weights:[0,1]}]};
  const rows=[[1,0],[0,1],[1,0],null,[0,1],[-1,0]].map((direction,id)=>({
    id,sector:String(id),score:1,x:[1,id===1?-1:1],direction}));
  const {picks,rejected}=stableLeaders(rows,model);
  assert.deepEqual(picks.map(r=>r.id),[0,4,5]);
  assert.deepEqual(rejected.map(r=>r.id),[1,2,3]);
  assert.deepEqual(picks.map(r=>r.maxCorrelation),[null,0,0]);
  assert.equal(stableLeaders(rows,{halves:[null,model.halves[1]]}).ready,false);
});
test('双期名单先确定再核对行情和风险，缺价不递补，不改变原模型',()=>{
  const {data,fit}=fixture();
  fit.model.halves=[fit.model,fit.model].map(m=>({weights:m.weights}));
  fit.rows.forEach((row,i)=>row.direction=fit.rows.map((_,j)=>Number(i===j)));
  const baseline=observation(data,fit);
  assert.equal(baseline.stable.candidates.length,3);
  data.plan.notices.sh600000='risk';data.stocks[2].amount=null;
  const {stable}=observation(data,fit);
  assert.deepEqual(stable.candidates.map(s=>s.id),['sh600004']);
  assert.equal(stable.excluded.length,2);
  assert.equal(stable.candidates[0].clear,false);
});
test('双期与原始排名只比较同日满三只且收益齐全的样本',()=>{
  const {fit}=fixture();
  const days=Array.from({length:135},(_,date)=>({date,close:100+date,examples:[{x:[1],y:1}],
    rows:fit.rows.map((r,i)=>({...r,x:[i],outcome:i,direction:fit.rows.map((_,j)=>Number(i===j))}))}));
  for(const r of days[128].rows)r.direction=[1];
  const v=validate(days);
  assert.equal(v.trials.at(-1).stable,null);
  // The original fit is ready at index 85. The older half needs 40 days, first available at 105.
  assert.equal(v.trials.find(t=>t.stable!==null).date,105);
  assert.equal(v.comparison.n,128-105);
  assert.equal(v.comparison.original,v.comparison.stable);
  assert.equal(v.comparison.changed,0);
  assert.equal(v.comparison.cohorts.reduce((n,g)=>n+g.n,0),v.comparison.n);
});
function fixture(){
  const date='2026-12-23';
  const pool=Array.from({length:12},(_,i)=>({id:'sh'+(600000+i),sector:String(Math.floor(i/2)),
    close:10,period:'2026-09-30',disclosed:'2026-10-29'}));
  const stocks=pool.map(s=>({...s,name:'样本',volume:1000,amount:20000,turn:.35,low:9}));
  const data={date,plan:{date,pool,notices:{},risk:{cap:0}},stocks,picks:[]};
  const rows=pool.map((s,i)=>({...s,score:1-i/20,raw:Array(9).fill(i),x:Array(9).fill(1)}));
  return {data,fit:{rows,model:{weights:Array(9).fill(.1)}}};
}
test('sector cap, unknown notices and no replacement after risk or liquidity checks',()=>{
  const {data,fit}=fixture();
  data.plan.notices.sh600002='risk';
  data.stocks[4].turn=15;
  const before=structuredClone(data),result=observation(data,fit);
  assert.deepEqual(result.candidates.map(c=>c.id),['sh600000']);
  assert.equal(result.candidates[0].clear,false);
  assert.deepEqual(result.excluded.map(c=>c.id),['sh600002','sh600004']);
  assert.deepEqual(data,before);
  data.stocks[0].close=11;
  assert.equal(observation(data,fit).candidates.length,0);
});
test('no positive scores means no candidates, even with good liquidity',()=>{
  const {data,fit}=fixture();
  for(const row of fit.rows)row.score=0;
  assert.deepEqual(observation(data,fit).candidates,[]);
});
test('a stale plan or same-day disclosure cannot enter a live list',()=>{
  const {data,fit}=fixture();
  data.plan.pool[0].disclosed=data.date;
  assert.equal(observation(data,fit).comparable,false);
  data.plan.date='2026-12-22';
  assert.throws(()=>observation(data,fit),/日期/);
});
test('walk forward aligns benchmarks and does not replace an unpriced winner',()=>{
  const {fit}=fixture();
  const days=Array.from({length:92},(_,date)=>({date,close:100+date,examples:[{x:[1],y:1}],
    rows:fit.rows.map((r,i)=>({...r,x:[i],outcome:i}))}));
  const v=validate(days);
  assert.equal(v.trials.length,1);
  assert.deepEqual([v.trials[0].date,v.trials[0].entry,v.trials[0].exit],[85,86,91]);
  assert.equal(v.top,9);
  assert.equal(v.lowVol,2);
  assert.equal(v.ic,1);
  assert.ok(Math.abs(v.benchmark-500/186)<1e-12);
  days[85].rows.at(-1).outcome=null;
  assert.equal(validate(days).top,null);
});
test('five offsets partition the original sessions even when a signal is skipped',()=>{
  const {fit}=fixture();
  const days=Array.from({length:110},(_,date)=>({date,close:100+date,examples:[{x:[1],y:1}],
    rows:fit.rows.map((r,i)=>({...r,x:[i],outcome:i}))}));
  const full=validate(days);
  days[98].rows.at(-1).outcome=null;
  const withGap=validate(days);
  assert.equal(withGap.cohorts.reduce((n,g)=>n+g.n,0),withGap.trials.length);
  assert.equal(withGap.cohorts[0].n,full.cohorts[0].n-1);
  assert.deepEqual(withGap.cohorts.slice(1),full.cohorts.slice(1));
  assert.ok(withGap.cohorts.every(g=>g.delta===7&&g.wins===g.n));
});

test('同日修订重新验证刚到期信号，退回缺价或重新补全不沿用上次结果',()=>{
  const {fit}=fixture();
  const days=Array.from({length:110},(_,date)=>({date,close:100+date,examples:[{x:[1],y:1}],
    rows:fit.rows.map((r,i)=>({...r,x:[i],outcome:i}))}));
  const history=new Map(),before=validate(days,history);
  const winner=days.at(-7).rows.at(-1);
  winner.outcome=null;
  const missing=validate(days,history);
  assert.equal(missing.trials.length,before.trials.length-1);
  assert.deepEqual(missing,validate(days));
  winner.outcome=42;
  const corrected=validate(days,history);
  assert.equal(corrected.trials.at(-1).top,(42+9+7)/3);
  assert.deepEqual(corrected,validate(days));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {simulate,report} from '../src/model.mjs';
import {shortlist} from '../src/market.mjs';
import snapshot from './fixtures/market.mjs';
const rows=Array.from({length:23},(_,i)=>[String(i),99,100,102,98,10000]);
rows[20]=['signal',99,101,102,98,10000];
rows[21]=['entry',100.5,101,102,99,10000];
rows[22]=['exit',100,99,101,98,10000];
test('次日触价按限价模拟；当日浮盈不等于可卖出获利',()=>{
 const t=simulate(rows,20);assert.equal(t.fill,100);assert.ok(t.day>0);assert.ok(Math.abs(t.next+1.15)<1e-8);
});
test('低开按开盘价；未触价或一字行情不成交',()=>{
 const copy=structuredClone(rows);copy[21][1]=99;assert.equal(simulate(copy,20).fill,99);
 copy[21]=['entry',101,101,102,100.5,10000];assert.equal(simulate(copy,20),null);
 copy[21]=['entry',99,99,99,99,10000];assert.equal(simulate(copy,20),null);
});
test('只纳入通过当日核验和样本门槛的候选，按评分排序',()=>{
 const r=report(snapshot),pool=shortlist(snapshot.stocks);
 const eligible=Object.entries(r.analysis).filter(([,x])=>x?.eligible);
 assert.equal(r.picks.length,3);
 assert.equal(r.picks.length,Math.min(3,eligible.length));
 for(const [i,id] of r.picks.entries()){
  const s=pool.find(s=>s.id===id),a=r.analysis[id];
  assert.equal(r.history[id].at(-1)[0],r.date);assert.ok(a.buy<s.close&&a.buy>0);
  assert.ok(a.trades.length>=12&&a.trades.every(t=>t.date<t.exit&&t.exit<=r.date));
  if(i)assert.ok(r.analysis[r.picks[i-1]].score>=a.score);
  console.log(id,s.name,s.close,a.buy,a.trades.length,a.trades.filter(x=>x.day>0).length,a.trades.filter(x=>x.next>0).length);
 }
});

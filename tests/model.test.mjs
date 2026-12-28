import test from 'node:test';
import assert from 'node:assert/strict';
import {simulate,report,exitOrder,analyse,selectPicks,adjusted} from '../src/model.mjs';
import snapshot from './fixtures/market.mjs';

const rows=Array.from({length:23},(_,i)=>[String(i),99,100,102,98,10000]);
rows[20]=['signal',99,101,102,98,10000];
rows[21]=['entry',100.5,101,115,89,10000];
rows[22]=['exit',100,109,111,98,10000];
test('入场日即使同时触及两线，也只能从下个交易日起退出',()=>{
  const t=simulate(rows,20);
  assert.equal(t.fill,100);
  assert.equal(t.exit,'exit');
  assert.equal(t.reason,'profit');
  assert.ok(Math.abs(t.next-9.85)<1e-8);
});
test('低开按开盘买，未触价、一字行情或买入日除权不成交',()=>{
  const copy=structuredClone(rows);
  copy[21][1]=99;
  assert.equal(simulate(copy,20).fill,99);
  for(const bar of [['entry',101,101,102,100.5,1],['entry',99,99,99,99,1],['entry',97,98,99,96,1,0,0,98]]) {
    copy[21]=bar;
    assert.equal(simulate(copy,20),null);
  }
});
test('同日双触按先止损，开盘越线按开盘成交，到期遇一字顺延',()=>{
  const bar=['d',100,99,111,94,1];
  assert.deepEqual(exitOrder(bar,100,2),{reason:'loss',sell:95,ambiguous:true});
  assert.equal(exitOrder(['d',91,100,111,90,1],100,2).sell,91);
  assert.equal(exitOrder(['d',111,99,112,90,1],100,2).sell,111);
  assert.equal(exitOrder(['d',101,101,101,101,1],100,20),null);
  assert.equal(exitOrder(['d',101,102,104,100,1],100,21).reason,'timeout');
  assert.equal(simulate(rows.slice(0,22),20).reason,'open');
});
test('已平仓技术信号互不重叠，缺少风控快照时暂停精选',()=>{
  const {trades,withoutBest}=analyse(snapshot.history.sh600000);
  const returns=trades.map(t=>t.next).sort((a,b)=>b-a);
  assert.ok(Math.abs(withoutBest-returns.slice(1).reduce((a,b)=>a+b,0)/(returns.length-1))<1e-10);
  assert.ok(trades.length>=5);
  assert.ok(trades.every((t,i)=>!i || t.exit<trades[i-1].date));
  assert.deepEqual(report({...snapshot,plan:null}).picks,[]);
});
test('最佳一笔敏感性检查先剔除再限行业，公告、暂停和正式结果不受影响',()=>{
  const plan={risk:{cap:15},notices:{a:'clear',b:'clear',c:'risk',d:'clear'}};
  const ranking={ranked:['a','b','c','d'],analysis:{a:{sector:'1',withoutBest:0},b:{sector:'1',withoutBest:1},
    c:{sector:'2',withoutBest:1},d:{sector:'3',withoutBest:null}}};
  assert.deepEqual(selectPicks(plan,ranking,true),['b']);
  assert.deepEqual(selectPicks(plan,ranking),['a','d']);
  plan.risk.cap=0;
  assert.deepEqual(selectPicks(plan,ranking,true),[]);
});
test('快速计算遇除权仍按信号时点复权，信号日之前的指标与复权后直接计算一致',()=>{
  const bars=structuredClone(snapshot.history.sh600000);
  bars.at(-8)[8]=bars.at(-9)[2]*.95;
  const direct=analyse(adjusted(bars)),raw=analyse(bars);
  for(const k of ['buy','ma5','ma20','gain','volRatio','atr','valid'])assert.equal(raw[k],direct[k]);
});
test('综合分与行业约束、公告缺失、风险公告和暂停开仓均有效',()=>{
  const data=structuredClone(snapshot);
  const result=report(data);
  assert.equal(result.picks.length,3);
  assert.ok(result.picks.every(id=>result.analysis[id].score>=65 && result.analysis[id].weight===15));
  data.plan.pool[1].sector=data.plan.pool[0].sector;
  data.plan.notices.sh600002='risk';
  delete data.plan.notices.sh600003;
  assert.equal(report(data).picks.length,1);
  data.plan.risk.cap=0;
  assert.deepEqual(report(data).picks,[]);
});
test('手续费敏感性对照只提高模拟止盈门槛，主策略保留价格涨幅 10%',()=>{
  const bar=['d',100,106,110,99,1];
  assert.equal(exitOrder(bar,100,2).sell,110);
  assert.equal(exitOrder(bar,100,2,true),null);
  assert.equal(exitOrder(['d',100,106,111,99,1],100,2,true).sell,110.15);
});

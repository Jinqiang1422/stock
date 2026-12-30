import test from 'node:test';
import assert from 'node:assert/strict';
import {simulate,report,exitOrder,analyse,selectPicks,adjusted,swingLevels,swingExit} from '../src/model.mjs';
import {trackClose} from '../src/swing-track.mjs';
import {candles,evaluateDay} from '../src/strategy.mjs';
import snapshot from './fixtures/market.mjs';

test('公告前后复用同一次排名，重新分配仓位不污染前次结果，行情或候选池更换时失效',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({data:{list:[],total_hits:0}}));
  const {date,plan,history}=structuredClone(snapshot);
  const explicit=await evaluateDay(plan,new Map(Object.entries(history)),{persist:false,includeRanking:true});
  const pick=explicit.ranking.ranked[0];
  assert.equal(report({date,...explicit}).analysis[pick].trades,explicit.ranking.analysis[pick].trades);
  assert.equal(explicit.ranking.analysis[pick].eligible,false);
  const day=await evaluateDay(plan,new Map(Object.entries(history)),{persist:false});
  const first=report({date,...day}),id=first.picks[0];
  assert.equal(first.picks.length,3);
  day.plan.notices[id]='risk';
  day.plan.risk.cap=15;
  const revised=report({date,...day});
  assert.equal(revised.analysis[id].trades,first.analysis[id].trades);
  assert.ok(Object.isFrozen(revised.analysis[id].trades));
  assert.equal(revised.analysis[id].eligible,false);
  assert.equal(revised.analysis[revised.picks[0]].weight,5);
  assert.equal(first.analysis[id].weight,15);
  const replacement={...day.history,[id]:[]};
  assert.equal(report({date,...day,history:replacement}).analysis[id],undefined);
  day.plan.pool.find(item=>item.id===id).shares=1;
  assert.equal(report({date,...day}).analysis[id],undefined);
});

const rows=Array.from({length:23},(_,i)=>[String(i),99,100,102,98,10000]);
test('个股停牌日被过滤后，不能顺延买入或凑满五笔准入样本',async t=>{
  const id='sh600000',bars=structuredClone(snapshot.history[id].slice(-122));
  const close=bars[20][2];
  bars[21]=[bars[21][0],close,close,close,close,0];
  bars[22][4]=close-.12;
  t.mock.method(globalThis,'fetch',async url=>url.endsWith('qfq.js')
    ?new Response('var sh600000qfq={"data":[{"d":"2020-01-01","f":1}]}')
    :Response.json(bars.map(([day,open,close,high,low,v])=>({day,open,close,high,low,volume:v*100}))));
  const filtered=await candles(id,snapshot.date,false);
  for(const history of [bars,filtered]){
    assert.equal(simulate(history,20),null);
    assert.equal(analyse(history).trades.length,4);
    assert.deepEqual(report({...snapshot,history:{[id]:history}}).picks,[]);
  }
});
test('周末和休市不作停牌，委托只在下一个市场交易日有效',()=>{
  const dated=structuredClone(rows);
  dated[20][0]='2026-09-30';
  dated[21][0]='2026-10-08';
  dated[22][0]='2026-10-09';
  assert.equal(simulate(dated,20).fill,100);
  dated[21][0]='2026-10-09';
  dated[22][0]='2026-10-12';
  assert.equal(simulate(dated,20),null);
});
test('基准区间内缺少对应交易日时，不按个股日线推断成交',()=>{
  const dated=structuredClone(rows);
  dated[20][0]='2026-11-02';
  dated[21][0]='2026-11-03';
  dated[22][0]='2026-11-04';
  const sessions=new Map([['2026-11-02',0],['2026-11-04',1]]);
  assert.equal(simulate(dated,20,sessions),null);
});
test('持有期按市场交易日计，停牌期间到期则复牌退出',()=>{
  const dated=structuredClone(rows);
  dated[20][0]='2026-11-02';
  dated[21][0]='2026-11-03';
  dated[22]=['2026-12-01',100,100,101,99,1];
  assert.equal(simulate(dated,20).age,21);
  assert.equal(simulate(dated,20).reason,'timeout');
});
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
test('原版手续费敏感性对照只提高模拟止盈门槛',()=>{
  const bar=['d',100,106,110,99,1];
  assert.equal(exitOrder(bar,100,2).sell,110);
  assert.equal(exitOrder(bar,100,2,true),null);
  assert.equal(exitOrder(['d',100,106,111,99,1],100,2,true).sell,110.15);
});

test('低波动优先，原评分只用于准入，强行业试仓不能选入其他行业或改变原版',()=>{
  const d=structuredClone(snapshot),r=report(d);
  assert.deepEqual(r.picks,['sh600002','sh600001','sh600000']);
  assert.deepEqual(r.strategy.originalPicks,[...r.picks].reverse());
  d.plan.risk={...d.plan.risk,cap:15,originalCap:0,trialSectors:[{sector:'行业1'}]};
  const trial=report(d);
  assert.deepEqual(trial.picks,['sh600001']);
  assert.equal(trial.analysis.sh600001.weight,5);
  assert.deepEqual(trial.strategy.originalPicks,[]);
  delete d.plan.notices.sh600001;
  assert.deepEqual(report(d).picks,[]);
  d.plan.risk={cap:0,originalCap:15};
  assert.deepEqual(report(d).picks,[]);
  assert.equal(report(d).strategy.originalPicks.length,2);
});
test('2 ATR 止损向上取整，最大距离 5%，跟踪必须使用此前完成的高点',()=>{
  assert.equal(swingLevels(100,1.112).lower,97.78);
  assert.equal(swingLevels(10.01,5).lower,9.51);
  assert.throws(()=>swingLevels(10,null));
  const p={fill:100,cost:100,atr:2,age:1};
  assert.equal(swingExit(['d1',102,103,120,93,1],p),null);
  assert.equal(p.peakRatio,1.03);
  p.age++;
  assert.equal(swingExit(['d2',102,110,115,101,1],p),null);
  p.age++;
  assert.deepEqual(swingExit(['d3',111,125,126,109,1],p),{reason:'trail',sell:110.4,stop:110.4});
  assert.equal(swingExit(['d3',94,125,126,91,1],p).sell,94);
});
test('跟踪止盈开盘成交、除权、停牌、一字及到期顺延',()=>{
  const p={fill:100,cost:100,atr:2,age:1};
  assert.equal(swingExit(['d1',100,109,110,94,1],p),null);
  p.cost=50;p.age=2;
  assert.equal(swingExit(['d2',54,53,55,51,1],p).sell,52.8);
  p.age=20;
  assert.equal(swingExit(null,p),null);
  assert.equal(swingExit(['d3',53,53,53,53,1],p),null);
  p.age++;
  assert.equal(swingExit(['d4',54,54,55,53,1],p).reason,'timeout');
});
test('往期精选按日独立跟踪，刷新不重算天数，缺失行情明确停止推算',()=>{
  const base={id:'sh600000',name:'样本',previous:101,traded:true,open:100,close:108,high:112,low:94,volume:100};
  const day=(date,s)=>({date,stocks:[s],picks:[],strategy:{}});
  const prior={pending:[{id:base.id,limit:100,previous:101,signal:'d0',atr:2}],rows:[]};
  const first=trackClose(day('d1',base),prior);
  assert.deepEqual(first,trackClose(day('d1',base),prior));
  assert.equal(first.rows[0].lower,107.52);
  const next=trackClose(day('d2',{...base,previous:108,open:105}),first);
  assert.equal(next.rows[0].reason,'trail');
  assert.equal(next.rows[0].sell,105);
  assert.equal(trackClose(day('d3',base),next).rows.length,0);
  assert.equal(trackClose({...day('d2',base),stocks:[]},first).rows[0].state,'missing');
  assert.equal(trackClose(day('d1',{...base,traded:false}),prior).rows[0].state,'unfilled');
});

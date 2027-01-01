import test from 'node:test';
import assert from 'node:assert/strict';
import {crossSection} from '../src/pulse.mjs';
import {portfolio} from '../src/backtest.mjs';
import {quality,previousHigh,risingList,alternatives,markEvents,eventSummary,paired} from '../scripts/decision-replay.mjs';

const date=i=>new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10);
const id='sh600001',stock={id,sector:'设备',name:'甲',close:11,quality:true};
const window=Array.from({length:21},(_,i)=>({date:date(i+9)}));
const risk={cap:15};
const bars=Array.from({length:30},(_,i)=>[date(i),10,i===29?11:10,i===29?11:10.2,9.8,500,null,null,10]);
const decide=rows=>alternatives(window,[stock],risk,new Map([[id,rows]]));

test('只从当日热门行业的上升股取样，不用行业榜首或未来新股补名单',()=>{
  const days=window.map(({date})=>crossSection(date,Array.from({length:10},(_,i)=>({
    id:'sh60000'+i,name:'样本'+i,sector:i<5?'设备':'材料',close:11,
    pct:i===1?3:i<5?1:i===5?.5:-2,pe:25
  }))));
  assert.deepEqual(risingList(days.slice(1),new Map()),[]);
  const rows=risingList(days,new Map());
  assert.deepEqual(rows.map(s=>s.id),[id]);
  assert.equal(rows[0].quality,null);
});

test('财报只取已披露的最近一期，缺值、超过230天和同日披露均不补成通过',()=>{
  const old={period:'2025-12-31',disclosed:'2026-03-15',profit:5,growth:2,revenueGrowth:0,cashPerShare:1};
  const next={...old,period:'2026-03-31',disclosed:'2026-04-23',growth:-2};
  assert.equal(quality('2026-04-23',60,[next,old]),true);
  assert.equal(quality('2026-04-23',20,[next]),null);
  assert.equal(quality('2026-04-24',20,[next,old]),false);
  assert.equal(quality('2026-04-24',60.01,[old]),false);
  assert.equal(quality('2026-04-24',20,[{...next,growth:null},old]),null);
  assert.equal(quality('2026-08-20',20,[old]),null);
});

test('正式择时和试仓行业约束两组，原始信号与可执行子样本分开计数',()=>{
  const other={...stock,id:'sz000002',sector:'软件',quality:false};
  const rows=[other,stock,{...stock,id:'sh600003'}],series=new Map([[id,bars]]);
  const stop=alternatives(window,rows,{cap:0},series);
  assert.equal(stop.groups.Braw.length,3);
  assert.deepEqual(stop.groups.B,[]);
  assert.deepEqual(stop.picks.B,[]);
  const trial=alternatives(window,rows,{...risk,trialSectors:[{sector:'软件'}]},series);
  assert.deepEqual(trial.groups.Btop,[other]);
  assert.deepEqual(trial.groups.D,[]);
  assert.deepEqual(trial.picks.B,[]);
  const allowed=alternatives(window,rows,risk,series);
  assert.deepEqual(allowed.groups.Btop,[other,stock]);
  assert.deepEqual(allowed.picks.B.map(s=>s.id),[id]);
  assert.equal(allowed.picks.B[0].weight,5);
  assert.equal(decide(bars.filter((_,i)=>i!==20)).picks.Br.length,0);
});

test('突破比较前20收盘，不读未来复权、缺日或未来高点；追涨与回踩共用名单',()=>{
  const today=decide(bars);
  assert.equal(today.picks.Bx[0].limit,12.1);
  assert.equal(today.picks.Br[0].limit,10);
  assert.deepEqual(today.picks.Bx.map(p=>p.id),today.picks.Br.map(p=>p.id));
  assert.deepEqual(decide([...bars,[date(30),5,6,7,4,100,null,null,5]]),today);
  const tie=bars.with(20,[date(20),10,11,11,9.9,100]).with(21,bars[21].with(8,11));
  assert.equal(decide(tie).picks.B.length,1);
  assert.equal(decide(tie).picks.Bx.length,0);
  const split=bars.map((b,i)=>i===29?b:[b[0],20,20,20,19,500,null,null,20]);
  assert.equal(decide(split).picks.Br[0].limit,10);
});

test('逐信号配对仅看次日，跳空给开盘改善，一字、除权、缺档和期末不伪造成交',()=>{
  const {picks}=decide(bars);
  const days=Array.from({length:7},(_,i)=>({formal:{date:date(29+i)},picks}));
  const series=new Map([[id,[...bars,[date(30),11,11,12,10,100],[date(31),9,10,11,9,100],
    [date(32),11,11,12,10.5,100],[date(33),10,10,10,10,100],[date(34),10,10,11,9,100,null,null,9]]]]);
  const {meanSaving,...counts}=paired(days,series,'Bx');
  assert.deepEqual(counts,{signals:7,pending:1,missing:1,chase:3,pullback:2,gap:1,both:2});
  assert.ok(Math.abs(meanSaving-50/11)<1e-9);
});

test('回踩委托次日失效，买入当日不止损，后日跳空以开盘价退出并扣费',()=>{
  const {picks}=decide(bars);
  const inputs=[29,30,31].map(i=>({date:date(i),risk,close:100,missing:0,picks:i===29?picks.Br:[]}));
  const simulate=low=>portfolio(inputs,new Map([[id,[...bars,[date(30),11,10.5,12,low,100,null,null,11],
    [date(31),8,8,9,7,100,null,null,10.5]]]]),{dynamic:true});
  const filled=simulate(8);
  assert.equal(filled.trades[0].fill,10);
  assert.equal(filled.trades[0].age,2);
  assert.equal(filled.trades[0].sell,8);
  assert.ok(Math.abs(filled.trades[0].net+20.15)<1e-8);
  assert.equal(simulate(10.2).unfilled,1);
  assert.equal(simulate(10.2).trades.length,0);
});

test('从次日收盘计5日，剔除缺测路径，未满期单列，对照只配对共同日期',()=>{
  const days=[],sections=[];
  for(let i=0;i<=7;i++){
    days.push({groups:{A:i===0?[id]:[],B:i===0?[id,'other','missing']:[id]},labels:{}});
    const stocks=new Map([[id,{pct:i===1?50:i===6?10:0}],['other',{pct:0}]]);
    if(i!==3)stocks.set('missing',{pct:25});
    sections.push({close:i>=6?105:100,stocks});
    markEvents(days,sections);
    if(i<6)assert.equal(days[0].labels[5],undefined);
  }
  const {A,B}=eventSummary(days);
  assert.ok(Math.abs(A[5].dayMean-10)<1e-9);
  assert.ok(Math.abs(A[5].dayExcess-5)<1e-9);
  assert.equal(B[5].missing,1);
  assert.equal(B[5].n,3);
  assert.equal(B[5].immature,6);
  assert.equal(B[5].vsA.dates,1);
  assert.ok(Math.abs(B[5].vsA.mean+5)<1e-9);
  assert.equal(B[20].n,0);
  assert.equal(B[20].dayMean,null);
});

test('只有收盘截面时按20次涨跌反推前高，最早一个高点不可漏算',()=>{
  const sample=window.map(({date},i)=>({date,stocks:new Map([[id,{pct:i===1?-10:i===20?10:0}]])}));
  assert.ok(Math.abs(previousHigh(sample,id)-1/.99)<1e-9);
  sample[1].stocks.set(id,{pct:0});
  assert.ok(Math.abs(previousHigh(sample,id)-1/1.1)<1e-9);
  assert.equal(previousHigh(sample.slice(1),id),null);
  sample[3].stocks.clear();
  assert.equal(previousHigh(sample,id),null);
});

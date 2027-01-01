import test from 'node:test';
import assert from 'node:assert/strict';
import {createMonitor} from '../src/monitor.mjs';
import {replay} from '../src/ledger.mjs';

const id='sh600000',stock={id,name:'示例',close:13},day='2026-12-16';
const old={id,name:'示例',cost:10,bought:'2026-12-14'};
function fixture(value=null,overrides={}){
  let stored=structuredClone(value);
  const storage={load:async()=>structuredClone(stored),save:async data=>{stored=structuredClone(data)}};
  return ()=>createMonitor({storage,stocks:()=>[stock],now:()=>day+'T18:00:00',marketDate:()=>day,bound:async()=>false,...overrides});
}
const status=m=>m.request({op:'status'});
const plan={reason:'订单增长',days:3,invalid:'核心订单取消'};
const order=(side,price,qty,date,fee=0)=>({op:'trade',side,id,price,qty,date,fee,...(side==='sell'?{}:{plan})});
async function record(m,input){
  const result=await m.request({...input,revision:(await status(m)).revision});
  assert.ok(!result.problem,result.problem);
  return result;
}
const daily={op:'observe',id,date:day,decision:'hold',reason:'订单仍在履约',plan};
test('建仓和每日观察校验必填项，旧仓待补，观察不改账或触发报价',async()=>{
 const m=await fixture()();
 for(const bad of [undefined,null,{...plan,reason:' '},{...plan,invalid:'\n'},{...plan,days:0},{...plan,days:1.5}]){
   assert.ok((await m.request({...order('buy',10,100,day),plan:bad,revision:0})).problem);
 }
 assert.ok((await m.request({...daily,revision:0})).problem);
 const prior={...old,key:'first',side:'buy',date:old.bought,price:10,qty:100,fee:0,reason:'最初理由'};
 let calls=0;
 const open=fixture({rows:[old],trades:[prior]},{now:()=>day+'T10:00:00',getQuotes:async()=>{calls++;return new Map()}});
 const held=await open(),before=await status(held);
 assert.equal(before.rows[0].observation.plan,null);
 assert.equal(before.rows[0].observation.initialReason,'最初理由');
 for(const bad of [{decision:''},{decision:'maybe'},{reason:'  '},{reason:'长'.repeat(201)},{plan:null},{date:old.bought},{revision:undefined}]){
   assert.ok((await held.request({...daily,revision:0,...bad})).problem);
 }
 assert.deepEqual(await status(held),before);
 await record(held,daily);
 assert.equal(calls,0);
 assert.ok((await held.request({...daily,revision:0})).problem);
 const after=await status(await open());
 assert.deepEqual(after.trades,before.trades);
 assert.deepEqual(after.summary,before.summary);
 assert.deepEqual(held.positions(),[old]);
 assert.equal(after.rows[0].observation.today.reason,daily.reason);
});
test('同日更新、次日留空、加仓不重置期限，清仓和撤销保留独立的观察历史',async()=>{
 let date=day;
 const open=fixture(null,{now:()=>date+'T18:00:00',marketDate:()=>date}),m=await open();
 await record(m,order('buy',10,100,old.bought));
 assert.equal(m.positions({includeQty:true})[0].qty,100);
 assert.ok(!('qty' in m.positions()[0]));
 await record(m,daily);
 await record(m,{...daily,decision:'exit',reason:'预期落空'});
 const added=await record(m,order('buy',11,100,day));
 const o=added.rows[0].observation;
 assert.equal(o.count,1);assert.equal(o.today.decision,'exit');assert.equal(o.held,3);
 assert.equal(o.start,old.bought);assert.equal(added.rows[0].qty,200);
 date='2026-12-17';
 const next=(await status(m)).rows[0].observation;
 assert.equal(next.today,null);assert.equal(next.lastDate,day);assert.equal(next.held,4);
 assert.ok((await m.request({...daily,revision:added.revision})).problem);
 await record(m,{...daily,date,plan:{...plan,days:4}});
 const partial=await record(m,order('sell',11,100,date));
 assert.equal(partial.rows[0].observation.count,2);
 const sold=await record(m,order('sell',11,100,date));
 const reloaded=await open();
 const history=await reloaded.request({op:'journals',id});
 assert.deepEqual(history.journals[0].entries.map(e=>[e.date,e.plan.days]),[[date,4],[day,3]]);
 const undo=await record(reloaded,{op:'void',id,key:sold.trades[0].key});
 assert.equal(undo.rows[0].observation.today.reason,daily.reason);
 await record(reloaded,order('sell',11,100,date));
 const reopened=await record(reloaded,{...order('buy',11,100,date),plan:{...plan,reason:'重新评估'}});
 assert.equal(reopened.rows[0].observation.today,null);
 assert.equal(reopened.rows[0].observation.held,1);
 assert.equal((await reloaded.request({op:'journals'})).journals.length,2);
});
test('旧持仓先写观察再补录股数、补记更早买入后仍保留记录',async()=>{
 const m=await fixture([old])();
 await record(m,daily);
 const filled=await record(m,{...order('opening',10,100,old.bought),plan:undefined});
 assert.equal(filled.rows[0].observation.today.reason,daily.reason);
 const n=await fixture()();
 await record(n,order('buy',10,100,'2026-12-15'));
 await record(n,daily);
 const earlier=await record(n,order('buy',10,100,old.bought));
 assert.equal(earlier.rows[0].observation.held,3);
 assert.equal(earlier.rows[0].observation.today.reason,daily.reason);
 const restored=await record(n,{op:'void',id,key:earlier.trades.at(-1).key});
 assert.equal(restored.rows[0].observation.today.reason,daily.reason);
});
test('原持仓不猜股数，补录期初保留提醒，已记账股票禁止直接移除',async()=>{
 const prior={...old,profit:{date:day,state:'sent'}};
 const open=fixture([prior]),m=await open();
 const before=await status(m);
 assert.equal(before.summary.total,null);assert.equal(before.summary.missing,1);assert.equal(before.rows[0].qty,null);
 assert.ok((await m.request({...order('buy',10,20,day),revision:0})).problem);
 const result=await record(m,order('opening',10,100,old.bought));
 assert.equal(result.summary.floating,300);assert.deepEqual(result.rows[0].profit,prior.profit);
 for(const op of ['remove','edit'])assert.ok((await m.request({op,id})).problem);
 assert.deepEqual(await status(await open()),result);
});
test('各笔操作理由随本机账本保留，更正可补写或清空，清仓后仍可回看',async()=>{
 const open=fixture([old]),m=await open();
 const first=await record(m,{...order('opening',10,100,old.bought),reason:'  期初持有  '});
 const initial=first.trades[0];
 await record(m,order('buy',12,100,'2026-12-15'));
 const sold=await record(m,{...order('sell',13,200,day),reason:'达到目标\n清仓'});
 assert.deepEqual(sold.trades.map(t=>t.reason),['达到目标\n清仓',undefined,'期初持有']);
 const reloaded=await open();
 assert.deepEqual(await status(reloaded),sold);
 const corrected=await record(reloaded,{...order('opening',10,100,old.bought),op:'correct',key:initial.key});
 assert.equal(corrected.trades[2].reason,'期初持有');
 await record(reloaded,{...sold.trades[1],op:'correct',reason:'加'.repeat(200)});
 const cleared=await record(reloaded,{...initial,op:'correct',reason:' '});
 assert.deepEqual(cleared.trades.map(t=>t.reason),['达到目标\n清仓','加'.repeat(200),undefined]);
 assert.deepEqual(cleared.summary,sold.summary);
 assert.deepEqual(await status(await open()),cleared);
});
test('无效操作理由不会提交到账本',async()=>{
 const m=await fixture()();
 for(const reason of [null,{},123,'买'.repeat(201)]){
   const result=await m.request({...order('buy',10,100,day),revision:0,reason});
   assert.match(result.problem,/操作理由/);
 }
 assert.equal((await status(m)).revision,0);
});
test('含税费加仓、部分卖出、清仓和重新买入后累计已实现盈亏保持一致',async()=>{
 const open=fixture(),m=await open();
 await record(m,order('buy','10','100','2026-12-14','5.00'));
 const b=await record(m,order('buy',12,100,'2026-12-15',5));
 assert.equal(b.rows[0].cost,11.05);
 const c=await record(m,order('sell',13,50,day,3));
 assert.equal(c.rows[0].qty,150);assert.equal(c.rows[0].basis,1657.5);
 assert.equal(c.trades[0].pnl,94.5);assert.equal(c.summary.realized,94.5);
 assert.equal(c.summary.floating,292.5);assert.equal(c.summary.total,387);
 const d=await record(m,order('sell',9,150,day,5));
 assert.equal(d.rows.length,0);assert.equal(d.trades.length,4);assert.equal(d.summary.total,-218);
 const e=await record(await open(),order('buy',12,100,day));
 assert.equal(e.rows[0].cost,12);assert.equal(e.summary.total,-118);assert.equal(e.rows[0].available,0);
});
test('更正、撤销和补录按日期重算，拒绝导致后续超卖的操作',async()=>{
 const m=await fixture()();
 const first=await record(m,order('buy',10,100,'2026-12-14'));
 const buy=first.trades[0];
 const sold=await record(m,order('sell',12,100,day));
 assert.equal(sold.summary.realized,200);
 for(const input of [{op:'void',id,key:buy.key},{...buy,op:'correct',qty:50},{...buy,op:'correct',date:day}]){
   assert.ok((await m.request({...input,revision:2})).problem);
   assert.deepEqual(await status(m),sold);
 }
 const corrected=await record(m,{...buy,op:'correct',price:11});
 assert.equal(corrected.summary.realized,100);
 const extra=await record(m,order('buy',9,100,'2026-12-15'));
 assert.equal(extra.summary.realized,200);assert.equal(extra.rows[0].cost,10);
 const restored=await record(m,{op:'void',id,key:sold.trades[0].key});
 assert.equal(restored.rows[0].qty,200);assert.equal(restored.summary.realized,0);
});
test('按分分摊尾差，全部卖出后成本恰好为零',()=>{
 const trades=[order('buy',10.0017,3,'2026-12-14'),...Array(3).fill(order('sell',11,1,day))];
 const {accounts,realized}=replay(trades);
 assert.equal(accounts.get(id).basis,0);assert.equal(realized,299);
});
test('仅有效报价参与盘中估值，买入前的收盘价不可用，不发股数与盈亏金额',async()=>{
 let message='',stamp=day+'T10:00:00';
 const open=fixture(null,{marketDate:()=>'2026-12-15',now:()=>stamp,bound:async()=>true,
   getQuotes:async()=>new Map([[id,{price:12,time:stamp,name:'示例'}]]),notify:async text=>{message=text;return ''}});
 const m=await open();
 const result=await record(m,{...order('buy',10,321,day),reason:'私人操作理由'});
 assert.equal(result.summary.total,null);assert.equal(result.summary.unpriced,1);
 await m.request({...order('sell',12,1,day),revision:1});
 assert.equal((await status(m)).summary.floating,642);
 assert.match(message,/止盈/);assert.doesNotMatch(message,/321|642|私人操作理由/);
 stamp=day+'T10:02:00';
 assert.equal((await status(m)).summary.total,null);
 assert.equal((await status(await open())).trades.length,1);
});
test('日期、价格、股数、费用、重复提交与可卖数量校验',async()=>{
 const m=await fixture()(),buy={...order('buy',10,100,day),revision:0};
 for(const bad of [{date:'2026-12-17'},{date:'2026-12-13'},{price:0},{qty:1.5},{qty:-5},{fee:-1},{fee:'0.011'},{side:'opening'},{side:'sell'}]){
   assert.ok((await m.request({...buy,...bad})).problem);
 }
 const jobs=await Promise.all([m.request(buy),m.request(buy)]);
 assert.equal(jobs.filter(x=>x.problem).length,1);
 assert.ok((await m.request({...order('sell',11,1,day),revision:1})).problem);
 assert.equal((await status(m)).trades.length,1);
});
test('存储失败时不提交交易',async()=>{
 const m=await fixture(null,{storage:{load:async()=>null,save:async()=>{throw Error('disk')}}})();
 await assert.rejects(record(m,order('buy',10,100,day)),/disk/);
 assert.equal((await status(m)).revision,0);
 assert.equal((await status(m)).rows.length,0);
});
test('午休和盘后报价仅用于估值，收盘后拒绝午休数据，不补发触价提醒',async()=>{
 let stamp=day+'T12:15:00',time=day+'T12:05:51',sent=0,requests=0;
 const m=await fixture(null,{marketDate:()=>'2026-12-15',now:()=>stamp,bound:async()=>true,
   getQuotes:async()=>{requests++;return new Map([[id,{price:12,time,name:stock.name}]])},notify:async()=>{sent++}})();
 await record(m,order('buy',10,100,day));
 await m.request({op:'unknown'});await m.tick();
 const lunch=await status(m);
 assert.equal(lunch.rows[0].quote,null);assert.equal(lunch.summary.floating,200);
 assert.equal(lunch.rows[0].mark.time,'12:05:51');assert.equal(requests,1);
 stamp=day+'T15:05:00';await m.tick();
 assert.equal((await status(m)).summary.total,null);
 stamp=day+'T15:11:00';time=day+'T15:00:00';await m.tick();
 assert.equal((await status(m)).summary.total,200);assert.equal(sent,0);
});

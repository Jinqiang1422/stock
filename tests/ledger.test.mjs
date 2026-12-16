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
const order=(side,price,qty,date,fee=0)=>({op:'trade',side,id,price,qty,date,fee});
async function record(m,input){
  const result=await m.request({...input,revision:(await status(m)).revision});
  assert.ok(!result.problem,result.problem);
  return result;
}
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
 const result=await record(m,order('buy',10,321,day));
 assert.equal(result.summary.total,null);assert.equal(result.summary.unpriced,1);
 await m.request({...order('sell',12,1,day),revision:1});
 assert.equal((await status(m)).summary.floating,642);
 assert.match(message,/止盈/);assert.doesNotMatch(message,/321|642/);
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

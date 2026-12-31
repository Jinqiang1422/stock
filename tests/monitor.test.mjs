import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluate,levels,position,createMonitor,parseQuotes,inSession} from '../src/monitor.mjs';
import {runWatch} from '../cloud/watch.mjs';
import {makePush} from '../src/feishu.mjs';
const day='2026-12-15',time=day+'T10:00:00',s={id:'sh600000',name:'示例'},p={...s,cost:10,bought:day};
const quote=(price,time0=time)=>({price,time:time0,name:s.name});
const memory=(value=null)=>({load:async()=>structuredClone(value),save:async next=>{value=structuredClone(next)}});
test('监控范围、时间边界、非交易日',()=>{
 for(const t of ['09:30:00','11:30:05','13:00:00','14:59:59','15:00:03'])assert.ok(inSession(day+'T'+t));
 for(const t of ['09:29:59','11:31:00','12:59:59','15:01:00'])assert.ok(!inSession(day+'T'+t));
 for(const d of ['2026-12-19','2026-10-01'])assert.ok(!inSession(d+'T10:00:00'));
 assert.throws(()=>position({...p,cost:0},day));assert.throws(()=>position({...p,bought:'2026-12-16'},day));
});
test('恰好达到及跳空越过阈值均触发，分位价格向外取整，不凭近似百分比误报',()=>{
 for(const [price,side] of [[10.99,''],[9.51,''],[11,'profit'],[9.5,'loss'],[12,'profit'],[8,'loss']])assert.equal(evaluate(p,quote(price),time).side,side);
 assert.deepEqual(levels(10.001),{upper:11.01,lower:9.5});assert.deepEqual(levels(34.64),{upper:38.11,lower:32.9});
 assert.equal(evaluate({...p,cost:10.001},quote(11),time).side,'');
});
test('批量报价解析过滤停牌无成交、旧价及无效价格',()=>{
 const raw=(price,vol)=>'v_sh600000="'+['1','示例','600000',price,0,0,vol,...Array(23).fill(0),'20261215100000'].join('~')+'";';
 assert.deepEqual(parseQuotes(raw(11,20)).get(s.id),quote(11));
 assert.equal(parseQuotes(raw(0,20)+raw(11,0)).size,0);
 for(const at of ['2026-12-14T10:00:00',day+'T09:58:29',day+'T10:00:06'])assert.equal(evaluate(p,quote(11,at),time),null);
});
test('真实推送接口用模拟替身验证：买入当日 T+1、重复轮询、重启、相反方向、次日、卖出',async()=>{
 let price=11,stamp=time;const messages=[],storage=memory([p]);
 const push=await makePush(memory({hook:'mock'}),async(c,text)=>{messages.push(text);return ''});
 const open=()=>createMonitor({storage,stocks:()=>[s],bound:()=>push({},'bound'),notify:text=>push({},'holdings',{text}),now:()=>stamp,getQuotes:async()=>new Map([[p.id,quote(price,stamp)]])});
 let m=await open();await Promise.all([m.tick(),m.tick()]);m=await open();await m.tick();assert.equal(messages.length,1);assert.match(messages[0],/止盈卖出提醒/);assert.match(messages[0],/T\+1/);
 price=9.5;await m.tick();assert.equal(messages.length,2);assert.match(messages[1],/止损卖出提醒/);
 stamp='2026-12-16T10:00:00';await m.tick();assert.equal(messages.length,3);assert.doesNotMatch(messages[2],/今日新买入/);
 await m.request({op:'remove',id:s.id});price=11;await m.tick();assert.equal(messages.length,3);
});
test('飞书失败重试限频、超时不重复投递，未绑定不发送',async()=>{
 let stamp=time,n=0,enabled=false;
 const m=await createMonitor({storage:memory([p]),stocks:()=>[s],bound:async()=>enabled,notify:async()=>{if(++n===1)return 'error';throw Error()},now:()=>stamp,getQuotes:async()=>new Map([[p.id,quote(11,stamp)]])});
 await m.tick();assert.equal(n,0);enabled=true;await m.tick();await m.tick();assert.equal(n,1);
 stamp=day+'T10:01:00';await m.tick();assert.equal(n,2);stamp=day+'T10:05:00';await m.tick();assert.equal(n,2);
});
test('清仓后重启再撤销，保留止损去重且不影响反向和次日提醒',async()=>{
 const prior='2026-12-14',buy={...s,key:'buy',side:'buy',date:prior,price:10,qty:100,fee:0};
 const storage=memory({rows:[{...p,bought:prior}],trades:[buy]}),messages=[];
 let price=9.5,stamp=time;
 const open=()=>createMonitor({storage,stocks:()=>[s],bound:async()=>true,now:()=>stamp,
   getQuotes:async()=>new Map([[s.id,quote(price,stamp)]]),notify:async text=>{messages.push(text);return ''}});
 let m=await open();
 await m.tick();
 assert.equal(messages.length,1);
 const sold=await m.request({op:'trade',revision:0,id:s.id,date:day,side:'sell',price,qty:100,fee:0});
 assert.equal(sold.rows.length,0);
 m=await open();
 const restored=await m.request({op:'void',revision:1,id:s.id,key:sold.trades[0].key});
 assert.equal(restored.rows[0].qty,100);
 assert.equal(restored.trades.length,1);
 await m.request({op:'unknown'}); // Wait for the automatic poll queued by void.
 m=await open();await m.tick();
 assert.equal(messages.length,1);
 assert.equal((await m.request({op:'status'})).rows[0].loss.state,'sent');
 price=11;await m.tick();assert.equal(messages.length,2);
 stamp='2026-12-16T10:00:00';price=9.5;await m.tick();assert.equal(messages.length,3);
});
test('旧版持仓编辑、移除再添加，保留送达未知和技术信号标记',async()=>{
 const marks={loss:{date:day,state:'unknown'},signals:{sell:{date:day,state:'sent'}}};
 const storage=memory([{...p,...marks}]);
 let sent=0;
 const open=()=>createMonitor({storage,stocks:()=>[s],bound:async()=>true,now:()=>time,
   getQuotes:async()=>new Map([[s.id,quote(9.4)]]),notify:async()=>{sent++;return ''}});
 const m=await open();
 await m.request({op:'edit',...p,cost:10.1});
 await m.request({op:'remove',id:s.id});
 const again=await open(),added=await again.request({op:'add',...p});
 await again.request({op:'unknown'});
 assert.equal(sent,0);
 assert.deepEqual(added.rows[0].loss,marks.loss);
 assert.deepEqual(added.rows[0].signals,marks.signals);
});
test('云端模拟多次冷启动共享去重，盘中每分钟四次采样',async()=>{
 const seen=new Set(),messages=[];let count=0;
 const conf={env:{FEISHU_WEBHOOK:'https://open.feishu.cn/open-apis/bot/v2/hook/00000000-0000-0000-0000-000000000000',STOCK_POSITIONS:JSON.stringify([p])},now:()=>time,wait:async()=>{},store:{reserve:async k=>{if(seen.has(k))return false;seen.add(k);return true}},fetchPrices:async()=>{count++;return new Map([[p.id,quote(11)]])},send:async(c,t)=>{messages.push(t);return ''}};
 const e={triggerName:'stock-watch',payload:'positions',triggerTime:day+'T02:00:00Z'};
 await runWatch(e,conf);await runWatch(e,conf);assert.equal(count,8);assert.equal(messages.length,1);
});

test('超过一个轮询周期不触发止损，来源随最近有效价暂估保留',async()=>{
 let stamp=time,sent=0;
 const m=await createMonitor({storage:memory([p]),stocks:()=>[s],now:()=>stamp,
   bound:async()=>true,notify:async()=>{sent++},
   getQuotes:async()=>new Map([[p.id,{...quote(stamp===time?10:9,time),source:'新浪'}]])});
 await m.tick();assert.equal((await m.request({op:'status'})).rows[0].mark.source,'新浪');
 stamp=day+'T10:00:16';
 assert.ok((await m.request({op:'status'})).rows[0].quote);
 await m.tick();
 const row=(await m.request({op:'status'})).rows[0];
 assert.equal(row.quote,null);assert.equal(row.mark.price,10);assert.equal(row.mark.source,'新浪');
 assert.ok(row.mark.cached);assert.equal(sent,0);
});

test('盘中漏报只按 90 秒内最近有效价暂估，过期不沿用且不补发信号',async()=>{
 let stamp=time,live=true,enabled=false,sent=0;
 const m=await createMonitor({storage:memory([p]),stocks:()=>[s],now:()=>stamp,
   bound:async()=>enabled,notify:async()=>{sent++},
   getQuotes:async()=>live?new Map([[s.id,quote(11,stamp)]]):new Map()});
 await m.tick();
 live=false;enabled=true;stamp=day+'T10:00:15';await m.tick();
 const state=await m.request({op:'status'});
 assert.equal(state.rows[0].quote,null);
 assert.deepEqual(state.rows[0].mark,{date:day,time:'10:00:00',price:11,cached:true});
 assert.match(state.warning,/跳过/);
 stamp=day+'T10:01:31';
 assert.equal((await m.request({op:'status'})).rows[0].mark,null);
 assert.equal(sent,0);
 live=true;await m.tick();
 assert.equal((await m.request({op:'status'})).rows[0].mark.cached,undefined);
 assert.equal(sent,1);
});

test('午休混合报价按股复核，慢到的旧价不能覆盖已确认价格',async()=>{
 const second={...p,id:'sz000001'},rows=[p,second];
 let stamp=day+'T11:31:00',calls=0;
 const m=await createMonitor({storage:memory(rows),stocks:()=>rows,now:()=>stamp,
   marketDate:()=>'2026-12-14',bound:async()=>false,getQuotes:async()=>{
     const pair=++calls===1?['11:30:00','11:29:30']:['11:29:40','11:30:00'];
     return new Map(rows.map((row,i)=>[row.id,quote(pair[i]==='11:30:00'?10:9,day+'T'+pair[i])]));
   }});
 await m.tick();
 const before=(await m.request({op:'status'})).rows;
 assert.equal(before[0].mark.cached,undefined);
 assert.equal(before[1].mark.cached,true);
 stamp=day+'T11:36:00';await m.tick();
 assert.deepEqual((await m.request({op:'status'})).rows.map(p=>p.mark.price),[10,10]);
 stamp=day+'T11:41:00';await m.tick();assert.equal(calls,2);
});

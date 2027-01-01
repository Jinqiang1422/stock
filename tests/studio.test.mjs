import {evaluate} from '../src/research-history.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {indicators,lenses,sectorStats,phase,eventKind,correlation} from '../src/lens.mjs';
import {createBriefs,equityCurve,matches,normalize,summary} from '../src/briefs.mjs';
import {createStudio,buildInflectionUniverse,inflectionScreen,parseMacro,headlines} from '../src/studio.mjs';
import {createMonitor} from '../src/monitor.mjs';

const id='sz300628',date='2026-12-15',next='2026-12-16';
const stock={id,close:10,previous:9,amount:100,name:'示例',pct:3,traded:true};
const market={date,stocks:[stock],picks:[id],strategy:{cap:15,breadth:50},revision:'r1',decisionId:'d1'};
const bars=Array.from({length:80},(_,i)=>[i===79?date:String(i),i+10,i+11,i+12,i+9,100]);
const memory=()=>({value:null,load:async function(){return structuredClone(this.value)},save:async function(v){this.value=structuredClone(v)}});
const rule=(field='price',value=9,op='ge')=>({action:'add',id,minutes:15,notify:false,conditions:[{field,value,op}]});

test('20 个研究视角：无数据不投票，技术信号只使用完整日线',()=>{
  const empty=lenses([]);assert.equal(empty.rows.length,20);assert.ok(empty.rows.every(r=>r.hit===null));
  const t=indicators(bars);assert.equal(t.ma5,88);assert.equal(t.rsi,100);assert.equal(t.volume,1);
  assert.equal(indicators(bars.slice(-60)),null);
  const broken=structuredClone(bars);broken.at(-1)[5]=null;assert.equal(indicators(broken),null);
  const {rows}=lenses(bars,{f:{growth:12,revenueGrowth:1,roe:8,cashPerShare:.3}});
  assert.equal(rows[0].hit,true);assert.equal(rows[1].hit,null);assert.equal(rows.find(r=>r.name==='多头排列').hit,true);
  assert.equal(eventKind('终止重大合同'),'风险线索');
});
test('市场、行业和相关性：剔除停牌，样本不足不推断',()=>{
  const g=sectorStats([{sector:'A',pct:4},{sector:'B',pct:-2},{sector:'A',pct:20,traded:false}]);
  assert.equal(g.get('A').lead,3);assert.equal(phase([]),'待核验');assert.equal(phase([{score:71},{score:50}]),'退潮');
  assert.equal(correlation({a:1},{a:2}),null);
  assert.equal(correlation(Array.from({length:20},(_,i)=>i),Array.from({length:20},(_,i)=>-i)),-1);
});
test('两期利润：披露次日、同日收盘、总市值和增速加速均须满足',async()=>{
  const query=async(table,fields,filter)=>{
    if(table==='RPT_VALUEANALYSIS_DET')return [{SECURITY_CODE:'300628',TRADE_DATE:date,TOTAL_MARKET_CAP:50e8,CLOSE_PRICE:10,PE_TTM:15}];
    const period=filter.match(/\d{4}-\d\d-\d\d/)[0];
    return [{SECURITY_CODE:'300628',REPORT_DATE:period,NOTICE_DATE:'2026-12-14',OPERATE_PROFIT:100,OPERATE_PROFIT_RATIO:period==='2026-09-30'?30:10,PARENT_NETPROFIT:50,PARENT_NETPROFIT_RATIO:20}];
  };
  const u=await buildInflectionUniverse(market,query),r=inflectionScreen(market,u,{lowPeg:true});
  assert.equal(r.matches[0].marketCap,50);assert.equal(r.matches[0].peg,.75);assert.equal(r.matches[0].growthAcceleration,20);
  assert.equal(inflectionScreen(market,u,{accelerationMin:20}).matches.length,0);
  assert.throws(()=>inflectionScreen(market,u,{marketCapMax:49}));
  const other=await buildInflectionUniverse({...market,stocks:[{...stock,close:9}]},query);assert.deepEqual(other.rows,{});
  await assert.rejects(buildInflectionUniverse({...market,date:'2026-12-14'},query),/覆盖不足/);
});
test('信号复合回报、超额和权重：不跨越缺失行情，不给小样本赋权',()=>{
  const days=[{date:'d0',samples:[{id,tags:['精选']}]}],calendar=[0,1,2,3,4,5].map(i=>({date:'d'+i,close:100+i}));
  const quotes=new Map([1,2,3,5].map(i=>['d'+i,new Map([[id,10]])]));
  const {rows,board}=evaluate(days,calendar,quotes);
  assert.ok(Math.abs(rows[0].forward[3].net-33.1)<1e-6);assert.ok(Math.abs(rows[0].forward[3].excess-30.1)<1e-6);
  assert.equal(rows[0].forward[5],undefined);assert.equal(board[0].weight,null);
  assert.equal(evaluate(Array(30).fill(days[0]),calendar,quotes).board[0].weight,1.2);
  quotes.delete('d2');assert.equal(evaluate(days,calendar,quotes).rows[0].forward[3],undefined);
});
test('商品与外汇解析：价格缺失不能补零',()=>{
  const macro=parseMacro('var hq_str_hf_GC="110,,,,,,12:00:00,100,,,,,2026-12-15,黄金";var hq_str_DINIW="12:00:00,,,100,,,,,90,美元指数,2026-12-15";');
  assert.equal(macro.length,6);assert.equal(macro[0].price,110);assert.equal(macro.at(-1).price,90);assert.equal(macro[1].pct,undefined);
});
test('预警条件需要全部满足且不得把缺值当零或穿越',()=>{
  const r=rule('price',10,'up');r.conditions.push({field:'news',op:'ge',value:'中标'});
  const v={price:11,news:['中标公告']};assert.ok(matches(r,v,{price:10}));assert.ok(!matches(r,v));assert.ok(!matches(r,{price:11},{price:9}));
  assert.ok(!matches(rule('rsi',10,'le'),{rsi:null}));assert.throws(()=>normalize(rule('net',1,'down'),new Set([id])));
});
test('盘中价格预警核对版本、报价新鲜度与重启冷却',async()=>{
  let time='10:00:00',revision='old',quote='09:59:45';const storage=memory();
  const open=()=>createBriefs({market:()=>market,storage,now:()=>next+'T'+time+'.000Z',flow:{live:()=>({tape:{day:next,universeRevision:revision,stocks:{[id]:{time:quote,price:10}}}}),status:()=>({})}});
  const b=await open();await b.request(rule());await b.tick();assert.equal(storage.value.log.length,0);
  revision='r1';quote='09:57:00';await b.tick();assert.equal(storage.value.log.length,0);
  quote='09:59:30';await b.tick();assert.equal(storage.value.log.length,1);
  const second=await open();await second.tick();assert.equal(storage.value.log.length,1);
  time=quote='10:15:00';await second.tick();assert.equal(storage.value.log.length,2);
});
test('并发重复添加复用规范化后的规则和编号，不重复保存或提醒',async()=>{
  const storage=memory(),save=storage.save.bind(storage);let writes=0;
  storage.save=async v=>{writes++;await save(v)};
  const open=()=>createBriefs({market:()=>market,storage,now:()=>date+'T16:00:00',getNews:async()=>[{date,title:'中标'}]});
  const b=await open(),r=rule('news','中标');
  const [first,retry]=await Promise.all([b.request(rule('news',' 中标 ','up')),b.request(r)]);
  assert.deepEqual(retry.rules,first.rules);assert.equal(writes,1);
  await b.tick();const restarted=await open();assert.deepEqual((await restarted.request(r)).rules,first.rules);
  await restarted.tick();assert.equal(storage.value.log.length,1);assert.equal(writes,2);
});
test('标的、条件、冷却或通知不同可分别添加，满 30 条仍可重试原规则',async()=>{
  const storage=memory(),other={...stock,id:'sh600000'},m={...market,stocks:[stock,other]};
  const b=await createBriefs({market:()=>m,storage,now:()=>date+'T16:00:00'}),r=rule();
  for(const input of [r,{...r,id:other.id},{...r,minutes:30},{...r,notify:true},rule('price',9,'le')])await b.request(input);
  for(let i=0;i<25;i++)await b.request(rule('price',10+i));
  const full=storage.value.rules;assert.equal(full.length,30);
  assert.deepEqual((await b.request(r)).rules,full);await assert.rejects(b.request(rule('price',35)),/最多 30 条/);
});
test('检查超时的报价不作为下一次穿越的起点',async()=>{
  const storage=memory(),q={time:'10:00:00',price:9},tape={day:next,universeRevision:'r1',stocks:{[id]:q}};
  let time=q.time;
  const b=await createBriefs({market:()=>market,storage,now:()=>next+'T'+time,flow:{live:()=>({tape}),status:()=>({})},
    getNews:async()=>{time='10:00:30';return [{date:next,title:'中标'}]}});
  const r=rule('price',10,'up');r.conditions.push(...rule('news','中标').conditions);await b.request(r);await b.tick();
  q.time=time;q.price=11;await b.tick();assert.equal(storage.value.log.length,0);
  q.time=time='10:00:45';q.price=9;await b.tick();q.time=time='10:01:00';q.price=11;await b.tick();
  assert.equal(storage.value.log.length,1);
});
test('盘中穿越按报价时间确认，倒序、同刻和间隔过长的报价不得触发',async()=>{
  const storage=memory(),q={},tape={day:next,universeRevision:'r1',stocks:{[id]:q}};
  let time='10:00:00';
  const b=await createBriefs({market:()=>market,storage,now:()=>next+'T'+time,flow:{live:()=>({tape}),status:()=>({})}});
  const sample=async(at,quote,price)=>{time=at;q.time=quote;q.price=price;await b.tick()};
  await b.request(rule('price',10,'up'));
  await sample('10:00:00','10:00:00',9);
  await sample('10:00:15','09:59:50',11);
  await sample('10:00:30','10:00:00',11);
  await sample('10:01:30','10:00:15',9);
  await sample('10:02:00','10:02:00',11);
  assert.equal(storage.value.log.length,0);
  await sample('10:02:15','10:02:15',10);
  await sample('10:03:15','10:02:15',10);
  await sample('10:04:00','10:03:15',11);
  assert.deepEqual(storage.value.log.map(e=>e.stamp),[next+'T10:04:00']);
});
test('盘中与收盘共用同一规则的冷却，冷却到期后收盘仍只报一次',async()=>{
  const storage=memory(),tape={day:next,universeRevision:'r1',stocks:{[id]:{time:'14:59:00',price:10}}};
  let m=market,time='14:59:00';
  const open=()=>createBriefs({market:()=>m,storage,now:()=>next+'T'+time,flow:{live:()=>({tape}),status:()=>({})}});
  const b=await open();await b.request({...rule(),minutes:60});await b.tick();
  m={...market,date:next,revision:'r2',decisionId:'d2'};
  for(time of ['15:10:00','15:59:00','17:00:00'])await (await open()).tick();
  assert.deepEqual(storage.value.log.map(e=>e.stamp),[next+'T15:59:00',next+'T14:59:00']);
});
test('收盘触发的 1440 分钟冷却在重启和次日开盘后仍有效',async()=>{
  const storage=memory(),tape={day:next,universeRevision:'r1',stocks:{[id]:{time:'09:30:00',price:10}}};
  const open=stamp=>createBriefs({market:()=>market,storage,now:()=>stamp,flow:{live:()=>({tape}),status:()=>({})}});
  const b=await open(date+'T15:10:00');await b.request({...rule(),minutes:1440});await b.tick();
  await (await open(next+'T09:30:00')).tick();
  assert.deepEqual(storage.value.log.map(e=>e.stamp),[date+'T15:10:00']);
});
test('净流入上榜次数缺失不按零触发，也不占用后续有效数据的冷却',async()=>{
  const storage=memory(),net={},tape={day:next,universeRevision:'r1',stocks:{[id]:{time:'10:00:00',price:10}}};
  const snapshot={day:next,universeRevision:'r1',at:next+'T10:00:00',tracked:{net}};
  const b=await createBriefs({market:()=>market,storage,now:()=>snapshot.at,flow:{live:()=>({tape}),status:()=>({snapshot})}});
  await b.request(rule('net',0));await b.tick();net[id]={hits:null};await b.tick();
  assert.equal(storage.value.log.length,0);
  net[id].hits=2;await b.tick();assert.equal(storage.value.log.length,1);assert.match(storage.value.log[0].text,/2\.00/);
});
test('行情或资金字段不全不打断规则，非数值股价不能确认涨跌幅',async()=>{
  const storage=memory(),tape={day:next,universeRevision:'r1'},snapshot={...tape,at:next+'T10:00:00'};
  const b=await createBriefs({market:()=>market,storage,now:()=>snapshot.at,flow:{live:()=>({tape}),status:()=>({snapshot})}});
  await b.request(rule('net',0));await b.request(rule('pct',0));await b.tick();
  tape.stocks={[id]:{time:'10:00:00',price:'10',pct:0}};await b.tick();assert.equal(storage.value.log.length,0);
  tape.stocks[id].price=10;await b.tick();assert.equal(storage.value.log.length,1);assert.match(storage.value.log[0].text,/当日涨跌幅/);
});
test('空公告标题不阻断有效标题和其他价格规则，非当日标题不匹配',async()=>{
  const storage=memory(),getNews=async()=>[{date,title:null},{date:next,title:'减持'},{date,title:'项目中标'}];
  const b=await createBriefs({market:()=>market,storage,now:()=>date+'T16:00:00',getNews});
  await b.request(rule('news','减持'));await b.request(rule('news','中标'));await b.request(rule());await b.tick();
  assert.equal(storage.value.log.length,2);assert.match(storage.value.log[0].text,/股价/);assert.match(storage.value.log[1].text,/中标/);
});
test('当日停牌仍可触发纯公告预警，不触发依赖成交的组合',async()=>{
  const storage=memory(),m={...market,stocks:[{...stock,traded:false}]},r=rule('news','中标');
  const b=await createBriefs({market:()=>m,storage,now:()=>date+'T16:00:00',getNews:async()=>[{date,title:'项目中标'}]});
  await b.request(r);await b.request({...r,conditions:[...r.conditions,...rule().conditions]});await b.tick();await b.tick();
  assert.equal(storage.value.log.length,1);assert.doesNotMatch(storage.value.log[0].text,/股价/);
});
test('收盘和公告信号每日一次；未启用推送不外发',async()=>{
  let time='15:12:00',sent=0;const storage=memory();
  const b=await createBriefs({market:()=>market,storage,now:()=>date+'T'+time,loadBars:async()=>bars,getNews:async()=>[{date,title:'项目中标'}],push:async()=>{sent++}});
  await b.request(rule('rsi',90));await b.request(rule('news','中标'));await b.tick();time='17:00:00';await b.tick();
  assert.equal(storage.value.log.length,2);assert.equal(sent,0);
});
test('竞价只使用入选股当分钟数据，简报错过不补发、重启不重发',async()=>{
  let time='09:24:59',calls=0;const storage=memory();
  const open=()=>createBriefs({market:()=>market,storage,now:()=>next+'T'+time,getQuotes:async(ids,auction)=>{
    calls++;assert.deepEqual(ids,[id]);assert.equal(auction,true);return new Map([[id,{open:11,previous:10,lots:250,time:next+'T09:25:00'}]]);
  }});
  const b=await open();await b.request({action:'schedule',enabled:['08:30','09:25'],notify:false});await b.tick();
  assert.equal(storage.value.log.length,0);time='09:25:10';await b.tick();await (await open()).tick();
  assert.equal(calls,1);assert.match(storage.value.log[0].text,/250.00 手/);assert.match(summary(market,'15:30',null,null,null,next+'T15:30:00'),/不发布新名单/);
});
test('总资产回撤扣除外部资金，独立版本与记录不混入预警',async()=>{
  const entries=[{date,total:100,net:0},{date:next,total:130,net:40}];
  assert.equal(equityCurve(entries.slice(0,1)).drawdown,null);assert.ok(Math.abs(equityCurve(entries).drawdown+10)<1e-6);
  const storage=memory(),b=await createBriefs({market:()=>market,storage,now:()=>date+'T19:00:00'});
  const a={action:'equity',edit:'append',version:0,day:date,total:100,net:0};await b.request(a);await assert.rejects(b.request(a));
  assert.ok(!('equity' in await b.request({})));assert.deepEqual(await b.request({action:'log'}),{log:[]});
});
test('持仓导入整批校验、拒绝重复和旧版本，所有条目都必须有计划',async()=>{
  const storage=memory(),other={...stock,id:'sh600000'},m=await createMonitor({storage,stocks:()=>[stock,other],now:()=>date+'T15:30:00',marketDate:()=>date,bound:async()=>false});
  const item={id,price:'10',qty:'100',date,plan:{reason:'逻辑',invalid:'失效',days:5}};
  const add=(items,revision=0)=>m.request({op:'import',items,revision});
  assert.ok((await add([item,{...item,id:other.id,plan:null}])).problem);assert.equal(storage.value,null);
  assert.ok((await add([item,item])).problem);assert.ok((await add([item],1)).problem);assert.equal(storage.value,null);
  assert.equal((await add([item,{...item,id:other.id}])).revision,1);
  assert.equal(storage.value.trades.length,2);assert.equal(storage.value.journals.length,2);
  assert.ok((await add([item],1)).problem);assert.equal((await m.request({op:'status'})).summary.value,2000);
});
test('新闻只收录标题关联且不过期的条目，不采用外部跳转地址',()=>{
  const item={date:date+' 12:00:00',code:'202612151234567890',title:'示例签署订单',url:'https://example.org/'};
  const result=headlines([item,item,{...item,title:'无关'},{...item,title:'示例过期',date:'2026-01-01 10:00:00'},{...item,title:'示例未来',date:next+' 09:00:00'}],stock,date+'T15:00:00');
  assert.equal(result.length,1);assert.equal(result[0].kind,'订单与合作');assert.equal(result[0].url,'https://finance.eastmoney.com/a/202612151234567890.html');
});

test('已移除的题材分组请求不能转为个股研究',async()=>{
  const app=createStudio({market:()=>market,preview:true});
  await assert.rejects(app.request({op:'heat',id,groups:[[id]]}),/已下线/);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCheckpoints,inspectNode,schedule} from '../src/checkpoints.mjs';
import {parseQuotes} from '../src/monitor.mjs';

const date='2026-12-17',prior='2026-12-16',id='sh600000';
const stock={id,name:'测试',close:10,pct:2,sector:'行业'};
const pos={id,name:stock.name,cost:10,bought:prior};
const market=()=>({date:prior,decisionId:'published',plan:{version:3,pool:[stock]},strategy:{cap:30},stocks:[stock],picks:[id],
  analysis:{[id]:{eligible:true,buy:9.99,sector:stock.sector}}});
const stamp=t=>date+'T'+t+':05';
function inspect(time,options={},quote={}){
  const start=stamp(time);
  return inspectNode(schedule.find(n=>n.time===time),start,{
    now:()=>start,market,positions:()=>[],watchIds:()=>[id],getBars:async()=>[],
    getQuotes:async ids=>new Map(ids.map(key=>[key,{price:9.98,previous:10,time:start,lots:100,open:9.95,high:10,low:9.7,...quote}])),...options
  });
}
function candles(t){
  const rows=[];
  for(const d of ['10','11','14','15','16','17']){
    for(let i=0;i<48;i++){
      const min=(i<24?575:665)+5*i;
      const slot=String(Math.floor(min/60)).padStart(2,'0')+':'+String(min%60).padStart(2,'0');
      const last=d==='17'&&slot===t;
      const close=last?9.98:d==='16'&&i===47?10:9.90;
      rows.push({day:`2026-12-${d} ${slot}:00`,open:9.90,low:9.88,high:close+.01,close,volume:last?20000:10000});
    }
  }
  return rows;
}
function harness(run){
  let value,at;
  const now=()=>at;
  const storage={load:async()=>structuredClone(value),save:async v=>{value=structuredClone(v)}};
  return {set:t=>{at=t},open:()=>createCheckpoints({storage,now,run})};
}
test('北京时间逐节点运行，隔离重入与重启；休市、午休、迟到不补盘中信号',async()=>{
  const calls=[];
  const h=harness(async node=>{calls.push(node.time);return {state:'done',summary:node.title}});
  const jobs=await h.open();
  for(const s of ['2026-12-19T09:20:00','2026-10-01T15:10:00',stamp('09:21'),stamp('12:30')]){h.set(s);await jobs.tick()}
  assert.deepEqual(calls,[]);
  assert.equal(jobs.status().rows[0].state,'missed');
  for(const t of ['09:20','09:25','09:30','09:45','10:00','11:25','13:10','14:30','14:50','14:55','15:10']){
    h.set(stamp(t));await Promise.all([jobs.tick(),jobs.tick()]);await (await h.open()).tick();
  }
  assert.deepEqual(calls,schedule.map(n=>n.time));assert.equal(jobs.status().rows.length,10);
  h.set('2026-12-18T16:30:00');await jobs.tick();assert.equal(calls.length,11);assert.equal(calls.at(-1),'15:10');
  assert.equal(jobs.status().rows[0].state,'missed');
});
test('失败时仅在本分钟重试，收盘等待 5 分钟，同日不重复完成',async()=>{
  let attempts=0;
  const h=harness(async()=>{if(++attempts<3)throw Error();return {state:'done'}});
  let jobs=await h.open();h.set(stamp('09:45'));await jobs.tick();await jobs.tick();assert.equal(attempts,1);
  h.set(stamp('09:46'));await jobs.tick();assert.equal(jobs.status().rows[2].state,'missing');
  h.set(stamp('15:10'));await jobs.tick();jobs=await h.open();
  h.set(stamp('15:14'));await jobs.tick();assert.equal(attempts,2);
  h.set(stamp('15:15'));await jobs.tick();assert.equal(attempts,3);
  h.set(stamp('15:20'));await jobs.tick();assert.equal(attempts,3);
});
test('竞价、趋势复核与三次买入确认分开，09:20 由盘前核查负责',()=>{
  assert.deepEqual(schedule.map(n=>n.time),['09:25','09:30','09:45','10:00','11:25','13:10','14:30','14:50','14:55','15:10']);
  assert.deepEqual(schedule.filter(n=>n.kind==='entry').map(n=>n.time),['09:45','13:10','14:50']);
});
test('09:25 持仓与精选去重，只采信本分钟已成交的开盘价和手数',async()=>{
  const held='sh600001',time=stamp('09:25');
  const q={time,price:10.05,open:10.05,previous:10,lots:325.5};
  const r=await inspect('09:25',{positions:()=>[pos,{...pos,id:held}],getQuotes:async(ids,snapshot)=>{
    assert.equal(snapshot,true);assert.deepEqual([...ids].sort(),[id,held]);
    return new Map([[id,q],[held,{...q,lots:0}]]);
  }});
  assert.equal(r.state,'partial');assert.equal(r.coverage,1);
  assert.match(r.lines[0],/600000.*开盘 10\.05 元.*\+0\.50%.*325\.5 手/);
  assert.equal(r.entries,undefined);
  assert.equal((await inspect('09:25',{},q)).state,'done');
  for(const bad of [{open:0,bid:10,ask:10},{lots:0},{time:stamp('09:24')},{time:stamp('09:30')},{time:date+'T09:25:06'}]){
    const empty=await inspect('09:25',{},{...q,...bad});
    assert.equal(empty.state,'retry');assert.deepEqual(empty.lines,[]);
  }
});
test('10:00 和 11:25 复核沪深300及前日精选相对走势，缺指数不计算相对强弱',async()=>{
  for(const t of ['10:00','11:25']){
    const time=stamp(t),index={price:4040.123,previous:4000,open:4020,time};
    const pick={price:10.2,previous:10,open:10.3,lots:100,time};
    const run=quote=>inspect(t,{getQuotes:async ids=>{
      assert.deepEqual(ids,['sh000300',id]);
      return new Map([['sh000300',quote],[id,pick]]);
    }});
    const r=await run(index);
    assert.equal(r.state,'done');assert.equal(r.entries,undefined);
    assert.match(r.summary,/沪深300.*\+1\.00%.*1 \/ 1.*不作买入信号/);
    assert.match(r.lines[0],/4040\.123 点/);
    assert.match(r.lines[1],/600000.*\+2\.00%.*较开盘 -0\.97%.*强于沪深300/);
    const partial=await run({...index,time:stamp('09:59')});
    assert.equal(partial.state,'partial');assert.match(partial.summary,/沪深300.*缺/);
    assert.doesNotMatch(partial.lines.join(' '),/强于|弱于/);
    const onlyIndex=await inspect(t,{getQuotes:async()=>new Map([['sh000300',index]])});
    assert.equal(onlyIndex.state,'partial');assert.doesNotMatch(onlyIndex.summary,/上涨 0 只/);
    const withdrawn=await inspect(t,{market:()=>({...market(),plan:{version:3,incomplete:true}})});
    assert.equal(withdrawn.state,'partial');assert.equal(withdrawn.coverage,1);
    assert.match(withdrawn.summary,/未核对候选/);
    const noPicks=await inspect(t,{market:()=>({...market(),picks:[],strategy:{cap:0}})});
    assert.equal(noPicks.state,'done');assert.equal(noPicks.coverage,1);
    assert.match(noPicks.summary,/无精选/);
  }
});
test('指数允许三位小数且不要求股票手数，普通持仓报价规则不放宽',()=>{
  const data=Array(35).fill('0');
  Object.assign(data,{1:'沪深300',2:'000300',3:'3990.696',4:'4000',5:'3995',30:'20261217100003'});
  const text='v_sh000300="'+data.join('~')+'";';
  assert.equal(parseQuotes(text,true).get('sh000300').price,3990.696);
  assert.equal(parseQuotes(text).size,0);
});
test('三次评估均核对精选、参考限价、已收分钟线和持仓风险',async()=>{
  for(const t of ['09:45','13:10','14:50']){
    const cfg={getBars:async()=>candles(t),now:()=>date+'T'+t+':09.123Z'};
    const r=await inspect(t,cfg);assert.match(r.lines[0],/买入条件满足/);
    assert.match(r.lines[0],t==='09:45'?/前 2 根/:/前 5 根/);
    assert.equal(r.state,'done');assert.equal(r.decisionId,'published');
    assert.deepEqual(r.entries,[{id,met:true,price:9.98,at:stamp(t),reason:r.entries[0].reason}]);
    assert.match(r.entries[0].reason,/待核验可用资金.*放量突破/);
    assert.ok(r.lines[0].includes(r.entries[0].reason));
    const pending=await inspect(t);
    assert.equal(pending.state,'partial');assert.equal(pending.entries,undefined);
    assert.match((await inspect(t,cfg,{price:10})).lines[0],/不追价/);
    assert.match((await inspect(t,cfg,{previous:11})).lines[0],/昨收不符/);
    assert.match((await inspect(t,{...cfg,positions:()=>[pos],sectors:async()=>new Map()})).lines[0],/已有该股票/);
    assert.match((await inspect(t,{...cfg,positions:()=>[{...pos,id:'sh600001'}],sectors:async()=>new Map([['600001','行业']])})).lines[0],/同行业/);
    assert.equal((await inspect(t,{...cfg,market:()=>({...market(),date:'2026-12-15'})})).state,'skip');
    assert.equal((await inspect(t,{...cfg,market:()=>({...market(),strategy:{cap:0}})})).state,'skip');
  }
});
test('限价、一字、昨收、量价和持仓风控逐股给出否决原因，未齐的样本不发布信号',async()=>{
  const t='09:45',cfg={getBars:async()=>candles(t)},book={sectors:async()=>new Map([['600001','行业']])};
  const quiet=candles(t);quiet.find(b=>b.day===date+' 09:45:00').volume=10000;
  for(const [options,quote,reason] of [
    [{},{price:10},/高于限价/],[{},{high:9.98,low:9.98},/一字/],[{},{previous:9},/昨收不符/],
    [{getBars:async()=>quiet},{},/未满足买入条件/],
    [{...book,positions:()=>[pos]},{},/已有该股票/],
    [{...book,positions:()=>[{...pos,id:'sh600001'}]},{},/同行业/],
    [{...book,positions:()=>[1,2,3].map(i=>({...pos,id:'sh60000'+i}))},{},/持仓数量已达上限/]
  ]){
    const r=await inspect(t,{...cfg,...options},quote);
    assert.equal(r.state,'done');assert.equal(r.entries.length,1);
    const [e]=r.entries;
    assert.equal(e.id,id);assert.equal(e.met,false);assert.equal(e.price,quote.price??9.98);
    assert.equal(e.at,stamp(t));assert.match(e.reason,reason);assert.ok(r.lines[0].includes(e.reason));
  }
  const missing=await inspect(t,{...cfg,market:()=>({...market(),picks:[id,'sh600001']}),
    getQuotes:async()=>new Map([[id,{price:9.98,time:stamp(t),previous:10,lots:100,high:10,low:9.7}]])});
  assert.equal(missing.state,'partial');assert.match(missing.summary,/技术条件满足 1 只/);
  assert.equal(missing.entries,undefined);
  for(const options of [{positions:()=>null},{market:()=>({...market(),strategy:{cap:0}})},
    {market:()=>({...market(),strategy:{cap:15,policy:{missing:['待核实']}}})},
    {market:()=>({...market(),decisionId:undefined})}]){
    const r=await inspect(t,{...cfg,...options});assert.equal(r.entries,undefined);
  }
});
test('同批候选按精选顺序分别记录满足、否决和各自的行情时间',async()=>{
  const other='sh600001',d=market(),q={price:9.98,previous:10,lots:100,high:10,low:9.7};
  d.picks=[id,other];d.stocks=[stock,{...stock,id:other}];
  d.analysis[other]={...d.analysis[id],sector:'其他行业'};
  const r=await inspect('13:10',{market:()=>d,getBars:async()=>candles('13:10'),getQuotes:async()=>new Map([
    [other,{...q,price:10,time:date+'T13:10:04'}],[id,{...q,time:date+'T13:10:02'}]
  ])});
  assert.equal(r.state,'done');assert.match(r.summary,/技术条件满足 1 只/);
  assert.deepEqual(r.entries.map(e=>[e.id,e.met,e.price,e.at]),[
    [id,true,9.98,date+'T13:10:02'],[other,false,10,date+'T13:10:04']
  ]);
  assert.match(r.entries[1].reason,/高于限价/);
});
test('等待分钟线期间变更持仓、撤销决策或报价过时，不能发布旧结果',async()=>{
  const t='09:45';
  for(const change of [s=>s.held.push(pos),s=>s.data.decisionId='revoked',s=>s.data.picks.length=0,
    s=>s.data.strategy.cap=0,s=>s.at=date+'T09:45:21',s=>s.at=stamp('09:46')]){
    const state={held:[],data:market(),at:stamp(t)};
    const r=await inspect(t,{now:()=>state.at,market:()=>state.data,positions:()=>state.held,
      getBars:async()=>{change(state);return candles(t)}});
    assert.equal(r.state,'retry');assert.equal(r.entries,undefined);assert.deepEqual(r.lines,[]);
  }
  for(const time of [date+'T09:45',date+'T09:45:06',stamp('09:44')]){
    const r=await inspect(t,{getBars:async()=>candles(t)},{time});
    assert.equal(r.state,'retry');assert.equal(r.entries,undefined);
  }
});
test('持仓核对、T+1、到期复核，开盘与尾盘均使用对应节点行情',async()=>{
  assert.equal((await inspect('09:30')).state,'skip');
  assert.match((await inspect('09:30',{positions:()=>[pos]})).summary,/1 \/ 1/);
  assert.match((await inspect('14:55',{positions:()=>[{...pos,bought:date}]},{price:9})).lines[0],/止损.*T\+1/);
  assert.match((await inspect('14:55',{positions:()=>[{...pos,bought:'2026-10-12'}]})).lines[0],/复核日/);
  assert.match((await inspect('14:30',{},{price:10.1,high:10.2})).summary,/尾盘观察 1 只/);
  assert.equal((await inspect('14:30',{},{price:10.1,high:10.2,time:stamp('14:29')})).state,'retry');
});
test('收盘数据缺失不替代为上日；完整后给出下个交易日复盘',async()=>{
  assert.equal((await inspect('15:10',{close:async()=>market()})).state,'retry');
  const r=await inspect('15:10',{close:async()=>({...market(),date})});
  assert.match(r.summary,/2026-12-18 精选 1 只/);assert.match(r.lines[0],/9.99 元/);
});

test('持仓缺少账户总资产时只报告技术信号，三只候选共用最后一个名额',async()=>{
  const stocks=[stock,...[1,2,3,4].map(i=>({...stock,id:'sh60000'+i,sector:'行业'+i}))];
  const d={...market(),unified:1,stocks,strategy:{cap:15},picks:stocks.slice(0,3).map(s=>s.id),
    analysis:Object.fromEntries(stocks.map(s=>[s.id,{eligible:true,buy:9.99,sector:s.sector}]))};
  const held=stocks.slice(3).map(s=>({...pos,id:s.id,qty:7500}));
  const r=await inspect('09:45',{market:()=>d,positions:()=>held,getBars:async()=>candles('09:45')});
  assert.match(r.summary,/技术条件满足 3 只.*最多新增 1 只.*15%.*仓位额度待核验/);
  assert.doesNotMatch([r.summary,...r.lines].join(' '),/买入条件满足|满足限价、风控/);
  assert.equal(r.lines.filter(s=>s.includes('仓位额度待核验')).length,3);
  assert.deepEqual(r.entries.map(e=>e.id),d.picks);
  assert.ok(r.entries.every(e=>e.met===true&&e.reason.includes('仓位额度待核验')));
});

test('重启按时刻保留旧节点；完成后过时、换仓或决策撤销不再提供可用信号',async()=>{
  const old={state:'done',at:'09:30:03',summary:'旧持仓核对',lines:['原记录']};
  const legacy={state:'done',at:'13:10:04',summary:'旧买入评估',lines:['旧版没有逐股结果']};
  let saved={date,records:{'09:30':old,'13:10':legacy}},now=stamp('09:45'),calls=0;
  let data=market(),held=[];
  const open=()=>createCheckpoints({now:()=>now,market:()=>data,positions:()=>held,
    storage:{load:async()=>structuredClone(saved),save:async v=>{saved=structuredClone(v)}},
    getBars:async()=>candles('09:45'),getQuotes:async()=>{
      calls++;return new Map([[id,{price:9.98,previous:10,lots:100,high:10,low:9.7,time:date+'T09:45:03'}]]);
    }});
  const first=await open();await first.tick();
  const live=first.status().rows[2];
  assert.equal(live.decisionId,'published');assert.equal(live.entries[0].met,true);
  assert.equal(live.entries[0].at,date+'T09:45:03');
  const restored=await open();await restored.tick();
  assert.deepEqual(restored.status().rows[2],live);
  assert.deepEqual(restored.status().rows[1],old);
  const snapshot=structuredClone(saved);
  held=[pos];assert.equal(restored.status().rows[2].entries,undefined);
  held=[];data={...market(),picks:[],decisionId:'withdrawn'};
  const withdrawn=(await open()).status().rows[2];
  assert.equal(withdrawn.entries,undefined);assert.deepEqual(withdrawn.lines,[]);
  data=market();now=date+'T09:45:19';
  assert.equal(restored.status().rows[2].entries,undefined);
  now=stamp('13:10');await restored.tick();
  const rows=restored.status().rows;
  assert.equal(rows[2].state,'done');assert.deepEqual(rows[2].lines,live.lines);
  assert.equal(rows[2].entries,undefined);assert.deepEqual(rows[5],legacy);
  assert.equal(calls,1);assert.deepEqual(saved,snapshot);
});

test('部分评估不提供逐股信号，决策撤销时不再展示旧限价',async()=>{
  let data=market();
  const jobs=await createCheckpoints({now:()=>stamp('09:45'),market:()=>data,positions:()=>[],
    storage:{load:async()=>null,save:async()=>{}},getBars:async()=>[],getQuotes:async()=>new Map([
      [id,{price:9.98,previous:10,lots:100,high:10,low:9.7,time:stamp('09:45')}]
    ])});
  await jobs.tick();
  const row=jobs.status().rows[2];
  assert.equal(row.state,'partial');assert.equal(row.entries,undefined);assert.match(row.lines[0],/限价/);
  data={...market(),decisionId:'new',picks:[]};
  assert.deepEqual(jobs.status().rows[2].lines,[]);
});

test('竞价缺失只在 09:25 重试，09:30 连续交易行情不能补造竞价',async()=>{
  let now=stamp('09:25'),calls=0;
  const jobs=await createCheckpoints({now:()=>now,market,positions:()=>[],storage:{load:async()=>null,save:async()=>{}},
    getQuotes:async()=>{calls++;return new Map([[id,{time:stamp('09:30'),price:10,open:10,previous:10,lots:900}]])}});
  await jobs.tick();assert.equal(jobs.status().rows[0].state,'retry');
  now=date+'T09:25:17';await jobs.tick();
  now=stamp('09:30');await jobs.tick();
  const row=jobs.status().rows[0];
  assert.equal(calls,2);assert.equal(row.state,'missing');assert.deepEqual(row.lines,[]);
});

test('收盘决策修订立即隐藏旧限价，重启按新版本重建，不重复触发收盘推送',async()=>{
  let saved,closes=0;
  let data={...market(),date,decisionId:'first'};
  const open=()=>createCheckpoints({now:()=>stamp('15:15'),market:()=>data,
    storage:{load:async()=>structuredClone(saved),save:async v=>{saved=structuredClone(v)}},
    close:async()=>{closes++;return data}});
  const first=await open();
  await first.tick();
  assert.equal(first.status().rows.at(-1).lines.length,1);
  data={...data,picks:[],decisionId:'second'};
  assert.deepEqual(first.status().rows.at(-1).lines,[]);
  for(const legacy of [false,true]){
    if(legacy)delete saved.records['15:10'].decisionId;
    const next=await open();
    assert.equal(next.status().rows.at(-1).state,'retry');
    await next.tick();await next.tick();
    const last=next.status().rows.at(-1);
    assert.match(last.summary,/精选 0 只/);
    assert.equal(last.decisionId,'second');
    assert.deepEqual(last.lines,[]);
  }
  assert.equal(closes,1);
});

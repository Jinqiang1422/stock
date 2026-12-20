import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCheckpoints,inspectNode,schedule} from '../src/checkpoints.mjs';
import {parseQuotes} from '../src/monitor.mjs';

const date='2026-12-17',prior='2026-12-16',id='sh600000';
const stock={id,name:'测试',close:10,pct:2,sector:'行业'};
const pos={id,name:stock.name,cost:10,bought:prior};
const market=()=>({date:prior,plan:{version:3,pool:[stock]},strategy:{cap:30},stocks:[stock],picks:[id],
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
  assert.deepEqual(calls,schedule.map(n=>n.time));assert.equal(jobs.status().rows.length,11);
  h.set('2026-12-18T16:30:00');await jobs.tick();assert.equal(calls.length,12);assert.equal(calls.at(-1),'15:10');
  assert.equal(jobs.status().rows[0].state,'missed');
});
test('失败时仅在本分钟重试，收盘等待 5 分钟，同日不重复完成',async()=>{
  let attempts=0;
  const h=harness(async()=>{if(++attempts<3)throw Error();return {state:'done'}});
  let jobs=await h.open();h.set(stamp('09:25'));await jobs.tick();await jobs.tick();assert.equal(attempts,1);
  h.set(stamp('09:26'));await jobs.tick();assert.equal(jobs.status().rows[1].state,'missing');
  h.set(stamp('15:10'));await jobs.tick();jobs=await h.open();
  h.set(stamp('15:14'));await jobs.tick();assert.equal(attempts,2);
  h.set(stamp('15:15'));await jobs.tick();assert.equal(attempts,3);
  h.set(stamp('15:20'));await jobs.tick();assert.equal(attempts,3);
});
test('竞价盘口没有成交也能观测，但不向常规报价放行；开盘量不使用连续竞价数据',async()=>{
  const data=Array(35).fill('0');
  Object.assign(data,{1:'测试',2:'600000',4:'10',9:'9.97',19:'9.99',30:'20261217092003'});
  const text=`v_${id}="${data.join('~')}";`;
  assert.equal(parseQuotes(text).size,0);
  const auction=await inspect('09:20',{getQuotes:async()=>parseQuotes(text,true)});
  assert.match(auction.lines[0],/买一 9.97 \/ 卖一 9.99/);
  assert.match((await inspect('09:25')).lines[0],/开盘 9.95.*100 手/);
  for(const time of [stamp('09:24'),stamp('09:30'),prior+'T09:25:01'])assert.equal((await inspect('09:25',{},{time})).state,'retry');
  assert.equal((await inspect('09:25',{},{lots:0})).state,'retry');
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
    const cfg={getBars:async()=>candles(t)};
    const r=await inspect(t,cfg);assert.match(r.lines[0],/买入条件满足/);
    assert.match(r.lines[0],t==='09:45'?/前 2 根/:/前 5 根/);
    assert.equal((await inspect(t)).state,'partial');
    assert.match((await inspect(t,cfg,{price:10})).lines[0],/不追价/);
    assert.match((await inspect(t,cfg,{previous:11})).lines[0],/昨收不符/);
    assert.match((await inspect(t,{...cfg,positions:()=>[pos],sectors:async()=>new Map()})).lines[0],/已有该股票/);
    assert.match((await inspect(t,{...cfg,positions:()=>[{...pos,id:'sh600001'}],sectors:async()=>new Map([['600001','行业']])})).lines[0],/同行业/);
    assert.equal((await inspect(t,{...cfg,market:()=>({...market(),date:'2026-12-15'})})).state,'skip');
    assert.equal((await inspect(t,{...cfg,market:()=>({...market(),strategy:{cap:0}})})).state,'skip');
  }
});
test('持仓核对、T+1、到期复核，早盘与尾盘均使用对应节点行情',async()=>{
  assert.equal((await inspect('09:30')).state,'skip');
  assert.match((await inspect('09:30',{positions:()=>[pos]})).summary,/1 \/ 1/);
  assert.match((await inspect('14:55',{positions:()=>[{...pos,bought:date}]},{price:9})).lines[0],/止损.*T\+1/);
  assert.match((await inspect('14:55',{positions:()=>[{...pos,bought:'2026-10-12'}]})).lines[0],/复核日/);
  assert.match((await inspect('10:00',{},{price:10.1})).summary,/沪深 300.*偏强/);
  assert.match((await inspect('11:25')).summary,/跟踪池 1 只/);
  assert.match((await inspect('14:30',{},{price:10.1,high:10.2})).summary,/尾盘观察 1 只/);
  assert.equal((await inspect('14:30',{},{price:10.1,high:10.2,time:stamp('14:29')})).state,'retry');
});
test('收盘数据缺失不替代为上日；完整后给出下个交易日复盘',async()=>{
  assert.equal((await inspect('15:10',{close:async()=>market()})).state,'retry');
  const r=await inspect('15:10',{close:async()=>({...market(),date})});
  assert.match(r.summary,/2026-12-18 精选 1 只/);assert.match(r.lines[0],/9.99 元/);
});

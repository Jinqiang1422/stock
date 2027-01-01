import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSelection,projectSelection,trackSelection} from '../src/decisions.mjs';
import {createDecisions,nextReview} from '../src/decision-service.mjs';
import {breakoutRetest} from '../src/pulse.mjs';
import {schedule} from '../src/checkpoints.mjs';

const date='2026-12-31',now='2027-01-01T16:30:00',target='2027-01-04',id='sh600000';
function fixture(){
  const stocks=Array.from({length:9},(_,i)=>({id:'sh60000'+i,name:'例'+i,sector:i<7?'甲':'乙',close:13,pe:12}));
  const sectors=['甲','乙'].map(name=>({name,hot:true,risers:stocks.filter(s=>s.sector===name).map((s,i)=>({id:s.id,active:true,limit:false,gap:i+2,week:6,relative:2,ma5:12,ma20:11}))}));
  const m={date,revision:'a',decisionId:'b',picks:[id],stocks,analysis:{[id]:{eligible:true,buy:12,sector:'甲'}},
    strategy:{cap:15},plan:{date,version:3,notices:{[id]:'clear'}},overview:{date,total:9,sectors,history:21,focus:{industries:2}}};
  const finance=new Map(stocks.map(r=>[r.id,{profit:1,growth:4,revenueGrowth:0,cashPerShare:1,disclosed:'2026-10-22',period:'2026-09-30'}]));
  const tech={date,revision:'a',decisionId:'b',rows:[]};
  return {m,finance,tech,now};
}

test('突破须先创新高，回踩不破后重新站回 MA5，单边上涨不是确认',()=>{
  const base=Array(10).fill(10);
  assert.deepEqual(breakoutRetest([...base,12,10.1,11]),{ago:2,level:10});
  for(const end of [[12,9.9,11],[12,12.1,12.2],[12,10.1,10.2],[12,null,13]])assert.equal(breakoutRetest([...base,...end]),null);
});
test('正式只列一次，回踩优先、行业轮选、最多五只；未确认公告不视作通过',()=>{
  const c=fixture();c.m.overview.sectors[0].risers[4].retest={ago:3,level:10};
  const b=buildSelection(c.m,c);
  assert.throws(()=>projectSelection({...c.m,decisionId:'new'},b,c.now),/快照/);
  assert.deepEqual(b.watch.map(r=>r.id.slice(-1)),['4','7','1','8','2']);
  assert.equal(b.watch[0].confirmed,true);assert.equal(b.watch[0].notice,undefined);
  assert.equal(b.plan.length,1);assert.equal(b.watch.some(s=>s.formal||s.buy),false);
  assert.ok(b.missing.includes('部分公告'));
});
test('财报时点、估值缺口、估算涨停、风险和旧技术快照逐项处理，不补位',()=>{
  const c=fixture();c.finance.get('sh600001').disclosed=date;c.m.stocks[2].pe=null;c.m.stocks[3].pe=61;
  c.m.overview.sectors[0].risers[4].limit=true;c.m.overview.sectors[0].risers[5].active=null;
  c.notices={sh600006:'risk'};c.tech.rows=[{id:'sh600007',tags:['risk'],reason:'假突破'}];
  const b=buildSelection(c.m,c);assert.deepEqual(b.watch.map(r=>r.id),['sh600008']);
  assert.equal(b.row('sh600001').quality,null);assert.equal(b.rejected.length,2);
  assert.equal(b.row('sh600007').label,'风险排除');c.tech.decisionId='old';
  assert.equal(buildSelection(c.m,c).watch.length,2);
  c.finance.clear();const gap=buildSelection(c.m,c);assert.equal(gap.funnel.at(-1)[1],null);assert.equal(gap.complete,false);
});
test('X 须为已核验且时间合法的记录；收盘榜、迟报和缺口不能等同持续入榜',()=>{
  const c=fixture(),sid='sh600005';
  c.journal={accounts:[{account:'a',checkedAt:'2027-01-01T07:00:00Z'}],posts:[{account:'a',time:'2027-01-01T06:00:00Z',ids:[sid]},
    {account:'a',time:'2027-01-01T08:01:00Z',ids:[id]}]};
  c.book={day:date,at:date+'T15:11:00',closing:true,tracked:{net:{[sid]:{rank:2}}}};
  const b=buildSelection(c.m,c);assert.equal(b.row(sid).support,false);assert.match(b.row(sid).flow,/收盘净流入/);
  assert.ok(b.row(sid).extra.some(v=>v.includes('@a')));assert.ok(!b.row(id).extra.some(v=>v.includes('@a')));
  c.now=target+'T09:45:02';assert.equal(buildSelection(c.m,c).row(sid).flow,null);
  Object.assign(c.book,{closing:false,universeDate:date,universeRevision:c.m.revision,samples:15,day:target,at:target+'T09:45:01'});c.book.tracked.net[sid].hits=4;
  assert.equal(buildSelection(c.m,c).watch[0].id,sid);
  c.book.universeRevision='old';assert.equal(buildSelection(c.m,c).row(sid).support,false);c.book.universeRevision=c.m.revision;
  c.warning='缺口';assert.equal(buildSelection(c.m,c).row(sid).support,false);
  c.now=target+'T09:48:00';assert.equal(buildSelection(c.m,c).row(sid).flow,null);
});
test('只接受同版节点和新鲜报价，技术满足不授权下单，已有同行业、撤销、过期均阻断',()=>{
  const c=fixture(),b=buildSelection(c.m,c),at=target+'T09:45:01';
  const node={state:'done',decisionId:'b',entries:[{id,met:true,reason:'突破',price:11,at}]};
  const nodes={day:target,rows:schedule.map(s=>s.time==='09:45'?node:null)};
  const read=(time=at,held=[])=>projectSelection(c.m,b,time,nodes,[id],held).plan[0];
  assert.equal(read().label,'技术满足 · 额度待核');assert.equal(read(target+'T09:45:17').label,'等待买点');
  assert.equal(read(at,null).buy,undefined);assert.equal(read(at,[{id:'sh600001'}]).buy,undefined);
  node.state='partial';assert.equal(read().label,'等待买点');node.state='done';node.decisionId='old';assert.equal(read().label,'等待买点');
  assert.equal(read(target+'T15:00:00').buy,undefined);c.m.strategy.cap=0;assert.equal(read().buy,undefined);
  c.m.strategy.cap=15;c.m.plan.incomplete=true;assert.equal(read().buy,undefined);
});
test('观察归档重复计算不写入，保留首次记录、移出原因，缺数据或过期不清空名单',()=>{
  const c=fixture(),b=buildSelection(c.m,c),first=trackSelection(null,b),sid=b.watch[0].id;
  assert.equal(trackSelection(first,{...b,at:now.slice(0,11)+'19:00:00'}),first);
  c.notices={[sid]:'risk'};const next=trackSelection(first,buildSelection(c.m,c));
  assert.match(next.removed[0].why,/公告/);assert.equal(next.rows[0].first,now);
  assert.equal(trackSelection(next,{...b,complete:false}),next);assert.equal(trackSelection(next,{...b,at:target+'T15:01:00'}),next);
});
test('休市不生成假节点，交易时段按北京时间推进',()=>{
  assert.equal(nextReview(now),target+' 08:30');assert.equal(nextReview(target+'T09:20:00'),target+' 09:25');
  assert.equal(nextReview(target+'T15:10:00'),target+' 19:15');assert.equal(nextReview(target+'T19:16:00'),'2027-01-05 08:30');
});
test('服务单写、读取不触发计算；版本切换拒绝旧投影，解密失败保护原记录',async()=>{
  const c=fixture();let handle,reads=0,writes=0,market=c.m;
  const d=createDecisions({post:(key,fn)=>{handle=fn},market:()=>market,now:()=>now,technical:async()=>{reads++;return c.tech},
    financial:async()=>c.finance,social:async()=>null,quant:async()=>null,storage:()=>({load:async()=>{throw Error()},save:async()=>{writes++}})});
  const read=(ids=[])=>{let response;handle({snapshot:market,input:{ids},send:(data,status=200)=>{response={data,status}}});return response};
  await Promise.all([d.tick(),d.tick()]);assert.equal(read().data.personal.length,0);assert.equal(read([id,id]).data.personal.length,1);
  assert.equal(read(['invalid']).status,400);assert.match(read().data.archiveError,/保护/);
  assert.equal(reads,1);assert.equal(writes,0);market={...c.m,decisionId:'updated'};
  assert.equal(read().status,503);assert.equal(d.evidence(id),null);
});

test('先综合后截取，技术、利润与量化分类，不把同源模板重复加权或把研究股变成正式股',()=>{
  const c=fixture(),sid='sh600006',other='sh600005';
  const before=buildSelection(c.m,c);
  assert.equal(before.watch.some(r=>r.id===sid),false);
  c.model={date,comparable:true,candidates:[{id:other}]};
  c.checks={[other]:{passed:['甲','乙'],total:3,missing:1},[sid]:{passed:[],total:2,missing:2}};
  c.growth={date,matches:[{id:sid}]};
  c.tech.rows=[{id:sid,tags:['watch'],reason:'量价与形态确认'}];
  const b=buildSelection(c.m,c),out=projectSelection(c.m,b,now);
  assert.deepEqual(out.plan.map(r=>r.id),[id]);assert.equal(out.watch[0].id,sid);
  assert.deepEqual(out.watch[0].signals,['技术共振','小市值营业利润加速']);
  assert.deepEqual(b.row(other).signals,['量化条件支持']);
  assert.ok(out.missing.includes('多策略核对'));assert.equal(out.coverage.partial,2);
  assert.equal(out.pool,undefined);assert.ok(out.watch.every(r=>!r.buy));
  c.notices={[sid]:'risk'};assert.ok(!buildSelection(c.m,c).watch.some(r=>r.id===sid));
  c.notices={};c.growth.date='2026-12-30';c.tech.revision='old';
  assert.deepEqual(buildSelection(c.m,c).row(sid).signals,[]);
});

async function settled(read){
  for(let i=0;i<300;i++){
    const current=read();if(!current.updating)return current;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  throw Error('未完成核验');
}

test('自动汇总逐股核对全部候选，原排名五名之外也能优先入选，不靠前端点击，不记录核对中的临时排名',async()=>{
  const c=fixture(),calls=[],saved=[];let handle;
  const sid='sh600006';
  const d=createDecisions({post:(key,fn)=>{handle=fn},market:()=>c.m,now:()=>now,technical:async()=>c.tech,
    financial:async()=>c.finance,social:async()=>null,quant:async()=>null,
    storage:()=>({load:async()=>null,save:async r=>saved.push(r)}),
    bridge:{call:async(group,op,{rows})=>{
      const code=rows[0].code;calls.push(code);
      return {results:[{strategy:'示例',checks:[{status:sid.endsWith(code)?'pass':'missing'}]}]};
    }}});
  const read=()=>{let result;handle({snapshot:c.m,input:{},send:data=>{result=data}});return result};
  await d.tick();assert.equal(saved.length,0);
  const result=await settled(read);
  assert.deepEqual(calls.sort(),c.m.stocks.map(s=>s.id.slice(2)).sort());
  assert.equal(result.watch[0].id,sid);assert.equal(result.coverage.compared,9);
  assert.equal(result.coverage.partial,8);assert.match(result.watch[0].extra.join(' '),/通过模板：示例/);
  await d.tick();await d.tick();assert.equal(calls.length,9);assert.equal(saved.length,1);assert.equal(saved[0].rows[0].id,sid);
});

test('开仓结论遵守持仓限制、过期与空仓，缺失资料不表示通过',()=>{
  const c=fixture(),b=buildSelection(c.m,c);
  assert.equal(projectSelection(c.m,b,now).verdict,'1 只等待买点');
  assert.equal(projectSelection(c.m,b,now,null,[],[{id}]).verdict,'计划暂不可执行');
  assert.equal(projectSelection(c.m,b,target+'T15:00:00').verdict,'已过有效期');
  c.m.strategy.cap=0;assert.equal(projectSelection(c.m,b,now).verdict,'暂停新仓');
  c.m.strategy.cap=15;c.m.picks=[];
  assert.equal(projectSelection(c.m,buildSelection(c.m,c),now).verdict,'只观察，不新增仓位');
});

test('盘后后台补查日线、公告和营业利润，排除风险，重复轮询不重复请求',async()=>{
  const c=fixture(),checked=[],calls=[],sid='sh600006';let handle,growthRuns=0;
  for(const s of c.m.stocks)Object.assign(s,{volume_ratio:2,total_mv:1e10});
  const d=createDecisions({post:(key,fn)=>{handle=fn},market:()=>c.m,now:()=>date+'T15:25:00',technical:async()=>c.tech,
    financial:async()=>c.finance,social:async()=>null,quant:async()=>null,
    studio:{request:async()=>{growthRuns++;return {date,decisionId:'b',revision:'a',matches:[{id:sid}]}}},
    notice:async id=>{checked.push(id);return id==='sh600001'?'risk':'clear'},
    loadBars:async stock=>[[date,12,stock.id===sid?12:13,14,11,560]],
    storage:()=>({load:async()=>null,save:async()=>{}}),
    bridge:{call:async(group,op,{rows,bars})=>{
      calls.push([rows[0].code,!!bars[rows[0].code]]);
      return {results:[{strategy:'示例',checks:[{status:'fail'}]}]};
    }}});
  await d.tick();
  const read=()=>{let data;handle({snapshot:c.m,input:{},send:r=>{data=r}});return data};
  const out=await settled(read);
  assert.equal(out.watch[0].id,sid);assert.equal(out.rejected[0].id,'sh600001');
  assert.equal(checked.length,8);assert.equal(out.coverage.notices,8);
  assert.deepEqual(calls.filter(([,hasBars])=>!hasBars),[['600006',false]]);
  await d.tick();await settled(read);await d.tick();assert.equal(growthRuns,1);
  assert.equal(calls.length,9);assert.equal(checked.length,8);
});

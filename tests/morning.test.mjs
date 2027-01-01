import test from 'node:test';
import assert from 'node:assert/strict';
import {morningReport} from '../src/morning.mjs';
import {createMorning,collectMorning} from '../src/morning-run.mjs';
import {createQuoteService} from '../src/flow.mjs';
import {parseQuotes} from '../src/monitor.mjs';

const day='2027-01-04',id='sz000001',name='示例银行';
const plan={reason:'需求恢复',invalid:'客户流失',days:10};
const row={id,name,qty:100,available:100,cost:10,basis:1002,previous:10,realized:19,dailyRealized:0,held:5,plan};
const announcement={id,source:'巨潮资讯',title:'业绩预告',url:'https://static.cninfo.com.cn/1.pdf',date:day,
  publishedAt:day+'T09:19:59',fetchedAt:day+'T09:20:04',body:'归母净利润同比下降30%。审计结果存在不确定性。'};
const quote={time:day+'T09:20:00',bid:9.5,ask:9.5,previous:10,price:12};
const empty={events:[],missing:[]};
const report=(events=[announcement],q=quote,p={},policy=empty)=>morningReport({day,rows:[{...row,...p}],issuers:{[id]:{events,missing:[]}},
  policy,quotes:new Map([[id,q]]),generatedAt:day+'T09:20:05'});
test('跨年连续休市，核查自前交易日09:20起，严格排除当日截止、晚发及时间不明',()=>{
  const dates=['2026-12-31T09:19:59','2026-12-31T09:20:00','2027-01-02T12:00:00',day+'T09:19:59',day+'T09:20:00',day+'T09:20:01',null];
  const events=dates.map((publishedAt,i)=>({...announcement,publishedAt,date:publishedAt?.slice(0,10)??day,title:'消息'+i,url:announcement.url+i}));
  const data=report([...events,events[1],{...events[2],url:announcement.url},{...announcement,id:'sh600000'}]);
  assert.equal(data.start,'2026-12-31T09:20:00');
  assert.deepEqual(data.rows[0].events.map(e=>e.title),['消息1','消息2','消息3']);
  assert.match(data.missing.join(),/缺少公开时刻/);
});
test('日期与索引可见时间分开，转载、无正文、否认和题材关联不推断经营利空',()=>{
  const e={...announcement,publishedAt:null,observedAt:day+'T09:10:00'};
  assert.equal(report([e]).rows[0].events[0].publishedAt,null);
  for(const change of [{clue:true},{body:''},{title:'关于业绩预告的澄清公告'},{scope:'产业链影响'},{body:'网传归母净利润同比下降30%不属实。'}]){
    const r=report([{...e,...change}]).rows[0];
    assert.equal(r.events[0].kind,'待核实');assert.doesNotMatch(r.advice,/退出|减仓/);
  }
});
test('同名不同正文需保留冲突，排除跨句否认、借款合同和盘后修订',()=>{
  const up={...announcement,url:'https://static.cninfo.com.cn/2.pdf',body:'净利润同比增长20%。'};
  const conflict=report([announcement,up]).rows[0];
  assert.equal(conflict.events.length,2);assert.match(conflict.advice,/不足/);
  for(const change of [{body:'公司澄清如下。净利润同比下降25%。上述市场传言完全不属实。'},
    {title:'签订合同',body:'公司已签订贷款合同。'}]){
    assert.equal(report([{...announcement,...change}]).rows[0].events[0].kind,'待核实');
  }
  assert.equal(report([{...announcement,revisedAt:day+'T10:00:00'}]).rows[0].events.length,0);
});
test('未来仅标日期的公告及他股来源缺口不应影响当日建议',()=>{
  const future={...announcement,date:'2027-01-05',publishedAt:null,body:''};
  const gap={date:day,ids:['sh600000'],message:'发布时间不明'};
  const r=report([announcement,future],quote,{}, {events:[],missing:[gap.message],unavailable:[],gaps:[gap]});
  assert.deepEqual(r.missing,[]);assert.equal(r.rows[0].advice,'考虑退出');
});
test('只用同价盘口估算，浮盈、当日损益、已实现、原判断条件分别保留',()=>{
  const r=report().rows[0];
  assert.deepEqual([r.price,r.floating,r.daily,r.dailyRealized,r.realized,r.weight],[9.5,-52,-50,0,19,100]);
  assert.deepEqual([r.upper,r.lower,r.held],[11,9.5,5]);
  assert.match(r.invalid,/客户流失/);
  assert.match(r.events[0].counter,/不确定/);
  assert.equal(r.advice,'考虑退出');
  assert.equal(report([],quote).rows[0].advice,'持有观察');
  assert.equal(report([announcement],quote,{available:0}).rows[0].advice,'持有观察');
  assert.equal(report([announcement],{...quote,bid:10,ask:10}).rows[0].advice,'持有观察');
  assert.equal(report([announcement],{...quote,bid:10,ask:10},{held:10}).rows[0].advice,'分批减仓');
  assert.equal(report([{...announcement,body:'净利润同比增长30%。'}],{...quote,bid:10,ask:10}).rows[0].advice,'继续持有');
});
test('旧盘口、时间穿越、来源缺失、除权待核验均不能生成确定建议',()=>{
  for(const change of [{time:day+'T09:20:01'},{time:'2026-12-31T09:19:59'},{time:day+'T09:18:59'},{bid:9.4},{bid:0,ask:0},{previous:9.99}]){
    const r=report([announcement],{...quote,...change}).rows[0];
    assert.equal(r.floating,null);assert.equal(r.daily,null);assert.equal(r.advice,'观察，不足以形成操作建议');
  }
  assert.match(report([announcement],quote,{}, {events:[],missing:['证监会']}).rows[0].advice,/不足/);
  assert.match(report([announcement],quote,{plan:null}).rows[0].advice,/不足/);
});
test('盘前报价走快照，不进入盘中成交检查',async()=>{
  const fields=Array(40).fill('');
  Object.assign(fields,{2:'000001',3:'0',4:'10',9:'9.5',19:'9.5',30:'20270104091951'});
  const text='v_sz000001="'+fields.join('~')+'"';
  const quotes=createQuoteService({now:()=>day+'T09:19:51',auction:async(ids,snapshot)=>parseQuotes(text,snapshot)});
  assert.equal((await quotes([id],true)).get(id).bid,9.5);
  assert.equal(parseQuotes(text).size,0);
});
test('外部采集仅收到公开标识，来源异常仍逐股输出，保留未核实线索',async()=>{
  const seen=[];
  const data=await collectMorning({day,rows:[row,{...row,id:'sh600000',name:'其他银行'}],quotes:[[id,quote]]},{
    company:async input=>{seen.push(input);throw Error('offline')},
    government:async input=>{seen.push(input);return empty},
    news:async input=>{seen.push(input);return {at:day+'T09:20:05',items:[{date:day+' 08:00:00',source:'线索',url:'https://example.org/news',title:'业绩预测'}]}}
  });
  assert.doesNotMatch(JSON.stringify(seen),/客户流失|qty|realized|cost|plan|basis/);
  assert.equal(data.rows.length,2);
  for(const r of data.rows){assert.match(r.advice,/不足/);assert.equal(r.events[0].kind,'待核实')}
});

test('休市、并发、重启与中断恢复只存一份报告，采样不改账，盘后不补假盘口',async()=>{
  let at='2027-01-01T09:20:01',state=null,scans=0,reads=0;
  const current={rows:[{...row,observation:{key:'first',held:row.held,plan}}],trades:[]};
  const opts={now:()=>at,storage:{load:async()=>state,save:async x=>{state=structuredClone(x)}},
    monitor:{positions:()=>[row],request:async arg=>{
      assert.deepEqual(arg,{op:'status'});reads++;
      return current;
    }},market:()=>({date:'2026-12-31',stocks:[{id,name,close:10}]}),
    getQuotes:async()=>new Map([[id,{...quote,time:at}]]),
    collect:async pending=>{
      if(++scans===1)throw Error('interrupt');
      return collectMorning(pending,{company:async()=>empty,government:async()=>empty,news:async()=>({items:[]}),now:()=>at});
    }};
  let task=await createMorning(opts);
  await task.tick();assert.equal(task.status(current).state,'closed');assert.equal(task.status(current).nextDay,day);
  at=day+'T09:19:51';await task.tick();assert.equal(reads,0);
  at=day+'T09:20:01';await Promise.all([task.tick(),task.tick()]);assert.equal(task.status(current).state,'error');
  assert.equal(state.pending.day,day);assert.equal(reads,1);
  at=day+'T10:00:00';task=await createMorning(opts);await task.tick();
  assert.equal(task.status(current).report.rows[0].quoteTime,day+'T09:19:51');
  assert.equal(task.status(current).report.rows[0].daily,-50);
  task=await createMorning(opts);await task.tick();
  assert.equal(task.status(current).state,'done');assert.equal(state.reports.length,1);assert.equal(scans,2);
  at='2027-01-05T15:35:00';await task.tick();assert.equal(task.status(current).state,'error');assert.equal(reads,1);
});

test('休市与次日核查前只列当前账本，历史回放单独读取',async()=>{
  const historical={...report(),replay:true};
  const task=await createMorning({storage:{load:async()=>null},history:{load:async()=>historical}});
  const p={...row,id:'sh600000',name:'新持仓',observation:{key:'new',plan}};
  for(const asOf of ['2027-01-05T08:35:00','2027-01-09T10:00:00']){
    const data=task.status({asOf,rows:[p]});
    assert.deepEqual(data.report.rows.map(x=>x.id),[p.id]);
    assert.equal(data.report.rows[0].pending,'待核查');
    assert.equal(data.archive.day,day);
    assert.ok(!JSON.stringify(data).includes(name));
  }
  assert.deepEqual(task.archive(),historical);
});

test('换仓和清仓按当前顺序同步，原组合结论与权重失效，同一代码重新建仓不复用',async()=>{
  const a={...row,roundKey:'old',observation:{key:'old',held:row.held,plan}};
  const b={...a,id:'sh600000',name:'已清仓',roundKey:'b',observation:{...a.observation,key:'b'}};
  const source=morningReport({day,rows:[a,b],issuers:{[id]:{events:[announcement],missing:[]}},policy:empty,
    quotes:new Map([[id,quote]]),generatedAt:day+'T09:20:05'});
  const task=await createMorning({storage:{load:async()=>({reports:[source]})},now:()=>day+'T11:20:00'});
  const current=rows=>task.status({rows}).report;
  const c={...b,id:'sh600001',name:'新持仓'};
  const changed=current([c,a]);
  assert.deepEqual(changed.rows.map(r=>r.id),[c.id,id]);
  assert.equal(changed.rows[1].events.length,1);
  assert.equal(changed.rows[1].weight,null);
  assert.doesNotMatch(JSON.stringify(changed),/已清仓/);
  assert.deepEqual(current([]).rows,[]);
  for(const change of [{qty:50},{cost:11},{basis:1003},{available:0},{observation:{...a.observation,key:'new'}},
    {observation:{...a.observation,plan:{...plan,invalid:'条件变化'}}}]){
    const p=current([{...a,...change}]).rows[0];
    assert.ok(p.pending);assert.equal(p.events.length,0);assert.match(p.advice,/不足/);
  }
  assert.deepEqual(current([a,b]).rows,source.rows);
  assert.equal(task.archive().rows.length,2);
});

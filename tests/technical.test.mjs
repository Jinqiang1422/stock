import test from 'node:test';
import assert from 'node:assert/strict';
import {createTechnical} from '../src/technical.mjs';
import {evidence} from '../src/evidence.mjs';

const date='2026-12-31',prior='2026-12-30',revision='active';
const [a,b,c,d,e,f]=['sh600000','sz000001','bj920100','sh600010','sh600020','sh600030'];
const snapshot={date,revision,stocks:[a,b,c,d,e,f].map(id=>({id}))};
const labels={flag:'高旗形',turtle:'海龟突破',limit_down:'上升趋势放量急跌'};
const group=(key,...ids)=>({key,codes:ids.map(id=>id.slice(2))});
function input(){
  const focus=[
    {code:a,sub:'S2标准',rs60:10,sig:'buy',sig_date:date,pivot:10,close:11},
    {code:c,sub:'S1',sig:'sell',sig_date:prior,pivot:9,close:8},
  ];
  const stage={asOf:date,bench:date,revision,from:prior,focus,
    members:new Map([...focus,{code:f,sub:'S2标准'}].map(row=>[row.code,{...row}]))};
  const sx={labels,market:{day:date,revision,groups:[group('flag',a,a,b),group('turtle',b),group('private_placement',e)]}};
  const strong={result:{date,revision,rows:[
    {id:a,lastDate:date,stage:'S4',startDate:prior,signalDate:date,reason:'回踩确认',ma5:10},
    {id:d,lastDate:date,stage:'S1',startDate:date,reason:'放量启动'},
  ]}};
  return {stage,sx,strong};
}

test('按股票合并启动、有效形态和窗口内信号，保留原始日期和不同粒度的明细',()=>{
  const sources=input(),original=structuredClone(sources);
  const api=createTechnical(snapshot,sources);
  const flow={snapshot:{day:date,at:date+'T14:55:00',samples:5,tracked:{net:{[a]:{hits:3},[f]:{hits:1}},inflow:{}}}};
  const {rows}=api.list(flow);
  assert.deepEqual(rows.map(r=>r.id).sort(),[a,b,c,d].sort());
  const byId=new Map(rows.map(row=>[row.id,row]));
  const r=byId.get(a);
  assert.deepEqual(r.start,sources.strong.result.rows[0]);
  assert.deepEqual(r.patterns,['高旗形']);
  assert.deepEqual(r.patternKeys,['flag']);
  assert.deepEqual(r.funds,{net:3,inflow:0});
  assert.deepEqual(r.stage,{phase:'S2标准',rs60:10,signal:'buy',pivot:10,failed:false,unverified:false});
  assert.ok(r.tags.includes('watch')&&r.tags.includes('pullback'));
  assert.deepEqual(byId.get(b).patterns,['高旗形','海龟突破']);
  assert.ok(!byId.get(b).tags.includes('watch'));
  assert.deepEqual(byId.get(c).focus,sources.stage.focus[1]);
  assert.equal(byId.get(c).stage.signal,null);
  assert.ok(byId.get(c).tags.includes('risk'));
  assert.deepEqual(byId.get(d).patterns,[]);
  const proof=api.evidence([a,f],flow);
  assert.deepEqual(proof.rows[a],{stage:r.stage,patterns:r.patterns,funds:r.funds,
    start:{stage:'S4',reason:'回踩确认',startDate:prior,signalDate:date}});
  assert.equal(proof.rows[f].start,null);
  assert.equal(proof.rows[f].stage.phase,'S2标准');
  assert.deepEqual(evidence(date,[a,f],{...sources,revision,flow}),proof);
  assert.deepEqual(sources,original);
});

test('下跌阶段与启动回踩确认独立展示，破位、假突破、回落和急跌覆盖正向标签',()=>{
  const checks=[
    [s=>s.stage.members.get(a).sub='S4',/下跌/],
    [s=>s.stage.focus[0].status='false_break',/假突破/],
    [s=>s.stage.focus[0].close=10,/回落/],
    [s=>s.sx.market.groups.push(group('limit_down',a)),/急跌/],
    [s=>s.strong.result.rows[0].stage='S6',/MA5/],
    [s=>s.strong.result.rows[0].stage='S7',/MA10/],
  ];
  for(const [change,label] of checks){
    const s=input();change(s);
    const row=createTechnical(snapshot,s).list().rows.find(r=>r.id===a);
    assert.ok(row.tags.includes('risk')&&!row.tags.includes('watch'));
    assert.equal(row.tags.includes('pullback'),row.start.stage==='S4');
    assert.match(row.reason,label);
    assert.ok(row.next.length);
  }
});

test('分组异常、未衔接、未核验和资金缺失不计作零命中或确认',()=>{
  const s=input();
  s.sx.market.excluded=['600000'];
  s.sx.market.groups[1].issues=1;
  s.stage.members.get(a).unverified=true;
  const api=createTechnical(snapshot,s);
  const {rows,scanPartial}=api.list();
  assert.equal(scanPartial,true);
  const row=rows.find(r=>r.id===a);
  assert.equal(row.patternKeys,null);
  assert.equal(row.patterns,null);
  assert.equal(row.focus,null);
  assert.equal(row.stage.unverified,true);
  assert.ok(!row.tags.includes('watch'));
  assert.equal(row.funds,null);
  assert.deepEqual(rows.find(r=>r.id===b).patterns,['高旗形']);
  const missing=createTechnical(snapshot,{stage:null,sx:null,strong:null});
  assert.deepEqual(missing.ready,{start:false,stage:false,scan:false});
  assert.deepEqual(missing.list().rows,[]);
  assert.deepEqual(missing.evidence([a]).rows[a],{stage:null,patterns:null,funds:null,start:null});
});

test('只读技术快照的两种视图共用核验结果，资金按每次请求刷新',()=>{
  const api=createTechnical(snapshot,input());
  const flow={snapshot:{day:date,at:date+'T14:56:00',samples:5,tracked:{net:{[a]:{hits:3}},inflow:{}}}};
  const first=api.evidence([a],flow).rows[a];
  const before=api.list(flow).rows.find(row=>row.id===a);
  assert.deepEqual(first.funds,{net:3,inflow:0});
  assert.deepEqual(before.funds,first.funds);
  flow.snapshot.tracked.net[a].hits=4;
  flow.snapshot.tracked.inflow[a]={hits:8};
  const after=api.list(flow).rows.find(row=>row.id===a);
  assert.deepEqual(after,{...before,funds:{net:4,inflow:null}});
  assert.deepEqual(api.evidence([a],flow).rows[a].funds,after.funds);
  assert.equal(api.list().rows.find(row=>row.id===a).funds,null);
  assert.deepEqual(first.funds,{net:3,inflow:0});
});

test('损坏的分组与个股逐项跳过，可用状态依据同版核验结果',()=>{
  const s=input();
  s.sx.market.groups.push(null,{codes:['600020']},{key:'bad',codes:'600020'});
  s.strong.result.rows.push(null,{},{id:e,stage:'S0'});
  s.stage.focus.push(null,{},{code:e,sig:'buy'});
  const api=createTechnical(snapshot,s);
  assert.deepEqual(api.ready,{start:true,stage:true,scan:true});
  assert.equal(api.list().scanPartial,true);
  assert.deepEqual(api.list().rows.map(r=>r.id).sort(),[a,b,c,d].sort());
  s.sx.market.groups=s.sx.market.groups.slice(2);
  s.strong.result.rows=null;
  s.stage.bench=prior;
  const bad=createTechnical(snapshot,s);
  assert.deepEqual(bad.ready,{stage:false,start:false,scan:false});
  assert.deepEqual(bad.list().rows,[]);
});

test('联合观察按独立来源互证，同源阶段与突破、历史突破及资金上榜不单独确认',()=>{
  const s=input();
  const flow={snapshot:{day:date,at:date+'T14:55:00',samples:5,tracked:{net:{[a]:{hits:5}},inflow:{}}}};
  const watch=()=>createTechnical(snapshot,s).list(flow).rows.find(row=>row.id===a).tags.includes('watch');
  s.strong=null;
  s.sx=null;
  assert.equal(watch(),false);
  s.sx=input().sx;
  assert.equal(watch(),true);
  s.stage.members.get(a).sub='S1';
  s.stage.members.get(a).sig_date=s.stage.focus[0].sig_date=prior;
  assert.equal(watch(),false);
  s.stage.members.get(a).sub='S2发展';
  assert.equal(watch(),true);
});

test('跨版本、跨交易日、超窗口及未来信号不进入技术列表或当日证据',()=>{
  for(const mismatch of ['date','revision']){
    const s=input();
    s.strong.result[mismatch]=prior;
    s.sx.market[mismatch==='date'?'day':mismatch]=prior;
    s.stage[mismatch==='date'?'bench':mismatch]=prior;
    const api=createTechnical(snapshot,s);
    assert.deepEqual(api.list().rows,[]);
    assert.deepEqual(api.evidence([a]).rows[a],{stage:null,patterns:null,funds:null,start:null});
  }
  const s=input();
  s.stage.members.get(a).sig_date=s.stage.focus[0].sig_date='2027-01-04';
  s.stage.from=date;
  s.strong.result.rows[0].signalDate='2027-01-04';
  s.strong.result.rows[1].lastDate=prior;
  const {rows}=createTechnical(snapshot,s).list();
  assert.deepEqual(rows.map(r=>r.id).sort(),[a,b].sort());
  assert.ok(rows.every(r=>!r.start&&!r.focus&&!r.stage?.signal));
});

test('成交量只比较前后可衔接的原始成交股数，停牌、参考价变化或缺失留空',()=>{
  const stocks=snapshot.stocks.map(s=>({...s,volume:1500,previous:10,sector:'测试行业'}));
  const quotes={[a]:[10,11,1,1000],[b]:[10,11,1,0],[c]:[11,11,1,1000]};
  const {rows}=createTechnical({...snapshot,stocks},{...input(),quotes}).list();
  assert.equal(rows.find(r=>r.id===a).volumeChange,50);
  assert.ok(rows.filter(r=>r.id!==a).every(r=>r.volumeChange===null));
  assert.ok(rows.every(r=>r.industry==='测试行业'));
});

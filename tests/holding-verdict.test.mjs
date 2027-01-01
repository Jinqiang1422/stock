import test from 'node:test';
import assert from 'node:assert/strict';
import {createMonitor} from '../src/monitor.mjs';
import {holdingVerdict} from '../src/holding-verdict.mjs';

const day='2026-12-16',asOf=day+'T10:06:02',id='sh600000';
const plan={days:8,reason:'主营订单增加',invalid:'核心合同被取消'};
const observation={key:'current',start:'2026-12-14',held:3,plan};
const quote={price:10,time:day+'T10:06:00'};
const technical={slot:day+'T10:05:00',kind:'hold',reason:'回调缩量'};
const p={id,cost:10,bought:observation.start,qty:200,available:200,upper:11,lower:9.5,observation,quote,technical};
const evidence={date:'2026-12-15',industry:'银行',hot:true,trend:true,flow:'大单净流入曾上榜',technical:'站上均线',risk:null};
const negative={scope:'公司直接影响',verified:true,kind:'利空',title:'公告',view:'公司发生债务逾期'};
const row={id,roundKey:observation.key,events:[]};
const morning=(r,props={})=>({state:'done',report:{day,cutoff:day+'T09:20:00',rows:[r],...props}});
const portfolio={asOf,active:true,morning:morning(row)};
const verdict=(changes={},context={},market=evidence)=>holdingVerdict({...p,...changes},{portfolio:{...portfolio,...context},evidence:market});
const text=v=>[v.action,v.reason,v.next,v.invalid,...v.evidence].join(' ');

test('实接内存监控状态：加仓不重置期限，止损优先，只复核可卖部分，不改写数据',async()=>{
  const stock={id,name:'样本股',close:10};
  const monitor=await createMonitor({storage:{load:async()=>null,save:async()=>{}},now:()=>asOf,stocks:()=>[stock],
    getQuotes:async()=>new Map([[id,{...quote,price:9.5}]]),bound:async()=>false});
  for(const [revision,date] of [observation.start,day].entries()){
    const result=await monitor.request({op:'trade',revision,id,date,price:10,qty:100,side:'buy',fee:0,plan:{...plan,days:3},reason:revision?'加仓理由':plan.reason});
    assert.equal(result.problem,undefined);
  }
  await monitor.tick();
  const book=await monitor.request({op:'status'}),before=structuredClone(book);
  const v=holdingVerdict(book.rows[0],{portfolio:book,evidence});
  assert.match(v.action,/止损/);
  assert.match(v.reason,/9\.50/);
  assert.match(text(v),/可卖 100 股/);
  assert.match(text(v),/T\+1/);
  assert.match(text(v),/计划到期/);
  assert.match(text(v),/核心合同被取消/);
  assert.deepEqual(book,before);
});

test('止损和止盈含边界，优先于看多技术，T+1 或股数未知不给即时执行建议',()=>{
  const up={...technical,kind:'add'},stop={...quote,price:9.5},profit={...quote,price:11};
  assert.match(verdict({quote:stop,technical:up}).action,/止损/);
  const v=verdict({quote:profit,technical:up});
  assert.match(v.action,/分批止盈/);
  assert.match(v.invalid,/11\.00/);
  for(const [stock,limit] of [[{available:0},/T\+1/],[{qty:null,available:undefined},/股数待/]]){
    const blocked=verdict({...stock,quote:stop});
    assert.match(text(blocked),limit);
    assert.match(text(blocked),/止损/);
    assert.doesNotMatch(blocked.action,/退出|卖出|减仓|分批/);
  }
});

test('暂估、无成交、过时报价、未来报价、盘前与休市不作盘中触发',()=>{
  const stale={...quote,price:9,time:day+'T10:05:46'},mark={price:9,date:day};
  for(const [stock,context,why] of [
    [{quote:null,mark:{...mark,cached:true}}, {}, /暂估/],
    [{quote:null,mark:{...mark,reference:true}}, {}, /无成交/],
    [{quote:stale},{},/有效报价/],
    [{quote:{...stale,time:day+'T10:06:03'}},{},/有效报价/],
    [{quote:null,mark},{active:false,asOf:day+'T09:23:00'},/盘前/],
    [{quote:null,mark},{active:false,asOf:day+'T12:30:00'},/午休/],
    [{quote:null,mark},{active:false,asOf:day+'T16:00:00'},/盘后/],
    [{quote:stale,mark},{active:false,asOf:'2026-12-19T10:00:00'},/休市/]
  ]){
    const v=verdict(stock,context);
    assert.match(text(v),why);
    assert.doesNotMatch(v.action,/止损|止盈|减仓|退出|继续持有/);
    assert.doesNotMatch(text(v),/已触发/);
  }
});

test('只有本时段最新收完的 5 分钟线支持破位复核，不拿日线说明或在途 K 线代替',()=>{
  const sell={...technical,kind:'sell',reason:'放量跌破前低'};
  const v=verdict({technical:sell});
  assert.match(v.action,/减仓/);
  assert.match(text(v),/10:05.*放量跌破前低/);
  for(const slot of [day+'T10:10:00',day+'T10:00:00',undefined]){
    const pending=verdict({technical:{...sell,slot}}, {},{...evidence,technical:'放量破位'});
    assert.doesNotMatch(pending.action,/减仓|退出/);
    assert.match(text(pending),/5 分钟.*待/);
  }
});

test('仅本轮当日公司正文进入公司风险判断，标题、线索、回放、其他股票及旧轮次不改变操作',()=>{
  const due={observation:{...observation,held:8}},baseline=verdict(due);
  const down={...row,events:[negative]};
  const v=verdict(due,{morning:morning(down)});
  assert.match(v.action,/减仓/);
  assert.match(text(v),/公司.*利空/);
  for(const report of [morning({...down,id:'sz000001'}),morning({...down,roundKey:'old'}),morning({...down,pending:'计划已改'}),
    morning(down,{replay:true}),morning(down,{day:'2026-12-15'}),morning(down,{generatedAt:day+'T11:00:00'}),
    ...[{verified:false},{clue:true},{scope:'产业链影响'}].map(x=>morning({...row,events:[{...negative,...x}]}))]){
    assert.equal(verdict(due,{morning:report}).action,baseline.action);
  }
  const bulletins={state:'ok',rows:[{id,at:asOf,items:[{kind:'利空线索',title:'立案调查'},{kind:'利好线索',title:'大额订单'}]}]};
  const headlines=verdict(due,{bulletins});
  assert.equal(headlines.action,baseline.action);
  assert.equal(headlines.reason,baseline.reason);
  assert.match(text(headlines),/标题.*线索/);
  const mixed=verdict(due,{morning:morning({...row,events:[negative,{...negative,kind:'利好'}]})});
  assert.doesNotMatch(mixed.action,/减仓|继续持有/);
  assert.match(text(mixed),/分歧|并存/);
});

test('区分趋势与资金记录、过期或缺失，不从上榜或技术观察推出加仓',()=>{
  const v=verdict({technical:{...technical,kind:'add'}});
  assert.match(text(v),/2026-12-15.*银行.*热点.*上升.*大单净流入曾上榜/);
  assert.doesNotMatch(v.action,/加仓|买入/);
  assert.match(text(v),/主营订单增加/);
  assert.match(v.invalid,/核心合同被取消/);
  for(const data of [null,{}, {...evidence,date:'2026-12-10'}, {...evidence,date:'2026-12-17'}]){
    const missing=verdict({technical:null,observation:{...observation,plan:null}},{morning:null},data);
    assert.match(text(missing),/计划待/);
    assert.match(text(missing),/资金待/);
    assert.match(text(missing),/盘前.*待/);
    assert.doesNotMatch(text(missing),/大单净流入曾上榜|undefined|null/);
    assert.ok(missing.next&&missing.invalid);
  }
  const risk=verdict({}, {},{...evidence,risk:'突破后回落',hot:false,trend:null,flow:null});
  assert.match(text(risk),/突破后回落/);
  assert.match(text(risk),/趋势待/);
  assert.match(text(risk),/资金待/);
  assert.doesNotMatch(risk.action,/加仓|减仓|退出/);
});

test('第 20 日独立于计划和最近加仓日，今日退出意向、当天旧提醒、除权疑点均须复核',()=>{
  const due=verdict({bought:day,observation:{...observation,held:20,plan:{...plan,days:40}}});
  assert.match(text(due),/第 20/);
  assert.match(due.action,/复核/);
  assert.match(verdict({observation:{...observation,today:{decision:'exit',date:day}}}).reason,/不再持有/);
  assert.match(verdict({loss:{date:day}}).reason,/止损/);
  const uncertain=verdict({quote:{...quote,price:9}},{morning:morning({...row,adjusted:true})});
  assert.match(text(uncertain),/除权/);
  assert.doesNotMatch(uncertain.action,/减仓|退出/);
});

test('休市标明上一交易日价、复核日和数据缺口，不把盘前未来收盘当有效证据',()=>{
  const mark={price:9.35,date:'2026-12-31'};
  const v=verdict({quote:null,mark},{active:false,asOf:'2027-01-01T12:00:00'},null);
  assert.match(v.reason,/休市.*2026-12-31 收盘 9\.35 元.*止损/);
  assert.match(v.next,/2027-01-04 开盘/);
  assert.match(v.coverage,/5 分钟线待确认.*资金待核实/);
  const pre=verdict({quote:null,mark:{...mark,date:day}},{active:false,asOf:day+'T09:23:00'});
  assert.doesNotMatch(pre.reason,/收盘 9.35/);
});

test('公告风险词不单独触发减仓，核验有缺项时不靠消息和到期执行，市场收紧优先复核',()=>{
  const flagged=verdict({}, {},{...evidence,risk:'公告命中风险词，先核对原文'});
  assert.equal(flagged.action,verdict().action);
  assert.match(flagged.next,/原始披露/);
  const due={observation:{...observation,held:9}};
  const partial=verdict(due,{morning:morning({...row,events:[negative]},{missing:['正文缺失']})});
  assert.doesNotMatch(partial.action,/减仓|退出/);
  assert.match(text(partial),/有缺项/);
  const system=verdict({}, {morning:morning({...row,events:[{...negative,scope:'市场情绪影响'}]})});
  assert.match(system.reason,/市场收紧/);
  assert.doesNotMatch(system.reason,/公司正文提示利空/);
});

test('仅使用本股复盘行业和持股市值占比，热点与资金不能覆盖已确认风险',()=>{
  const review={day,sectorDate:'2026-12-15',lines:[{id:'sz000001',sector:'别的行业',weight:80},{id,sector:'银行',weight:20}]};
  const v=verdict({}, {review},null);
  assert.match(text(v),/银行.*占持股市值 20.0%/);
  assert.doesNotMatch(text(v),/别的行业/);
  const risk=verdict({quote:{...quote,time:day+'T10:05:47',price:9.48}}, {review,morning:morning({...row,events:[{...negative,kind:'利好'}]})});
  assert.match(risk.action,/止损/);
  assert.match(text(risk),/大单净流入曾上榜/);
});

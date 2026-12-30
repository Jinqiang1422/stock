import {test} from 'node:test';
import assert from 'node:assert/strict';
import {portfolio,bookSummary,compareBooks,reviewArchive,archiveKeys} from '../src/backtest.mjs';
import {regime,shortlistForDate,noticeStatus,rawBars,swingRisk} from '../src/strategy.mjs';
import {adjusted} from '../src/model.mjs';

const index=Array.from({length:60},(_,i)=>3000+10*i);
test('中期下降或市场宽度不足暂停开仓，谨慎和常规区间分档',()=>{
  assert.equal(regime(index,60).cap,45);
  assert.equal(regime(index,40).cap,15);
  assert.equal(regime(index,34).cap,0);
  assert.equal(regime([...index].reverse(),65).cap,0);
});
test('逐日财报只用当时已知的报告，披露日当天和未来数据不参与',()=>{
  const date='2026-12-16';
  const rows=Array.from({length:6},(_,i)=>({SECURITY_CODE:'60000'+i,SECURITY_NAME_ABBR:'测试'+i,
    BOARD_NAME:'测试',TRADE_DATE:date,CHANGE_RATE:1,CLOSE_PRICE:10,FREE_SHARES_A:1e9,PE_TTM:18}));
  const prior={disclosed:'2026-08-01',period:'2026-06-30',profit:1,growth:30,cashPerShare:1,revenueGrowth:2};
  const reports=new Map(rows.map(r=>[r.SECURITY_CODE,[{...prior,disclosed:date,profit:-1},prior]]));
  assert.equal(shortlistForDate(date,rows,reports,index).pool.length,6);
  reports.get('600001')[0].disclosed='2026-12-15';
  assert.equal(shortlistForDate(date,rows,reports,index).pool.length,5);
});
test('公告按公开时间截断，跳过未来与区间前的风险标题',()=>{
  const check=stamp=>noticeStatus([{title:'股东减持计划',display_time:stamp}],'2026-12-16');
  assert.equal(check('2026-12-16 15:09:59'),'risk');
  assert.equal(check('2026-12-16 15:11:00'),'clear');
  assert.equal(check('2026-11-30 08:00:00'),'clear');
  assert.throws(()=>noticeStatus([{title:'立案'}],'2026-12-16'));
});
test('复权仅使用截至信号日的事件，分红送转不计为下跌',()=>{
  const raw=rawBars([['d1',15,15,16,14,1],['d2',10,10,11,9,1,{cqr:'d2',fh_sh:10,FHcontent:'10派10元转4股'}]]);
  assert.equal(adjusted(raw.slice(0,1))[0][2],15);
  assert.equal(adjusted(raw)[0][2],10);
});
const pick={id:'sz000001',name:'样本',sector:'行业',previous:101,limit:100,weight:15};
const days=[0,1,2].map(i=>({date:'d'+i,close:100-i,risk:{cap:45},picks:i<2?[pick]:[],missing:0}));
test('期末未平仓的买入只记一次，期末状态与成交事件独立',()=>{
  const series=new Map([[pick.id,[['d1',100,100,101,99,1],['d2',94,95,96,93,1]]]]);
  const open=portfolio(days.slice(0,2),series);
  assert.deepEqual(open.fills.map(f=>[f.status,f.id,f.date]),[['open',pick.id,'d1']]);
  assert.equal(open.open,1);
  assert.equal(open.review.open.length,1);
  assert.equal(open.review.open[0].review.complete,true);
  assert.equal(open.recommendations[0].status,'持有中');
  const closed=portfolio(days,series);
  assert.deepEqual(closed.fills.map(f=>f.status),['open','closed']);
  assert.equal(closed.review.open.length,0);
  assert.equal(closed.recommendations[0].net,closed.trades[0].net);
});
test('读取旧档只移除期末重复买入，保留同一标的其他交易与原始存档',async()=>{
  const last={id:pick.id,signal:'d3',date:'d4',fill:100,quantity:100,status:'open'};
  const first={...last,signal:'d0',date:'d1'};
  const fills=[first,{...first,status:'closed',exit:'d2'},last];
  const legacy={version:2,open:1,fills:[...fills,{...last}]};
  assert.deepEqual((await reviewArchive(legacy)).fills,fills);
  assert.equal(legacy.fills.length,4);
});
test('独立策略及分段回放只向同一批日线取数一次，下一次回放可使用修订价',()=>{
  const list=Array.from({length:60},(_,i)=>{
    const picks=i%30?[]:[{...pick,atr:1}];
    return {...days[0],date:'d'+i,picks,original:picks,robust:picks,unrestricted:picks,
      risk:{cap:45,originalCap:45,policy:{baseCap:45,trialCap:45,events:[]}}};
  });
  let reads=0;
  const bars=list.map(({date})=>[date,100,100,101,99,1]);
  const series={get(id){assert.equal(id,pick.id);reads++;return bars}};
  const first=compareBooks(list,series);
  assert.equal(reads,1);
  assert.equal(first.trades[0].review.complete,true);
  assert.equal(first.comparison.originalTrades[0].review.complete,true);
  bars[2]=['d2',94,95,96,93,1];
  const second=compareBooks(list,series);
  assert.equal(reads,2);
  assert.notEqual(first.net,second.net);
});
test('按前日信号下单，持仓不重复，收盘计入浮亏并相对同日起点计算超额',()=>{
  const rows=[['d1',102,90,103,88,1],['d2',92,99,104,90,1]];
  const result=portfolio(days,new Map([[pick.id,rows]]));
  assert.equal(result.trades.length,1);
  assert.equal(result.trades[0].quantity,1500);
  assert.equal(result.trades[0].sell,92);
  assert.equal(result.blocked,1);
  assert.ok(Math.abs(result.net+1.2225)<1e-8);
  assert.ok(Math.abs(result.drawdown+1.5)<1e-8);
  assert.ok(Math.abs(result.excess-.7775)<1e-8);
});
test('未触价、停牌、期末持仓及缺价逐项记录，未平仓不计入胜率',()=>{
  const rows=[['d1',101,102,103,101,1],['d2',100,100,101,99,1]];
  const book=portfolio([...days,{...days[2],date:'d3'}],new Map([[pick.id,rows]]));
  assert.equal(book.unfilled,1);
  assert.equal(book.open,1);
  assert.equal(book.suspended,1);
  assert.equal(book.winRate,null);
  const summary=bookSummary(book);
  assert.equal(summary.fillRate,50);
  assert.equal(summary.profitFactor,null);
  assert.equal(summary.maxLossRun,null);
});
test('策略对照按已完成委托计算成交率，平仓盈亏比分开处理',()=>{
  const s=bookSummary({trades:[-2,-4,9,0,-3].map(net=>({net,age:3})),open:1,unfilled:2,blocked:7});
  assert.deepEqual([s.meanAge,s.fillRate,s.maxLossRun,s.profitFactor,s.payoff],[3,75,2,1,3]);
  assert.equal(s.moneyProfitFactor,null);
  assert.equal(s.realizedPnl,null);
  assert.equal(s.executionRate,null);
});

test('小仓盈利、大仓亏损时单笔平均为正，按金额核算组合仍亏损',()=>{
  const trades=[{quantity:100,fill:100,net:10,age:3},{quantity:1000,fill:100,net:-5,age:5}];
  const s=bookSummary({capital:1_000_000,trades,net:-.25,open:1});
  assert.deepEqual([s.meanNet,s.profitFactor,s.moneyProfitFactor],[2.5,2,.2]);
  assert.deepEqual([s.realizedPnl,s.realizedContribution],[-4000,-.4]);
  assert.ok(Math.abs(s.openContribution-.15)<1e-9);
  assert.equal(bookSummary({trades:trades.slice(0,1)}).moneyProfitFactor,null);
});

test('执行日最低股数不足计入分母，当日拦截和期末待执行均不计入',()=>{
  const big={...pick,id:'sh688001',limit:1000,sector:'乙'};
  const next={...pick,id:'sz000002',sector:'丙'};
  const book=portfolio([{...days[0],picks:[pick,big]},{...days[1],picks:[pick,next]}],
    new Map([[pick.id,[['d1',100,101,103,98,1]]],[big.id,[['d1',1000,1000,1010,990,1]]]]));
  const s=bookSummary(book);
  assert.deepEqual([s.recommended,s.screenedOut,book.pending,s.executed,s.restricted,s.filled],[4,1,1,2,1,1]);
  assert.equal(s.executionRate,50);
  assert.equal(s.fillRate,100);
  assert.equal(s.realizedPnl,0);
  assert.ok(Math.abs(s.openContribution-.15)<1e-9);
});

test('仅改变排序或上限的研究组合独立成交，按信号日归因，试仓保留行业限制',()=>{
  const a={...pick,atr:2},b={...a,id:'sz000002'};
  const list=days.map((d,i)=>({...d,picks:i?[]:[a],original:i?[]:[b],robust:[],unrestricted:[],
    risk:{cap:i?0:45,originalCap:i?0:45,policy:{baseCap:0,trialCap:0,events:[]}}}));
  const series=new Map([[a.id,[['d1',100,100,101,99,1],['d2',95,95,96,94,1]]],
    [b.id,[['d1',100,102,103,99,1],['d2',104,104,106,103,1]]]]);
  const before=structuredClone(list);
  const book=compareBooks(list,series),c=book.comparison;
  assert.deepEqual(list,before);
  assert.ok(Math.abs(book.trades[0].pnl+7725)<1e-7);
  assert.ok(Math.abs(c.environments.find(g=>g.tag==='常规').realizedContribution+.7725)<1e-8);
  assert.equal(c.environments.find(g=>g.tag==='暂停').realizedPnl,0);
  assert.ok(Math.abs(c.research.limited.net+.2575)<1e-8);
  assert.ok(Math.abs(c.research.score.net-.6)<1e-8);
  Object.assign(list[0].risk,{cap:15,trialSectors:[{sector:a.sector}],originalCap:0});
  const trial=compareBooks(list,series);
  assert.equal(trial.comparison.research.score.net,trial.net);
  assert.ok(trial.net<0);
});

test('旧档补算依赖覆盖两个组合并按标的去重，完整档无需外部日线',async()=>{
  const end='2026-12-16',other={...pick,id:'bj920001',atr:1};
  const list=days.map((d,i)=>{
    const picks=i?[]:[{...pick,atr:1}];
    return {...d,date:'2026-12-1'+(4+i),picks,original:i===1?[other]:picks,robust:picks,unrestricted:picks,
      risk:{cap:45,originalCap:45,policy:{baseCap:45,trialCap:45,events:[]}}};
  });
  const rows=[['2026-12-15',100,100,101,99,1],[end,94,95,96,93,1]];
  const book=compareBooks(list,new Map([[pick.id,rows],[other.id,rows]]));
  assert.deepEqual(archiveKeys(book),[]);
  delete book.comparison.research;
  const expected=['raw-'+end+'-'+pick.id,'beijing-'+end+'-'+other.id];
  assert.deepEqual(archiveKeys(book),expected);
  const reads=[];
  const restored=await reviewArchive(book,async key=>{reads.push(key);return rows});
  assert.deepEqual(reads.sort(),expected.sort());
  assert.ok(restored.comparison.research);
  const bad=structuredClone(book);
  bad.comparison.originalDecisions[1].picks[0].id='../unknown';
  assert.deepEqual(archiveKeys(bad),[]);
  assert.equal((await reviewArchive(bad,async key=>reads.push(key))).comparison.research,null);
  assert.equal(reads.length,2);
});

test('带研究结果的旧档也须核验复盘，缺少日线时隐藏旧值，且不写回存档',async()=>{
  const list=days.map((d,i)=>{
    const picks=i?[]:[{...pick,atr:1}];
    return {...d,date:'2026-12-1'+(4+i),picks,original:picks,robust:picks,unrestricted:picks,
      risk:{cap:45,originalCap:45,policy:{baseCap:45,trialCap:45,events:[]}}};
  });
  const bars=[['2026-12-15',100,100,101,99,1],['2026-12-16',94,95,111,90,1]];
  const book=compareBooks(list,new Map([[pick.id,bars]]));
  delete book.review.version;
  book.review.summary.meanMfe=11;
  book.review.summary.stopRecoveryRate=0;
  book.trades[0].review.mfe=11;
  const saved=structuredClone(book);
  assert.deepEqual(archiveKeys(book),['raw-2026-12-16-'+pick.id]);
  const fixed=await reviewArchive(book,async()=>bars);
  assert.ok(Math.abs(fixed.review.summary.meanMfe-1)<1e-8);
  assert.equal(fixed.review.summary.stopRecoveryRate,null);
  assert.equal(fixed.trades[0].review.mfe,fixed.review.summary.meanMfe);
  assert.deepEqual(archiveKeys(fixed),[]);
  const unavailable=await reviewArchive(book,async()=>{throw Error('missing')});
  assert.ok(!unavailable.review);
  assert.ok(!unavailable.trades[0].review);
  assert.deepEqual(unavailable.curve,book.curve);
  assert.deepEqual(book,saved);
});

test('旧存档只读补算，日线缺失或任一基准曲线不一致时隐藏研究结果，仍保留金额归因',async()=>{
  const list=days.map((d,i)=>{
    const picks=i?[]:[{...pick,atr:1}];
    return {...d,date:'2026-12-1'+(4+i),picks,original:picks,robust:picks,unrestricted:picks,
      risk:{cap:45,originalCap:45,policy:{baseCap:45,trialCap:45,events:[]}}};
  });
  const rows=[['2026-12-15',100,100,101,99,1],['2026-12-16',94,95,96,93,1]];
  const book=compareBooks(list,new Map([[pick.id,rows]]));
  const expected=book.comparison.research;
  delete book.comparison.research;
  delete book.comparison.current.realizedPnl;
  delete book.comparison.original.realizedPnl;
  delete book.trades[0].pnl;
  const before=structuredClone(book);
  const restored=await reviewArchive(book,async()=>rows);
  assert.deepEqual(book,before);
  assert.deepEqual(restored.comparison.research,expected);
  assert.ok(Math.abs(restored.trades[0].pnl+9225)<1e-7);
  assert.ok(Math.abs(restored.comparison.original.realizedPnl+9225)<1e-7);
  const missing=await reviewArchive(book,async()=>{throw Error('no local cache')});
  assert.ok(!missing.comparison.research);
  assert.equal(missing.comparison.current.realizedPnl,restored.trades[0].pnl);
  const partial=structuredClone(book);
  delete partial.comparison.originalTrades;
  const recovered=await reviewArchive(partial,async()=>rows);
  assert.equal(recovered.comparison.current.realizedPnl,restored.trades[0].pnl);
  assert.equal(recovered.comparison.original.moneyProfitFactor,null);
  assert.ok(!recovered.comparison.research);
  for(const key of ['net','original']){
    const altered=structuredClone(book);
    altered.curve[1][key]+=.001;
    assert.ok(!(await reviewArchive(altered,async()=>rows)).comparison.research);
  }
});

test('研究组合缺少买入或持仓日线时不展示收益，未触价和一字行情仍可回放',()=>{
  const a={...pick,atr:1},b={...a,id:'sz000002'};
  const list=days.map((d,i)=>({...d,picks:i?[]:[a],original:i?[]:[b],robust:[],unrestricted:[],
    risk:{cap:45,originalCap:45,policy:{baseCap:0,trialCap:0,events:[]}}}));
  const rows=[['d1',100,100,101,99,1],['d2',95,95,96,94,1]];
  const run=bars=>compareBooks(list,new Map([[a.id,rows],[b.id,bars]]));
  for(const bars of [rows.slice(1),rows.slice(0,1)]){
    const book=run(bars);
    assert.equal(book.trades.length,1);
    assert.equal(book.comparison.research,null);
  }
  for(const bar of [['d1',101,101,102,101,1],['d1',99,99,99,99,1]]){
    assert.equal(run([bar]).comparison.research.score.executed,1);
  }
});

test('试仓须市场回暖且行业强度持续，急跌、收紧、缺源、未来截面均不能放宽',async()=>{
  const risk={cap:0,last:101,average:100,breadth:55,daily:0,week:1,reasons:[],policy:{missing:[]}};
  const pool=[{sector:'甲',strength:1.5,sectorBreadth:70},{sector:'乙',strength:2,sectorBreadth:69}];
  const prior=['d1','d2','d3','d4'];
  const trial=(r={},dates=prior,value=.5)=>swingRisk({date:'d5',risk:{...risk,...r},pool},dates,
    async()=>new Map([['甲',{size:5,strength:value}]]));
  const opened=await trial();
  assert.equal(opened.cap,15);
  assert.equal(opened.originalCap,0);
  assert.deepEqual(opened.trialSectors.map(s=>s.sector),['甲']);
  for(const r of [{daily:-2,cap:45},{week:-3},{breadth:54.9},{last:100},{week:0},
      {policy:{missing:['证监会']}},{policy:{tightening:true,missing:[]}}])assert.equal((await trial(r)).cap,0);
  assert.equal((await trial({},prior,.1)).cap,0);
  await assert.rejects(trial({},['d2','d3','d4','d5']));
});
test('组合按信号独立撮合，原版固定止盈与新版跟踪平仓互不影响，成本不跨组合',()=>{
  const list=[...days,{...days[2],date:'d3'}].map((d,i)=>{
    const picks=i?[]:[{...pick,atr:1}];
    return {...d,picks,robust:picks,original:picks,unrestricted:picks,
      risk:{cap:45,originalCap:45,policy:{baseCap:45,trialCap:45,events:[]}}};
  });
  const series=new Map([[pick.id,[['d1',100,100,101,98,1],['d2',100,111,112,99,1],['d3',106,107,108,105,1]]]]);
  const b=compareBooks(list,series),c=b.comparison;
  assert.equal(b.trades[0].reason,'trail');
  assert.equal(b.trades[0].sell,106);
  assert.equal(c.originalTrades[0].sell,110);
  assert.ok(c.costs[2].current<c.costs[0].current);
  assert.equal(b.net,portfolio(list,series,{dynamic:true}).net);
  assert.equal(c.original.net,portfolio(list,series).net);
  assert.throws(()=>portfolio(list,series,{fee:-1}));
});

import {classifyPolicy,exchangeList,policyTiming,policyStudy} from '../src/policy.mjs';

test('交易所新闻用列表的发布日期，忽略链接生成日及注释掉的标题',()=>{
  const sse='<dd><span>2026-12-16</span><a href="/news.shtml" title="上交所新闻">原文</a></dd>';
  const szse=`<li><script>var curHref = './t20261215_1.html';
  //var curTitle = '旧标题';
  var curTitle ='深交所新闻';</script><span class="time">2026-12-16</span></li>`;
  assert.equal(exchangeList('上交所',sse)[0].url,'https://www.sse.com.cn/news.shtml');
  const [entry]=exchangeList('深交所',szse);
  assert.equal(entry.title,'深交所新闻');
  assert.equal(entry.date,'2026-12-16');
});

test('稳市意向、传闻和ETF成交量不能作为资金已入场的证据，融资调整区分方向',()=>{
  assert.equal(classifyPolicy('会议','支持中央汇金公司发挥类“平准基金”功能'),'statement');
  assert.equal(classifyPolicy('市场消息','中央汇金公司计划增持ETF，ETF成交额放大'),null);
  assert.equal(classifyPolicy('市场消息','网传中央汇金公司已增持ETF，消息不实'),null);
  assert.equal(classifyPolicy('辟谣','中央汇金公司已增持ETF'),null);
  assert.equal(classifyPolicy('公告','中央汇金公司已再次增持了交易型开放式指数基金'),'purchase');
  const title='沪深北交易所调整融资保证金比例';
  assert.equal(classifyPolicy(title,'最低保证金比例由100%调低至80%，此前融资保证金最低比例由80%提高至100%'),'easing');
  assert.equal(classifyPolicy(title,'融资保证金最低比例由80%提高至100%'),'tightening');
});

const sessions=Array.from({length:130},(_,i)=>({date:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10),close:100+i}));
const recovering={last:100,average:98,medium:105,rising:true,week:2,breadth:55,cap:0,label:'暂停开仓'};
const event={date:sessions[29].date,kind:'purchase'};
const timing=(events,risk=recovering,missing=[])=>policyTiming(risk,sessions.slice(0,30),{events,missing},true);

test('盘后、仅有日期、未来与失效消息不触发当期试仓，边界按北京时间15:10',()=>{
  const result=timing([event,{...event,time:'15:10:01'},{...event,date:sessions[30].date},{...event,date:sessions[9].date,time:'10:00:00'}]);
  assert.equal(result.cap,0);
  assert.equal(result.policy.pending.length,2);
  assert.equal(result.policy.events.length,0);
  assert.equal(timing([{...event,time:'15:10:00'}]).cap,15);
  assert.equal(timing([{...event,date:sessions[9].date}]).cap,15);
});

test('正式试仓需要增持确认、行情共振及完整来源，收紧优先，放宽版仅供回测',()=>{
  const buy={...event,date:sessions[28].date};
  const tighter={...buy,kind:'tightening'};
  const relaxed=timing([{...buy,kind:'easing'}]);
  assert.equal(relaxed.cap,0);
  assert.equal(relaxed.policy.trialCap,15);
  assert.equal(timing([buy],recovering,['上交所']).cap,0);
  for(const change of [{week:1.9},{rising:false},{breadth:54},{last:98}]){
    assert.equal(timing([buy],{...recovering,...change}).cap,0);
  }
  assert.equal(timing([buy,tighter]).cap,0);
  assert.equal(timing([tighter],{...recovering,medium:90,cap:45}).cap,15);
});

test('政策统计排除未满60日窗口与重叠信号，不用未来数据补全收益',()=>{
  const events=[1,2,100].map(i=>({...event,date:sessions[i].date}));
  const archive={events,missing:[],start:sessions[0].date};
  const study=policyStudy(sessions,archive);
  assert.equal(study.actions.outcomes.length,1);
  assert.equal(study.actions.outcomes[0].date,sessions[2].date);
  assert.equal(study.actions.hits,1);
  assert.equal(policyStudy(sessions.slice(0,62),archive).actions.outcomes.length,0);
  assert.equal(policyStudy(sessions,{...archive,missing:['证监会']}),null);
});

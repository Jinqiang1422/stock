import {following,tradingDay,inSession,closeReadyAt} from './calendar.mjs';
import {clock} from './runtime.mjs';
import {quotes,evaluate,reviewDate} from './monitor.mjs';
import {indicators,signalForPosition,fiveMinuteBars} from './signals.mjs';
import {maxStrategyPositions,riskGate} from './risk.mjs';
import {readReplay} from './history.mjs';

export const schedule=[
  ['09:30','启动持仓价格监控','start'],['09:45','第一次评估买入信号','entry'],
  ['13:10','第二次评估买入信号','entry'],['14:30','尾盘选股分析','screen'],
  ['14:50','第三次评估买入信号','entry'],['14:55','收盘前风险检查','risk'],
  [closeReadyAt,'收盘复盘及次日选股','close']
].map(([time,title,kind])=>({time,title,kind}));
const pct=(x,ref)=>100*(x/ref-1);
const print=n=>(n>0?'+':'')+n.toFixed(2)+'%';
const positive=v=>Number.isFinite(v)&&v>0;
const result=(summary,lines=[],state='done')=>({summary,lines,state});
const wait=text=>result(text,[],'retry');
const skip=text=>result(text,[],'skip');
const seconds=s=>Date.parse(s.slice(0,19)+'Z')/1000;
const benchmark='sh000300';

async function sectorMap(date){
  const rows=await readReplay('values-'+date);
  return new Map(rows.filter(r=>r.TRADE_DATE.startsWith(date)).map(r=>[r.SECURITY_CODE,r.BOARD_NAME]));
}
function valid(q,stamp,slot,kind,id){
  if(!q||!positive(q.previous)||typeof q.time!=='string'||!q.time.startsWith(slot.slice(0,16)))return false;
  const age=seconds(stamp)-seconds(q.time);
  if(!(age>=-5&&age<=90))return false;
  if(!positive(q.price)||(id!==benchmark&&!positive(q.lots)))return false;
  if(kind==='screen'&&!(positive(q.high)&&positive(q.low)&&q.high>=q.price&&q.low<=q.price))return false;
  if(kind==='screen')return positive(q.open);
  return true;
}

// A node inspects one time-stamped sample; it never creates an order or changes the book.
export async function inspectNode(node,stamp,{market,positions,getQuotes=quotes,getBars=fiveMinuteBars,
  sectors=sectorMap,close,now=clock}){
  const day=stamp.slice(0,10),slot=day+'T'+node.time+':00',kind=node.kind;
  if(kind==='close'){
    const d=await close(day);
    if(d.date!==day||d.strategy?.problem||d.plan?.incomplete||d.plan?.version!==3||d.strategy?.policy?.missing?.length)
      return wait('收盘数据或政策尚未齐备，5 分钟后复核');
    const advance=d.stocks.filter(s=>s.pct>0).length;
    const next=following(day).toISOString().slice(0,10);
    return {...result(`上涨 ${advance} / ${d.stocks.length} · ${next} 精选 ${d.picks.length} 只 · 新仓上限 ${d.strategy.cap}%`,
      d.picks.map(id=>`${d.stocks.find(s=>s.id===id)?.name||id} ${id.slice(2)} · 参考限价 ${d.analysis[id].buy.toFixed(2)} 元`)),
      decisionId:d.decisionId};
  }
  const d=market(),held=positions(),book=held||[];
  const ready=d.date<day&&following(d.date).toISOString().slice(0,10)===day&&d.plan?.version===3&&!d.strategy?.problem&&!d.plan.incomplete;
  const picks=ready?d.picks:[],pool=d.plan?.pool||[];
  const checking=['start','risk'].includes(kind),buy=kind==='entry';
  if(!held&&(checking||buy))return skip('持仓记录不可用，无法核对风险');
  if(checking&&!book.length)return skip('没有登记持仓');
  if((buy||kind==='screen')&&!ready)return skip('缺少前一交易日完整策略，暂停评估');
  if(buy&&d.strategy.policy?.missing?.length)return skip('政策数据不完整，暂停评估');
  if(buy&&(!picks.length||!d.strategy.cap))return skip(d.strategy.cap?'上一交易日无精选':'大盘暂停新增仓位');
  const names=new Map(d.stocks.map(s=>[s.id,s.name]));
  const requested=checking?book.map(p=>p.id):buy?picks:pool.map(s=>s.id);
  if(!requested.length)return skip('前日初筛池为空');
  const raw=await getQuotes(requested,true),at=now();
  const sampled=requested.filter(id=>valid(raw.get(id),at,slot,kind,id));
  const missing=requested.length-sampled.length;
  if(!sampled.length)return wait('暂无本节点有效报价');
  const details=[];
  const rows=sampled.map(id=>{
    const q=raw.get(id);
    return {id,q,label:`${names.get(id)||q.name} ${id.slice(2)}`,change:pct(q.price,q.previous)};
  });
  let incomplete=missing>0,summary='';
  if(checking){
    let risks=0;
    for(const {id,q,label} of rows){
      const p=book.find(p=>p.id===id),ev=evaluate(p,q,at);
      if(!ev){incomplete=true;continue}
      const flags=[];
      if(ev.side)flags.push(ev.side==='profit'?'触及止盈':'触及止损');
      if(kind==='risk'&&reviewDate(p.bought)<=day)flags.push('已到持有期复核日');
      if(flags.length)risks++;
      if(ev.boughtToday)flags.push('今日买入部分受 T+1 限制');
      details.push(`${label} · ${q.price.toFixed(2)} 元 · 相对成本 ${print(ev.pct)} · ${flags.join('，')||'未触及阈值'}`);
    }
    summary=`已核对${details.length} / ${book.length} 只持仓 · ${risks} 只需复核`;
  }else if(kind==='screen'){
    const poolById=new Map(pool.map(s=>[s.id,s]));
    const strong=rows.filter(({id,q,change})=>{
      const s=poolById.get(id);
      return Math.abs(s.close-q.previous)<.005&&change>0&&change<6&&q.price>q.open&&q.high>q.low&&q.price>=q.high*.98;
    }).sort((a,b)=>b.change-a.change);
    const seen=new Set();
    for(const {id,label,change,q} of strong){
      const sector=poolById.get(id).sector;
      if(seen.has(sector))continue;
      seen.add(sector);details.push(`${label} · ${sector} · ${q.price.toFixed(2)} 元 · ${print(change)}`);
      if(details.length===5)break;
    }
    summary=`前日初筛池 ${rows.length} / ${pool.length} 只 · 尾盘观察 ${details.length} 只，不作买入信号`;
  }else if(buy){
    let sectorsByCode=new Map();
    if(book.length)sectorsByCode=d.unified?new Map(d.stocks.map(s=>[s.id.slice(2),s.sector])):
      await sectors(d.date).catch(()=>new Map());
    const heldSectors=book.map(p=>sectorsByCode.get(p.id.slice(2)));
    const signals=new Set();
    const slots=Math.max(0,maxStrategyPositions-book.length);
    const evaluated=await Promise.all(rows.map(async({id,label,q})=>{
      const a=d.analysis[id],prev=d.stocks.find(s=>s.id===id);
      const gate=riskGate({marketCap:d.strategy.cap,marketDate:d.date,signalDate:day,positionCount:book.length,
        maxPositions:maxStrategyPositions,alreadyHolding:book.some(p=>p.id===id),sectorHeld:heldSectors.includes(a?.sector)});
      if(!gate.allowed)return `${label} · ${gate.reasons.join('，')}`;
      if(!a?.eligible||!a.sector||!positive(a.buy)||heldSectors.some(s=>!s)){
        incomplete=true;return `${label} · 精选或行业信息不完整，暂停评估`;
      }
      if(!prev||Math.abs(q.previous-prev.close)>.005)return `${label} · 昨收不符，跳过`;
      const price=`${label} · ${q.price.toFixed(2)} 元 / 限价 ${a.buy.toFixed(2)} 元`;
      if(q.price>a.buy)return `${price} · 高于限价，不追价`;
      if(!(q.high>q.low&&q.high>=q.price&&q.low<=q.price&&q.low>0))return `${price} · 日内价格区间无效或一字，跳过`;
      const bars=await getBars(id).catch(()=>null);
      // At 09:45 a five-bar high includes yesterday's close, above the pullback limit.
      const signal=signalForPosition(indicators(bars,slot,node.time==='09:45'?2:5),q,true);
      if(!signal){incomplete=true;return `${price} · 等待已收完的 5 分钟线与昨收核验`}
      if(signal.kind!=='add')return `${price} · 未满足买入条件 · ${signal.reason}`;
      signals.add(id);
      const note=book.length?'技术条件满足，仓位额度待核验':'技术买入条件满足，待核验可用资金';
      return `${price} · ${note} · ${signal.reason}`;
    }));
    if(JSON.stringify(positions())!==JSON.stringify(held))return wait('持仓发生变化，重新评估');
    details.push(...evaluated);
    // The private ledger has no account equity or cash balance. Slots are a
    // shared upper bound, never a reservation or an approval for each signal.
    const sectorsReady=new Set([...signals].map(id=>d.analysis[id].sector));
    summary=`精选 ${picks.length} 只 · 技术条件满足 ${signals.size} 只 · 按名额和行业最多新增 ${Math.min(slots,sectorsReady.size)} 只`
      +` · 组合上限 ${d.strategy.cap}%（含已持仓） · 单股上限 ${d.strategy.cap/maxStrategyPositions}%`
      +(book.length?' · 仓位额度待核验':' · 可用资金待核验');
  }
  if(market().decisionId!==d.decisionId)return wait('收盘数据已更新，重新评估');
  if(missing)details.push(`${missing} 只报价缺失、时间不符或未成交，已跳过。`);
  if(!held&&!checking&&kind!=='screen')details.push('持仓不可用，未纳入跟踪池。');
  return {...result(summary,details,incomplete?'partial':'done'),coverage:sampled.length};
}

// Times are Beijing wall-clock stamps (clock). Never re-create a missed intraday
// observation from a later price. The closing report alone can be caught up.
export async function createCheckpoints({storage,now=clock,run=inspectNode,...inputs}){
  let saved=await storage.load(),busy='',warning='';
  function outdated(kind,record,day){
    if(kind!=='close'||record?.state!=='done'||!inputs.market)return false;
    const current=inputs.market();
    return current.date!==day||record.decisionId!==current.decisionId;
  }
  function status(){
    const stamp=now(),day=stamp.slice(0,10),time=stamp.slice(11,16),active=tradingDay(day);
    const records=saved?.date===day?saved.records:{};
    const rows=schedule.map(({time:t,kind})=>{
      const record=records[t];
      const missed=t<time&&kind!=='close';
      if(!active)return {state:'off'};
      if(busy===day+t)return {state:'running'};
      if(outdated(kind,record,day))return wait('收盘决策已更新，等待复核');
      if(record)return {...record,state:missed&&record.state==='retry'?'missing':record.state};
      return {state:missed?'missed':'pending'};
    });
    return {day,time,active,live:inSession(stamp),rows,warning};
  }
  async function tick(){
    const stamp=now(),day=stamp.slice(0,10),time=stamp.slice(11,16);
    if(busy||!tradingDay(day))return;
    const node=schedule.find(n=>n.time===time||n.kind==='close'&&time>=n.time);
    if(!node)return;
    const key=day+node.time,records=saved?.date===day?saved.records:{};
    const old=records[node.time];
    const revised=outdated(node.kind,old,day);
    if(old&&!revised&&(!['partial','retry'].includes(old.state)||seconds(stamp)<old.nextTry))return;
    busy=key;
    try{
      let record;
      // Rebuild from the published decision without replaying close side effects.
      const close=revised?inputs.market:inputs.close;
      try{record=await run(node,stamp,{...inputs,now,close})}catch{record=wait('行情或分析暂不可用')}
      const end=now();
      if(day!==end.slice(0,10))return;
      const nextTry=seconds(end)+(node.kind==='close'?300:12);
      // A late or failed retry must not erase a better partial observation.
      if(old?.state==='partial'&&['partial','retry'].includes(record.state)&&(record.coverage||0)<=(old.coverage||0)){old.nextTry=nextTry;return}
      saved={date:day,records:{...records,[node.time]:{...record,at:stamp.slice(11,19),nextTry}}};
      await storage.save(saved);warning='';
    }catch{warning='本机节点记录未保存，重启后可能重复检查。'}
    finally{busy=''}
  }
  return {tick,status};
}

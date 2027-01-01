import {following,calendarThrough,inSession,tradingDay} from './calendar.mjs';
import {riskGate,maxStrategyPositions} from './risk.mjs';
import {quoteMaxAge} from './monitor.mjs';
import {schedule} from './checkpoints.mjs';
import {digest} from './storage.mjs';

const dayMs=86400000;
const percent=n=>Number.isFinite(n)?`${Number(n.toFixed(1))}%`:'待核验';
const stamp=s=>typeof s==='string'?Date.parse(s.slice(0,19)+'+08:00'):NaN;
export const versionB='B.2';

function socialIndex(journal,now){
  const end=stamp(now),posts=new Map(),checked=new Map();
  for(const a of journal?.accounts??[]){
    const t=Date.parse(a.checkedAt);
    if(!a.failed&&!a.missing&&t<=end&&t>=end-7*dayMs)checked.set(a.account,t);
  }
  for(const p of journal?.posts??[]){
    const t=Date.parse(p.time);
    if(!(t<=checked.get(p.account)&&t>=end-7*dayMs))continue;
    for(const id of p.ids)if(!posts.has(id))posts.set(id,`X 线索 @${p.account}（未核实）`);
  }
  return {posts,count:checked.size,total:journal?.accounts?.length};
}

function flowInfo(book,id){
  if(!book)return null;
  const values=[];
  for(const [key,label] of [['net','净流入'],['inflow','买入额']]){
    const row=book.tracked?.[key]?.[id];
    if(!row)continue;
    if(book.closing&&row.rank)values.push(`收盘${label}第 ${row.rank}`);
    else if(row.hits>0&&row.hits<=book.samples)values.push(`${label}前十 ${row.hits}/${book.samples} 次`);
  }
  return values.length?`${book.day} ${values.join('、')}`:null;
}

function quality(f,s,date){
  if(!f||!f.disclosed||f.disclosed>=date||!(f.period<=f.disclosed&&Date.parse(date)-Date.parse(f.period)<=230*dayMs)||
    ![f.profit,f.growth,f.revenueGrowth,f.cashPerShare,s.pe].every(Number.isFinite))return null;
  return f.profit>0&&f.growth>0&&f.revenueGrowth>=0&&f.cashPerShare>0&&s.pe>0&&s.pe<=60;
}

function diversified(rows){
  const groups=new Map();
  rows.sort((a,b)=>Number(b.confirmed)-Number(a.confirmed)||Number(b.support)-Number(a.support)||
    b.signals.length-a.signals.length||a.gap-b.gap||b.relative-a.relative||a.id.localeCompare(b.id));
  for(const r of rows){
    const n=groups.get(r.industry)??0;
    r.round=n;groups.set(r.industry,n+1);
  }
  return rows.sort((a,b)=>a.round-b.round);
}

export function buildSelection(m,{now,finance,tech,journal,model,growth,notices={},checks={},book,warning}={}){
  const {date,revision,decisionId}=m;
  const social=socialIndex(journal,now),stocks=new Map(m.stocks.map(s=>[s.id,s]));
  const overview=m.overview?.date===date?m.overview:null;
  const sectors=new Map((overview?.sectors??[]).map(g=>[g.name,g])),trends=new Map();
  for(const g of sectors.values())if(g.hot)for(const r of g.risers)trends.set(r.id,{...r,industry:g.name});
  const valid=tech?.date===date&&tech.revision===revision&&tech.decisionId===decisionId?tech:null;
  const technicalById=new Map(valid?.rows.map(t=>[t.id,t])??[]);
  const ai=model?.date===date&&model.comparable&&Array.isArray(model.candidates)?new Set(model.candidates.map(s=>s.id)):null;
  const turns=growth?.date===date&&Array.isArray(growth.matches)?new Set(growth.matches.map(s=>s.id)):null;
  const flowDay=tradingDay(now.slice(0,10))&&now.slice(11,16)>='09:30'?now.slice(0,10):date;
  if(book?.day!==flowDay||!book.at?.startsWith(flowDay+'T')||!(stamp(book.at)<=stamp(now))||
    inSession(now)&&(book.closing||stamp(now)-stamp(book.at)>120000))book=null;
  const formal=new Set(m.picks),index=new Map();
  function row(id){
    if(index.has(id))return index.get(id);
    const s=stocks.get(id);if(!s)return null;
    const r=trends.get(id),industry=r?.industry??s.sector,g=sectors.get(industry),f=finance?.get(id),t=technicalById.get(id);
    const ok=quality(f,s,date),confirmed=!!((r?.retest||t?.start?.stage==='S4')&&!t?.stage?.unverified);
    const net=book?.tracked?.net?.[id];
    const sameUniverse=book?.universeDate===date&&book.universeRevision===revision;
    const support=!!(sameUniverse&&!book.closing&&!warning&&net?.rank>=1&&net.rank<=10&&
      Number.isInteger(net.hits)&&net.hits>=2&&net.hits<=book.samples);
    const notice=m.plan?.notices?.[id]==='risk'?'risk':notices[id]??m.plan?.notices?.[id];
    const risk=s.traded===false||!(s.close>0)||/ST|退|^[NC]/i.test(s.name)?'停牌、无有效成交或特殊标的':
      notice==='risk'?'公告命中风险词，先核对原文':t?.tags?.includes('risk')?t.reason:null;
    const technical=t?.reason??null,flow=flowInfo(book,id);
    const reason=[r?`${industry}热度达标 · 5 日 ${percent(r.week)} · 高于 MA20 ${percent(r.gap)}`:
      g?`${industry} · ${g.hot?'未确认上升趋势':'未进入热门行业'}`:'行业趋势待核验',
      ok===null?'财报或估值待核验':`${f.period} 净利同比 ${percent(f.growth)} · PE ${s.pe.toFixed(1)}${ok?'':' · 未过成长估值筛选'}`];
    const a=m.analysis?.[id];
    if(formal.has(id)&&Number.isFinite(a?.score))reason.unshift(`${industry||a.sector} · 正式评分 ${a.score} · 低波动优先`);
    const check=checks[id];
    const signals=[
      !confirmed&&!t?.stage?.unverified&&t?.tags?.includes('watch')&&'技术共振',
      turns?.has(id)&&'小市值营业利润加速',
      (check?.passed.length||ai?.has(id))&&'量化条件支持'
    ].filter(Boolean);
    const extra=[risk,r?.retest&&`${r.retest.ago} 个交易日前突破此前 10 日收盘高点 ${r.retest.level}，回踩未破后重回 MA5（仅价格确认）`,
      technical!==risk&&technical,flow,ai?.has(id)&&'本地量化模型入围',social.posts.get(id),
      check?`多策略硬条件通过 ${check.passed.length}/${check.total}，资料缺失 ${check.missing} 组${check.passed.length?'，通过模板：'+check.passed.join('、'):''}`:'多策略待核验',
      notice==='clear'?'截至信号日 15:10 未命中公告风险词':notice!=='risk'?'公告待核验':null].filter(Boolean);
    const eligible=!!(r?.active&&r.limit===false&&ok&&!risk);
    const label=risk?'风险排除':r?.limit?'不追涨':eligible?(confirmed?'回踩确认 · 观察':'等待回踩'):ok===null||!g?'资料待核':'观察';
    const next=risk?'风险解除且趋势恢复后重评':r?.limit?'估算涨停，不追价，等恢复正常成交后复核':
      !formal.has(id)&&ok===false?'成长或估值未过筛，等新财报或估值变化后复核':r?`${confirmed?'观察能否继续守住':'等突破后回踩、收盘重回'} MA5 ${r.ma5}；跌破 MA20 ${r.ma20} 或行业转弱则移出`:
      '等待行业走强、收盘站上 MA5 且 MA5 高于 MA20';
    const result={id,name:s.name,close:s.close,date,industry,hot:g?.hot??null,trend:r?true:null,flow,technical,risk,
      formal:formal.has(id),support,confirmed,eligible,label,reason,extra,signals,next,gap:r?.gap,relative:r?.relative,quality:ok,notice};
    index.set(id,result);return result;
  }
  const candidates=[...trends.keys()].map(row).filter(Boolean);
  const active=candidates.filter(r=>trends.get(r.id).active&&trends.get(r.id).limit===false);
  const qualified=active.filter(r=>r.quality),eligible=qualified.filter(r=>!r.risk);
  const pool=overview?.history>=21?eligible.filter(r=>!r.formal):[];
  const watch=diversified([...pool]).slice(0,5);
  const plan=m.picks.map(row).filter(Boolean);
  const rejected=qualified.filter(r=>r.risk&&!r.formal).map(({id,name,risk})=>({id,name,risk}));
  const covered=overview?.history>=21&&overview.sectors?.length>0,accounted=covered&&finance?.size;
  const funnel=[['有效行情',overview?.total],['热门行业',overview?.focus?.industries],['上升趋势',covered?candidates.length:null],
    ['活跃且非估算涨停',covered?active.length:null],['成长与估值',accounted?qualified.length:null],['排除已知风险后',accounted?eligible.length:null]];
  const sources=valid?.sources,missing=[];
  if(!overview?.sectors?.length||overview.history<21)missing.push('行业趋势');
  if(!finance?.size||finance.size<m.stocks.length*.8||active.some(r=>r.quality===null))missing.push('财报或估值');
  for(const [key,text] of [['start','强势启动'],['stage','阶段'],['scan','形态']])if(!sources?.[key]?.ready||sources[key].error||key==='scan'&&valid.scanPartial||key==='start'&&sources.start.missing?.length)missing.push(text);
  if(!book||book.closing||warning)missing.push('分时资金采样');
  if(!ai)missing.push('本地量化模型');
  if(!turns||growth?.missing)missing.push('市值与利润拐点');
  if(!social.count||social.count!==social.total)missing.push('X 日志');
  const reviewed=[...plan,...pool];
  if(reviewed.some(r=>!['risk','clear'].includes(r.notice)))missing.push('部分公告');
  if(reviewed.some(r=>!checks[r.id]||checks[r.id].missing))missing.push('多策略核对');
  return {date,revision,decisionId,version:versionB,at:now.slice(0,19),row,pool,watch,plan,funnel,rejected,missing,
    coverage:{total:reviewed.length,notices:reviewed.filter(r=>r.notice==='clear'||r.notice==='risk').length,
      compared:reviewed.filter(r=>checks[r.id]).length,partial:reviewed.filter(r=>checks[r.id]?.missing).length},
    flowAt:book?.at,flowNote:book?.closing?'仅收盘榜，不代表持续流入':warning,accounts:social.count,
    sectors:[...sectors.values()].filter(g=>g.hot).map(g=>g.name),complete:!!accounted&&finance.size>=m.stocks.length*.8&&!!valid};
}

export function projectSelection(m,board,now,nodes,ids=[],held=[]){
  const {row,pool,complete,...result}=board;
  if(board.decisionId!==m.decisionId||board.revision!==m.revision||board.date!==m.date)throw Error('收盘快照已变更');
  const target=following(m.date).toISOString().slice(0,10),day=now.slice(0,10);
  const expired=now>=target+'T15:00';
  const uncertain=target>calendarThrough||day<m.date||m.plan?.version!==3||m.plan.date!==m.date||
    m.plan.incomplete||m.strategy.problem||m.strategy.policy?.missing?.length;
  const blocked=expired?'已过有效期':uncertain?'策略待核验':!(m.strategy.cap>0)?'暂停新仓':'';
  const industries=held?.map(p=>row(p.id)?.industry);
  function current(r){
    if(!r.formal)return expired?{...r,label:'历史观察',next:'等待最新收盘数据'}:r;
    const a=m.analysis?.[r.id];
    const guard=held?riskGate({marketCap:m.strategy.cap,marketDate:m.date,signalDate:target,positionCount:held.length,
      maxPositions:maxStrategyPositions,alreadyHolding:held.some(p=>r.id===p.id),sectorHeld:industries.includes(a?.sector)}):null;
    const limit=!guard||industries.some(v=>!v)?'持仓待核验':guard.reasons.join('，');
    const stop=blocked||r.risk||limit||(!a?.eligible||!a.sector||!(a.buy>0)||r.notice!=='clear'?'计划待核验':'');
    if(stop)return {...r,label:blocked||(r.risk?'风险排除':stop),next:stop+'，暂停执行'};
    const slot=schedule.findIndex(n=>n.kind==='entry'&&n.time===now.slice(11,16));
    const node=nodes?.day===target&&day===target&&slot>=0?nodes.rows[slot]:null;
    const entry=node?.decisionId===m.decisionId&&node.state==='done'?node.entries?.find(e=>e.id===r.id&&
      e.at?.slice(0,16)===now.slice(0,16)&&stamp(e.at)<=stamp(now)&&stamp(now)-stamp(e.at)<quoteMaxAge):null;
    const met=entry?.met===true&&entry.price>0&&entry.price<=a.buy;
    return {...r,met,label:met?'技术满足 · 额度待核':'等待买点',buy:a.buy,entryUntil:entry?Math.min(stamp(entry.at)+quoteMaxAge,stamp(now.slice(0,16)+':00')+60000):null,
      next:`${target} 限价 ${a.buy} 元 · ${entry?.reason||'等盘中已收完的 5 分钟线确认'}；须核验仓位和可用资金，不追价`};
  }
  const plan=board.plan.map(current),watch=board.watch.map(current);
  const ready=plan.filter(r=>r.met),pending=plan.filter(r=>r.buy);
  const verdict=blocked||(ready.length?`${ready.length} 只技术条件满足，先核验资金`:
    pending.length?`${pending.length} 只等待买点`:plan.length?'计划暂不可执行':watch.length?'只观察，不新增仓位':'暂无合格标的');
  return {...result,target,blocked,verdict,cap:m.strategy.cap,plan,watch,personal:ids.map(row).filter(Boolean).map(current)};
}

export function trackSelection(previous,board){
  if(!board.complete||previous?.date>board.date||board.at>=following(board.date).toISOString().slice(0,10)+'T15:00')return previous;
  const {date,revision,decisionId,version,at,watch,row}=board;
  const snapshot=watch.map(({id,label,notice,confirmed,close,technical,quality,support,signals})=>({id,label,notice,confirmed,close,technical,quality,support,signals}));
  const key=digest([version,date,revision,decisionId,snapshot,watch.map(r=>r.reason)]);
  if(key===previous?.key)return previous;
  const rows=watch.map(r=>{
    const old=previous?.rows.find(p=>p.id===r.id);
    const base=old??{id:r.id,first:at,firstDate:date,firstPrice:r.close,firstReason:r.reason.join('；')};
    return {...base,price:r.close,high:Math.max(base.high??r.close,r.close),low:Math.min(base.low??r.close,r.close),
      change:old&&old.label!==r.label?`${old.label} → ${r.label}`:old?.change,label:r.label};
  });
  const removed=(previous?.rows??[]).filter(p=>!watch.some(r=>r.id===p.id)).map(p=>{
    const r=row(p.id);
    return {...p,at,name:r?.name??p.id,why:r?.risk||(r?.formal?'转入正式计划':r?.eligible?'本次排序移出前五':r?.quality===false?'成长或估值不符':'趋势或活跃度未确认')};
  });
  const history=(previous?.history??[]).filter(d=>d.date!==date).slice(-249);
  history.push({version,date,revision,decisionId,at,watch:snapshot});
  return {version,date,decisionId,revision,key,at,rows,history,removed:[...removed,...previous?.removed??[]].slice(0,30)};
}

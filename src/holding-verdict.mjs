import {calendarThrough,following,inSession,tradingDay} from './calendar.mjs';
import {evaluate} from './monitor.mjs';
import {priorSession} from './morning.mjs';
import {holdingDays,levels} from './rules.mjs';
import {closedSlot} from './signals.mjs';

function morningFacts(p,{morning,bulletins,asOf},day){
  const report=morning?.report;
  const current=report?.day===day&&!report.replay&&(!morning.state||['done','changed'].includes(morning.state))&&
    !(report.cutoff>asOf||report.generatedAt>asOf);
  const row=current&&report.rows?.find(r=>r.id===p.id&&!r.pending&&r.roundKey&&r.roundKey===p.observation.key);
  const verified=row?.events?.filter(e=>e.verified===true&&!e.clue&&!(e.fetchedAt>asOf||e.publishedAt>asOf))??[];
  const company=verified.filter(e=>e.scope==='公司直接影响');
  const down=company.find(e=>e.kind==='利空'),up=company.find(e=>e.kind==='利好');
  const systemic=verified.some(e=>e.scope==='市场情绪影响'&&e.kind==='利空');
  const facts=[];
  if(down||up){
    facts.push('公司正文已核验，'+(down&&up?'利好利空并存':down?'有利空风险':'有利好依据'));
    for(const e of [down,up])if(e?.view)facts.push(e.view);
  }else facts.push(!row?'本轮持仓待核查':verified.length?'正文未确认公司影响方向':'未取得可核验正文');
  if(systemic)facts.push('市场收紧风险');
  if(row&&report.missing?.length)facts.push('盘前资料有缺项');
  const headlines=bulletins?.rows?.find(r=>r.id===p.id);
  facts.push(headlines?.items?.length?'盘中标题仅作线索，不参与判断':'盘中公告待核实');
  if(headlines?.error)facts.push(headlines.error);
  return {down,up,systemic,adjusted:row?.adjusted,incomplete:report?.missing?.length||report?.changed||row?.todayTrade,
    summary:'盘前'+(row&&report.cutoff?'截至 '+report.cutoff.slice(11,16):'')+' · '+facts.join('；')};
}

function marketFacts(p,review,source,day,prior){
  const current=source?.date&&(source.date===prior||source.date===day&&tradingDay(day))&&(!source.id||source.id===p.id);
  const {date,industry,hot,trend,flow,technical,risk}=current?source:{};
  const line=review?.lines?.find(r=>r.id===p.id&&!r.closed);
  const sector=industry||(line?.sector&&review.sectorDate?line.sector+'（'+review.sectorDate+'）':'行业待核实');
  const heat=hot===true?'热点行业':hot===false?'未入热点':'热度待核实';
  const direction=trend===true?'个股上升趋势':trend===false?'上升趋势未确认':'趋势待核实';
  const stamp=date?'行情 '+date:source?.date?'行情与持仓时点不符，未采用':'市场证据待补';
  const weight=Number.isFinite(line?.weight)?`${review.day} 占持股市值 ${line.weight.toFixed(1)}%`:'';
  return {risk,flow,leading:!!industry&&hot===true&&trend===true,
    coverage:[date,sector,heat,direction,flow?'有资金记录':'资金待核实'].filter(Boolean).join(' · '),
    summary:[stamp,sector,heat,direction,technical?'日线 '+technical:'日线待核实',risk,
      flow?'资金记录 '+flow+'，上榜不代表持续净流入':'资金待核实',weight].filter(Boolean).join(' · ')};
}

function priceNote(mark,asOf,prior,live,lower,upper){
  const day=asOf.slice(0,10);
  if(!(mark?.price>0))return '缺少有效报价';
  if(mark.cached)return '暂估价不作触发依据';
  if(mark.reference)return '无成交参考价不作触发依据';
  const stamp=mark.date+' '+(mark.time||'收盘');
  if(mark.date+'T'+(mark.time||'15:00:00')>asOf)return '报价时间待核实';
  if(live||![day,prior].includes(mark.date))return stamp+' 报价仅供参考';
  const position=mark.price<=lower?'，不高于止损线':mark.price>=upper?'，不低于止盈线':'';
  return `${stamp} ${mark.price.toFixed(2)} 元${position}`;
}

export function holdingVerdict(p,{portfolio,evidence}){
  const {asOf,active,review}=portfolio,day=asOf.slice(0,10),time=asOf.slice(11,16);
  const phase=day>calendarThrough?'交易日历待更新':!tradingDay(day)?'休市':time<'09:30'?'盘前':time>'15:00'?'盘后':
    !inSession(asOf)?'午休':active?'盘中':'监控未启用';
  const live=phase==='盘中',nextDay=following(day).toISOString().slice(0,10);
  const resume=phase==='午休'?'午后开盘':phase==='盘前'?'今日开盘':nextDay<=calendarThrough?nextDay+' 开盘':'下一交易日开盘';
  const {mark,quote,technical,qty,available,observation:{plan,held,today}}=p;
  const q=live&&!mark?.cached&&!mark?.reference&&quote?.time<=asOf?evaluate(p,quote,asOf):null;
  const slot=q&&closedSlot(asOf),signal=slot&&technical?.slot===slot&&slot<=q.time?technical:null;
  const prior=priorSession(day),{lower,upper}=levels(p.cost),stop=lower.toFixed(2),profit=upper.toFixed(2);
  const lines=`止损 ${stop} 元、止盈 ${profit} 元`;
  const news=morningFacts(p,portfolio,day),market=marketFacts(p,review,evidence,day,prior);
  const known=qty>0&&Number.isInteger(available)&&available>=0&&available<=qty;
  const limit=!known?'股数待补录或可卖数量待核实':`可卖 ${available} 股`+(qty>available?`，另 ${qty-available} 股受 T+1 限制`:'');
  const planDue=plan&&held>=plan.days,systemDue=held>=holdingDays;
  const term=[planDue?'计划到期':'',systemDue?`已到第 ${holdingDays} 日复核节点`:''].filter(Boolean).join('，');
  const history=p.loss?.date===day?'止损':p.signals?.sell?.date===day?'技术破位':p.profit?.date===day?'止盈':'';
  const exit=today?.decision==='exit';
  const price=q?`${q.time.slice(11)} 报 ${q.price.toFixed(2)} 元`:priceNote(mark,asOf,prior,live,lower,upper);
  const alerts=[exit?'今日记录为不再持有':'',history?`今日有${history}提醒记录`:'',
    news.down?news.up?'公司利好利空并存':'公司正文提示利空风险':'',news.systemic?'市场收紧风险':'',
    news.adjusted?'盘前昨收不符，除权及成本待核实':'',term,!plan?'计划待补写':''].filter(Boolean).join('；');
  const coverage=(signal?'5 分钟线已核对':'5 分钟线待确认')+' · '+market.coverage;
  const facts=[
    `北京时间 ${asOf.replace('T',' ')} ${phase} · ${price} · ${lines} · ${limit}`,
    signal?`${slot.slice(11,16)} 已收 5 分钟线 · ${signal.reason}`:'5 分钟线待确认'+(live&&technical?.label==='等待'?' · '+technical.reason:''),
    plan?`本轮计划 · ${plan.reason} · 已持有 ${held} 个交易日，计划 ${plan.days} 日`:'',
    alerts,news.summary,market.summary
  ].filter(Boolean);
  const invalidPlan=plan?`若确认「${plan.invalid}」，原持有依据失效。`:'补齐本轮计划后重评。';
  function result(action,reason,next,invalid){
    return {action,reason,next,invalid:invalid+invalidPlan,coverage,evidence:facts};
  }
  const trigger=q?.side==='loss'?`已触及止损线 ${stop} 元`:q?.side==='profit'?`已触及止盈线 ${profit} 元`:
    signal?.kind==='sell'?`${slot.slice(11,16)} 已收 5 分钟线放量破位`:'';
  if(!q){
    const why=live?'缺少有效报价':phase+'，非实时判断';
    const context=[why,mark&&price!==why&&price,alerts].filter(Boolean).join('。');
    return result('观察，待报价确认',context+'。',
      `${live?'下一次有效报价':resume+'后'}核对${lines}及可卖股数，再看已收 5 分钟线。`,'盘中报价更新后重评。');
  }
  if(news.adjusted)return result('暂停价格判断',alerts+'。','先核对券商成本、前收和复权口径。','确认可比后重算提醒价。');
  if(!known||!available)return result('观察，暂不可执行',[trigger,limit,alerts].filter(Boolean).join('。')+'。',
    known?`${resume}后核对可卖股数及${lines}。`:'先补齐账本股数并核对券商可卖数量。','可卖数量变化后重评。');
  if(q.side==='loss')return result('止损优先，考虑退出',`${price}，${trigger}。${limit}。`,
    `立即核对券商报价；若仍不高于 ${stop} 元，只考虑可卖部分。`,`重新站上 ${stop} 元则不再按当前触价判断。`);
  if(q.side==='profit')return result('考虑分批止盈',`${price}，${trigger}。${limit}。`,
    `报价仍不低于 ${profit} 元时，复核可卖部分并分批保护利润。`,`回落至 ${profit} 元下方则重新判断。`);
  if(signal?.kind==='sell')return result('考虑分批减仓',`${slot.slice(11,16)} 已收 5 分钟线确认破位。${limit}。`,
    `下一根 5 分钟线收完仍未收复破位低点则复核减仓，触及 ${stop} 元先复核止损。`,'收复破位低点且破位信号消失则重评。');
  if(news.down&&!news.up&&!news.incomplete&&plan&&term)return result('考虑分批减仓',`盘前已核验公司利空，${term}。${limit}。`,
    '核对公告原文；若确实削弱买入依据，再复核可卖部分。','公告更正或确认不影响主营则重评。');
  if(alerts)return result('优先复核原计划',alerts+'。',
    !plan?'先补写买入理由、期限与认错条件。':`对照买入理由核实风险；若依据不再成立则复核退出，${stop} 元为止损提醒价。`,
    '风险解除或计划变更后重评。');
  if(market.risk)return result('持有观察',`风险待核实：${market.risk}。`,
    '核对原始披露和量价；不凭风险词或标题调整仓位。',`风险得到核实或触及${lines}则重评。`);
  const support=['add','hold'].includes(signal?.kind)&&market.leading;
  const basis=support?'技术与行业趋势有支持':news.up?'公司有利好依据，仍需量价确认':'未触及提醒线，尚无充分证据改变计划';
  return result('持有观察',basis+(market.flow?'，资金记录仅作参考。':'，资金待核实。'),
    '下一根 5 分钟线收完后核对有无放量破位，跟踪行业趋势与资金变化。',
    `触及${lines}任一提醒价或确认破位则重评。`);
}

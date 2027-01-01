import {tradingDay} from './calendar.mjs';
import {levels,holdingDays} from './rules.mjs';
import {classifyPolicy} from './policy.mjs';

export function priorSession(day){
  const d=new Date(day);
  do{d.setUTCDate(d.getUTCDate()-1)}while(!tradingDay(d.toISOString().slice(0,10)));
  return d.toISOString().slice(0,10);
}
const stamp=x=>/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(x)&&Number.isFinite(Date.parse(x+'Z'))&&new Date(x+'Z').toISOString().slice(0,19)===x;
const positive=x=>Number.isFinite(x)&&x>0;
const unavailable='观察，不足以形成操作建议';
const direct='公司直接影响';
const rules=[
  ['利空',/立案|行政处罚|退市/,/收到.{0,40}(?:立案告知书|行政处罚决定书|终止上市决定)|公司被.{0,15}立案调查/,'合规风险可能增加融资或经营成本，处罚金额与业务影响需分别核对。'],
  ['利空',/业绩|亏损|利润/,/(?:净利润|归母净利).{0,35}(?:同比下降|同比减少|由盈转亏|亏损)|预计.{0,12}亏损/,'利润预期承压，核对扣非口径及一次性损益。'],
  ['利空',/违约|逾期|停产/,/(?:公司|子公司).{0,40}(?:发生债务逾期|未能按期偿还|被责令停产)/,'偿付或生产受限可能拖累现金流，需核对金额及恢复时间。'],
  ['利好',/业绩|利润/,/(?:净利润|归母净利).{0,35}(?:同比增长|同比上升|扭亏为盈)/,'盈利改善仍需核对主营贡献及经营现金流。'],
  ['利好',/中标|合同|订单/,/(?:公司|子公司).{0,45}(?:(?:已签订|签署了).{0,40}(?:供货|销售)合同|收到.{0,12}中标通知书)/,'订单可能支持收入，确认时间、履约成本及毛利仍待核对。'],
  ['中性',/会议通知|召开.{0,15}股东.{0,2}会的通知|会议资料/,/会议时间|召开时间|会议议程/,'会议安排本身未说明对经营或利润的影响。']
];
const hedge=/传闻|不属实|否认|未收到|尚未|不存在|不涉及|并未|解除|撤销|更正|澄清|没有|不构成|未发生|未被|终止合同|可能被|如发生/;
function evidence(e,row){
  const {title,body='',scope=direct}=e;
  const lines=(body||'').replace(/\s+/g,'').split(/[。！？；]/).filter(Boolean);
  const verified=!!lines.length&&!e.clue;
  const hits=[];
  const disputed=/不属实|传言|传闻|谣言|否认|澄清|更正公告|撤回公告|已撤销/.test(title+lines.join('。'));
  if(verified&&scope===direct&&!disputed&&!hedge.test(title)){
    for(const [kind,topic,fact,impact] of rules){
      if(!topic.test(title))continue;
      const line=lines.find(s=>fact.test(s)&&!hedge.test(s)&&!/上年同期为|去年同期为|此前曾/.test(s));
      if(line)hits.push({kind,line,impact});
    }
  }
  const policy=scope==='市场情绪影响'&&verified&&!disputed?classifyPolicy(title,body):null;
  const tightening=policy==='tightening';
  const fact=new Set(hits.map(x=>x.kind)).size===1?hits[0]:null;
  const kind=fact?.kind??(tightening?'利空':policy==='easing'?'利好':'待核实');
  const quote=fact?.line??lines.find(s=>/融资保证金|交易经手费|印花税|净利润|订单|客户|产品|产能|收入|供需|公司于|公司已/.test(s))??lines.find(s=>s.length>15);
  const caution=lines.find(s=>s!==quote&&/不确定|尚未|不能保证|无法预计|未形成|不构成|存在.{0,8}风险|不属实|传言|否认|澄清/.test(s));
  const impact=fact?.impact??(scope===direct?'产品、客户、订单和利润贡献尚不能确认。':
    scope==='产业链影响'?'需核实供需变化是否涉及公司产品与客户，再核对收入占比及成本传导。':'仅作市场情绪或题材观察，缺少公司收入和利润传导证据。');
  const change=row.price&&row.previous&&!row.adjusted?100*(row.price/row.previous-1):null;
  const priced=(e.publishedAt??e.observedAt)>row.quoteTime&&row.quoteTime?'消息晚于盘口样本，无法判断。':change==null?'缺可比竞价数据，无法判断。':
    '竞价参考较前收 '+change.toFixed(2)+'%，'+(change&&['利好','利空'].includes(kind)?
      ((change>0)===(kind==='利好')?'方向一致':'方向相反')+'，':'')+'不能据此确认消息已被定价。';
  return {...e,body:undefined,scope,kind,verified,view:verified?quote?.slice(0,180)||'原文未提取到明确观点':'缺少官方正文，待核实',
    hypothesis:kind==='待核实'?'未核实对持仓的影响方向':kind==='中性'?'暂未识别到经营变化':scope===direct?'公司披露可能影响盈利预期或风险溢价':'市场流动性预期可能变化',
    impact,support:verified?'原文摘录 · '+(quote||title).slice(0,180):'仅有线索，不作为建议依据',
    counter:caution?.slice(0,160)??'未取得可独立核验的反向证据，仍需查后续公告。',priced,
    confidence:kind==='待核实'?'低，影响待核实':'中，原文支持事件，影响为推断'};
}

function inWindow(events,row,start,cutoff,missing){
  const unique=new Map();
  for(const e of events){
    if(e.id&&e.id!==row.id||e.ids&&!e.ids.includes(row.id))continue;
    if(e.date>cutoff.slice(0,10)&&!e.observedAt)continue;
    if(!e.title||!e.source||!/^https?:\/\/[^/]+\//.test(e.url)||!stamp(e.fetchedAt)||!stamp(e.date+'T00:00:00')){
      missing.add(row.name+' 有消息缺少来源或日期');continue;
    }
    const time=e.publishedAt??e.observedAt;
    if(time!=null){
      if(time<start||time>=cutoff)continue;
      if(!stamp(time)||time>e.fetchedAt){missing.add(row.name+' 披露时刻异常');continue}
    }else{
      if(e.date>=cutoff.slice(0,10)){missing.add(e.source+' 当日有消息缺少公开时刻，已排除');continue}
      if(e.date<start.slice(0,10))continue;
    }
    if(e.revisedAt&&(!stamp(e.revisedAt)||e.revisedAt>=cutoff)){missing.add(e.source+' 截止后修订');continue}
    const title=e.title.normalize('NFKC').replace(/[\s《》“”]/g,'');
    const key=e.date+(title.startsWith(row.name+':')?title.slice(row.name.length+1):title);
    const prior=unique.get(key);
    if(prior?.body&&e.body&&prior.body.replace(/\s/g,'')!==e.body.replace(/\s/g,'')&&prior.url!==e.url){
      unique.set(key+e.url,e);
    }else if(!prior||(!prior.body&&e.body)||prior.clue&&!e.clue)unique.set(key,e);
  }
  const result=[],links=new Set();
  for(const e of unique.values()){
    if(links.has(e.url))continue;
    links.add(e.url);
    if(!e.body&&!e.clue)missing.add(row.name+' 部分正文缺失');
    result.push(evidence(e,row));
  }
  return result;
}

function assess(row,missing){
  const {price,plan,upper,lower,available,held,events}=row;
  const down=events.some(e=>e.kind==='利空'&&e.scope===direct);
  const systemic=events.some(e=>e.kind==='利空'&&e.scope==='市场情绪影响');
  const up=events.some(e=>e.kind==='利好'&&e.scope===direct);
  const stop=price!=null&&price<=lower,profit=price!=null&&price>=upper;
  const due=held!=null&&held>=Math.min(plan?.days??holdingDays,holdingDays);
  const reasons=[];
  if(stop||profit)reasons.push('竞价暂估触及'+(stop?'止损':'止盈')+'提醒价，等待连续交易确认');
  if(due)reasons.push('已到计划或系统复核日');
  if(available===0)reasons.push('当前无可卖股数');
  if(systemic)reasons.push('监管收紧，优先核对组合风险');
  if(row.todayTrade)reasons.push('当日已有交易登记，需复核时点及可卖数量');
  if(row.adjusted)reasons.push('竞价昨收与收盘档案不符，需核对除权及成本');
  if(!plan)reasons.push('缺持仓观察计划');
  if(!price||!row.previous)reasons.push('竞价或前收待核实');
  if(missing)reasons.push('部分来源或正文待核实');
  let advice='持有观察';
  if(!price||!row.previous||!plan||missing||!row.qty||!row.basis||row.todayTrade||row.adjusted||available==null||down&&up)advice=unavailable;
  else if(down&&!up&&available>0&&(stop||profit||due))advice=stop?'考虑退出':'分批减仓';
  else if(up&&!down&&!stop&&!profit&&!due&&events.every(e=>['利好','中性'].includes(e.kind)))advice='继续持有';
  const conclusion=events.length?[...new Set(events.map(e=>e.kind))].join('、')+' · '+events.length+' 条':
    missing?'资料不全，待核实':'已查来源未见新增相关披露';
  const basis=[conclusion,...reasons,down||up?'以公司原文及开盘后交易共同复核':'缺乏改变原计划的直接证据'].join('。');
  const invalid=(plan?'人工核对认错条件「'+plan.invalid+'」。':'补齐持仓计划后重评。')+
    '公告更正、竞价反转或持仓变化时重新判断。';
  const next='09:25 核对开盘价，09:35 核对首根完整 5 分钟量价和可卖股数。'+(down?'复核风险是否触及买入逻辑。':'');
  return {...row,costBasis:row.basis,advice,conclusion,basis,invalid,next,events:events.map(e=>({...e,advice,invalid,next}))};
}

export function morningReport({day,rows,issuers,policy,quotes,generatedAt,replay=false}){
  const previousDate=priorSession(day),start=previousDate+'T09:20:00',cutoff=day+'T09:20:00';
  const regulatoryMissing=policy.unavailable??policy.missing;
  const missing=new Set(regulatoryMissing);
  const positions=rows.map(p=>{
    const q=quotes.get(p.id);
    const priced=stamp(q?.time)&&q.time>=day+'T09:19:00'&&q.time<=cutoff&&q.time<=generatedAt&&positive(q.bid)&&q.bid===q.ask;
    const price=priced?q.bid:null;
    const previous=positive(p.previous)?p.previous:null;
    const value=price&&p.qty?Math.round(price*p.qty*100)/100:null;
    const adjusted=!!(priced&&previous&&positive(q.previous)&&Math.round(100*q.previous)!==Math.round(100*previous));
    const daily=value!=null&&previous&&!p.todayTrade&&!adjusted?Math.round((price-previous)*p.qty*100)/100:null;
    if(!price)missing.add(p.name+' 缺有效竞价');
    if(!previous)missing.add(p.name+' 缺前收');
    if(adjusted)missing.add(p.name+' 昨收不一致');
    if(!p.qty)missing.add(p.name+' 股数待核实');
    if(!p.plan)missing.add(replay?'部分历史持仓缺少当时的计划存档':p.name+' 缺少观察计划');
    if(p.todayTrade)missing.add(p.name+' 当日交易时点待核实');
    return {...p,...levels(p.cost),previousDate,previous,price,quoteTime:priced?q.time:null,quoteSource:priced?'腾讯买一卖一同价估算':null,value,daily,adjusted,
      dailyRealized:p.dailyRealized??null,floating:value!=null&&p.basis&&!adjusted?Math.round((value-p.basis)*100)/100:null};
  });
  const total=positions.every(p=>positive(p.value))?positions.reduce((s,p)=>s+p.value,0):null;
  const result=positions.map(row=>{
    row.weight=total?100*row.value/total:null;
    const company=issuers[row.id]??{events:[],missing:['公司公告缺失']};
    const issues=new Set(company.unavailable??company.missing);
    for(const gap of policy.gaps??[]){
      if(gap.date>=previousDate&&gap.date<=day&&(!gap.ids||gap.ids.includes(row.id)))issues.add(gap.message);
    }
    row.events=inWindow([...company.events,...policy.events.map(e=>({...e,regulatory:true}))],row,start,cutoff,issues);
    for(const issue of issues)missing.add(issue.startsWith(row.name)?issue:row.name+' '+issue);
    return assess(row,regulatoryMissing.length||issues.size);
  });
  const names=fn=>result.filter(fn).map(p=>p.name).join('、')||'暂无确认';
  const system=result.some(p=>p.events.some(e=>e.scope==='市场情绪影响'&&e.kind==='利空'));
  const summary=result.length?[
    system?'优先核对市场收紧风险及组合敞口。':missing.size?'资料有缺口，不能排除系统性风险。':'已查范围未识别出明确系统性收紧信号。',
    '公司直接利空 · '+names(p=>p.events.some(e=>e.scope===direct&&e.kind==='利空'))+'。直接利好 · '+names(p=>p.events.some(e=>e.scope===direct&&e.kind==='利好')),
    '题材或产业链关联，需核对业务 · '+names(p=>p.events.some(e=>['弱关联','产业链影响'].includes(e.scope))),
    '维持原观察计划 · '+names(p=>p.plan&&['继续持有','持有观察'].includes(p.advice))
  ]:['核查时没有登记持仓。'];
  return {day,start,cutoff,generatedAt,replay,missing:[...missing],summary,rows:result};
}

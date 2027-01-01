import {periods,accountKey} from './fundamentals.mjs';
import {stockId} from './storage.mjs';
import {closeReadyAt} from './calendar.mjs';
import {rank,prepareRanking} from './model.mjs';
import { accounts, cached, sessions, valuations, download, barKey } from './history.mjs';
import {policyArchive,policyTiming,policyStudy} from './policy.mjs';
import {json} from './market-data.mjs';

export function regime(benchmark, breadth) {
  const last = benchmark.at(-1);
  const average = benchmark.slice(-20).reduce((sum, value)=>sum+value,0)/20;
  const week = 100*(last/benchmark.at(-6)-1);
  const medium = benchmark.slice(-60).reduce((sum,value)=>sum+value,0)/60;
  const prior = benchmark.slice(-25,-5).reduce((sum,value)=>sum+value,0)/20;
  const reasons=[];
  if (last<=medium) reasons.push('沪深300未站上60日线');
  if (average<=prior) reasons.push('20日均线未上行');
  if (breadth<35) reasons.push('上涨占比低于35%');
  if (week<=-3 || (last<average && week<=0)) reasons.push('指数短期偏弱');
  let cap = 45;
  if (last<average || breadth<55 || week<0) cap=15;
  if (reasons.length) cap=0;
  const daily=100*(last/benchmark.at(-2)-1);
  return {cap, breadth, week, daily, average, medium, rising:average>prior, reasons, last, label:cap===0?'暂停开仓':cap===15?'谨慎':'常规'};
}

export function reportKeys(start,end){
  const earliest=periods(start)[2];
  return periods(end).filter(day=>day>=earliest).map(period=>({period,
    key:accountKey(period,end)}));
}
export async function loadReports(start, end, persist=true, read=cached) {
  const reports = new Map();
  for (const {period,key} of reportKeys(start,end)) {
    const load = ()=>accounts(period);
    const rows = persist ? await read(key,load) : await load();
    for (const [code,financial] of rows) {
      if (!reports.has(code)) reports.set(code,[]);
      reports.get(code).push(financial);
    }
  }
  return reports;
}

function sectorSnapshot(date,values){
  const market = values.filter(row=>row.TRADE_DATE.startsWith(date) && row.CLOSE_PRICE>0 && Number.isFinite(row.CHANGE_RATE));
  const sectors = new Map();
  let advances=0, sum=0;
  for (const row of market) {
    const change = row.CHANGE_RATE;
    const group = sectors.get(row.BOARD_NAME) || {size:0, sum:0, up:0};
    group.size++;
    group.sum+=change;
    if (change>0) {group.up++;advances++;}
    sum+=change;
    sectors.set(row.BOARD_NAME,group);
  }
  for(const group of sectors.values()){
    group.strength=group.sum/group.size-sum/market.length;
    group.breadth=100*group.up/group.size;
  }
  return {market,sectors,advances};
}

// Start from that session's entire listed universe. No present-day membership or later reports.
export function shortlistForDate(date, values, reports, benchmark) {
  return shortlist(date,sectorSnapshot(date,values),reports,benchmark);
}
function shortlist(date,{market,sectors,advances},reports,benchmark) {
  if (benchmark.length<60 || benchmark.some(x=>!Number.isFinite(x)||x<=0)) throw Error('缺少基准日线');
  const risk=regime(benchmark,100*advances/market.length);
  const candidates=[];
  let quality=0, covered=0;
  const oldest=new Date(Date.parse(date)-230*86400000).toISOString().slice(0,10);
  for (const row of market) {
    const {SECURITY_CODE:code,SECURITY_NAME_ABBR:name,BOARD_NAME:sector,PE_TTM:pe,CLOSE_PRICE:close,CHANGE_RATE:pct}=row;
    const id=stockId(code);
    // Date-only disclosures are usable from the following day, even when posted after close.
    const f=reports.get(code)?.find(item=>item.disclosed && item.disclosed<date && item.period<date);
    if (!f || f.period<oldest) continue;
    covered++;
    if (!name || /ST|退|^[NC]/i.test(name) || close<4 || pct<0.2 || pct>6 || !(row.FREE_SHARES_A>0)) continue;
    if (!(f.profit>0 && f.growth>0 && Number.isFinite(f.revenueGrowth) && f.revenueGrowth>=0 && f.cashPerShare>0 && pe>0 && pe<=60)) continue;
    quality++;
    const group=sectors.get(sector);
    const strength=group.strength;
    if (!sector || group.size<5 || strength<0 || group.up/group.size<0.4) continue;
    candidates.push({id,name,close,pct,sector,strength,sectorBreadth:group.breadth,shares:row.FREE_SHARES_A,cap:row.FREE_SHARES_A*close,pe,
      growth:f.growth,revenueGrowth:f.revenueGrowth,period:f.period,disclosed:f.disclosed});
  }
  if (!market.length || covered<market.length*0.8) throw Error(`${date} 可用财报覆盖不足`);
  candidates.sort((a,b)=>b.cap-a.cap || a.id.localeCompare(b.id));
  return {date,risk,total:market.length,covered,quality,sectorPass:candidates.length,pool:candidates.slice(0,60)};
}

export async function swingRisk(plan,priorDates,read){
  const r=plan.risk,risk={...r,originalCap:r.cap};
  if(r.daily<=-2+1e-9||r.week<=-3+1e-9||r.breadth<35){
    return {...risk,cap:0,label:'暂停开仓',reasons:[...r.reasons,...(r.daily<=-2+1e-9?['沪深300单日跌幅达到2%']:[])]};
  }
  if(r.cap||r.policy.tightening||r.policy.missing.length||!(r.daily>-2&&r.last>r.average&&r.week>0&&r.breadth>=55))return risk;
  const strong=plan.pool.filter(s=>s.strength>=1.5&&s.sectorBreadth>=70);
  if(!strong.length)return risk;
  if(priorDates.length!==4||priorDates.some((date,i)=>date>=plan.date||(i&&date<=priorDates[i-1])))throw Error('试仓需要连续四个此前交易日');
  const history=[];
  for(const date of priorDates)history.push(await read(date));
  const trialSectors=[];
  for(const stock of strong){
    if(trialSectors.some(s=>s.sector===stock.sector))continue;
    const groups=history.map(day=>day.get(stock.sector));
    if(groups.some(g=>!(g?.size>=5)))continue;
    const leads=[...groups.map(g=>g.strength),stock.strength];
    const total=leads.reduce((sum,x)=>sum+x,0),wins=leads.filter(x=>x>0).length;
    if(total>=3&&wins>=3)trialSectors.push({sector:stock.sector,total,wins,breadth:stock.sectorBreadth});
  }
  return trialSectors.length?{...risk,cap:15,label:'强势行业试仓',trialSectors}:risk;
}

// Keep the full initial pool for the independent AI screen and policy comparisons.
export function screenPool({pool,risk}){
  return risk.trialSectors?pool.filter(p=>risk.trialSectors.some(s=>s.sector===p.sector)):pool;
}

export async function plans(end, count, persist=true, section) {
  const benchmark=await sessions(end,count+59,persist,true);
  const sessionsByDate=benchmark.map(day=>day.date);
  const days=benchmark.slice(-count-59);
  const [reports,archive]=await Promise.all([
    loadReports(days[59].date,end,persist),policyArchive(benchmark,persist)
  ]);
  if(count>1&&archive.missing.length)throw Error('回测缺少政策数据：'+archive.missing.join('、'));
  const result=[];
  const sectors=new Map();
  async function readSectors(date){
    if(!sectors.has(date)){
      const rows=await valuations(date,persist);
      sectors.set(date,sectorSnapshot(date,rows).sectors);
    }
    return sectors.get(date);
  }
  for (let i=59;i<days.length;i++) {
    const {date,close}=days[i];
    const values=date===end&&section?section:await valuations(date,persist);
    const overview=sectorSnapshot(date,values);
    sectors.set(date,overview.sectors);
    sectors.delete(days[i-5].date);
    const plan=shortlist(date,overview,reports,days.slice(i-59,i+1).map(day=>day.close));
    plan.risk=policyTiming(plan.risk,days.slice(i-59,i+1),archive,count===1);
    try{
      plan.risk=await swingRisk(plan,days.slice(i-4,i).map(d=>d.date),readSectors);
    }catch(error){
      if(count>1)throw error;
      plan.incomplete=true;
      plan.risk={...plan.risk,originalCap:plan.risk.cap,cap:0,reasons:['强势行业历史数据待核验']};
    }
    if(date===end)plan.risk.policy.study=policyStudy(benchmark,archive);
    result.push({...plan,close,sessionDates:sessionsByDate.slice(0,benchmark.length-days.length+i+1)});
  }
  return result;
}

export function rawBars(rows) {
  return rows.map(([date,o,c,h,l,v,event],i)=>{
    let reference=i? Number(rows[i-1][2]):0;
    if (event?.cqr===date && reference) {
      const text=event.FHcontent || '';
      const bonus=[...text.matchAll(/[送转](?:增)?([\d.]+)股/g)].reduce((sum,m)=>sum+Number(m[1]),0);
      reference=Math.round((reference-Number(event.fh_sh||0)/10)/(1+bonus/10)*100)/100;
    }
    return [date,+o,+c,+h,+l,+v,null,null,reference];
  });
}

export async function candles(id,end,persist=true) {
  const load=async()=>{
    let rows;
    try {
      rows=await sinaBars(id,end);
    } catch {
      const result=await json(`https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${id},day,,${end},500,`);
      const source=result.data?.[id]?.day;
      if (!source?.length) throw Error('缺少原始日线 '+id);
      rows=rawBars(source.filter(row=>row[0]<=end));
    }
    if (!rows.length || rows.some((r,i)=>(i && rows[i-1][0]>=r[0]) || !r.slice(1,6).every(Number.isFinite) || !(r[4]>0 && r[3]>=Math.max(r[1],r[2]) && r[4]<=Math.min(r[1],r[2])))) throw Error('原始日线校验失败 '+id);
    return rows;
  };
  return persist ? cached(barKey(id,end),load) : load();
}


export function noticeStatus(items,date) {
  const cutoff=`${date} ${closeReadyAt}:00`;
  const start=new Date(Date.parse(date)-14*86400000).toISOString().slice(0,10);
  for (const item of items) {
    const stamp=item.display_time?.slice(0,19);
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(stamp||'') || !item.title) throw Error('公告时间或标题缺失');
    if (stamp<start || stamp>cutoff) continue;
    if (/预减|预亏|首亏|续亏|业绩下滑|业绩.*下修|减持|立案|行政处罚|退市|风险警示|重大诉讼|债务逾期|违约|非标准审计|无法表示意见|重大违法|冻结/.test(item.title)) return 'risk';
  }
  return 'clear';
}
export async function checkNotices(id,date,persist) {
  const load=async()=>{
    const day=offset=>new Date(Date.parse(date)+offset*86400000).toISOString().slice(0,10);
    const params=new URLSearchParams({sr:-1,page_size:100,page_index:1,ann_type:'A',stock_list:id.slice(2),begin_time:day(-16),end_time:day(3)});
    const {data}=await json('https://np-anotice-stock.eastmoney.com/api/security/ann?'+params);
    if (!Array.isArray(data?.list) || Number(data.total_hits)!==data.list.length) throw Error('公告覆盖不足');
    noticeStatus(data.list,date);
    return data.list.map(({title,display_time})=>({title,display_time}));
  };
  const items=persist?await cached(`notices-${date}-${id}`,load):await load();
  return noticeStatus(items,date);
}

export async function evaluateDay(plan,series,{persist=true,strict=true,includeRanking=false,retainHistory=true}={}) {
  const history={},notices={};
  let incomplete=false;
  let missing=0,ranking={analysis:{},ranked:[]};
  if (plan.risk.cap) {
    for (const {id,close} of screenPool(plan)) {
      const rows=series.get(id)?.filter(row=>row[0]<=plan.date).slice(-280);
      if (!rows?.length || rows.at(-1)[0]!==plan.date || Math.abs(rows.at(-1)[2]-close)>.006) {
        missing++;
        continue;
      }
      history[id]=rows;
    }
    ranking=retainHistory?prepareRanking(plan,history):rank(plan,history);
    for (const id of ranking.ranked) {
      try { notices[id]=await checkNotices(id,plan.date,persist); }
      catch (err) { incomplete=true; if (strict) throw Error(`${plan.date} ${id} ${err.message}`); }
    }
  }
  const result={plan:{...plan,notices,missing,incomplete,version:3}};
  if(retainHistory)result.history=history;
  if(includeRanking)result.ranking=ranking;
  return result;
}

// Keep the historical adjustment reference. Only replace a verified last
// bar, using exact share volume from the close instead of rounded lots.
export function alignBars(rows,stock,date){
  if(!stock||stock.traded===false)throw Error('缺少有效收盘成交');
  const bar=rows.at(-1);
  if(bar?.[0]!==date||[stock.open,stock.close,stock.high,stock.low].some((v,i)=>
    !Number.isFinite(v)||!Number.isFinite(bar[i+1])||Math.abs(v-bar[i+1])>.006))throw Error('日线量价不一致');
  if(!stock.traded)return rows;
  if(!Number.isFinite(bar[5])||Math.abs(bar[5]*100-stock.volume)>100)throw Error('日线成交量不一致');
  const result=rows.slice();
  result[result.length-1]=[date,stock.open,stock.close,stock.high,stock.low,stock.volume/100,null,null,stock.previous];
  return result;
}

export async function enrich(snapshot,persist=true,section) {
  if (snapshot.plan?.version===3 && snapshot.plan.risk.originalCap!=null && snapshot.plan.date===snapshot.date && !snapshot.plan.incomplete && !snapshot.plan.risk.policy.missing.length) return snapshot;
  const [plan]=await plans(snapshot.date,1,persist,section);
  const index=snapshot.indices.find(x=>x.id==='sh000300');
  if (!index || Math.abs(index.close-plan.close)>.01) throw Error('沪深300收盘核验失败');
  const series=new Map(),quotes=new Map(snapshot.stocks.map(s=>[s.id,s]));
  const candidates=screenPool(plan);
  if (plan.risk.cap||plan.risk.originalCap) {
    await download(candidates, async stock=>{
      try {
        const rows=await candles(stock.id,plan.date,persist);
        series.set(stock.id,alignBars(rows,quotes.get(stock.id),plan.date));
      } catch {
        // A missing quote disqualifies this candidate. Retry the screen on refresh.
        plan.incomplete=true;
      }
    });
  }
  const risk={...plan.risk,cap:Math.max(plan.risk.cap,plan.risk.originalCap)};
  const inputs=await evaluateDay({...plan,risk},series,{persist,strict:false});
  inputs.plan.risk=plan.risk;
  if (inputs.plan.missing>candidates.length*0.2) throw Error('日线核验覆盖不足');
  inputs.plan.incomplete ||= Boolean(plan.incomplete || inputs.plan.missing);
  return {...snapshot,...inputs};
}

async function sinaBars(id,end) {
  const [rows,response]=await Promise.all([
    json(`https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${id}&scale=240&ma=no&datalen=640`),
    fetch(`https://finance.sina.com.cn/realstock/company/${id}/qfq.js`,{signal:AbortSignal.timeout(9000)})
  ]);
  const text=await response.text();
  const match=text.match(/^var \w+qfq=(\{[^\n]+\})/);
  if (!match || !response.ok) throw Error('复权因子缺失 '+id);
  const factors=JSON.parse(match[1]).data;
  const source=rows.filter(row=>row.day<=end && Number(row.volume)>0);
  let lastFactor;
  return source.map((row,i)=>{
    const factor=Number(factors.find(item=>item.d<=row.day)?.f);
    if (!(factor>0)) throw Error('复权因子日期错误 '+id);
    const reference=i ? Math.round(Number(source[i-1].close)*factor/lastFactor*100)/100 : 0;
    lastFactor=factor;
    return [row.day,+row.open,+row.close,+row.high,+row.low,row.volume/100,null,null,reference];
  });
}

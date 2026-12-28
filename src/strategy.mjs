import { periods } from './research.mjs';
import {rank} from './model.mjs';
import { accounts, cached, sessions, valuations, download } from './history.mjs';
import {policyArchive,policyTiming,policyStudy} from './policy.mjs';
import { json } from './market.mjs';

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
  return {cap, breadth, week, average, medium, rising:average>prior, reasons, last, label:cap===0?'暂停开仓':cap===15?'谨慎':'常规'};
}

export function reportKeys(start,end){
  const earliest=periods(start)[2];
  return periods(end).filter(day=>day>=earliest).map(period=>({period,
    key:Date.parse(end)-Date.parse(period)>140*86400000 ? 'accounts-'+period : 'accounts-'+period+'-'+end}));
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

// Start from that session's entire listed universe. No present-day membership or later reports.
export function shortlistForDate(date, values, reports, benchmark) {
  if (benchmark.length<60 || benchmark.some(x=>!Number.isFinite(x)||x<=0)) throw Error('缺少基准日线');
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
  const risk=regime(benchmark,100*advances/market.length);
  const candidates=[];
  let quality=0, covered=0;
  const oldest=new Date(Date.parse(date)-230*86400000).toISOString().slice(0,10);
  for (const row of market) {
    const {SECURITY_CODE:code,SECURITY_NAME_ABBR:name,BOARD_NAME:sector,PE_TTM:pe,CLOSE_PRICE:close,CHANGE_RATE:pct}=row;
    const id=(code.startsWith('6')?'sh':/^[489]/.test(code)?'bj':'sz')+code;
    // Date-only disclosures are usable from the following day, even when posted after close.
    const f=reports.get(code)?.find(item=>item.disclosed && item.disclosed<date && item.period<date);
    if (!f || f.period<oldest) continue;
    covered++;
    if (!name || /ST|退|^[NC]/i.test(name) || close<4 || pct<0.2 || pct>6 || !(row.FREE_SHARES_A>0)) continue;
    if (!(f.profit>0 && f.growth>0 && Number.isFinite(f.revenueGrowth) && f.revenueGrowth>=0 && f.cashPerShare>0 && pe>0 && pe<=60)) continue;
    quality++;
    const group=sectors.get(sector);
    const strength=group.sum/group.size-sum/market.length;
    if (!sector || group.size<5 || strength<0 || group.up/group.size<0.4) continue;
    candidates.push({id,name,close,pct,sector,strength,shares:row.FREE_SHARES_A,cap:row.FREE_SHARES_A*close,pe,
      growth:f.growth,revenueGrowth:f.revenueGrowth,period:f.period,disclosed:f.disclosed});
  }
  if (!market.length || covered<market.length*0.8) throw Error(`${date} 可用财报覆盖不足`);
  candidates.sort((a,b)=>b.cap-a.cap || a.id.localeCompare(b.id));
  return {date,risk,total:market.length,covered,quality,sectorPass:candidates.length,pool:candidates.slice(0,60)};
}

export async function plans(end, count, persist=true) {
  const benchmark=await sessions(end,count+59,persist,true);
  const days=benchmark.slice(-count-59);
  const [reports,archive]=await Promise.all([
    loadReports(days[59].date,end,persist),policyArchive(benchmark,persist)
  ]);
  if(count>1&&archive.missing.length)throw Error('回测缺少政策数据：'+archive.missing.join('、'));
  const result=[];
  for (let i=59;i<days.length;i++) {
    const {date,close}=days[i];
    const values=await valuations(date,persist);
    const plan=shortlistForDate(date,values,reports,days.slice(i-59,i+1).map(day=>day.close));
    plan.risk=policyTiming(plan.risk,days.slice(i-59,i+1),archive,count===1);
    if(date===end)plan.risk.policy.study=policyStudy(benchmark,archive);
    result.push({...plan,close});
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
  const key=id.startsWith('bj')?'beijing':'raw';
  return persist ? cached(`${key}-${end}-${id}`,load) : load();
}


export function noticeStatus(items,date) {
  const cutoff=`${date} 15:10:00`;
  const start=new Date(Date.parse(date)-14*86400000).toISOString().slice(0,10);
  for (const item of items) {
    const stamp=item.display_time?.slice(0,19);
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(stamp||'') || !item.title) throw Error('公告时间或标题缺失');
    if (stamp<start || stamp>cutoff) continue;
    if (/预减|预亏|首亏|续亏|业绩下滑|业绩.*下修|减持|立案|行政处罚|退市|风险警示|重大诉讼|债务逾期|违约|非标准审计|无法表示意见|重大违法|冻结/.test(item.title)) return 'risk';
  }
  return 'clear';
}
async function checkNotices(id,date,persist) {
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

export async function evaluateDay(plan,series,{persist=true,strict=true,includeRanking=false}={}) {
  const history={},notices={};
  let incomplete=false;
  let missing=0,ranking={analysis:{},ranked:[]};
  if (plan.risk.cap) {
    for (const {id,close} of plan.pool) {
      const rows=series.get(id)?.filter(row=>row[0]<=plan.date).slice(-280);
      if (!rows?.length || rows.at(-1)[0]!==plan.date || Math.abs(rows.at(-1)[2]-close)>.006) {
        missing++;
        continue;
      }
      history[id]=rows;
    }
    ranking=rank(plan,history);
    for (const id of ranking.ranked) {
      try { notices[id]=await checkNotices(id,plan.date,persist); }
      catch (err) { incomplete=true; if (strict) throw Error(`${plan.date} ${id} ${err.message}`); }
    }
  }
  const result={plan:{...plan,notices,missing,incomplete,version:3},history};
  if(includeRanking)result.ranking=ranking;
  return result;
}

export async function enrich(snapshot,persist=true) {
  if (snapshot.plan?.version===3 && snapshot.plan.date===snapshot.date && !snapshot.plan.incomplete && !snapshot.plan.risk.policy.missing.length) return snapshot;
  const [plan]=await plans(snapshot.date,1,persist);
  const index=snapshot.indices.find(x=>x.id==='sh000300');
  if (!index || Math.abs(index.close-plan.close)>.01) throw Error('沪深300收盘核验失败');
  const series=new Map();
  if (plan.risk.cap) {
    await download(plan.pool, async stock=>{
      try {
        const rows=await candles(stock.id,plan.date,persist);
        series.set(stock.id,rows);
      } catch {
        // A missing quote disqualifies this candidate. Retry the screen on refresh.
        plan.incomplete=true;
      }
    });
  }
  const inputs=await evaluateDay(plan,series,{persist,strict:false});
  const quotes=new Map(snapshot.stocks.map(s=>[s.id,s]));
  for (const [id,rows] of Object.entries(inputs.history)) {
    const quote=quotes.get(id),bar=rows.at(-1);
    if (!quote || [quote.open,quote.close,quote.high,quote.low].some((v,i)=>!Number.isFinite(v)||Math.abs(v-bar[i+1])>.006)) {
      delete inputs.history[id];
      inputs.plan.missing++;
    }
  }
  if (inputs.plan.missing>plan.pool.length*0.2) throw Error('日线核验覆盖不足');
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

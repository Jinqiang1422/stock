import {json} from './market-data.mjs';
import {pathTo} from './runtime.mjs';
import {adjusted,currentSignal} from './model.mjs';
import {readJson,saveJson,digest} from './storage.mjs';
import {accounts,cached,valuations} from './history.mjs';
import {periods,accountKey,fields,financial,numeric} from './fundamentals.mjs';
import {revision,requestCache} from './snapshots.mjs';
export {saveJson,readJson,periods,fields,financial};
export {table} from './fundamentals.mjs';

const reportPeriods=date=>periods(date).slice(0,4);
async function reports(market) {
  for (const period of reportPeriods(market.date)) {
    const key=accountKey(period,market.date);
    const items=await cached(key,()=>accounts(period));
    const ready=new Map(items.filter(([,f])=>f.period===period&&f.disclosed&&f.disclosed<=market.date));
    if(ready.size>=market.stocks.length*.9)return {period,ready};
  }
  throw Error('最新可比财报覆盖不足');
}
export async function buildUniverse(market) {
  const {period,ready}=await reports(market);
  const rows={};
  // Older local snapshots can still use their own day's replay archive.
  const legacy=market.unified?null:new Map((await valuations(market.date))
    .map(v=>[v.SECURITY_CODE,{pe:v.PE_TTM,pb:v.PB_MRQ,close:v.CLOSE_PRICE}]));
  for(const stock of market.stocks){
    const code=stock.id.slice(2),f=ready.get(code),v=legacy?legacy.get(code):stock;
    if(f&&v&&v.close===stock.close)rows[stock.id]={...f,pe:numeric(v.pe),pb:numeric(v.pb)};
  }
  if (Object.keys(rows).length < market.stocks.length * 0.85) throw Error('财报与估值匹配不足');
  return {date:market.date,updated:market.updated,period,rows};
}
// The durable sources are the close and replay archives. Avoid maintaining
// a second full-market file with an independent publication time.
const universes=requestCache(2);
export async function financialRevision(market){
  const {date,updated,unified}=market;
  const files=reportPeriods(date).map(period=>pathTo('data/replay/'+accountKey(period,date)+'.gz'));
  if(!unified)files.push(pathTo('data/replay/values-'+date+'.gz'));
  const source=market.revision||digest(market.stocks);
  return digest([date,updated,source,unified,await revision(files,true)]);
}
class RevisedReports extends Error {}
export async function universe(market) {
  // First use may download missing archives. Only publish a stable read.
  for(let attempt=0;;attempt++){
    const stamp=await financialRevision(market);
    try{
      return await universes(stamp,async()=>{
        const data=await buildUniverse(market);
        if(stamp!==await financialRevision(market))throw new RevisedReports('财报或估值正在更新，请重试');
        return data;
      });
    }catch(error){
      if(attempt||!(error instanceof RevisedReports))throw error;
    }
  }
}
export async function announcements(id){
  const response = await json('https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=10&page_index=1&ann_type=A&client_source=web&stock_list='+id.slice(2));
  const items=response.data.list;
  if(items.some(item=>item.codes!=null&&(!Array.isArray(item.codes)||!item.codes.some(c=>c.stock_code===id.slice(2)))))throw Error('公告证券代码不匹配');
  return items.filter(item => /^AN\d+$/.test(item.art_code)).map(item => ({
    date:item.notice_date.slice(0,10), title:item.title, source:'东方财富',
    url:`https://data.eastmoney.com/notices/detail/${id.slice(2)}/${item.art_code}.html`
  }));
}
async function quarterly(id,day) {
  const query = new URLSearchParams({reportName:'RPT_LICO_FN_CPD',columns:fields,sortColumns:'REPORTDATE',sortTypes:'-1',
    pageSize:'8',pageNumber:'1',filter:`(SECURITY_CODE="${id.slice(2)}")`});
  const response = await json('https://datacenter-web.eastmoney.com/api/data/v1/get?'+query);
  return response.result.data.map(financial).filter(row => row.disclosed && row.disclosed <= day);
}
export function technical(bars) {
  const stats = currentSignal(bars);
  if (!stats) return null;
  const {ma5,ma20,volRatio} = stats;
  const close = bars.at(-1)[2];
  const change = count => bars.length > count ? 100*(close/bars.at(-count-1)[2]-1) : null;
  return {ma5,ma20,volRatio,change5:change(5),change20:change(20),change60:change(60)};
}
async function daily(stock,date){
  const {candles,alignBars}=await import('./strategy.mjs');
  const bars=await candles(stock.id,date);
  if(bars.at(-1)?.[0]!==date)throw Error('缺少当日行情');
  return adjusted(alignBars(bars,stock,date).slice(-280));
}
export async function barsFor(stock, market) {
  if(stock.traded===false)throw Error('当日无成交');
  const bars = market.history[stock.id] ? adjusted(market.history[stock.id]) : await daily(stock,market.date);
  if (bars.at(-1)?.[0] !== market.date || Math.abs(bars.at(-1)[2]-stock.close) > .006) throw Error('日线收盘价不一致');
  return bars;
}
export async function research(market,id,loadBars=barsFor) {
  const stock = market.stocks.find(s => s.id === id);
  if (!stock) throw Error('行情列表中没有该股票');
  const [financials,notices,trend] = await Promise.all([
    quarterly(id,market.date).catch(() => []), announcements(id).catch(() => null),
    loadBars(stock,market).then(technical).catch(() => null)
  ]);
  const fallback=market.unified&&financials.length ? null : (await universe(market).catch(()=>null))?.rows[id];
  const valuation = market.unified||fallback ? {pe:market.unified?stock.pe:fallback.pe,
    pb:market.unified?stock.pb:fallback.pb,source:'东方财富'} : null;
  if (!financials.length && fallback) financials.push(fallback);
  const latest = financials[0];
  const insights = [];
  if (latest && Number.isFinite(latest.growth) && Number.isFinite(latest.revenueGrowth)) {
    const gap = latest.growth - latest.revenueGrowth;
    insights.push(`归母净利润同比增速${gap >= 0 ? '高于' : '低于'}营收增速 ${Math.abs(gap).toFixed(2)} 个百分点。`);
    if (latest.profit > 0 && latest.cashPerShare != null && latest.cashPerShare <= 0) insights.push('本期盈利，但经营现金流未转正，需核对回款。');
  }
  if (trend) insights.push(`收盘价较 20 日均线${stock.close >= trend.ma20 ? '高' : '低'} ${Math.abs(100*(stock.close/trend.ma20-1)).toFixed(2)}%，当日成交量为此前 5 日均量的 ${trend.volRatio.toFixed(2)} 倍。`);
  return {date:market.date, stock, valuation, financials, trend, insights, notices};
}

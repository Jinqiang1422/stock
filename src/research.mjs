import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { daily, json, pathTo } from './market.mjs';
import { adjusted, analyse } from './model.mjs';

export async function saveJson(file, data) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(data));
    await rename(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
}
export const readJson = file => readFile(file, 'utf8').then(JSON.parse);
const cacheFile = pathTo('data/research.json');
const cli = pathTo('node_modules/@hithink-tech/hithink-finance-cli/dist/cli/main.js');
const codeOf = id => `${id.slice(2)}.${id.slice(0,2).toUpperCase()}`;
function hithink(...args) {
  return new Promise(resolve => {
    execFile(process.execPath, [cli, ...args, '--format', 'json'],
      { windowsHide: true, timeout: 12000, maxBuffer: 2_000_000 }, (error, stdout) => {
        try {
          const response = JSON.parse(stdout);
          resolve(response.ok ? response.data : null);
        } catch { resolve(null); }
      });
  });
}
let authCheck, authUntil = 0;
export function connected() {
  if (Date.now() > authUntil) {
    authCheck = hithink('auth', 'status').then(status => status?.connected === true);
    authUntil = Date.now() + 30000;
  }
  return authCheck;
}

// Compare one common reporting period. Only switch once most companies have filed.
export function periods(date) {
  const year = Number(date.slice(0,4));
  return [year, year-1, year-2].flatMap(y => ['12-31','09-30','06-30','03-31'].map(md => `${y}-${md}`))
    .filter(end => end < date);
}
export async function table(reportName, columns, filter) {
  async function page(number) {
    const params = new URLSearchParams({reportName, columns, filter, sortColumns:'SECURITY_CODE', sortTypes:'1', pageSize:'6000', pageNumber:String(number)});
    const { result, success } = await json('https://datacenter-web.eastmoney.com/api/data/v1/get?' + params);
    if (success===false) throw Error('公开财务数据暂不可用');
    if (number === 1 && reportName === 'RPT_LICO_FN_CPD' && !result?.data?.length) return {pages:0,count:0,data:[]};
    if (!result?.data?.length || !(result.pages >= 1 && result.pages <= 40)) throw Error('数据尚未发布或暂不可用');
    return result;
  }
  const first = await page(1);
  const rows = [...first.data];
  for (let i = 2; i <= first.pages; i += 2) {
    const pages = await Promise.all([page(i), ...(i < first.pages ? [page(i+1)] : [])]);
    for (const part of pages) rows.push(...part.data);
  }
  if (rows.length !== Number(first.count) || new Set(rows.map(row => row.SECURITY_CODE)).size !== rows.length) throw Error('分页数据不完整');
  return rows;
}
const numeric = n => typeof n === 'number' && Number.isFinite(n) ? n : null;
export function financial(row) {
  return {
    period:row.REPORTDATE.slice(0,10), disclosed:row.NOTICE_DATE?.slice(0,10),
    revenue:numeric(row.TOTAL_OPERATE_INCOME), profit:numeric(row.PARENT_NETPROFIT),
    revenueGrowth:numeric(row.YSTZ), growth:numeric(row.SJLTZ), gross:numeric(row.XSMLL),
    cashPerShare:numeric(row.MGJYXJJE), roe:numeric(row.WEIGHTAVG_ROE)
  };
}
export const fields = 'SECURITY_CODE,REPORTDATE,NOTICE_DATE,TOTAL_OPERATE_INCOME,PARENT_NETPROFIT,YSTZ,SJLTZ,XSMLL,MGJYXJJE,WEIGHTAVG_ROE';
async function reports(market) {
  const {cached,accounts}=await import('./history.mjs');
  for (const period of periods(market.date).slice(0,4)) {
    const key=Date.parse(market.date)-Date.parse(period)>140*86400000?'accounts-'+period:'accounts-'+period+'-'+market.date;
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
  const legacy=market.unified?null:new Map((await (await import('./history.mjs')).valuations(market.date))
    .map(v=>[v.SECURITY_CODE,{pe:v.PE_TTM,pb:v.PB_MRQ,close:v.CLOSE_PRICE}]));
  for(const stock of market.stocks){
    const code=stock.id.slice(2),f=ready.get(code),v=legacy?legacy.get(code):stock;
    if(f&&v&&v.close===stock.close)rows[stock.id]={...f,pe:numeric(v.pe),pb:numeric(v.pb)};
  }
  if (Object.keys(rows).length < market.stocks.length * 0.85) throw Error('财报与估值匹配不足');
  const result = {date:market.date, updated:market.updated, period, rows};
  await saveJson(cacheFile, result);
  return result;
}
let pending;
export async function universe(market) {
  const cached = await readJson(cacheFile).catch(() => null);
  if (cached?.date === market.date && cached.updated===market.updated && cached.rows) return cached;
  if (pending) {
    const result = await pending;
    if (result.date === market.date && result.updated===market.updated) return result;
  }
  pending = buildUniverse(market).finally(() => { pending = null; });
  return pending;
}
export const defaults = { growth:30, pe:20, amount:2, revenue:0, cash:true };
export function screen(market, data, criteria = {}) {
  if (data.date !== market.date) throw Error('行情与估值日期不一致');
  const rules = {...defaults, ...criteria};
  if (![rules.growth,rules.pe,rules.amount,rules.revenue].every(Number.isFinite) || rules.amount < 0 || rules.pe <= 0 || typeof rules.cash !== 'boolean') throw Error('筛选参数无效');
  const matches = [];
  for (const stock of market.stocks) {
    const f = data.rows[stock.id];
    if (!f || /ST|退|^[NC]/i.test(stock.name) || !(stock.close > 0 && stock.amount > 0 && stock.amount >= rules.amount*10000)) continue;
    if (!(f.profit > 0 && f.pe > 0 && f.pe < rules.pe && Number.isFinite(f.growth) && f.growth > rules.growth)) continue;
    if (!Number.isFinite(f.revenueGrowth) || f.revenueGrowth < rules.revenue || (rules.cash && !(f.cashPerShare > 0))) continue;
    matches.push({...stock,...f});
  }
  matches.sort((a,b) => b.amount - a.amount || a.id.localeCompare(b.id));
  return {date:data.date,period:data.period,total:market.stocks.length,covered:Object.keys(data.rows).length,rules,matches};
}

async function supplementalNotices(id) {
  if (await connected()) {
    const result = await hithink('news','notice-list','--thscode',codeOf(id),'--limit','10');
    if (result?.items?.length) return result.items.map(item => ({
      date:item.date, title:item.title, source:'同花顺',
      url:/^https?:\/\/news\.10jqka\.com\.cn\//i.test(item.pc_url) ? item.pc_url.replace(/^http:/,'https:') : null
    }));
  }
  return null;
}
export async function announcements(id){
  try{return await publicNotices(id)}catch(error){
    const items=await supplementalNotices(id);
    if(!items)throw error;
    return items;
  }
}
async function publicNotices(id){
  const response = await json('https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=10&page_index=1&ann_type=A&client_source=web&stock_list='+id.slice(2));
  return response.data.list.filter(item => /^AN\d+$/.test(item.art_code)).map(item => ({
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
  const stats = analyse(bars);
  if (!stats) return null;
  const {ma5,ma20,volRatio,trades} = stats;
  const close = bars.at(-1)[2];
  const change = count => bars.length > count ? 100*(close/bars.at(-count-1)[2]-1) : null;
  // Skip overlapping trades and compound realized returns after the model's round-trip costs.
  let equity = 1, peak = 1, drawdown = 0, lastExit = '', wins = 0, count = 0;
  for (const trade of [...trades].reverse()) {
    if (trade.date <= lastExit) continue;
    equity *= 1+trade.next/100;
    peak = Math.max(peak,equity);
    drawdown = Math.min(drawdown,100*(equity/peak-1));
    lastExit = trade.exit;
    count++;
    if (trade.next > 0) wins++;
  }
  return {ma5,ma20,volRatio,change5:change(5),change20:change(20),change60:change(60),
    simulation:{count,wins,hits:stats.hits,stops:stats.stops,net:100*(equity-1),drawdown,start:bars[Math.max(20,bars.length-242)][0],end:bars.at(-1)[0]}};
}
export async function barsFor(stock, market) {
  if(stock.traded===false)throw Error('当日无成交');
  const bars = market.history[stock.id] ? adjusted(market.history[stock.id]) : await daily(stock.id,market.date,stock);
  if (bars.at(-1)?.[0] !== market.date || Math.abs(bars.at(-1)[2]-stock.close) > .006) throw Error('日线收盘价不一致');
  return bars;
}
export async function research(market,id,loadBars=barsFor) {
  const stock = market.stocks.find(s => s.id === id);
  if (!stock) throw Error('行情列表中没有该股票');
  const [financials,notices,trend,values,authorized] = await Promise.all([
    quarterly(id,market.date).catch(() => []), announcements(id).catch(() => null),
    loadBars(stock,market).then(technical).catch(() => null), universe(market).catch(() => null),connected()
  ]);
  const fallback = values?.rows[id];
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
  return {date:market.date, stock, authorized, valuation, financials, trend, insights, notices};
}

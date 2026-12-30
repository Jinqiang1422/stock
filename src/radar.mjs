import { clock } from './market.mjs';
import { inSession, quotes } from './monitor.mjs';
import { announcements, barsFor } from './research.mjs';

export function signalFor(quote, baseline, threshold, stamp) {
  if (!quote || !inSession(stamp) || !inSession(quote.time) || quote.time.slice(0,10) !== stamp.slice(0,10)) return null;
  const age = Date.parse(stamp.slice(0,19)+'Z') - Date.parse(quote.time+'Z');
  if (!Number.isFinite(age) || age < -5000 || age > 90000 || !(quote.previous > 0 && quote.price > 0)) return null;
  const {price,previous,time} = quote;
  const change = 100*(price/previous-1);
  const flags = [];
  if (Math.abs(change) + 1e-8 >= threshold) flags.push(change > 0 ? '涨幅达标' : '跌幅达标');
  // Skip the MA test on ex-right dates or when the saved close is stale.
  const valid = baseline && baseline.date < time.slice(0,10) && Math.abs(baseline.close-previous) < .005;
  const ma20 = valid ? (baseline.sum19 + price)/20 : null;
  if (valid && previous >= baseline.ma20 && price < ma20) flags.push('跌破20日均线');
  if (valid && previous <= baseline.ma20 && price > ma20) flags.push('站上20日均线');
  return {price,time,change,ma20,flags};
}
export async function createRadar({storage,market,now=clock,fetchQuotes=quotes,fetchNews=announcements,loadBars=barsFor}) {
  let state = await storage.load() ?? {ids:[],threshold:5,events:[],seen:{}};
  let snapshots = {}, lastCheck = '', lastNews = '', nextNews = 0, busy = false, queue = Promise.resolve();
  let background;
  let priceWarning = '', newsWarning = '', storageWarning = '', checkingNews = false;
  const baselines = new Map();
  const serial = fn => {
    const job = queue.then(fn);
    queue = job.catch(() => {});
    return job;
  };
  async function save(next) {
    await storage.save(next);
    state = next;
    storageWarning = '';
  }
  function status() {
    const active = inSession(now());
    const stamp = now();
    const rows = state.ids.map(id => {
      const current = snapshots[id];
      const fresh = current && Date.parse(stamp.slice(0,19)+'Z')-Date.parse(current.time+'Z') <= 90000;
      return {id,quote:active && fresh ? current : null};
    });
    return {rows,threshold:state.threshold,events:state.events,active,lastCheck,lastNews,
      warning:[priceWarning,newsWarning,storageWarning].filter(Boolean).join(' ')};
  }
  function record(events,id,key,text,time) {
    if (!events.some(item => item.id === id && item.key === key)) events.unshift({id,key,text,time});
  }
  const version=data=>data.decisionId??data.updated??data.date;
  let base;
  async function poll() {
    const revision=version(market());
    if(base!==revision){baselines.clear();nextNews=0;base=revision}
    const start = now(), day = start.slice(0,10), ids = [...state.ids];
    if (!ids.length) return;
    const events = [...state.events];
    let changed = false;
    if (inSession(start)) {
      const result = await fetchQuotes(ids).catch(() => new Map());
      if(version(market())!==revision)return;
      const stamp = now();
      lastCheck = stamp.slice(0,19);
      snapshots = {};
      for (const id of ids) {
        const signal = signalFor(result.get(id),baselines.get(id),state.threshold,stamp);
        if (!signal) continue;
        snapshots[id] = signal;
        for (const flag of signal.flags) {
          record(events,id,`${day}:${flag}`,`${flag} · ${signal.price.toFixed(2)} 元（${signal.change.toFixed(2)}%）`,signal.time);
        }
      }
      changed = events.length !== state.events.length;
      priceWarning = Object.keys(snapshots).length === ids.length ? '' : '部分报价缺失或延迟，已跳过。';
    } else { priceWarning = ''; snapshots = {}; }
    if (changed) await save({...state,events:events.slice(0,100)});
    if (checkingNews || Date.parse(start) < nextNews) return;
    checkingNews = true;
    nextNews = Date.parse(start)+15*60000;
    background = syncNews(ids,market()).catch(() => {
      newsWarning = '公告同步失败，将自动重试。';
      nextNews = 0;
    }).finally(() => { checkingNews = false; });
  }
  async function syncNews(ids,data) {
    const results = new Map();
    const failed = [];
    for (let index = 0; index < ids.length; index += 3) {
      await Promise.all(ids.slice(index,index+3).map(async id => {
        const stock = data.stocks.find(s => s.id === id);
        if (!stock) { failed.push(id); return; }
        const [news,bars] = await Promise.all([
          fetchNews(id).catch(() => null),
          baselines.get(id)?.date === data.date ? null : loadBars(stock,data).catch(() => null)
        ]);
        if(version(market())!==version(data))return;
        if (bars?.length >= 20) {
          const sum19 = bars.slice(-19).reduce((total,b) => total+b[2],0);
          baselines.set(id,{date:data.date,close:stock.close,sum19,ma20:(sum19+bars.at(-20)[2])/20});
        }
        if (!news?.length) { failed.push(id); return; }
        results.set(id,news);
      }));
    }
    await serial(async () => {
      if(version(market())!==version(data)){nextNews=0;return}
      const events = [...state.events], seen = {...state.seen};
      let changed = false;
      for (const [id,news] of results) {
        if (!state.ids.includes(id)) continue;
        const keys = news.map(n => n.date+':'+n.title.replace(/^.*?[：:]/,''));
        if (seen[id]?.length) {
          for (let i = keys.length-1; i >= 0; i--) {
            if (!seen[id].includes(keys[i]) && news[i].date >= seen[id][0].slice(0,10)) {
              record(events,id,keys[i],`公告 · ${news[i].title}`,now().slice(0,19));
            }
          }
        }
        if (JSON.stringify(seen[id]) !== JSON.stringify(keys)) { seen[id] = keys; changed = true; }
      }
      lastNews = now().slice(0,19);
      newsWarning = failed.length ? `${failed.length} 只公告暂不可用。` : '';
      if (changed) await save({...state,seen,events:events.slice(0,100)});
    });
  }
  function tick() {
    if (busy) return;
    busy = true;
    return serial(poll).catch(() => {storageWarning = '监控更新失败，请检查本机存储。';}).finally(() => {busy = false;}).then(() => background);
  }
  async function request(input) {
    if (input.op === 'status') return status();
    await serial(async () => {
      const ids = new Set(state.ids);
      let threshold = state.threshold;
      if (input.op === 'add') {
        if (!market().stocks.some(s => s.id === input.id)) throw Error('股票代码无效');
        ids.add(input.id);
        if (ids.size > 30) throw Error('最多监控 30 只');
      } else if (input.op === 'remove') ids.delete(input.id);
      else if (input.op === 'threshold' && Number.isFinite(input.value) && input.value >= 0.1 && input.value <= 30) threshold = input.value;
      else throw Error('请核对提醒设置');
      const seen = Object.fromEntries(Object.entries(state.seen).filter(([id]) => ids.has(id)));
      await save({...state,ids:[...ids],threshold,seen});
      nextNews = 0;
    });
    void tick();
    return status();
  }
  return {request,tick,watchIds:()=>[...state.ids]};
}

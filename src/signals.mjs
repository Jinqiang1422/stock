import {following,tradingDay} from './calendar.mjs';

// Only immutable feed batches can share calculations between monitoring and checkpoints.
const batches=new WeakMap();
export async function fiveMinuteBars(id){
  const url='https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol='+encodeURIComponent(id)+'&scale=5&ma=no&datalen=320';
  const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(6000)});
  if(!response.ok)throw Error('分钟行情暂不可用');
  const rows=await response.json();
  if(!Array.isArray(rows))throw Error('分钟行情格式异常');
  rows.forEach(Object.freeze);
  batches.set(Object.freeze(rows),new Map());
  return rows;
}

// Sina labels an in-progress candle with its future close. Never include it.
export function closedSlot(stamp){
  const time=stamp.slice(11,16);
  if(!tradingDay(stamp.slice(0,10))||!(time>='09:35'&&time<='11:30'||time>='13:05'&&time<='15:00'))return '';
  return stamp.slice(0,15)+(Number(time[4])>=5?'5':'0')+':00';
}

export function macd(closes){
  let fast=closes[0],slow=fast,dif=0,dea=0,previous=0;
  for(const price of closes){
    previous=dif-dea;
    fast+=(price-fast)*2/13;
    slow+=(price-slow)*2/27;
    dif=fast-slow;
    dea+=(dif-dea)*2/10;
  }
  return {dif,dea,spread:dif-dea,previous};
}

const mean=values=>values.reduce((s,x)=>s+x,0)/values.length;
function adjacent(a,b){
  if(a.endsWith('T15:00:00'))return b.endsWith('T09:35:00')&&following(a.slice(0,10)).toISOString().slice(0,10)===b.slice(0,10);
  if(a.endsWith('T11:30:00'))return b===a.slice(0,10)+'T13:05:00';
  return Date.parse(b+'Z')-Date.parse(a+'Z')===300000;
}
export function indicators(rows,slot,lookback=5){
  if(![2,5].includes(lookback))return null;
  if(!slot||!Array.isArray(rows))return null;
  const batch=batches.get(rows);
  if(batch?.has(slot))return batch.get(slot)?.[lookback]??null;
  const result=calculate(rows,slot);
  batch?.set(slot,result);
  return result?.[lookback]??null;
}
function calculate(rows,slot){
  const bars=rows.map(r=>({time:String(r.day).replace(' ','T'),open:+r.open,close:+r.close,high:+r.high,low:+r.low,volume:+r.volume}))
    .filter(b=>b.time<=slot);
  const last=bars.at(-1);
  if(bars.length<100||last.time!==slot||last.volume<=0)return null;
  if(bars.some((b,i)=>b.time!==closedSlot(b.time)||(i&&b.time<=bars[i-1].time)||
    ![b.low,b.high,b.open,b.close,b.volume].every(Number.isFinite)||b.low<=0||b.low>Math.min(b.open,b.close)||
    b.high<Math.max(b.open,b.close)||b.volume<0))return null;
  const window=bars.slice(-100);
  if(window.some((b,i)=>i&&!adjacent(window[i-1].time,b.time)))return null;
  const days=[...new Set(bars.map(b=>b.time.slice(0,10)))].slice(-6);
  if(days.length<6||days.some((d,i)=>i&&following(days[i-1]).toISOString().slice(0,10)!==d))return null;
  const prior=bars.filter(b=>b.time.slice(0,10)<days[5]).at(-1);
  if(prior.time!==days[4]+'T15:00:00')return null;
  const volumes=days.slice(0,5).map(d=>bars.find(b=>b.time===d+slot.slice(10))?.volume);
  if(volumes.some(v=>!(v>0)))return null;
  const closes=window.map(b=>b.close);
  const common={slot,reference:prior.close,close:last.close,volume:last.volume,ratio:last.volume/mean(volumes),
    ma20:mean(closes.slice(-20)),change:100*(last.close/closes.at(-2)-1),...macd(closes)};
  function range(lookback){
    const recent=window.slice(-lookback-1,-1);
    return Object.freeze({...common,lookback,high:Math.max(...recent.map(b=>b.high)),low:Math.min(...recent.map(b=>b.low))});
  }
  return {2:range(2),5:range(5)};
}

export const labels={sell:'卖出',hold:'持有',add:'技术观察'};
export function signalForPosition(m,q,allowAdd){
  if(!m||!q||q.time<m.slot||!(q.previous>0)||Math.abs(m.reference-q.previous)>.005)return null;
  const {change,ratio,ma20,spread,previous,high,low,close}=m;
  const strong=spread>0&&spread>previous,weak=spread<0&&spread<previous;
  const above=Math.min(q.price,close)>ma20,below=Math.max(q.price,close)<ma20;
  const breakout=ratio>=1.5&&strong&&above&&change>0&&Math.min(q.price,close)>high;
  const breakdown=ratio>=1.5&&weak&&below&&change<0&&Math.max(q.price,close)<low;
  let kind='',reason='量价与趋势尚未同时确认';
  if(q.side)reason='已触发止盈或止损，优先按原规则提醒';
  else if(breakdown){
    kind='sell';reason='放量跌破前 '+(m.lookback||5)+' 根低点 '+low.toFixed(2)+'，低于均线，MACD 空头动能增强';
  }else if(breakout&&allowAdd){
    kind='add';reason='放量突破前 '+(m.lookback||5)+' 根高点 '+high.toFixed(2)+'，站上均线，MACD 多头动能增强';
  }else if(breakout){
    kind='hold';reason='放量突破且 MACD 走强，但大盘暂停开仓或数据待核验，暂不加仓';
  }else if(above&&spread>0&&change<0&&ratio<0.8){
    kind='hold';reason='回调缩量，价格仍在均线上方，MACD 快线仍高于信号线';
  }else if(above&&strong&&change>0&&ratio>=1&&close<=high){
    kind='hold';reason='量价齐升且 MACD 走强，尚未突破前 '+(m.lookback||5)+' 根高点';
  }
  const cross=spread>0&&previous<=0?'金叉':spread<0&&previous>=0?'死叉':'';
  const detail=[m.slot.slice(11,16)+' 收 '+close.toFixed(2)+'（'+(change>0?'+':'')+change.toFixed(2)+'%）',
    '成交 '+(m.volume/100).toFixed(0)+' 手，近 5 日同期均量的 '+ratio.toFixed(2)+' 倍',
    'MA20 '+ma20.toFixed(2)+' · MACD '+cross+' DIF '+m.dif.toFixed(4)+' / DEA '+m.dea.toFixed(4)].join(' · ');
  return {kind,label:labels[kind]||'观察',reason,detail,slot:m.slot};
}

export function signalText(events){
  return ['知势｜持仓技术信号 · 5 分钟线',...events.map(e=>{
    const caution=e.kind==='sell'?(e.boughtToday?'今日新买入部分受 T+1 限制，当日不可卖出。':'请核实可卖数量。'):
      e.kind==='add'?'请先对照持仓市值和组合上限核算剩余额度。':'';
    return ['\n【'+e.label+'】'+e.name+'（'+e.id.slice(2)+'） · 现价 '+e.price.toFixed(2)+' 元 · '+e.time.replace('T',' '),
      e.reason,e.detail,caution].filter(Boolean).join('\n');
  }),'\n仅按技术规则提示，行情可能延迟，未自动下单。'].join('\n');
}

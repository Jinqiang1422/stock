import {currentSignal} from './model.mjs';
export const avg=a=>a.length&&a.every(Number.isFinite)?a.reduce((s,v)=>s+v,0)/a.length:null;
export const change=(x,y)=>Number.isFinite(x)&&y>0?100*(x/y-1):null;
const range=a=>Math.max(...a)-Math.min(...a);
const dev=a=>Math.sqrt(avg(a.map(x=>(x-avg(a))**2)));
const ema=(n,x,p)=>p+(x-p)*2/(n+1);
// Daily, completed bars only. No mixing partial intraday volume with daily bars.
export function indicators(bars){
  if(bars.length<61||bars.slice(-61).some(b=>![b[2],b[3],b[4]].every(n=>Number.isFinite(n)&&n>0)||!(b[5]>=0)||!Number.isFinite(b[5])))return null;
  const c=bars.map(b=>b[2]),p=c.at(-1),ma=n=>avg(c.slice(-n));
  let fast=c[0],slow=c[0],dea=0,k=50,d=50;
  for(let i=1;i<c.length;i++){
    fast=ema(12,c[i],fast);slow=ema(26,c[i],slow);dea=ema(9,fast-slow,dea);
    if(i<8)continue;
    const w=bars.slice(i-8,i+1),h=Math.max(...w.map(b=>b[3])),l=Math.min(...w.map(b=>b[4]));
    k=(2*k+(h===l?50:100*(c[i]-l)/(h-l)))/3;d=(2*d+k)/3;
  }
  const moves=c.slice(-14).map((x,i)=>x-c.at(i-15)),sum=moves.reduce((v,x)=>v+Math.abs(x),0);
  const tp=bars.slice(-20).map(b=>(b[2]+b[3]+b[4])/3),mad=avg(tp.map(x=>Math.abs(x-avg(tp))));
  const ratio=currentSignal(bars)?.volRatio;
  return {price:p,ma5:ma(5),ma10:ma(10),ma20:ma(20),ma60:ma(60),volume:Number.isFinite(ratio)?ratio:null,
    ch5:change(p,c.at(-6)),ch20:change(p,c.at(-21)),ch60:change(p,c.at(-61)),macd:fast-slow-dea,kdj:k-d,
    rsi:sum?100*moves.reduce((v,x)=>v+Math.max(x,0),0)/sum:null,cci:mad?(tp.at(-1)-avg(tp))/(.015*mad):null};
}
export function eventKind(title){
  for(const [kind,re] of [['风险线索',/诉讼|减持|处罚|问询|立案|亏损|终止|违约|质押|警示/],['订单与合作',/合同|订单|中标|合作/],['产品与产能',/扩建|扩产|投产|量产|生产线|产品|专利/],['业绩',/业绩|年度报告|季度报告|半年度报告|快报/],['资本运作',/回购|增持|并购|重组|收购|分红|权益分派/]])if(re.test(title))return kind;
  return '其他';
}
export function sectorStats(stocks){
  const groups=new Map(),all=stocks.filter(s=>s.traded!==false&&Number.isFinite(s.pct)),base=avg(all.map(s=>s.pct));
  for(const s of all){if(!s.sector)continue;if(!groups.has(s.sector))groups.set(s.sector,[]);groups.get(s.sector).push(s)}
  const out=new Map();
  for(const [key,list] of groups){
    list.sort((a,b)=>b.pct-a.pct);
    const pct=avg(list.map(s=>s.pct));
    out.set(key,{key,pct,lead:pct-base,breadth:100*list.filter(s=>s.pct>0).length/list.length,n:list.length,leaders:list.slice(0,3).map(s=>s.id)});
  }
  return out;
}
export function phase(trend=[]){
  const score=trend.at(-1)?.score,last=trend.at(-2)?.score;
  if(![score,last].every(Number.isFinite))return '待核验';
  return score<30?'冰点':score-last<=-12?'退潮':score>=80?'高潮':score<last?'分化':score<48?'修复':score<62?'启动':'发酵';
}
// These are explainable screens, NOT independent votes or predictions.
export function lenses(bars,{f={},s={},group,mood,events,expectation}={}){
  const t=indicators(bars),prev=indicators(bars.slice(0,-1)),rows=[];
  const add=(name,test,rule)=>rows.push({name,hit:test==null?null:!!test,rule});
  add('成长质量',[f.growth,f.revenueGrowth,f.roe,f.cashPerShare].every(Number.isFinite)?f.growth>0&&f.revenueGrowth>0&&f.roe>0&&f.cashPerShare>0:null,'收入、归母净利同比及 ROE、每股经营现金流均为正');
  add('预期重估',expectation??null,'需记录盈利预期差依据，不以低估值替代');
  add('事件驱动',events?.some(e=>!['其他','风险线索'].includes(e.kind)),'近 30 天公告标题出现经营或资本事件，仅供查证');
  add('热点行业',group&&group.n>=5?group.lead>=1.5&&group.breadth>=70:null,'行业超额 ≥ 1.5 点且上涨占比 ≥ 70%');
  add('行业领涨',group&&group.n>=5?group.leaders.includes(s.id)&&s.pct>0:null,'行业当日涨幅前三且上涨，不代表基本面龙头');
  add('情绪周期',!mood||mood==='待核验'?null:['修复','启动','发酵'].includes(mood),'市场情绪处于修复、启动或发酵');
  const c=bars.map(b=>b[2]),p=c.at(-1),high=n=>Math.max(...bars.slice(-n-1,-1).map(b=>b[3]));
  const test=(label,rule,fn)=>add(label,t&&prev?fn():null,rule);
  test('动量质量','5、20、60 日收益均为正且 ATR 占比 ≤ 4%',()=>Math.min(t.ch5,t.ch20,t.ch60)>0&&currentSignal(bars).atrPct<=4);
  test('多头排列','收盘 > MA5 > MA20 > MA60',()=>p>t.ma5&&t.ma5>t.ma20&&t.ma20>t.ma60);
  test('均线金叉','MA5 当日上穿 MA20',()=>t.ma5>t.ma20&&prev.ma5<=prev.ma20);
  test('缩量回踩','MA20 上行，收盘距其 0～2%，量比 < 0.8',()=>t.volume==null?null:t.ma20>prev.ma20&&p>=t.ma20&&p<=1.02*t.ma20&&t.volume<.8);
  test('放量突破','突破此前 20 日高点，量比 ≥ 1.5',()=>t.volume==null?null:p>high(20)&&t.volume>=1.5);
  test('底部放量','距 60 日最低收盘 ≤ 10%，放量收涨',()=>t.volume==null?null:p<=Math.min(...c.slice(-60))*1.1&&t.volume>=1.5&&p>prev.price);
  test('海龟突破','收盘超过此前 20 日最高价',()=>p>high(20));
  test('VCP 收缩代理','三段 10 日收盘振幅递减且站上 MA20',()=>range(c.slice(-30,-20))>range(c.slice(-20,-10))&&range(c.slice(-20,-10))>range(c.slice(-10))&&p>t.ma20);
  test('布林收窄','20 日相对标准差低于前一窗口的 70%',()=>dev(c.slice(-20))/t.ma20<.7*dev(c.slice(-40,-20))/avg(c.slice(-40,-20)));
  test('箱体震荡','20 日收盘极差低于均价的 8%，5 日变化小于 3%',()=>range(c.slice(-20))<.08*t.ma20&&Math.abs(t.ch5)<3);
  test('RSI 修复','14 日简单 RSI 自 30 以下回升',()=>prev.rsi==null||t.rsi==null?null:prev.rsi<30&&t.rsi>=30);
  test('一阳三阴','最近四根日线一阳后三阴',()=>bars.slice(-4).every((b,i)=>i?b[2]<b[1]:b[2]>b[1]));
  test('缠论 · 分型代理','末三根中间一根高低点均低于两侧，未做包含处理',()=>[3,4].every(i=>bars.at(-2)[i]<Math.min(bars.at(-3)[i],bars.at(-1)[i])));
  test('波浪 · 高低点代理','最近两段 10 日收盘高低点均抬高，不做数浪',()=>[Math.min,Math.max].every(fn=>fn(...c.slice(-10))>fn(...c.slice(-20,-10))));
  return {rows,t};
}
export function explain(m){
  return (m.plan?.pool??[]).filter(s=>!m.strategy.trialSectors||m.strategy.trialSectors.some(g=>g.sector===s.sector)).map(s=>{
    const a=m.analysis[s.id],b=m.history[s.id],t=b?.length>=120?currentSignal(b):null;
    const n=a?.trades.length;
    const reason=m.picks.includes(s.id)?'正式入选':!m.strategy.cap?'暂停开仓':!t?'日线待核验':!a?'量价、流动性或波动率未通过':n<5?'历史样本不足':a.net<=0?'模拟均值非正':a.stops*2>n?'止损超过半数':a.score<65?'评分不足':m.plan.notices?.[s.id]!=='clear'?'公告风险或待核验':'行业限额或排序';
    return {id:s.id,sector:s.sector,reason,n,net:a?.net,score:a?.score,stops:a?.stops,atr:a?.atrPct};
  });
}
export function correlation(a,b){
  const pairs=Object.keys(a).filter(k=>Number.isFinite(a[k])&&Number.isFinite(b[k])).slice(-20);
  if(pairs.length<15)return null;
  const x=avg(pairs.map(k=>a[k])),y=avg(pairs.map(k=>b[k]));let xx=0,yy=0,xy=0;
  for(const k of pairs){const u=a[k]-x,v=b[k]-y;xx+=u*u;yy+=v*v;xy+=u*v}
  return xx*yy>0?xy/Math.sqrt(xx*yy):null;
}

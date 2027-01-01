// Observations only. Each daily cross-section is built before any next-day joins.
const finite=Number.isFinite;
const sum=xs=>xs.reduce((a,b)=>a+b,0);
const mean=xs=>xs.length?sum(xs)/xs.length:null;
const share=(n,total)=>total?100*n/total:null;
const count=(xs,p)=>xs.filter(p).length;
const round=x=>finite(x)?Math.round(x*100)/100:null;
const scale=(x,low,high)=>finite(x)?Math.max(0,Math.min(100,100*(x-low)/(high-low))):null;
export const compound=xs=>100*(xs.reduce((v,r)=>v*(1+r/100),1)-1);
const desc=key=>(a,b)=>(b[key]??-Infinity)-(a[key]??-Infinity);
function weighted(values,weights,minWeight){
  let total=0,used=0;
  values.forEach((v,i)=>{if(finite(v)){total+=v*weights[i];used+=weights[i]}});
  return {score:used>=minWeight?Math.round(total/used):null,used};
}
export function limits(id,name,close,pct,high){
  // Approximation from the implied reference price; don't classify special listings.
  if(/ST|退|^[NC]/i.test(name)||!(close>0)||!finite(pct))return {};
  const rate=id.startsWith('bj')?30:/^(sh68|sz30)/.test(id)?20:10;
  const ref=Math.round(close*100/(1+pct/100));
  const cap=Math.round(ref*(100+rate)/100),floor=Math.round(ref*(100-rate)/100);
  const cents=Math.round(close*100);
  if(!ref||cents>cap||cents<floor||floor>=cap)return {};
  return {up:cents===cap,down:cents===floor,touch:high>=close?Math.round(high*100)===cap:null};
}
export function crossSection(date,rows,picks=null){
  const stocks=new Map(),groups=new Map();
  for(const s of rows){
    if(!finite(s.pct)||s.pct<=-100||!finite(s.close)||s.close<=0||stocks.has(s.id))continue;
    if(s.traded===false||[s.volume,s.amount].some(v=>v!=null&&(!finite(v)||v<=0)))continue;
    const stock={...s,...limits(s.id,s.name,s.close,s.pct,s.high)};
    stocks.set(s.id,stock);
    if(!s.sector)continue;
    if(!groups.has(s.sector))groups.set(s.sector,[]);
    groups.get(s.sector).push(stock);
  }
  const all=[...stocks.values()].sort(desc('pct'));
  const amount=count(all,s=>s.amount>0)>=all.length*.95?sum(all.map(s=>s.amount||0)):null;
  const sectors=new Map();
  for(const [name,list] of groups){
    if(list.length<5)continue;
    sectors.set(name,{name,list,pct:mean(list.map(s=>s.pct)),breadth:share(count(list,s=>s.pct>0),list.length),
      share:amount&&list.every(s=>s.amount>0)?share(sum(list.map(s=>s.amount)),amount):null,ups:count(list,s=>s.up)});
  }
  const hot=[...sectors.values()].sort(desc('pct')).slice(0,5).map(g=>g.name);
  return {date,stocks,all,picks,sectors,hot,amount,pct:mean(all.map(s=>s.pct)),
    breadth:share(count(all,s=>s.pct>0),all.length),ups:all.filter(s=>s.up),downs:count(all,s=>s.down),
    top:all.slice(0,100).map(s=>s.id)};
}
export function outcome(ids,today){
  if(!ids||!today)return null;
  const returns=ids.map(id=>today.stocks.get(id)?.pct).filter(finite);
  return {total:ids.length,n:returns.length,avg:mean(returns),win:round(share(count(returns,v=>v>0),returns.length))};
}
function groups(days){
  const prior=days.at(-2),now=days.at(-1);
  if(!prior)return Array(6).fill(null);
  const window=days.slice(-21,-1),volumeDays=window.slice(-6);
  const highs=[],breakouts=[];
  let tested=0,volumes=0;
  if(days.length>=22){
    for(const {id,volume} of prior.all){
      // A new adjusted closing high requires a positive return to every prior close.
      let gain=1,high=true;
      if(!days.at(-22).stocks.has(id)||window.some(d=>!d.stocks.has(id)))continue;
      tested++;
      const base=volumeDays.slice(0,5).map(d=>d.stocks.get(id).volume);
      const hasVolume=volume>0&&base.every(v=>v>0);
      if(hasVolume)volumes++;
      for(let j=19;j>=0;j--){gain*=1+window[j].stocks.get(id).pct/100;if(gain<=1+1e-8){high=false;break}}
      if(!high)continue;
      highs.push(id);
      if(hasVolume&&volume>=1.5*mean(base))breakouts.push(id);
    }
  }
  return [prior.ups.map(s=>s.id),prior.top,tested?highs:null,volumes>=prior.all.length*.9?breakouts:null,
    prior.hot.length?prior.all.filter(s=>prior.hot.includes(s.sector)).map(s=>s.id):null,prior.picks].map(ids=>outcome(ids,now));
}
export const moodWeights=[20,15,15,10,10,10,10,10];
function moodValue(v,i){return i===0?scale(v,-5,5):i===3?scale(v,100,0):i===6?scale(v,-20,20):v}
function mood(days){
  const day=days.at(-1),prev=days.at(-2);
  const caps=prev?.ups.map(s=>s.id).filter(id=>day.stocks.has(id))||[];
  const eligible=day.all.filter(s=>s.up!=null),touch=eligible.filter(s=>s.touch);
  const failed=count(eligible,s=>s.touch!=null)>=eligible.length*.95?share(count(touch,s=>!s.up),touch.length):null;
  const hot=prev?.hot.map(name=>day.sectors.get(name)).filter(Boolean)||[];
  const raw=[outcome(caps,day).avg,outcome(prev?.top,day)?.win,share(day.ups.length,day.ups.length+day.downs),failed,
    share(count(caps,id=>day.stocks.get(id).up),caps.length),day.breadth,
    prev?.amount&&day.amount?100*(day.amount/prev.amount-1):null,share(count(hot,g=>g.pct>day.pct),hot.length)];
  const scores=raw.map(round).map(moodValue);
  return {date:day.date,...weighted(scores,moodWeights,60),raw:raw.map(round),ups:day.ups.length,downs:day.downs};
}

// Percentile among peers. Equal turnovers share a rank.
function liquidity(list){
  const sorted=list.map(s=>s.amount).filter(v=>v>0).sort((a,b)=>a-b);
  const ranks=new Map();
  if(sorted.length<list.length*.9)return ranks;
  for(let i=0;i<sorted.length;){
    let j=i+1;while(sorted[j]===sorted[i])j++;
    ranks.set(sorted[i],50*(i+j)/sorted.length);i=j;
  }
  return ranks;
}
export function breakoutRetest(closes){
  const end=closes.length-1;
  if(end<12||closes.some(v=>!finite(v)||v<=0))return null;
  const last=closes[end],prior=closes[end-1];
  if(last<=prior||last<=mean(closes.slice(-5)))return null;
  for(let i=end-2;i>=Math.max(10,end-5);i--){
    const level=Math.max(...closes.slice(i-10,i));
    if(closes[i]<=level||prior>=closes[i]||prior>mean(closes.slice(-6,-1)))continue;
    if(Math.min(...closes.slice(i+1,end))>=level)return {level:round(level),ago:end-i};
  }
  return null;
}
function rising(days,id){
  const samples=days.slice(-21).map(d=>d.stocks.get(id));
  if(samples.length<21||samples.some(s=>!s||/ST|退|^[NC]/i.test(s.name)))return null;
  const last=samples.at(-1),prices=[last.close];
  for(let i=20;i>0;i--)prices.push(prices.at(-1)/(1+samples[i].pct/100));
  const ma5=mean(prices.slice(0,5)),ma20=mean(prices.slice(0,20));
  const week=round(100*(last.close/prices[5]-1)),month=round(100*(last.close/prices[20]-1));
  if(!(week>0&&month>0&&last.close>ma5&&ma5>ma20))return false;
  return {week,month,ma5:round(ma5),ma20:round(ma20),gap:round(100*(last.close/ma20-1)),limit:last.up??null,retest:breakoutRetest(prices.reverse())};
}
function standings(history,financial,days,hot){
  const g=history.at(-1),ranks=liquidity(g.list),ranked=[],risers=[];
  let checked=0;
  for(const {id,amount} of g.list){
    const f=financial.get(id),series=history.map(day=>day.members.get(id));
    if(series.some(s=>!s))continue;
    const edge=series.map((s,i)=>s.pct-history[i].pct);
    const relative=compound(series.slice(-5).map(s=>s.pct))-compound(history.slice(-5).map(s=>s.pct));
    if(hot&&round(relative)>0){
      const trend=rising(days,id);
      if(trend!==null)checked++;
      const percentile=ranks.get(amount);
      if(trend)risers.push({id,...trend,relative:round(relative),active:percentile==null?null:percentile>=75});
    }
    const lead=edge.findIndex((v,i)=>v>0&&series[i].pct>=2);
    const resilience=[],repair=[];
    history.forEach((day,i)=>{
      if(day.pct<0)resilience.push(edge[i]);
      if(day.pct>0&&history[i-1]?.pct<0)repair.push(edge[i]);
    });
    const growth=f&&[f.profit,f.growth,f.revenueGrowth].every(finite)?
      (Number(f.profit>0)+Number(f.growth>0)+Number(f.revenueGrowth>0))*100/3:null;
    const values=[scale(relative,-6,6),lead<0?0:100-10*lead,ranks.get(amount),scale(mean(resilience),-2,2),
      scale(mean(repair),-2,2),growth,share(count(edge,v=>v>0),edge.length)];
    const {score,used}=weighted(values,stockWeights,60);
    if(score!=null)ranked.push({id,score,used,relative:round(relative),factors:values.map(v=>finite(v)?Math.round(v):null)});
  }
  ranked.sort(desc('score'));
  for(const [i,s] of ranked.entries()){
    const [,early,liquid,,,,consistent]=s.factors;
    s.role=i<3&&s.score>=75&&s.relative>0&&early>=50?'核心领先':
      liquid>=75&&consistent>=60&&s.relative>0?'趋势中军':
      early>0&&early<=40&&s.relative>0?'后发走强':s.relative>0?'相对强势':'相对落后';
  }
  return {leaders:ranked,risers:risers.sort(desc('relative')),checked};
}
export const stockWeights=[20,15,15,15,15,15,5];
function themes(days,financial,events){
  if(days.length<10)return [];
  const recent=days.slice(-10),today=recent.at(-1),themes=[];
  for(const {name,list,share:part,ups,breadth,pct} of today.sectors.values()){
    const history=recent.map(d=>d.sectors.get(name));
    if(history.some(g=>!g))continue;
    const excess=[3,5,10].map(n=>round(compound(history.slice(-n).map(d=>d.pct))-compound(recent.slice(-n).map(d=>d.pct))));
    const wins=count(history.slice(-5),(g,i)=>g.pct>recent[i+5].pct);
    const rebound=history.flatMap((g,i)=>history[i-1]?.pct<0?[g.pct]:[]);
    const recovery=share(count(rebound,r=>r>0),rebound.length);
    const {score}=weighted([...excess.map(r=>scale(r,-5,5)),wins*20,breadth,scale(part,0,4),scale(100*ups/list.length,0,10),recovery],[15,15,10,20,15,10,5,10],60);
    const phase=excess[1]>0&&wins>=4&&pct>today.pct?'持续领先':excess[1]>0&&pct<today.pct?'分化':excess[1]<=0&&pct>today.pct?'修复':excess[1]>0?'偏强':'偏弱';
    const week=round(compound(history.slice(-5).map(g=>g.pct)));
    const hot=phase==='持续领先'&&week>0&&breadth>=50;
    const {leaders,risers,checked}=standings(history.map(g=>({...g,members:new Map(g.list.map(s=>[s.id,s]))})),financial,days,hot);
    const covered=list.map(s=>financial.get(s.id)).filter(Boolean);
    const reports=covered.filter(f=>f.disclosed>=recent[0].date&&f.disclosed<today.date);
    const topics=events.filter(e=>e.date<=today.date&&e.title?.includes(name.replace(/[ⅠⅡⅢ]+$/,''))).map(e=>e.title);
    const lead=history.map(g=>g.list.slice().sort(desc('pct')).slice(0,3));
    const repeats=leaders.length?count(lead,rows=>rows.some(s=>s.id===leaders[0].id)):null;
    themes.push({name,score,phase,week,hot,risers,checked,size:list.length,pct:round(pct),excess,wins,breadth:round(breadth),part:round(part),ups,recovery:round(recovery),repeats,covered:covered.length,reports:reports.length,growing:count(reports,f=>f.growth>0),topics,leaders});
  }
  return themes.sort(desc('score'));
}
export function observe(days,financial=new Map(),events=[]){
  const now=days.at(-1);
  if(!now)return null;
  const trend=days.slice(-5).map((_,i,a)=>mood(days.slice(0,days.length-a.length+i+1)));
  const last=trend.at(-1),prev=trend.at(-2);
  let delta=null,comparable=null;
  if(prev&&prev.score!=null&&last.score!=null){
    const common=d=>weighted(d.raw.map((n,i)=>finite(prev.raw[i])&&finite(last.raw[i])?moodValue(n,i):null),moodWeights,60).score;
    const a=common(prev),b=common(last);
    if(a!=null&&b!=null){delta=b-a;comparable=[a,b]}
  }
  const known=new Map([...financial].filter(([,f])=>f.disclosed&&f.disclosed<now.date));
  const sectors=themes(days,known,events),hot=sectors.filter(g=>g.hot),stocks=hot.flatMap(g=>g.risers);
  const focus={industries:hot.length,checked:sum(hot.map(g=>g.checked)),rising:stocks.length,active:count(stocks,s=>s.active)};
  return {delta,comparable,date:now.date,history:days.length,total:now.all.length,prior:days.at(-2)?.date,trend,
    moodWeights,stockWeights,groups:groups(days),sectors,focus};
}

// Closed-trade windows and portfolio sessions are deliberately distinct.
export function health(test,signals=[]){
  if(!test)return null;
  const trades=(test.trades||[]).filter(t=>t.exit<=test.end&&finite(t.net)).sort((a,b)=>a.exit.localeCompare(b.exit));
  const last=trades.slice(-20).map(t=>t.net),winners=last.filter(v=>v>0),losers=last.filter(v=>v<0);
  const win10=share(count(last.slice(-10),v=>v>0),Math.min(last.length,10));
  const ratio=winners.length&&losers.length?mean(winners)/-mean(losers):null;
  let streak=0;
  for(let i=trades.length-1;i>=0&&trades[i].net<0;i--)streak++;
  const curve=(test.curve||[]).filter(d=>d.date<=test.end).slice(-21);
  let peak=0,dd=null;
  for(const day of curve){peak=Math.max(peak,100+day.net);if(peak>0)dd=Math.min(dd??0,100*((100+day.net)/peak-1))}
  const change=k=>100*((100+curve.at(-1)[k])/(100+curve[0][k])-1);
  const excess=curve.length===21?change('net')-change('benchmark'):null;
  const valid=signals.filter(s=>!s.date||s.date<test.end).slice(0,20).filter(s=>finite(s.avg)&&finite(s.benchmark));
  const next=mean(valid.map(s=>s.avg)),edge=mean(valid.map(s=>s.avg-s.benchmark));
  const reasons=[];
  if(last.length>=10&&win10<40)reasons.push('近 10 笔胜率低于 40%');
  if(last.length===20&&mean(last)<0)reasons.push('近 20 笔平均净收益为负');
  if(last.length===20&&ratio!=null&&ratio<1)reasons.push('近 20 笔盈亏比低于 1');
  if(streak>=3)reasons.push(`连续亏损 ${streak} 笔`);
  if(curve.length===21&&dd<=-5+1e-8)reasons.push('近 20 日最大回撤达到 5%');
  if(curve.length===21&&excess<=-5+1e-8)reasons.push('近 20 日跑输沪深 300 至少 5 个百分点');
  if(valid.length===20&&edge<0)reasons.push('近 20 次精选次日平均跑输沪深 300');
  const idle=curve.length===21&&(!trades.length||trades.at(-1).exit<curve[1].date);
  return {end:test.end,last:trades.at(-1)?.exit,n:last.length,win10:round(win10),avg:round(mean(last)),ratio:round(ratio),streak,
    dd:curve.length===21?round(dd):null,excess:round(excess),next:round(next),edge:round(edge),lastSignal:valid[0]?.date,signalCount:valid.length,
    reasons,idle,status:reasons.length>=2?'多项预警':reasons.length?'关注':last.length<20||curve.length<21?'样本不足':idle?'近期无平仓':'未触发'};
}

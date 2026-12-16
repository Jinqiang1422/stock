// Bars use [session, open, close, high, low, volume]. All inputs are forward adjusted.
const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
const clip=n=>Math.max(0,Math.min(100,Math.round(n)));
const price=n=>Math.round((n+1e-8)*100)/100;
const move=(a,b)=>100*(a/b-1);
function signal(b,i){
  const [,o,c,h,l,v]=b[i], prev=b[i-1][2];
  const ma=n=>mean(b.slice(i+1-n,i+1).map(k=>k[2]));
  const ma5=ma(5),ma20=ma(20);
  const atr=mean(b.slice(i-13,i+1).map((k,j)=>Math.max(k[3],b[i+j-14][2])-Math.min(k[4],b[i+j-14][2])));
  const volRatio=v/mean(b.slice(i-5,i).map(k=>k[5]));
  const buy=price(c-Math.max(.01,.25*atr));
  const valid=c>o&&move(c,prev)>=.19&&move(c,prev)<6.01&&c>ma20&&h>l&&atr/c<=.06&&move(c,b[i-5][2])<=12;
  return {buy,ma5,ma20,atr,volRatio,valid};
}
export function simulate(b,i){
  const sig=signal(b,i);
  if(!sig.valid)return null;
  const [date,o,c,h,l]=b[i+1],exit=b[i+2];
  if(l>sig.buy||h===l||exit[3]===exit[4])return null;
  const fill=Math.min(o,sig.buy);
  return {date,fill,day:move(c,fill),exit:exit[0],next:move(exit[2],fill)-.15};
}
export function analyse(b){
  if(b.length<30)return null;
  const i=b.length-1,[,,c,h,l]=b[i];
  const {buy,atr,volRatio,ma5,ma20,valid}=signal(b,i);
  const trades=[];
  for(let j=i-2;j>=Math.max(20,i-241);j--){const t=simulate(b,j);if(t)trades.push(t)}
  const n=trades.length,day=trades.filter(x=>x.day>0).length,next=trades.filter(x=>x.next>0).length;
  const gain=move(c,b[i-5][2]),atrPct=100*atr/c;
  // Center limited samples at 50% before scaling the two historical factors.
  const historyScore=w=>clip(50+250*((w+10)/(n+20)-.5));
  const factors=[historyScore(day),clip(67+move(ma5,ma20)*4+gain*2-Math.max(0,gain-9)*6),clip(98-Math.abs(volRatio-1.4)*41),clip(112-atrPct*10),historyScore(next)];
  const score=price(factors.reduce((r,f,j)=>r+f*[.35,.2,.1,.1,.25][j],0));
  return {buy,atr,volRatio,ma5,ma20,gain,atrPct,score,factors,eligible:valid&&n>=12,trades};
}
export function report(data){
  const analysis=Object.fromEntries(Object.entries(data.history).map(([id,b])=>[id,analyse(b)]));
  const picks=Object.keys(analysis).filter(id=>analysis[id]?.eligible).sort((a,b)=>analysis[b].score-analysis[a].score||a.localeCompare(b)).slice(0,3);
  return {...data,picks,analysis};
}


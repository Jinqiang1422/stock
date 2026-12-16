// Synthetic bars for unit tests only. No local data files or network required.
import {tradingDay} from '../../src/calendar.mjs';

const date='2026-12-15',days=[];
for(let t=Date.parse(date);days.length<280;t-=86400000){
  const day=new Date(t).toISOString().slice(0,10);
  if(tradingDay(day))days.unshift(day);
}
const stocks=[],history={};
for(let i=0;i<4;i++){
  const id='sh60000'+i;
  const bars=days.map((day,n)=>{
    const cents=1000+i*100+n*5;
    return [day,(cents-4)/100,cents/100,(cents+10)/100,(cents-15)/100,300000+n];
  });
  const [,open,close,high,low]=bars.at(-1);
  stocks.push({id,name:'测试样本'+i,open,close,high,low,pct:100*(close/bars.at(-2)[2]-1),amount:30000,turn:1});
  history[id]=bars;
}
const indices=Array.from({length:4},()=>({date,time:'1500'}));
const pool=stocks.map((s,i)=>({...s,shares:2e9,sector:'行业'+i,strength:2,pe:18,growth:32,revenueGrowth:10,period:'2026-09-30',disclosed:'2026-10-30'}));
const plan={date,pool,notices:Object.fromEntries(pool.map(s=>[s.id,'clear'])),risk:{cap:45,label:'常规',breadth:60,reasons:[],week:1,medium:3800,last:4000}};
export default {date,indices,stocks,history,plan};

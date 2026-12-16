// Synthetic bars for unit tests only. No local data files or network required.
import {tradingDay} from '../../src/calendar.mjs';

const date='2026-12-15',days=[];
for(let t=Date.parse(date);days.length<140;t-=86400000){
  const day=new Date(t).toISOString().slice(0,10);
  if(tradingDay(day))days.unshift(day);
}
const stocks=[],history={};
for(let i=0;i<4;i++){
  const id='sh60000'+i;
  const bars=days.map((day,n)=>{
    const cents=1000+i*100+n*5;
    return [day,(cents-4)/100,cents/100,(cents+10)/100,(cents-15)/100,10000+n];
  });
  const [,open,close,high,low]=bars.at(-1);
  stocks.push({id,name:'测试样本'+i,open,close,high,low,pct:100*(close/bars.at(-2)[2]-1),amount:30000,turn:1});
  history[id]=bars;
}
const indices=Array.from({length:4},()=>({date,time:'1500'}));
export default {date,indices,stocks,history};

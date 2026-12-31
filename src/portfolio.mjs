import {following,tradingDay} from './calendar.mjs';
import {readReplay} from './history.mjs';

// Cache only public cross sections. A status request never downloads data.
let cached;
async function marketContext(snapshot,day){
  const date=snapshot.date,key=date+'/'+day+'/'+(snapshot.decisionId??snapshot.updated);
  if(cached?.key===key && cached.until>Date.now())return cached.promise;
  const read=key=>readReplay(key).catch(()=>null);
  const values=async d=>{
    const rows=await read('values-'+d);
    return new Map((Array.isArray(rows)?rows:[]).filter(r=>r?.TRADE_DATE?.slice(0,10)===d).map(r=>[r.SECURITY_CODE,r]));
  };
  const promise=(async()=>{
    const sectors=snapshot.unified?new Map(snapshot.stocks.map(s=>[s.id.slice(2),{BOARD_NAME:s.sector}])):await values(date);
    let previousDate=null,previous=new Map();
    if(day===date){
      const calendar=await read('benchmark-'+date);
      const prior=calendar?.at(-2)?.date;
      if(prior && prior<date && calendar.at(-1)?.date===date && following(prior).toISOString().slice(0,10)===date){
        previousDate=prior;
        const priorRows=await values(prior);
        for(const [code,row] of priorRows)previous.set(code,row.CLOSE_PRICE);
      }
    }else if(following(date).toISOString().slice(0,10)===day){
      previousDate=date;
      previous=new Map(snapshot.stocks.map(s=>[s.id.slice(2),s.close]));
    }
    return {day,previousDate,previous,sectorDate:date,sectors:new Map([...sectors].map(([k,v])=>[k,v.BOARD_NAME]))};
  })();
  cached={key,promise,until:Date.now()+60000};
  return promise;
}
const cents=n=>Math.round(n*100);
const yuan=n=>n===null?null:n/100;
function sum(items,fn){
  let total=0;
  for(const item of items){
    const n=fn(item);
    if(!Number.isSafeInteger(n)||!Number.isSafeInteger(total+n))return null;
    total+=n;
  }
  return total;
}

// replay() returns newest first, including the order of entries within a day.
export function closedRounds(trades){
  const active=new Map(),closed=[];
  for(const t of [...trades].reverse()){
    if(!active.has(t.id))active.set(t.id,{id:t.id,name:t.name,start:t.date,opening:t.side==='opening',profit:0,fees:0,count:0});
    const cycle=active.get(t.id);
    cycle.count++;cycle.fees+=cents(t.fee);
    if(t.side!=='sell')continue;
    cycle.profit+=cents(t.pnl);
    if(t.balance!==0)continue;
    closed.push({...cycle,end:t.date,profit:yuan(cycle.profit),fees:yuan(cycle.fees)});
    active.delete(t.id);
  }
  return closed.reverse();
}

export function analyzePortfolio({rows,trades},{day,previousDate,previous,sectors,sectorDate}){
  const items=new Map(rows.map(p=>[p.id,{id:p.id,name:p.name,p,initial:p.qty,flow:0,realized:0}]));
  // Undo this session's share changes, including sales leaving no current position.
  for(const t of trades){
    if(t.date!==day)continue;
    if(!items.has(t.id))items.set(t.id,{id:t.id,name:t.name,initial:0,flow:0,realized:0});
    const item=items.get(t.id),sign=t.side==='sell'?1:-1;
    // Ledger P&L already includes allocated purchase costs and selling fees.
    if(t.side==='sell')item.realized=Number.isFinite(t.pnl)?sum([item.realized,cents(t.pnl)],v=>v):null;
    if(t.side==='opening')item.opening=true;
    item.initial+=sign*t.qty;
    item.flow+=sign*cents(t.amount)-cents(t.fee);
  }
  const lines=[];
  for(const {id,name,p,initial,flow,opening,realized} of items.values()){
    const current=p?p.value:0,prior=previous.get(id.slice(2));
    const priced=p?.mark?.date===day && Number.isFinite(current);
    let reason='';
    if(opening)reason='当日期初缺少成交依据';
    else if(initial==null)reason='待补股数';
    else if(p && !priced)reason='缺同日估值';
    else if(initial>0 && !(Number.isFinite(prior)&&prior>0))reason='缺前收盘价';
    const base=initial>0?cents(prior)*initial:0;
    const net=reason?null:sum([cents(current),flow,-base],v=>v);
    if(!reason&&net===null)reason='金额超出范围';
    const level=p?.lower;
    const distance=priced&&level>0?100*(p.mark.price-level)/p.mark.price:null;
    const toStop=distance===null?null:yuan(Math.max(0,cents(current)-cents(level)*p.qty));
    lines.push({id,name,closed:!p,sector:sectors.get(id.slice(2))||null,value:priced?current:null,
      pnl:yuan(net),dailyRealized:initial==null?null:yuan(realized),reason,distance,toStop,locked:p?.qty!=null?p.qty-p.available:null,
      status:!priced?'':p.mark.cached?'最近有效价暂估':p.mark.reference?'无成交参考':p.mark.price<=level?'已到止损线':p.mark.price>=p.upper?'已到止盈线':''});
  }
  lines.sort((a,b)=>(a.pnl??Infinity)-(b.pnl??Infinity));
  const open=lines.filter(x=>!x.closed);
  const value=sum(open,x=>x.value===null?null:cents(x.value));
  const bySector=new Map();
  if(value>0)for(const x of open){
    x.weight=100*cents(x.value)/value;
    if(!bySector.has(x.sector))bySector.set(x.sector,{name:x.sector,value:0,names:[]});
    const group=bySector.get(x.sector);
    group.value+=cents(x.value);group.names.push(x.name);
  }
  const groups=[...bySector.values()].sort((a,b)=>b.value-a.value).map(g=>({...g,weight:100*g.value/value,value:yuan(g.value)}));
  const top=[...open].sort((a,b)=>b.value-a.value).slice(0,3);
  const total=sum(lines,x=>x.pnl===null?null:cents(x.pnl));
  const dailyRealized=yuan(sum(items.values(),item=>item.realized));
  return {day,previousDate,sectorDate,lines,groups,value:yuan(value),daily:lines.length?yuan(total):null,dailyRealized,
    topWeight:value>0?100*sum(top,x=>cents(x.value))/value:null,
    toStop:yuan(sum(open,x=>x.toStop===null?null:cents(x.toStop))),rounds:closedRounds(trades)};
}

export async function portfolioReview(book,snapshot){
  const today=book.asOf.slice(0,10);
  const day=(tradingDay(today)&&book.asOf.slice(11,16)>='09:30')||book.trades.some(t=>t.date>snapshot.date)?today:snapshot.date;
  return analyzePortfolio(book,await marketContext(snapshot,day));
}

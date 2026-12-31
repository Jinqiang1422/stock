import {randomUUID} from 'node:crypto';
import {tradingDay} from './calendar.mjs';

// Cash, fees and remaining basis are integer cents. Prices allow four decimals.
function safe(value) {
  if (!Number.isSafeInteger(value)) throw Error('金额或股数超出可精确计算的范围');
  return value;
}
function rounded(numerator,denominator) {
  return safe(Number((numerator + denominator/2n)/denominator));
}
function gross(price,qty) {
  return rounded(BigInt(Math.round(price*10000))*BigInt(qty),100n);
}
function validNumber(value,pattern) {
  return ['number','string'].includes(typeof value) && pattern.test(String(value));
}
export function trade(input,stock,today,original) {
  const {date,price,qty,fee=0,side,reason=original?.reason??''}=input;
  if (!['buy','sell','opening'].includes(side)) throw Error('请选择交易方向');
  if (typeof date!=='string'||date<'1990-12-19'||date>today||!tradingDay(date)) throw Error('请填写已发生的交易日');
  if (!validNumber(price,/^\d{1,6}(\.\d{1,4})?$/)||+price<.01) throw Error('每股价格至少 0.01 元，最多四位小数');
  if (!validNumber(qty,/^[1-9]\d{0,8}$/)) throw Error('股数须为正整数，最多九位');
  if (!validNumber(fee,/^\d{1,9}(\.\d{1,2})?$/)|| (side==='opening' && +fee!==0)) throw Error('费用须为非负金额，最多两位小数，期初成本已含费用');
  if (typeof reason!=='string'||reason.length>200) throw Error('操作理由须为不超过 200 字的文本');
  const note=reason.trim();
  return {key:original?.key??randomUUID(),id:stock.id,name:stock.name,side,date,price:+price,qty:+qty,fee:+fee,...(note?{reason:note}:{})};
}

// Stable sort keeps entry order within a trading day, including after corrections.
export function replay(trades) {
  const accounts=new Map(), history=[];
  let realized=0;
  for (const t of [...trades].sort((a,b)=>a.date.localeCompare(b.date))) {
    let a=accounts.get(t.id);
    if (!a) {
      a={id:t.id,name:t.name,qty:0,basis:0,realized:0,available:0};
      accounts.set(t.id,a);
    }
    if (a.date!==t.date) a.available=a.qty;
    const amount=gross(t.price,t.qty), fee=Math.round(t.fee*100);
    let pnl=null;
    if (t.side==='sell') {
      if (t.qty>a.available) throw Error(t.date+' 可卖 '+a.available+' 股，请核对股数与日期。当日买入的股份次日才可卖出。');
      const allocated=rounded(BigInt(a.basis)*BigInt(t.qty),BigInt(a.qty));
      pnl=safe(amount-fee-allocated);
      a.realized=safe(a.realized+pnl);
      realized=safe(realized+pnl);
      a.basis-=allocated;
      a.qty-=t.qty;
      a.available-=t.qty;
    } else {
      if (t.side==='opening' && a.date) throw Error('期初持仓必须是该股第一笔记录');
      if (!a.qty) {a.roundKey=t.key;a.started=t.date}
      a.basis=safe(a.basis+amount+fee);
      a.qty=safe(a.qty+t.qty);
      a.bought=t.date;
    }
    a.date=t.date;
    a.cost=a.qty ? rounded(BigInt(a.basis)*100n,BigInt(a.qty))/10000 : null;
    history.push({...t,roundKey:a.roundKey,amount:amount/100,pnl:pnl===null?null:pnl/100,balance:a.qty,avgCost:a.cost});
  }
  return {accounts,history:history.reverse(),realized};
}

export function valuePortfolio(rows,book,stocks,marketDate,today) {
  let value=0,floating=0,missing=0,unpriced=0;
  const positions=rows.map(p=>{
    const a=book.accounts.get(p.id);
    const stock=stocks.find(s=>s.id===p.id),close=stock?.close;
    const mark=p.quote?{price:p.quote.price,date:today,time:p.quote.time.slice(11),...(p.quote.source?{source:p.quote.source}:{})}:
      p.reference??(marketDate>=(a?.date??p.bought)&&close>0?{price:close,date:marketDate,...(stock.traded===false?{reference:true}:{})}:null);
    const price=mark?.price??null;
    if (!a) {missing++;return {...p,mark,qty:null}}
    const current=price===null?null:gross(price,a.qty);
    const delta=current===null?null:current-a.basis;
    if (current===null) unpriced++;
    else {value=safe(value+current);floating=safe(floating+delta)}
    return {...p,mark,qty:a.qty,available:a.date===today?a.available:a.qty,basis:a.basis/100,
      value:current===null?null:current/100,realized:a.realized/100,
      floating:delta===null?null:delta/100,returnPct:delta===null?null:100*delta/a.basis};
  });
  const complete=!missing&&!unpriced;
  return {rows:positions,trades:book.history,summary:{missing,unpriced,realized:book.realized/100,
    value:complete?value/100:null,floating:complete?floating/100:null,
    total:complete?safe(floating+book.realized)/100:null}};
}

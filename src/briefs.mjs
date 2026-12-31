import {clock} from './runtime.mjs';
import {following,inSession,tradingDay} from './calendar.mjs';
import {indicators,phase} from './lens.mjs';
import {announcements} from './research.mjs';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

export const slots={'08:30':'盘前早报','09:25':'集合竞价','11:35':'午间简报','14:30':'尾盘观察','15:30':'收盘复盘','19:30':'深度晚报'};
export const fields={price:'股价',pct:'当日涨跌幅 %',ma5:'价格偏离 MA5 %',ma10:'价格偏离 MA10 %',ma20:'价格偏离 MA20 %',ma60:'价格偏离 MA60 %',volume:'量比',rsi:'RSI14',macd:'DIF − DEA',kdj:'K − D',cci:'CCI20',net:'净流入前十上榜次数',news:'今日公告关键词'};
export function normalize(input,stocks){
  const {id,conditions,minutes,notify}=input;
  if(!stocks.has(id)||!Array.isArray(conditions)||!conditions.length||conditions.length>4||![15,30,60,1440].includes(minutes)||typeof notify!=='boolean')throw Error('规则无效');
  return {id,minutes,notify,key:randomUUID(),conditions:conditions.map(({field,op,value})=>{
    if(!Object.hasOwn(fields,field)||!['ge','le','up','down'].includes(op))throw Error('指标无效');
    if(field==='news'){
      if(typeof value!=='string'||!value.trim()||value.length>20)throw Error('关键词无效');return {field,op:'ge',value:value.trim()};
    }
    if(!Number.isFinite(value)||field==='net'&&op!=='ge')throw Error('阈值无效');return {field,op,value};
  })};
}
export function matches(rule,now,prior){
  return rule.conditions.every(({field,op,value})=>{
    const x=now[field],prev=prior?.[field];
    if(field==='news')return Array.isArray(x)&&x.some(t=>typeof t==='string'&&t.includes(value));
    if(!Number.isFinite(x))return false;
    if(op==='ge')return x>=value;if(op==='le')return x<=value;
    return Number.isFinite(prev)&&(op==='up'?prev<=value&&x>value:prev>=value&&x<value);
  });
}
const fmt=n=>Number.isFinite(n)?n.toFixed(2):'待核验';
export function summary(m,slot,flow,extra,scan,stamp=clock()){
  const r=m.strategy,day=stamp.slice(0,10),today=m.date===day;
  const text=[slots[slot]||'即时简报',`收盘基准 ${m.date} · ${r.label||'待核验'} · ${phase(m.overview?.trend)}`];
  if(slot>='15:30'&&!today)text.push('当日收盘未完成，不发布新名单');
  else if(m.plan?.incomplete||r.problem||following(m.date).toISOString().slice(0,10)<day)text.push('策略待核验或已过期');
  else text.push(`新仓上限 ${r.cap}% · 观察 ${m.picks.map(id=>m.stocks.find(s=>s.id===id)?.name).join('、')||'无'}（非成交）`);
  text.push(`上涨占比 ${fmt(r.breadth)}% · ${r.policy?.summary||'政策待核验'}`);
  if(slot==='08:30')text.push('盘前核对隔夜事件、解禁与开盘跳空。');
  if(extra)text.push(extra.slice(0,420));
  const tape=flow?.snapshot??flow?.close;
  if(tape?.day===day&&tape.tracked?.net&&typeof tape.at==='string'){
    const index=tape.market?.find(x=>x.id==='sh000300');
    if(index)text.push('沪深 300 '+fmt(index.price)+' · '+fmt(index.pct)+'%');
    const ranks=Object.values(tape.tracked.net).filter(s=>s?.rank).sort((a,b)=>a.rank-b.rank);
    text.push(`${tape.at.slice(11,16)} 大单净流入前三：${ranks.slice(0,3).map(s=>s.name).join('、')||'暂无'}`);
  }else if(slot>='11:35')text.push('当日资金待核对');
  if(slot==='19:30')text.push(today&&scan?.day===day&&scan.revision===m.revision?'形态：'+scan.groups.filter(g=>!g.issues).map(g=>g.key+' '+g.codes.length).join(' / '):'当日形态扫描待核验');
  return text.join('\n');
}
// Measure returns between user-recorded closes, assuming end-of-period external flows.
export function equityCurve(entries){
  let nav=1,peak=1,drawdown=null;
  const points=entries.map(({date,total,net},i)=>{
    if(!tradingDay(date)||!Number.isFinite(total)||!Number.isFinite(net)||total<=0||total<=net||
       !i&&net!==0||i&&date<=entries[i-1].date)throw Error('请核对资产日期及净投入');
    if(i)nav*=(total-net)/entries[i-1].total;
    if(!Number.isFinite(nav)||nav<=0)throw Error('金额超出范围');
    peak=Math.max(peak,nav);
    const dip=i?100*(nav/peak-1):null;
    if(i)drawdown=Math.min(drawdown??0,dip);
    return {date,total,net,nav,dip};
  });
  return {points,drawdown};
}
export async function createBriefs({market,storage,loadBars,flow,getQuotes,globalQuotes,sequoia,push,preview,now=clock,getNews=announcements}){
  let state=await storage.load()??{rules:[],enabled:[],notify:false,log:[]};
  let queue=Promise.resolve(),running=false;
  const serial=fn=>{const next=queue.then(fn);queue=next.catch(()=>{});return next};
  const save=async next=>{await storage.save(next);state=next};
  const samples=new Map(),news=new Map(),previous=new Map();
  const publicState=()=>({rules:state.rules,enabled:state.enabled,notify:state.notify,log:state.log,fields,slots,preview});
  async function request(input){
    return serial(async()=>{
      if(input.action==='equity'){
        const entries=state.equity??[],version=state.equityVersion??0;
        if(!input.edit)return {...equityCurve(entries),version,preview};
        if(input.version!==version)throw Error('记录已更新');
        const {day:date,total,net}=input;
        if(date>market().date||date>now().slice(0,10)||!/^\d{4}-\d\d-\d\d$/.test(date))throw Error('日期超出范围');
        let next;
        if(input.edit==='append')next=[...entries,{date,total,net}];
        else if(input.edit==='remove'&&entries.at(-1)?.date===date)next=entries.slice(0,-1);
        else throw Error('请检查记录');
        const result=equityCurve(next);
        await save({...state,equity:next,equityVersion:version+1});
        return {...result,version:version+1,preview};
      }
      if(input.action==='log')return {log:state.log.slice(0,60)};
      if(input.action==='add'){
        const rule=normalize(input,new Set(market().stocks.map(s=>s.id)));
        const exists=state.rules.some(r=>r.id===rule.id&&r.minutes===rule.minutes&&r.notify===rule.notify&&isDeepStrictEqual(r.conditions,rule.conditions));
        if(!exists){
          if(state.rules.length>=30)throw Error('最多 30 条');
          await save({...state,rules:[...state.rules,rule]});
        }
      }else if(input.action==='remove'){
        await save({...state,rules:state.rules.filter(r=>r.key!==input.key)});previous.delete(input.key);
      }else if(input.action==='schedule'){
        if(!Array.isArray(input.enabled))throw Error('时间无效');
        const enabled=Object.keys(slots).filter(slot=>input.enabled.includes(slot));
        await save({...state,enabled,notify:input.notify===true});
      }
      return {...publicState(),summary:summary(market(),'',flow?.status(),null,null,now())};
    });
  }
  async function emit(onceKey,text,notify,stamp,rule,cooldown=false){
    const key=onceKey??rule.key;
    const accepted=await serial(async()=>{
      if(rule&&!state.rules.includes(rule)||!rule&&!state.enabled.includes(key.slice(-5)))return false;
      if(!rule&&state.notify!==notify)return false;
      if(onceKey&&(state.sent?.[key]!=null||state.log.some(e=>e.key===key)))return false;
      const t=Date.parse(stamp.slice(0,19)+'Z'),sent=Object.entries(state.sent??{});
      if(cooldown){
        const cutoff=t-rule.minutes*60000;
        if(sent.some(([k,at])=>k.startsWith(rule.key)&&at>cutoff))return false;
        const last=state.log.find(e=>e.key.startsWith(rule.key));
        if(last&&Date.parse(last.stamp+'Z')>cutoff)return false;
      }
      const event={key,text,stamp:stamp.slice(0,19),delivery:notify?'发送待核对':'仅看板'};
      const sentAt=Object.fromEntries(sent.filter(([,at])=>at>t-172800000));
      await save({...state,sent:{...sentAt,[key]:t},log:[event,...state.log].slice(0,200)});return event;
    });
    if(accepted&&notify&&!preview){
      const error=await push('知势 · '+text).catch(()=>true);
      await serial(()=>save({...state,log:state.log.map(e=>e===accepted?{...e,delivery:error?'发送失败或未绑定':'已发送'}:e)}));
    }
  }
  async function check(rule,m,stamp,tape,funds){
    const s=m.stocks.find(s=>s.id===rule.id);if(!s)return;
    const day=stamp.slice(0,10),closed=day===m.date&&stamp.slice(11,16)>='15:10';
    const fieldsUsed=rule.conditions.map(c=>c.field);
    if(closed&&!s.traded&&fieldsUsed.some(k=>k!=='news'))return;
    const realtime=fieldsUsed.some(k=>['price','pct','net','ma5','ma10','ma20','ma60'].includes(k));
    const hasNews=fieldsUsed.includes('news'),dailyOnly=!realtime&&!hasNews;
    if(!closed&&(dailyOnly||following(m.date).toISOString().slice(0,10)!==day))return;
    const q=tape?.day===day&&tape.universeRevision===m.revision?tape.stocks?.[s.id]:null;
    const time=Date.parse(stamp.slice(0,19)+'Z');
    const quoteAt=q?Date.parse(day+'T'+q.time+'Z'):NaN,age=time-quoteAt;
    const live=inSession(stamp)&&age>=0&&age<=75000&&Number.isFinite(q.price)&&q.price>0&&inSession(day+'T'+q.time);
    const price=closed&&s.traded?s.close:live?q.price:null;
    const metrics={price,pct:closed&&s.traded?s.pct:live?q.pct:null};
    const lag=time-Date.parse(funds?.at+'Z');
    if(live&&funds?.day===day&&funds.universeRevision===m.revision&&lag>=0&&lag<=90000)metrics.net=funds.tracked?.net?.[s.id]?.hits;
    let back;
    if(fieldsUsed.some(k=>!['price','pct','net','news'].includes(k))){
      let sample=samples.get(s.id);
      if(sample?.key!==m.decisionId){
        const bars=await loadBars(s,m).catch(()=>[]);
        if(bars.at(-1)?.[0]!==m.date)return;
        sample={key:m.decisionId,t:indicators(bars),back:indicators(bars.slice(0,-1))};
        if(sample.t)samples.set(s.id,sample);
      }
      if(!sample.t)return;
      const daily=(t,p)=>({...t,...Object.fromEntries([5,10,20,60].map(n=>['ma'+n,p>0?100*(p/t['ma'+n]-1):null]))});
      const aligned=closed||live&&Math.abs(q.previous-s.close)<.006;
      Object.assign(metrics,daily(sample.t,aligned?price:null),{price});
      if(sample.back)back=daily(sample.back,sample.back.price);
    }
    if(hasNews){
      if(Date.now()-(news.get(s.id)?.at??0)>900000)news.set(s.id,{at:Date.now(),data:await getNews(s.id).catch(()=>null)});
      const items=news.get(s.id)?.data;
      if(Array.isArray(items))metrics.news=items.filter(e=>e?.date===day).map(e=>e.title);
    }
    const elapsed=Date.parse(now().slice(0,19)+'Z')-time;
    if(m!==market()||!(elapsed>=0&&elapsed<=15000)){previous.delete(rule.key);return}
    // Intraday crosses require adjacent fresh observations. Oscillators compare completed closes only.
    const before={},last=previous.get(rule.key),same=last?.day===day&&last.version===m.decisionId;
    if(!live)previous.delete(rule.key);
    else if(same&&quoteAt===last.quoteAt)last.time=time;
    else if(!same||quoteAt>last.quoteAt){
      if(same&&time-last.time<=90000&&quoteAt-last.quoteAt<=90000)Object.assign(before,last.metrics);
      previous.set(rule.key,{metrics,time,quoteAt,day,version:m.decisionId});
    }
    for(const k of ['rsi','volume','macd','kdj','cci'])before[k]=back?.[k];
    if(closed){before.price=s.previous;for(const n of [5,10,20,60])before['ma'+n]=back?.['ma'+n]}
    if(!matches(rule,metrics,before))return;
    const text=rule.conditions.map(c=>fields[c.field]+' '+({ge:'≥',le:'≤',up:'上穿',down:'下穿'}[c.op])+c.value+(c.field==='news'?'':'（'+fmt(metrics[c.field])+'）')).join(' 且 ');
    const cooldown=realtime&&!hasNews;
    const onceKey=closed||!cooldown?rule.key+day:null;
    await emit(onceKey,s.name+' · '+text+(live?' · 报价 '+q.time:'')+' · 日线基准 '+m.date,rule.notify,stamp,rule,cooldown);
  }
  async function publicBrief(m,day,slot){
    if(slot==='08:30'){
      const quotes=await globalQuotes?.().catch(()=>null);
      return ['usIXIC','usINX','usDJI'].map(id=>quotes?.[id]).filter(Boolean).map(q=>q.name+' '+fmt(q.pct)+'% ('+q.at+')').join(' · ')||'海外行情待核验';
    }
    if(slot!=='09:25')return '';
    if(following(m.date).toISOString().slice(0,10)!==day||m.plan?.incomplete||m.strategy.problem)return '竞价名单待核验';
    if(!m.picks.length)return '无精选竞价标的';
    const quotes=await getQuotes?.(m.picks,true).catch(()=>null);
    return m.picks.map(id=>{
      const q=quotes?.get(id),name=m.stocks.find(s=>s.id===id)?.name||id;
      if(q?.time?.slice(0,16)!==day+'T09:25'||q.time>now().slice(0,19)||![q.open,q.previous,q.lots].every(n=>Number.isFinite(n)&&n>0))return name+' 竞价待核验';
      return name+' 开盘 '+fmt(q.open)+' 元（'+fmt(100*(q.open/q.previous-1))+'%） · 竞价 '+fmt(q.lots)+' 手';
    }).join('\n');
  }
  async function tick(){
    if(running||preview)return;
    const stamp=now(),day=stamp.slice(0,10),slot=stamp.slice(11,16),m=market();
    if(!tradingDay(day))return;
    running=true;
    try{
      if(state.enabled.includes(slot)&&!state.log.some(e=>e.key===day+slot)){
        const scan=slot==='19:30'?(await sequoia?.request({op:'status'}).catch(()=>null))?.market:null;
        const extra=await publicBrief(m,day,slot);
        if(m===market()&&now().slice(0,16)===stamp.slice(0,16))await emit(day+slot,summary(m,slot,flow?.status(),extra,scan,stamp),state.notify,stamp);
      }
      if(inSession(stamp)||slot>='15:10'&&slot<='20:00'&&m.date===day){
        const live=flow?.live()?.tape,funds=flow?.status()?.snapshot;
        for(const rule of state.rules)await check(rule,m,stamp,live,funds);
      }
    }finally{running=false}
  }
  return {request,tick};
}

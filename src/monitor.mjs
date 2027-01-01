import {tradingDay,following,inSession} from './calendar.mjs';
import {clock} from './runtime.mjs';
import {trade,replay,valuePortfolio} from './ledger.mjs';
import {observation,reconcileJournals,writeJournal} from './holding-journal.mjs';
import {randomUUID} from 'node:crypto';
import {closedSlot,indicators,signalForPosition,signalText} from './signals.mjs';
import {maxMonitorPositions,riskGate} from './risk.mjs';

import {levels,holdingDays} from './rules.mjs';
export {levels,holdingDays,inSession};

export function position({id,cost,bought},today){
  if(typeof id!=='string'||!/^(sh6|sz[03]|bj[498])\d{5}$/.test(id))throw Error('请选择沪深京 A 股');
  if(!['number','string'].includes(typeof cost)||!/^\d{1,6}(\.\d{1,4})?$/.test(String(cost))||+cost<0.01)throw Error('成本价须为正数，最多四位小数');
  if(typeof bought!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(bought)||bought<'1990-12-19'||bought>today||!tradingDay(bought))throw Error('请填写已发生的买入交易日');
  return {id,cost:+cost,bought};
}
export function reviewDate(bought) {
  let date=bought;
  for(let i=1;i<holdingDays;i++) date=following(date).toISOString().slice(0,10);
  return date;
}
export function parseQuotes(body, snapshot=false){
  const result=new Map(),seen=new Set();
  for(const m of body.matchAll(/v_((?:sh|sz|bj)\d{6})="([^"\r\n]+)"/g)){
    if(seen.has(m[1])){result.delete(m[1]);continue}
    seen.add(m[1]);
    const v=m[2].split('~'),raw=v[30],price=Number(v[3]);
    if(v[2]!==m[1].slice(2)||!/^\d{14}$/.test(raw))continue;
    // Auction order books may not have a trade yet. They must never reach live stop checks.
    const auction=snapshot&&raw.slice(8,12)>='0919'&&raw.slice(8,12)<'0925';
    const index=snapshot&&['sh000300','sh000001','sz399001','sz399006'].includes(m[1]);
    if(!auction&&(!Number.isFinite(price)||price<=0))continue;
    if(!auction&&!index&&(!(Number(v[6])>0)||Math.abs(price*100-Math.round(price*100))>1e-6))continue;
    const time=raw.replace(/(....)(..)(..)(..)(..)(..)/,'$1-$2-$3T$4:$5:$6');
    // Tencent reports STAR Market volume in shares, other A shares in lots.
    const lots=+v[6]/(/^sh68[89]/.test(m[1])?100:1);
    const extra=snapshot?{open:+v[5],lots,bid:+v[9],ask:+v[19],high:+v[33],low:+v[34]}:{};
    result.set(m[1],{time,price,...extra,...(+v[4]>0?{previous:+v[4]}:{}),name:v[1].replace(/[<>\r\n]/g,'').slice(0,20)});
  }
  return result;
}
export async function quotes(ids,snapshot=false,request=fetch,timeout=7000){
  if(!ids.length||ids.some(id=>!/^(sh|sz|bj)\d{6}$/.test(id)))throw Error('股票代码无效');
  const resp=await request('https://qt.gtimg.cn/q='+ids.join(','),{signal:AbortSignal.timeout(timeout),redirect:'error',cache:'no-store'});
  if(!resp.ok){await resp.body?.cancel();throw Error('行情源暂不可用')}
  return parseQuotes(new TextDecoder('gb18030').decode(await resp.arrayBuffer()),snapshot);
}
export const quoteMaxAge=15000;
export function evaluate(p,q,now,maxAge=quoteMaxAge){
  if(!q||!inSession(now)||!inSession(q.time)||!Number.isFinite(q.price)||q.price<=0||q.time.slice(0,10)!==now.slice(0,10)||p.bought>now.slice(0,10))return null;
  const age=Date.parse(now.slice(0,19)+'Z')-Date.parse(q.time+'Z');
  if(!Number.isFinite(age)||age< -5000||age>maxAge)return null;
  const {upper,lower}=levels(p.cost);
  const side=q.price>=upper?'profit':q.price<=lower?'loss':'';
  return {...q,side,pct:(q.price/p.cost-1)*100,id:p.id,boughtToday:p.bought===now.slice(0,10)};
}
export function alertText(events){
  return ['知势｜持仓卖出提醒',...events.map(x=>{
    const kind=x.side==='profit'?'止盈卖出提醒（达到 +10%）':'止损卖出提醒（达到 −5%）';
    const restriction=x.boughtToday?'今日新买入部分受 T+1 限制，当日不可卖出。':'请核对可卖数量和实时价格。';
    return `\n${kind}\n${x.name}（${x.id.slice(2)}） · 报价 ${x.price.toFixed(2)} 元\n相对成本 ${x.pct>=0?'+':''}${x.pct.toFixed(2)}% · ${x.time.replace('T',' ')}\n${restriction}`;
  }),'\n按你设置的阈值提醒，未自动下单。行情可能延迟，盈亏未另扣交易费用。'].join('\n');
}

export async function createMonitor({storage,notify,bound,stocks,stockById=id=>stocks().find(s=>s.id===id),marketDate=()=>'',getQuotes=quotes,now=clock,getBars,marketCap=()=>0}){
  const saved=await storage.load()??[];
  // Legacy rows have no share counts. Leave them intact until explicitly completed.
  let list=Array.isArray(saved)?saved:saved.rows;
  let inactiveAlerts=saved.inactiveAlerts;
  let journals=saved.journals??[];
  let trades=saved.trades??[],revision=saved.revision??0,book=replay(trades);
  let observed=new Map(),lastCheck='',warning='',queue=Promise.resolve(),busy=false;
  let referenceKey='',retryAt=0;
  const samples=new Map();
  // Brief feed gaps may use a recent price for valuation only. Alert paths
  // read the current poll exclusively, including asynchronous bar checks.
  const lastPrices=new Map();
  function clearPrice(id){
    observed.delete(id);
    lastPrices.delete(id);
    referenceKey='';
  }
  function displayPrice(p,stamp){
    const prior=evaluate(p,lastPrices.get(p.id),stamp,90000);
    if(!prior||prior.time>stamp.slice(0,19))return null;
    return {price:prior.price,date:prior.time.slice(0,10),time:prior.time.slice(11),cached:true,...(prior.source?{source:prior.source}:{})};
  }
  let scanning=false;
  // At lunch or after close, value today's trades without treating a session-end
  // quote as a live alert. Retry until we have a quote at or after the close.
  function breakEnd(stamp){
    const day=stamp.slice(0,10),time=stamp.slice(11,16);
    if(!marketDate()||!tradingDay(day)||marketDate()>=day)return '';
    if(time>='11:31'&&time<'13:00')return day+'T11:30:00';
    return time>='15:01'?day+'T15:00:00':'';
  }
  function reference(q,end,stamp){
    // The provider can refresh its timestamp during the lunch break or after
    // close. Such marks are display-only, never passed to the alert rule.
    if(!end||!q||!Number.isFinite(q.price)||q.price<=0||typeof q.time!=='string'||q.time.slice(0,10)!==end.slice(0,10))return null;
    const seconds=(Date.parse(q.time+'Z')-Date.parse(end+'Z'))/1000;
    return seconds>=-90&&q.time<=stamp.slice(0,19)?
      {price:q.price,date:end.slice(0,10),time:q.time.slice(11),...(q.source?{source:q.source}:{}),...(seconds<0?{cached:true}:{})}:null;
  }
  const save=async (next,entries=trades,calculated=book,changed=false,notes=journals)=>{
    const version=revision+Number(changed);
    // A sale can be voided even after restart. Keep today's detached marks in
    // the same encrypted write as the trade, without retaining a closed position.
    const date=now().slice(0,10);
    const detached={...(inactiveAlerts?.date===date?inactiveAlerts.byId:{})};
    if(changed){
      for(const {id,profit,loss,signals} of list){
        if([profit,loss,...Object.values(signals??{})].some(mark=>mark?.date===date)){
          detached[id]={profit,loss,signals};
        }
      }
      next=next.map(row=>{
        const marks=detached[row.id];
        if(!marks)return row;
        delete detached[row.id];
        return {...marks,...row};
      });
    }
    const archive=Object.keys(detached).length?{date,byId:detached}:null;
    await storage.save({rows:next,trades:entries,revision:version,...(notes.length?{journals:notes}:{}),...(archive?{inactiveAlerts:archive}:{})});
    journals=notes;
    inactiveAlerts=archive;
    list=next;trades=entries;book=calculated;revision=version;
  };
  const serial=fn=>{const job=queue.then(fn);queue=job.catch(()=>{});return job};
  const due=(mark,stamp)=>mark?.date!==stamp.slice(0,10)||
    (mark.state==='failed'&&Date.parse(stamp)-Date.parse(mark.at)>=60000);
  function technical(p,q,stamp){
    if(!getBars||!inSession(stamp))return null;
    const slot=closedSlot(stamp),sample=samples.get(p.id);
    const waiting=reason=>({label:'等待',reason});
    if(!slot)return waiting('等待本时段第一根 5 分钟线收完');
    if(!q||q.time<slot)return waiting('等待有效盘中报价');
    if(sample?.slot!==slot)return waiting('正在核验 5 分钟线');
    if(!sample.metrics)return waiting('分钟行情缺失或不完整，稍后重试');
    const date=marketDate(),day=stamp.slice(0,10);
    const stock=stockById(p.id);
    const gate=riskGate({marketCap:marketCap(),marketDate:date,signalDate:day,positionCount:list.length,
      maxPositions:maxMonitorPositions,alreadyHolding:false,
      sectorHeld:!!stock?.sector&&list.some(item=>item.id!==p.id&&stockById(item.id)?.sector===stock.sector)});
    const signal=signalForPosition(sample.metrics,q,gate.allowed);
    if(!signal)return waiting('昨收与分钟行情未核对通过，暂停技术信号');
    if(signal.kind==='add'&&!gate.allowed)return waiting(gate.reasons.join('，'));
    if(signal.kind&&([p.profit,p.loss].some(m=>m?.date===day)||
      (signal.kind!=='sell'&&p.signals?.sell?.date===day))){
      return {...signal,label:'风险优先',kind:'',reason:'今日已有卖出提醒，不再提示持有或加仓'};
    }
    if(signal.kind==='add')return {...signal,reason:signal.reason+'。缺少账户总资产，仓位额度待核验。'};
    return signal;
  }
  async function status(){
    const enabled=await bound(),stamp=now();
    const rows=list.map(p=>{
      // Keep the last verified poll visible until the next 15 s check. Both
      // alert paths independently enforce the stricter age at evaluation.
      const q=evaluate(p,observed.get(p.id),stamp,quoteMaxAge+15000);
      return {...p,...levels(p.cost),review:reviewDate(p.bought),observation:observation(p,book,journals,stamp.slice(0,10)),
        quote:q,technical:technical(p,q,stamp),reference:q?null:reference(observed.get(p.id),breakEnd(stamp),stamp)??displayPrice(p,stamp)};
    });
    return {asOf:stamp.slice(0,19),active:inSession(stamp),bound:enabled,lastCheck,warning,revision,technicalEnabled:!!getBars,hasJournals:!!journals.length,
      ...valuePortfolio(rows,book,stocks(),marketDate(),stamp.slice(0,10))};
  }
  async function poll(){
    if(!list.length)return;
    const start=now(),end=breakEnd(start);
    if(end){
      const ids=list.map(p=>p.id),key=end+ids.join(',');
      if(key===referenceKey&&Date.parse(start)<retryAt)return;
      referenceKey=key;retryAt=Date.parse(start)+300000;
      const marks=await getQuotes(ids).catch(()=>new Map());
      const stamp=now();
      if(breakEnd(stamp)!==end)return;
      let confirmed=true;
      for(const id of ids){
        const q=marks.get(id),old=observed.get(id);
        if(reference(q,end,stamp)&&(!reference(old,end,stamp)||q.time>=old.time))observed.set(id,q);
        const mark=reference(observed.get(id),end,stamp);
        if(!mark||mark.cached)confirmed=false;
      }
      if(confirmed)retryAt=Infinity;
      return;
    }
    if(!inSession(start))return;
    let results;
    try{results=await getQuotes(list.map(p=>p.id))}catch{results=new Map()}
    const stamp=now(),day=stamp.slice(0,10);
    if(!inSession(stamp))return;
    lastCheck=stamp.slice(0,19);observed=new Map();
    const events=[];let invalid=0;
    for(const p of list){
      const q=evaluate(p,results.get(p.id),stamp);
      if(!q){invalid++;continue}
      observed.set(p.id,results.get(p.id));
      lastPrices.set(p.id,{price:q.price,time:q.time,source:q.source});
      const mark=p[q.side];
      if(!q.side)continue;
      if(!due(mark,stamp))continue;
      events.push(q);
    }
    warning=invalid?`${invalid} 只股票暂无有效盘中报价，已跳过本轮判断。`:'';
    if(!events.length||!await bound())return;
    const record=state=>save(list.map(p=>{
      const hit=events.find(e=>e.id===p.id);
      if(!hit)return p;
      return {...p,[hit.side]:{state,date:day,at:stamp,price:hit.price,quoteTime:hit.time}};
    }));
    await record('unknown'); // persist before contacting Feishu; don't flood the group after a timeout/restart
    let error;
    try{error=await notify(alertText(events))}catch{return}
    await record(error?'failed':'sent');
  }
  async function sendSignals(slot){
    if(!await bound())return;
    const stamp=now(),events=[];
    if(closedSlot(stamp)!==slot)return;
    for(const p of list){
      const q=evaluate(p,observed.get(p.id),stamp);
      const s=technical(p,q,stamp);
      if(!s?.kind||!due(p.signals?.[s.kind],stamp))continue;
      events.push({...q,...s});
    }
    // Keep messages small even when many stocks trigger together.
    for(let i=0;i<events.length;i+=8){
      const at=now();
      if(closedSlot(at)!==slot)return;
      const batch=events.slice(i,i+8).filter(e=>evaluate(list.find(p=>p.id===e.id),e,at));
      if(!batch.length)continue;
      function record(state){
        return save(list.map(p=>{
          const e=batch.find(item=>item.id===p.id);
          if(!e)return p;
          const mark={state,date:at.slice(0,10),at,price:e.price,quoteTime:e.time,
            label:e.label,reason:e.reason,detail:e.detail};
          return {...p,signals:{...p.signals,[e.kind]:mark}};
        }));
      }
      await record('unknown');
      let error;
      try{error=await notify(signalText(batch))}catch{continue}
      await record(error?'failed':'sent');
    }
  }
  // Download outside the trading ledger queue. Slow candles must not block price stops.
  async function scan(){
    const stamp=now(),slot=closedSlot(stamp);
    if(!getBars||!slot||scanning||!list.length)return;
    scanning=true;
    try{
      const ids=list.map(p=>p.id);
      for(const id of samples.keys())if(!ids.includes(id))samples.delete(id);
      let cursor=0;
      async function worker(){
        while(cursor<ids.length&&closedSlot(now())===slot){
          const id=ids[cursor++],old=samples.get(id);
          if(old?.slot===slot&&(old.metrics||Date.parse(stamp)<old.retryAt))continue;
          let metrics=null;
          try{metrics=indicators(await getBars(id),slot)}catch{}
          samples.set(id,{slot,metrics,retryAt:Date.parse(now())+45000});
        }
      }
      await Promise.all(Array.from({length:Math.min(ids.length,4)},worker));
      await serial(()=>sendSignals(slot));
    }finally{scanning=false}
  }
  function tick(){
    if(busy||!list.length||(!inSession(now())&&!breakEnd(now())))return Promise.resolve();
    busy=true;
    return serial(poll).finally(()=>{busy=false}).then(scan)
      .catch(()=>{warning='本轮监控失败，请检查本机存储与飞书连接。'});
  }
  async function request(input){
    if(input.op==='status')return status();
    if(input.op==='journals')return {journals:input.id?journals.filter(j=>j.id===input.id):journals};
    const response=await serial(async()=>{
      const existing=list.find(p=>p.id===input.id);
      if(input.revision!==revision && (input.revision!==undefined||['trade','correct','void','observe'].includes(input.op)))
        return {problem:'交易记录已更新，请关闭窗口刷新后再试。'};
      if(input.op==='import'){
        if(input.revision!==revision||!Array.isArray(input.items)||!input.items.length||list.length+input.items.length>maxMonitorPositions)return {problem:'请核对账本版本和数量（最多 30 只）'};
        const next=[...list],entries=[...trades];let notes=journals,calculated;
        try{
          for(const item of input.items){
            const stock=stockById(item.id);
            if(!stock||next.some(p=>p.id===item.id)||book.accounts.has(item.id))throw Error('导入只支持没有交易历史的新股票，不能重复或覆盖持仓');
            const entry=trade({...item,side:'opening',fee:0},stock,now().slice(0,10));
            entries.push(entry);calculated=replay(entries);
            const row={id:entry.id,name:stock.name,cost:calculated.accounts.get(entry.id).cost,bought:entry.date};
            notes=writeJournal(notes,row,calculated,{plan:item.plan});next.push(row);
          }
        }catch(e){return {problem:e.message}}
        await save(next,entries,calculated,true,notes);return {revision};
      }
      if(input.op==='observe'){
        if(!existing)return {problem:'当前没有这只持仓，请刷新后再试'};
        let notes;
        try{notes=writeJournal(journals,existing,book,input,now().slice(0,10))}
        catch(e){return {problem:e.message}}
        await save(list,trades,book,true,notes);
        return {revision};
      }
      if(['trade','correct','void'].includes(input.op)){
        const original=trades.find(t=>t.key===input.key);
        if(input.op!=='trade'&&(!original||original.id!==input.id))return {problem:'找不到这笔交易'};
        const stock=stockById(input.id)??existing??original;
        if(!stock||stock.id!==input.id)return {problem:'请从当前股票列表中选择'};
        const legacy=existing&&!book.accounts.has(input.id);
        let entries,calculated;
        try{
          if(input.op==='void')entries=trades.filter(t=>t!==original);
          else{
            if(input.op==='trade'){
              if(legacy&&input.side!=='opening')return {problem:'请先补录原持仓股数'};
              if(!legacy&&input.side==='opening')return {problem:'仅原持仓可补录期初股数'};
            }else if(input.side!==original.side)return {problem:'更正时请保留原交易方向'};
            const item=trade(input,stock,now().slice(0,10),input.op==='correct'?original:null);
            entries=input.op==='trade'?[...trades,item]:trades.map(t=>t===original?item:t);
          }
          calculated=replay(entries);
        }catch(e){return {problem:e.message}}
        const a=calculated.accounts.get(input.id);
        const next=list.filter(p=>p!==existing);
        let notes=reconcileJournals(journals,input.id,book,calculated);
        if(a?.qty){
          if(next.length>=30)return {problem:'最多可监控 30 只股票'};
          const row={id:a.id,name:stock.name,cost:a.cost,bought:a.bought};
          if(input.op==='trade'&&(!existing||legacy)&&!notes.some(j=>j.key===a.roundKey)){
            try{notes=writeJournal(notes,row,calculated,input)}
            catch(e){return {problem:e.message}}
          }
          if(existing)next.splice(list.indexOf(existing),0,{...existing,...row});
          else next.push(row);
        }
        await save(next,entries,calculated,true,notes);
        if(!a?.qty)clearPrice(input.id);
      }else if(book.accounts.has(input.id)){
        return {problem:'请通过交易明细更正记录或登记卖出'};
      }else if(input.op==='remove'){
        if(!existing)return {problem:'该持仓已移除'};
        const notes=journals.map(j=>j.key==='legacy-'+input.id?{...j,key:randomUUID()}:j);
        await save(list.filter(p=>p!==existing),trades,book,true,notes);clearPrice(input.id);
      }else if(input.op==='add'||input.op==='edit'){
        let p;try{p=position(input,now().slice(0,10))}catch(e){return {problem:e.message}}
        const s=stockById(p.id);
        if(!s)return {problem:'请从当前股票列表中选择'};
        if(input.op==='add'&&existing)return {problem:'已有该股票，请修改现有持仓成本'};
        if(input.op==='edit'&&!existing)return {problem:'找不到这笔持仓'};
        if(!existing&&list.length>=30)return {problem:'最多可监控 30 只股票'};
        if(existing?.cost===p.cost&&existing.bought===p.bought)return status();
        await save([...list.filter(x=>x!==existing),{...p,name:s.name}],trades,book,true);clearPrice(p.id);
      }else return {problem:'不支持的操作'};
      warning='';return status();
    });
    if(!response.problem&&!['remove','observe'].includes(input.op))void tick();
    return response;
  }
  function positions({includeQty=false}={}){
    return list.map(({id,name,bought,cost})=>({id,name,bought,cost,...(includeQty?{qty:book.accounts.get(id)?.qty??null}:{})}));
  }
  return {request,tick,positions};
}

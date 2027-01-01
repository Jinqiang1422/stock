import {clock} from './runtime.mjs';
import {calendarThrough,following,inSession,tradingDay} from './calendar.mjs';
import {schedule} from './checkpoints.mjs';
import {accounts} from './pulse-store.mjs';
import {readSerenity} from './serenity.mjs';
import {aiScreen} from './ai-screen.mjs';
import {checkNotices,noticeStatus} from './strategy.mjs';
import {readReplay,barKey} from './history.mjs';
import {adjusted} from './model.mjs';
import {screenInputs} from './dsa/screen.mjs';
import {buildSelection,projectSelection,trackSelection} from './decisions.mjs';

const times=['08:30','09:00','09:20',...schedule.map(s=>s.time),'19:15'];
export function nextReview(now){
  const day=now.slice(0,10),slot=tradingDay(day)&&times.find(t=>t>now.slice(11,16));
  const date=slot?day:following(day).toISOString().slice(0,10);
  return date<=calendarThrough?date+' '+(slot||times[0]):null;
}

async function cachedBars(stock,m){
  const raw=m.history?.[stock.id]??await readReplay(barKey(stock.id,m.date));
  return adjusted(raw.slice(-120));
}

async function compare(bridge,row,series,date,profiles){
  const bars=series?{[row.code]:series}:{};
  const {results}=await bridge.call('screen','check',{date,rows:[row],bars,profiles},AbortSignal.timeout(30000));
  if(!results?.length)return null;
  const passed=results.filter(r=>r.checks.length&&r.checks.every(c=>c.status==='pass')).map(r=>r.strategy);
  const missing=results.filter(r=>r.checks.some(c=>c.status==='missing')).length;
  return {passed,total:results.length,missing};
}

export function createDecisions({post,market,technical,flow,storage,preview,monitor,checkpoints,studio,bridge,loadBars,
  now=clock,financial=accounts,social=readSerenity,quant=aiScreen,notice=checkNotices}){
  const store=storage('decision-b');
  const disabled=(process.env.ZHISHI_DISABLE_DSA??'').split(',').some(g=>['all','screen'].includes(g));
  let ctx,board,record,loaded=false,locked=false,saveError=false,busy=false,failed=false;
  async function save(current){
    if(preview||locked||current!==board)return;
    if(!loaded){
      try{
        const saved=await store.load();
        if(saved&&(!Array.isArray(saved.rows)||!Array.isArray(saved.removed)||!saved.key||
          saved.history&&!Array.isArray(saved.history)))throw Error();
        record=saved;
        loaded=true;
      }catch{locked=true;return}
    }
    if(ctx.pending||current!==board||ctx.m!==market())return;
    const next=trackSelection(record,current);
    if(next===record)return;
    try{await store.save(next);record=next;saveError=false}catch{saveError=true}
  }
  function publish(c){
    if(ctx!==c||c.m!==market())return;
    const stamp=now(),live=flow?.status(),prior=flow?.forClose(c.m.date);
    const data=live?.snapshot?live:prior;
    const gap=data?.coverage?.expected>data?.coverage?.samples;
    board=buildSelection(c.m,{...c,now:stamp,book:data?.snapshot??flow?.closingFor(c.m),warning:data?.warning||(gap?'资金采样存在缺口，不用于优先排序':null)});
    failed=false;
  }
  async function supplement(c,online,rows){
    const {m,stocks}=c;
    const risk=async()=>{
      for(const {id,notice:known} of rows){
        if(m!==market())return;
        if(known==='clear'||known==='risk')continue;
        const value=online?await notice(id,m.date,true).catch(()=>null):
          await readReplay(`notices-${m.date}-${id}`).then(items=>noticeStatus(items,m.date)).catch(()=>null);
        if(value)c.notices[id]=value;
        if(value==='risk')publish(c);
      }
    };
    const screen=async()=>{
      if(disabled||!bridge||!rows.length)return;
      const data=await storage('dsa-screen').load();
      const profiles=Object.fromEntries(Object.entries(data?.profiles??{}).map(([key,v])=>[key,v.changes]));
      const context={snapshot:m,stocks,loadBars:online&&loadBars?loadBars:cachedBars};
      if(m!==market())return;
      const pending=online?rows:rows.filter(r=>!c.checks[r.id]);
      if(!pending.length)return;
      const inputs=await screenInputs(pending.map(r=>stocks.get(r.id)),context,{localOnly:!online});
      const checks=online?{}:{...c.checks};
      for(const [i,row] of inputs.rows.entries()){
        if(m!==market())return;
        const result=await compare(bridge,row,inputs.bars[row.code],m.date,profiles).catch(()=>null);
        if(result)checks[pending[i].id]=result;
      }
      c.checks=checks;
    };
    const growth=async()=>{
      if(!online||c.growth)return;
      const v=await studio.request({op:'growth'});
      if(v?.decisionId===m.decisionId&&v.revision===m.revision)c.growth=v;
    };
    const model=async()=>{c.model=await quant(m,false)};
    await Promise.allSettled([growth(),model(),risk(),screen()]);
    publish(c);
  }
  async function tick(){
    if(busy)return;
    busy=true;
    try{
      const m=market(),stamp=now(),day=stamp.slice(0,10),time=stamp.slice(11,16),minute=stamp.slice(0,16);
      if(ctx?.m!==m){
        board=null;
        ctx={m,stocks:new Map(m.stocks.map(s=>[s.id,s])),notices:{},checks:{}};
      }
      const c=ctx,active=day<=calendarThrough&&tradingDay(day),slot=active&&times.includes(time);
      const key=slot||inSession(stamp)?minute:minute.slice(0,15);
      const flowAt=flow?.lastSample();
      if(c.key===key&&flowAt===c.flowAt&&!failed&&!saveError&&!c.dirty)return;
      if(c.key!==key){
        const [tech,journal,finance]=await Promise.all([technical(m,{selection:true}).catch(()=>null),
          social(c.stocks).catch(()=>null),!c.finance?.size||slot?financial(m.date).catch(()=>null):c.finance]);
        if(m!==market())return;
        Object.assign(c,{tech,journal,finance});
      }
      publish(c);
      c.key=key;c.flowAt=flowAt;c.dirty=false;
      const online=active&&day===m.date&&time>='15:10';
      const rows=[...board.plan,...board.pool];
      const period=online?minute.slice(0,13):'local';
      const changed=c.period!==period||rows.some(r=>!c.reviewed.has(r.id));
      const retry=online&&c.attempt!==minute.slice(0,15)&&
        (!c.growth||rows.some(r=>!r.notice||(!disabled&&bridge&&!c.checks[r.id])));
      const valid=stamp<following(m.date).toISOString().slice(0,10)+'T15:00';
      if(!preview&&valid&&!c.pending&&(changed||retry)){
        c.period=period;c.reviewed=new Set(rows.map(r=>r.id));
        c.attempt=minute.slice(0,15);c.pending=true;
        void supplement(c,online,rows).catch(()=>{if(ctx===c)failed=true}).finally(()=>{c.pending=false;c.dirty=true});
      }
      await save(board);
    }catch{failed=true;console.warn('自动选股汇总未完成，等待下一次重试')}
    finally{busy=false}
  }
  post('decisions',({snapshot,input,send})=>{
    const ids=input.ids??[];
    if(!Array.isArray(ids)||ids.length>6000||ids.some(id=>typeof id!=='string'||!/^(sh|sz|bj)\d{6}$/.test(id)))return send({},400);
    if(!board||ctx.m!==snapshot||failed)return send({problem:'选股数据汇总中，请稍候。'},503);
    const stamp=now(),held=preview?[]:monitor?.positions()??null;
    const data=projectSelection(snapshot,board,stamp,checkpoints?.status(),[...new Set(ids)],held);
    const history=record?.decisionId===snapshot.decisionId&&record.revision===snapshot.revision?record:null;
    send({...data,preview,observations:history?.history?.length??0,updating:!!ctx.pending,next:nextReview(stamp),tracking:history?.rows??[],removed:history?.removed??[],
      archiveError:locked?'观察记录读取失败，已保护原文件':saveError?'观察记录写入失败，稍后重试':''});
  },{versioned:true,limit:96000});
  return {tick,evidence:id=>!failed&&ctx?.m===market()?board?.row(id):null};
}

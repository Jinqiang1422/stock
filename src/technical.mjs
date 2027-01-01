function observations(date,flow){
  const book=flow?.snapshot;
  const valid=book?.day===date&&typeof book.at==='string'&&book.at.startsWith(date+'T')&&Number.isInteger(book.samples)&&
    book.samples>0&&book.tracked?.net&&book.tracked?.inflow;
  function hits(key,id){
    const row=book.tracked[key][id];
    if(!row)return 0;
    return Number.isInteger(row.hits)&&row.hits>0&&row.hits<=book.samples?row.hits:null;
  }
  return {
    meta:{flowAt:book?.at??null,samples:valid?book.samples:null,warning:flow?.warning||''},
    funds:id=>valid?{net:hits('net',id),inflow:hits('inflow',id)}:null
  };
}

function describe({start,stage,focus,patterns,patternKeys}){
  const pullback=start?.stage==='S4',tags=pullback?['pullback']:[];
  const risks=[];
  if(start?.stage==='S6')risks.push('启动后跌破 MA5');
  if(start?.stage==='S7')risks.push('启动后跌破 MA10');
  if(patternKeys?.includes('limit_down'))risks.push('上升趋势放量急跌');
  if(stage?.phase?.startsWith('S4'))risks.push('处于下跌阶段');
  if(focus?.sig==='sell')risks.push(focus.sig_date+' 放量破位');
  if(focus?.status==='false_break')risks.push(focus.sig_date+' 假突破');
  else if(focus?.sig==='buy'&&Number.isFinite(focus.close)&&Number.isFinite(focus.pivot)&&focus.close<=focus.pivot)
    risks.push('突破后回落至关键点或下方');
  if(risks.length)return {tags:['risk',...tags],reason:risks.join('、'),
    next:focus?'复核下一交易日收盘能否站稳关键点':'复核下一交易日收盘与 MA5、MA10 的位置'};

  const signals=[];
  if(pullback)signals.push('启动后回踩确认');
  if(start?.stage==='S5')signals.push('启动后守住 MA5');
  if(patterns?.length)signals.push(patterns.join('、'));
  if(stage?.signal==='buy')signals.push('当日放量突破');
  else if(stage?.phase?.startsWith('S2'))signals.push('处于上升阶段');
  if(signals.length>=2&&!stage?.unverified)tags.push('watch');
  if(stage?.unverified)signals.push('当日信号待核验');
  if(focus?.sig==='buy'&&!stage?.signal)signals.push(focus.sig_date+' 放量突破');
  return {tags,reason:signals.join(' · ')||start?.reason||'等待量价确认',
    next:stage?.unverified?'核对当日信号和收盘数据':focus?'观察下一交易日收盘能否守住突破关键点':
      pullback||start?.stage==='S5'?'观察收盘能否守住 MA5 并突破启动高点':'复核下一交易日成交量与收盘走势'};
}

export function createTechnical({date,revision,updated,stocks},{stage,sx,strong,quotes}={}){
  const codes=new Map();
  for(const stock of stocks)if(stock.traded!==false)codes.set(stock.id.slice(2),stock);
  const known=id=>typeof id==='string'&&codes.get(id.slice(2))?.id===id;
  const stageMatches=!revision||stage?.revision===revision;
  const current=!!(stageMatches&&stage?.asOf===date&&stage.bench===date&&stage.members instanceof Map);
  const members=current?stage.members:null;
  const focus=new Map();
  if(members&&Array.isArray(stage.focus))for(const row of stage.focus){
    if(!known(row?.code)||!['buy','sell'].includes(row.sig))continue;
    const member=members.get(row.code);
    if(!member||member.unverified||row.sig_date!==member.sig_date||row.sig!==member.sig)continue;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(row.sig_date)||row.sig_date>date||row.sig_date<stage.from)continue;
    focus.set(row.code,row);
  }

  const scan=sx?.market;
  const scanMatches=revision?scan?.revision===revision:!updated||!scan?.shared||scan.shared===updated;
  const groups=scanMatches&&scan?.day===date&&Array.isArray(scan.groups)?
    scan.groups.filter(g=>g?.key!=='private_placement'):[];
  const usable=groups.filter(g=>typeof g?.key==='string'&&g.key&&!g.issues&&Array.isArray(g.codes));
  const excluded=new Set(Array.isArray(scan?.excluded)?scan.excluded:[]),matches=new Map();
  for(const group of usable)for(const code of group.codes){
    const id=codes.get(code)?.id;
    if(!id||excluded.has(code))continue;
    if(!matches.has(id))matches.set(id,new Set());
    matches.get(id).add(group.key);
  }

  const result=strong?.result;
  const ready={start:!!revision&&result?.date===date&&result.revision===revision&&Array.isArray(result.rows),
    stage:current,scan:usable.length>0};
  const starts=new Map();
  if(ready.start)for(const row of result.rows){
    if(!known(row?.id)||!/^S[1-7]$/.test(row.stage)||row.lastDate&&row.lastDate!==date)continue;
    if([row.startDate,row.pullbackDate,row.signalDate,row.breakoutDate].some(day=>day>date))continue;
    starts.set(row.id,row);
  }
  const missingGroups=Object.keys(sx?.labels??{}).some(key=>key!=='private_placement'&&!usable.some(g=>g.key===key));
  const meta={date,stageDate:stageMatches?stage?.asOf??null:null,scanDate:scanMatches?scan?.day??null:null,
    scanPartial:usable.length<groups.length||groups.length>0&&missingGroups,startDate:ready.start?date:null};
  const cache=new Map();
  let candidates;

  function read(id){
    if(cache.has(id))return cache.get(id);
    const member=members?.get(id);
    const recent=focus.get(id)??null;
    const signal=recent?.sig_date===date?recent:null;
    const patternKeys=ready.scan&&known(id)&&!excluded.has(id.slice(2))?[...matches.get(id)??[]]:null;
    const row={id,start:starts.get(id)??null,focus:recent,patternKeys,
      patterns:patternKeys?.map(key=>sx.labels?.[key]||key)??null,
      stage:member?{phase:typeof member.sub==='string'?member.sub:null,rs60:member.rs60??null,
        signal:signal?.sig??null,pivot:signal?.pivot??null,failed:signal?.status==='false_break',
        unverified:member.sig_date===date&&!!member.sig&&!signal}:null};
    cache.set(id,row);
    return row;
  }
  function evidence(ids,flow){
    const observation=observations(date,flow),rows={};
    for(const id of ids){
      const {stage,patterns,start}=read(id);
      rows[id]={stage,patterns,funds:observation.funds(id),start:start?{stage:start.stage,
        reason:start.reason??null,startDate:start.startDate??null,signalDate:start.signalDate??null}:null};
    }
    return {...meta,...observation.meta,rows};
  }
  function list(flow){
    if(!candidates){
      const ids=new Set([...starts.keys(),...matches.keys(),...focus.keys()]);
      candidates=Array.from(ids,id=>{
        const row=read(id);
        const stock=codes.get(id.slice(2)),prior=quotes?.[id];
        const volumeChange=stock.previous>0&&stock.previous===prior?.[0]&&Number.isSafeInteger(prior[3])&&
          prior[3]>0&&stock.volume>0?100*(stock.volume/prior[3]-1):null;
        return {...row,volumeChange,industry:stock.sector??members?.get(id)?.industry??null,...describe(row)};
      });
    }
    const observation=observations(date,flow);
    const rows=candidates.map(row=>({...row,funds:observation.funds(row.id)}));
    return {...meta,...observation.meta,rows};
  }
  function selection(flow){
    const data=list(flow),seen=new Set(data.rows.map(r=>r.id));
    for(const id of members?.keys()??[]){
      if(!known(id)||seen.has(id))continue;
      const r=read(id);
      if(r.stage?.phase)data.rows.push({...r,...describe(r)});
    }
    return data;
  }
  return {ready,scanPartial:meta.scanPartial,evidence,list,selection};
}

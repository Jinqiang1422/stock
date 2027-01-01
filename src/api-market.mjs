import {fillPulse} from './pulse-store.mjs';
import {analyse} from './model.mjs';
import {clock} from './runtime.mjs';
import {calendarThrough} from './calendar.mjs';
import {requestCache} from './snapshots.mjs';
import {stale} from './http.mjs';

export function marketApi({post,get,market,check,deliver,loadBars,install,flow,sequoia,aistock,health}){
  const filling=requestCache(1,0);
  function status(){
    const {date,updated,revision,decisionId,viewId,exportPending}=market();
    return {date,updated,revision,decisionId,viewId,exportPending,research:true,calendarThrough,archive:health()};
  }
  get('status',({send})=>send(status()));
  get('flow',({send})=>send(flow?.status()??{active:false,warning:'预览模式不采集盘中资金。'}));
  post('update',async({send})=>{
    await check(true);await deliver();return send(status());
  });
  post('live',async({snapshot:data,input,send})=>{
    const {phase,now,tape}=flow?.live()??{phase:'preview',now:clock(),tape:null};
    if(input?.sources===true){
      // Only public coverage and timestamps. Do not launch the workbench or read positions.
      const [sx,job]=await Promise.all([
        sequoia?.request({op:'status'}).catch(()=>null),
        aistock({op:'status'}).catch(()=>null)
      ]);
      if(data!==market())return send(stale,409);
      const stage=job?.data;
      const days=stage?.sectors?.map(row=>row.asOf).filter(Boolean).sort();
      const sectorCurrent=days?.filter(day=>day===data.date).length;
      return send({phase,now,archive:health(),calendarThrough,close:data.date,updated:data.updated,total:data.stocks.length,
        unified:data.unified===1,traded:data.stocks.filter(s=>s.volume>0).length,revision:data.revision,sharedScan:sx?.market?.revision===data.revision,
        sharedStage:stage?.revision===data.revision,flowAt:flow?.lastSample(),flowClose:flow?.status().close?.at,
        flowCoverage:flow?.status().coverage,liveAt:tape?.at,scan:sx?.market?.day,provider:sx?.market?.source,
        scanBusy:!!sx?.busy,daily:sx?.config.daily,notice:sx?.notice?.day,
        stageInstalled:job?.installed,stage:stage?.asOf,covered:stage?.covered,groups:stage?.total,stageStep:job?.status?.step,
        stageFailed:job?.status?.failed,sectorCurrent,sectorStart:days?.[0],sectorEnd:days?.at(-1)});
    }
    const unchanged=!!tape&&input?.at===tape.at;
    return send({phase,now,unchanged,tape:unchanged?undefined:tape});
  });
  post('pulse',async({snapshot,send})=>{
    try{
      await filling(snapshot.viewId,async()=>{
        await fillPulse(snapshot.date);
        if(snapshot!==market())throw Error(stale.problem);
        await install(snapshot,snapshot.viewId);
      });
      const data=market();
      if(snapshot.decisionId!==data.decisionId)return send(stale,409);
      return send({...data.overview,revision:data.revision,decisionId:data.decisionId,viewId:data.viewId});
    }catch{if(market()!==snapshot)return send(stale,409);return send({problem:'未补齐历史截面，请稍后重试。已下载的交易日会保留。'},503)}
  },{versioned:true});
  // loadBars owns eviction. Each immutable series can have two different JSON bodies.
  const responses=new WeakMap();
  const series=simple=>async({snapshot,stocks,id,req,send})=>{
    if((simple||req.headers['x-revision'])&&(req.headers['x-revision']!==snapshot.revision||
       req.headers['x-decision']!==snapshot.decisionId))return send(stale,409);
    const s=stocks.get(id);
    if(!s)return send({},404);
    const {date}=snapshot;
    const bars=await loadBars(s,snapshot);
    const {revision,decisionId}=snapshot;
    const saved=responses.get(bars);
    const hit=saved&&saved.basic.date===date&&saved.basic.revision===revision&&saved.basic.decisionId===decisionId;
    const entry=hit?saved:{basic:Object.freeze({bars,date,revision,decisionId})};
    if(!simple&&!entry.full)entry.full=Object.freeze({...entry.basic,analysis:analyse(bars)});
    if(snapshot!==market())return send({},409);
    if(!hit){
      bars.forEach(Object.freeze);
      Object.freeze(bars);
      responses.set(bars,entry);
    }
    return send(simple?entry.basic:entry.full);
  };
  get('bars',series(true),{withId:true,cacheJson:true});
  get('stock',series(false),{withId:true,cacheJson:true});
}

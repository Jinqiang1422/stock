import {createCheckpoints} from './checkpoints.mjs';
import {createRadar} from './radar.mjs';
import {createMonitor} from './monitor.mjs';
import {createHoldingBulletins} from './holding-bulletins.mjs';
import {createMorning} from './morning-run.mjs';
import {portfolioReview} from './portfolio.mjs';
import {fiveMinuteBars,closedSlot} from './signals.mjs';
import {createUnlocks} from './unlocks.mjs';
import {clock} from './runtime.mjs';
import {requestCache} from './snapshots.mjs';
import {stale} from './http.mjs';
import {holdingVerdict} from './holding-verdict.mjs';

export async function portfolioApi({post,evidence,preview,market,state,storage,notify,bound,getQuotes,loadBars,close,flow,health}){
  const minutes=requestCache(96,12000);
  const getBars=id=>minutes(closedSlot(clock())+id,()=>fiveMinuteBars(id));
  const [radar,monitor]=await Promise.all([
    createRadar({storage:storage('radar'),market,fetchQuotes:getQuotes,loadBars}).catch(()=>null),
    createMonitor({
      storage:storage('positions'),marketDate:()=>market().date,getBars,getQuotes,
      marketCap:()=>market().strategy.trialSectors?0:market().strategy.cap,notify,
      bound,stocks:()=>market().stocks,stockById:id=>state().stocks.get(id)
    }).catch(()=>null)
  ]);
  const checkpoints=preview?null:await createCheckpoints({
    storage:storage('checkpoints'),market,getBars,getQuotes,close,
    positions:()=>monitor?.positions({includeQty:true})??null
  }).catch(()=>null);
  const bulletins=preview||!monitor?null:createHoldingBulletins({positions:monitor.positions});
  const morning=preview||!monitor?null:await createMorning({
    storage:storage('morning'),history:storage('morning-history'),monitor,market,getQuotes
  }).catch(()=>null);
  const unlocks=createUnlocks();
  post('checkpoints',({snapshot,send})=>send({
    ...(checkpoints?.status()??{warning:preview?'预览模式不执行监控':'节点监控未启动'}),
    flowCoverage:flow?.status().coverage,decisionId:snapshot.decisionId,archive:health()
  }));
  post('unlocks',async({snapshot,send})=>{
    try{const held=new Set(monitor?.positions()?.map(p=>p.id)??[]);
      if(!held.size)return send({start:clock().slice(0,10),events:[],empty:true});
      const releases=await unlocks(snapshot.stocks);
      if(snapshot!==market())return send(stale,409);
      return send({...releases,events:releases.events.filter(e=>held.has(e.id))})}
    catch{return send({problem:'解禁日历暂不可用，请稍后重试。'},503)}
  });
  post('radar',async({input,send})=>{
    if(!radar)return send({problem:'本机监控存储不可用'},503);
    try{return send(await radar.request(input))}catch{return send({problem:'请检查设置，最多可监控 30 只股票。'},400)}
  });
  post('positions',async({snapshot,input,send})=>{
    if(!monitor)return send({problem:'持仓解密失败，请使用原 Windows 账户启动看板。'},503);
    if(input.op==='morning-history'){
      const saved=morning?.archive();
      return saved&&saved.day===input.day?send(saved):send({problem:'历史核查已更新，请刷新持仓页。'},409);
    }
    if(!['status','add','edit','remove','trade','correct','void','observe','journals'].includes(input?.op))return send({},400);
    try{
      const result=await monitor.request(input);
      if(input.op==='status'){
        if(bulletins)result.bulletins=bulletins.status();
        if(!preview)result.morning=morning?.status(result)??{state:'error',message:'盘前核查存储读取失败'};
        result.checkpoints=checkpoints?.status()??{warning:preview?'预览模式不执行监控':'节点记录解密失败，节点监控未启动'};
        try{result.review=await portfolioReview(result,snapshot)}
        catch{result.reviewError='持仓复盘暂不可用，交易明细仍可查看。'}
        if(snapshot!==market())return send(stale,409);
        for(const p of result.rows??[]){
          try{p.verdict=holdingVerdict(p,{portfolio:result,evidence:evidence?.(p.id)})}
          catch{p.verdict=null}
        }
        result.decisionId=snapshot.decisionId;
      }
      return send(result);
    }catch{return send({problem:'持仓未保存，请检查本机加密存储。'},503)}
  },{limit:48000});
  return {radar,monitor,checkpoints,morning,bulletins};
}

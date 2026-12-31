import http from 'node:http';
import {current} from './src/publication.mjs';
import {closeReadyAt,tradingDay} from './src/calendar.mjs';
import {publish,pageFor,bookRevision} from './src/dashboard.mjs';
import {requestCache,acceptsGzip,revision,refreshQueue} from './src/snapshots.mjs';
import {createFlowMonitor,createQuoteService} from './src/flow.mjs';
import {createSequoia} from './src/sequoia.mjs';
import {readSerenity} from './src/serenity.mjs';
import {createCheckpoints} from './src/checkpoints.mjs';
import {fillPulse} from './src/pulse-store.mjs';
import { createRadar } from './src/radar.mjs';
import { research, barsFor, financialRevision } from './src/research.mjs';
import {aiScreen} from './src/ai-screen.mjs';
import {evidence} from './src/evidence.mjs';
import {createAistock} from './src/aistock4a.mjs';
import {createMonitor} from './src/monitor.mjs';
import {portfolioReview} from './src/portfolio.mjs';
import {fiveMinuteBars,closedSlot} from './src/signals.mjs';
import {createUnlocks} from './src/unlocks.mjs';
import {makePush,encryptedStore} from './src/feishu.mjs';
import {access} from 'node:fs/promises';
import {clock,refresh,pathTo} from './src/market.mjs';
import {analyse} from './src/model.mjs';

function marketState(data){
  const stocks=new Map(data.stocks.map(stock=>[stock.id,stock]));
  return {data,stocks,history:requestCache(96),reports:requestCache(80,60000)};
}
const build=process.argv.includes('--build');
if(build)await access(pathTo('data/market.json'));
async function startup(){
  const {market,manifest}=await current();
  return marketState(await publish(market,manifest?.viewId??null));
}
let {data,stocks,history,reports}=await startup();
const status=()=>({date:data.date,research:true,updated:data.updated,revision:data.revision,
  decisionId:data.decisionId,viewId:data.viewId,exportPending:data.exportPending});
const stale={problem:'收盘数据已更新，请刷新页面。'};
async function install(snapshot,expected){
  const next=await publish(snapshot,expected);
  ({data,stocks,history,reports}=marketState(next));
}
function loadBars(stock,snapshot){
  const cache=history;
  if(snapshot!==data)return barsFor(stock,snapshot);
  return cache(stock.id,()=>barsFor(stock,snapshot));
}
const check=refreshQueue(async force=>{
  const base=data;
  const snapshot=await refresh(force,{last:base});
  if(snapshot!==base)await install(snapshot,base.viewId);
});
if(build){
  if(data.exportPending)throw Error("离线导出待重试");
}else{
  const preview=process.argv.includes('--preview');
  const storage=name=>preview?{load:async()=>null,save:async()=>{}}:encryptedStore(pathTo('data/'+name+'.local'));
  // These initializers only read their own stores. Callbacks run after all
  // services are ready, so a timer cannot see a partially loaded ledger.
  const deliver=()=>push(data).catch(()=>console.warn('飞书推送状态保存失败，请打开推送设置核对。'));
  const flow=preview?null:await createFlowMonitor({stocks:()=>data.stocks,universeDate:()=>data.date,universeRevision:()=>data.revision});
  const getQuotes=createQuoteService({live:()=>flow?.live()??{}});
  const filling=requestCache(1,0);
  const minutes=requestCache(96,12000);
  const getBars=id=>minutes(closedSlot(clock())+id,()=>fiveMinuteBars(id));
  const [push,sequoia,radar,monitor,checkpoints]=await Promise.all([
    preview?async()=>false:makePush(),
    createSequoia({preview,market:()=>data,send:text=>push(data,'holdings',{text})}).catch(()=>null),
    createRadar({storage:storage('radar'),market:()=>data,fetchQuotes:getQuotes,loadBars}).catch(()=>null),
    createMonitor({
      storage:storage('positions'),marketDate:()=>data.date,getBars,getQuotes,
      marketCap:()=>data.strategy.trialSectors?0:data.strategy.cap,notify:text=>push(data,'holdings',{text}),
      bound:()=>push(data,'bound'),stocks:()=>data.stocks,stockById:id=>stocks.get(id)
    }).catch(()=>null),
    preview?null:createCheckpoints({
      storage:storage('checkpoints'),market:()=>data,getBars,getQuotes,
      positions:()=>monitor?.positions()??null,
      close:async day=>{
        if(data.date!==day||data.plan?.version!==3||data.plan.risk?.originalCap==null||data.plan?.incomplete||data.strategy.policy?.missing.length)await check();
        if(data.date===day)await deliver();
        return data;
      }
    }).catch(()=>null)
  ]);
  const unlocks=createUnlocks();
  const aistock=createAistock({market:()=>data,positions:()=>monitor?.positions(),preview});
  const port=Number(process.env.PORT||5188);
  const server=http.createServer(async(req,res)=>{
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Type','application/json; charset=UTF-8');
    const send=(body,status=200)=>{res.statusCode=status;res.end(JSON.stringify(body))};
    try{
      if(!['localhost:'+port,'127.0.0.1:'+port].includes(req.headers.host))return send({},403);
      // Page bookmarks can carry query parameters; keep API matching strict.
      const pagePath=req.url.split('?',1)[0];
      if(req.method==='GET'&&['/','/index.html'].includes(pagePath)){
        const page=await pageFor(data);
        const compressed=acceptsGzip(req.headers['accept-encoding']);
        res.setHeader('Content-Type','text/html; charset=UTF-8');
        res.setHeader('Vary','Accept-Encoding');
        res.setHeader('Cache-Control','private, no-cache');
        res.setHeader('ETag',page.etag);
        if(req.headers['if-none-match']===page.etag){
          res.writeHead(304);res.end();return;
        }
        if(compressed)res.setHeader('Content-Encoding','gzip');
        res.end(compressed?page.gzip:page.html);return;
      }
      if(['/api/checkpoints','/api/live','/api/evidence','/api/aistock4a','/api/sequoia','/api/serenity','/api/feishu','/api/positions','/api/research','/api/ai-screen','/api/radar','/api/unlocks','/api/pulse'].includes(req.url)){
        if(req.method!=='POST'||req.headers['x-local']!=='1'||req.headers.origin!=='http://'+req.headers.host||req.headers['content-type']!=='application/json')return send({},403);
        let body='';req.setEncoding('utf8');
        const maxBody=req.url==='/api/aistock4a'?96000:req.url==='/api/positions'?8192:2048;
        for await(const chunk of req){body+=chunk;if(body.length>maxBody)return send({},413)}
        let input;try{input=JSON.parse(body)}catch{return send({},400)}
        if(['/api/evidence','/api/ai-screen','/api/research','/api/pulse'].includes(req.url)&&
          (input?.date!==data.date||input.revision!==data.revision||input.decisionId!==data.decisionId))return send(stale,409);
        if(req.url==='/api/serenity'){
          try{return send(await readSerenity(stocks))}
          catch{return send({problem:'监控记录暂时无法读取，请稍后重试。'},503)}
        }
        if(req.url==='/api/checkpoints')return send({
          ...(checkpoints?.status()??{warning:preview?'预览模式不执行监控':'节点监控未启动'}),
          flowCoverage:flow?.status().coverage,decisionId:data.decisionId
        });
        if(req.url==='/api/live'){
          const {phase,now,tape}=flow?.live()??{phase:'preview',now:clock(),tape:null};
          if(input?.sources===true){
            // Only public coverage and timestamps. Do not launch the workbench or read positions.
            const [sx,job]=await Promise.all([
              sequoia?.request({op:'status'}).catch(()=>null),
              aistock({op:'status'}).catch(()=>null)
            ]);
            const stage=job?.data;
            const days=stage?.sectors?.map(row=>row.asOf).filter(Boolean).sort();
            return send({phase,now,close:data.date,updated:data.updated,total:data.stocks.length,
              unified:data.unified===1,traded:data.stocks.filter(s=>s.volume>0).length,revision:data.revision,sharedScan:sx?.market?.revision===data.revision,
              sharedStage:stage?.revision===data.revision,flowAt:flow?.lastSample(),flowClose:flow?.status().close?.at,
              flowCoverage:flow?.status().coverage,liveAt:tape?.at,scan:sx?.market?.day,provider:sx?.market?.source,
              scanBusy:!!sx?.busy,daily:sx?.config.daily,notice:sx?.notice?.day,
              stage:stage?.asOf,covered:stage?.covered,groups:stage?.total,stageStep:job?.status?.step,
              stageFailed:job?.status?.failed,sectorStart:days?.[0],sectorEnd:days?.at(-1)});
          }
          const unchanged=!!tape&&input?.at===tape.at;
          return send({phase,now,unchanged,tape:unchanged?undefined:tape});
        }
        if(req.url==='/api/evidence'){
          const snapshot=data;
          if(!Array.isArray(input.ids)||!input.ids.length||input.ids.length>60||
             input.ids.some(id=>!stocks.has(id)))return send({},400);
          const [stage,sx]=await Promise.all([
            aistock({op:'summary'}).catch(()=>null),
            sequoia?.request({op:'status'}).catch(()=>null)
          ]);
          if(snapshot!==data)return send({problem:'收盘数据已更新，请刷新页面。'},409);
          return send({...evidence(snapshot.date,new Set(input.ids),{stage,sx,updated:snapshot.updated,revision:snapshot.revision,flow:flow?.status()}),
            revision:snapshot.revision,decisionId:snapshot.decisionId});
        }
        if(req.url==='/api/aistock4a'){
          if(!['status','refresh'].includes(input?.op))return send({},400);
          try{return send(await aistock(input))}
          catch(e){return send({problem:input.op==='refresh'?e.message:'阶段快照读取失败，请稍后重试。'},503)}
        }
        if(req.url==='/api/sequoia'){
          if(!sequoia)return send({problem:'本机扫描记录无法读取，请检查 data/sequoia/state.json'},503);
          try{return send(await sequoia.request(input))}
          catch(e){return send({problem:e.code?'本机设置保存失败':e.message},400)}
        }
        if(req.url==='/api/pulse'){
          const snapshot=data;
          try{
            await filling(snapshot.viewId,async()=>{
              await fillPulse(snapshot.date);
              if(snapshot!==data)throw Error(stale.problem);
              await install(snapshot,snapshot.viewId);
            });
            return send({...data.overview,revision:data.revision,decisionId:data.decisionId,viewId:data.viewId});
          }catch{if(data!==snapshot)return send(stale,409);return send({problem:'未补齐历史截面，请稍后重试。已下载的交易日会保留。'},503)}
        }
        if(req.url==='/api/unlocks'){
          try{const held=new Set(monitor?.positions()?.map(p=>p.id)??[]);
            if(!held.size)return send({start:clock().slice(0,10),events:[],empty:true});
            const releases=await unlocks(data.stocks);
            return send({...releases,events:releases.events.filter(e=>held.has(e.id))})}
          catch{return send({problem:'解禁日历暂不可用，请稍后重试。'},503)}
        }
        if(req.url==='/api/radar'){
          if(!radar)return send({problem:'本机监控存储不可用'},503);
          try{return send(await radar.request(input))}catch{return send({problem:'请检查设置，最多可监控 30 只股票。'},400)}
        }
        if(req.url==='/api/ai-screen'){
          const snapshot=data;
          try{
            const result=await aiScreen(snapshot,input.fill===true);
            if(snapshot!==data)return send({problem:'收盘数据已更新，请刷新页面。'},409);
            return send({...result,revision:snapshot.revision,decisionId:snapshot.decisionId});
          }catch(e){return send({problem:e.message},503)}
        }
        if(req.url==='/api/research'){
          const id = input?.id;
          if(!stocks.has(id))return send({},404);
          const snapshot=data;
          const cache=reports,key=await financialRevision(snapshot);
          const result=await cache(id+key,()=>research(snapshot,id,loadBars));
          if(data!==snapshot)return send({problem:'收盘数据已更新，请刷新页面。'},409);
          return send({...result,revision:snapshot.revision,decisionId:snapshot.decisionId});
        }
        if(req.url==='/api/positions'){
          if(!monitor)return send({problem:'持仓解密失败，请使用原 Windows 账户启动看板。'},503);
          if(!['status','add','edit','remove','trade','correct','void','observe','journals'].includes(input?.op))return send({},400);
          try{
            const snapshot=data;
            const result=await monitor.request(input);
            if(input.op==='status'){
              result.checkpoints=checkpoints?.status()??{warning:preview?'预览模式不执行监控':'节点记录解密失败，节点监控未启动'};
              try{result.review=await portfolioReview(result,snapshot)}
              catch{result.reviewError='持仓复盘暂不可用，交易明细仍可查看。'}
              if(snapshot!==data)return send(stale,409);
              result.decisionId=snapshot.decisionId;
            }
            return send(result);
          }catch{return send({problem:'持仓未保存，请检查本机加密存储。'},503)}
        }
        if(!['status','enable','retry','disable'].includes(input?.op))return send({},400);
        try{return send(await push(data,input.op,input))}catch{return send({problem:'无法保存本机加密配置，请检查系统权限及推送记录。'},503)}
      }
      if(req.url==='/api/flow'&&req.method==='GET')return send(flow?.status()??{active:false,warning:'预览模式不采集盘中资金。'});
      if(req.url==='/api/status'){
        return send(status());
      }
      if(req.url==='/api/update'&&req.method==='POST'&&req.headers['x-local']==='1'){
        await check(true);await deliver();return send(status());
      }
      const simple=req.url.startsWith('/api/bars/');
      if(simple||req.url.startsWith('/api/stock/')){
        if((simple||req.headers['x-revision'])&&(req.headers['x-revision']!==data.revision||
           req.headers['x-decision']!==data.decisionId))return send(stale,409);
        const id=req.url.slice(simple?10:11),s=stocks.get(id);
        if(!s)return send({},404);
        const snapshot=data,{date}=snapshot;
        const bars=await loadBars(s,snapshot);
        const result={bars,date,revision:snapshot.revision,decisionId:snapshot.decisionId};
        if(!simple)result.analysis=analyse(bars);
        if(snapshot!==data)return send({},409);
        return send(result);
      }
      send({},404);
    }catch(e){console.error(e.message);send({error:'数据暂不可用'},503)}
  });
  server.listen(port,'127.0.0.1',()=>console.log(`http://127.0.0.1:${port}`));
  // Only the background job, never a page request, consumes external CLI updates.
  const pointer=()=>revision([pathTo('data/active.json')],true);
  let lastPointer,syncing=false;
  setInterval(async()=>{
    if(syncing||check.busy())return;
    syncing=true;
    try{
      const key=await pointer();
      if(lastPointer!==key){
        const {market,manifest,recovered}=await current();
        if(recovered||manifest?.viewId!==data.viewId)await install(market,manifest?.viewId??null);
        lastPointer=key;
      }else if(data.exportPending||await bookRevision()!==data.bookVersion){
        await install(data,data.viewId);
      }
    }catch(e){console.warn('更新已发布数据失败',e.message)}
    finally{syncing=false}
  },15000);
  async function tick(initial=false){
    const now=clock(),day=now.slice(0,10),time=now.slice(11,16);
    if((day>data.date || !data.unified || data.plan?.version!==3||data.plan.risk?.originalCap==null || data.plan.incomplete || data.strategy.policy?.missing.length) && (initial || (time>=closeReadyAt && tradingDay(day))))await check().catch(err=>console.warn(err.message));
    if(day===data.date && time>=closeReadyAt){
      void aistock({op:'daily'}).catch(()=>console.warn('阶段跟踪未启动'));
      void flow.afterClose(data).catch(()=>console.warn('盘后资金榜未通过校验'));
      await deliver();
    }
  }
  if(!preview&&radar){void radar.tick();setInterval(radar.tick,30000)}
  if(!preview && monitor){void monitor.tick();setInterval(monitor.tick,15000)}
  if(!preview){
    if(sequoia){
      const scan=()=>sequoia.tick().catch(()=>console.warn('Sequoia-X 定时扫描未启动'));
      scan();setInterval(scan,60000);
    }
    void flow.tick();setInterval(flow.tick,10000);
    if(checkpoints){void checkpoints.tick();setInterval(checkpoints.tick,5000)}
    tick(true);
    setInterval(tick,5*60000);
  }
}



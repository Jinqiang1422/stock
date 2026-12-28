import http from 'node:http';
import {publish,pageFor,localTest} from './src/dashboard.mjs';
import {requestCache,acceptsGzip} from './src/snapshots.mjs';
import {createFlowMonitor,createQuoteService} from './src/flow.mjs';
import {createSequoia} from './src/sequoia.mjs';
import {createCheckpoints} from './src/checkpoints.mjs';
import {pulseSnapshot,fillPulse} from './src/pulse-store.mjs';
import { createRadar } from './src/radar.mjs';
import { research, screen, universe, barsFor } from './src/research.mjs';
import {aiScreen} from './src/ai-screen.mjs';
import {evidence} from './src/evidence.mjs';
import {createAistock} from './src/aistock4a.mjs';
import {createMonitor} from './src/monitor.mjs';
import {portfolioReview} from './src/portfolio.mjs';
import {fiveMinuteBars,closedSlot} from './src/signals.mjs';
import {nationalSnapshot,updateNational} from './src/national.mjs';
import {createUnlocks} from './src/unlocks.mjs';
import {makePush,encryptedStore} from './src/feishu.mjs';
import {readFile} from 'node:fs/promises';
import {clock,refresh,pathTo} from './src/market.mjs';
import {analyse,report} from './src/model.mjs';

function marketState(snapshot){
  const data=report(snapshot);
  const stocks=new Map();
  for(const stock of data.stocks)stocks.set(stock.id,stock);
  return {data,stocks,history:requestCache(96),reports:requestCache(80,60000)};
}
let {data,stocks,history,reports}=marketState(JSON.parse(await readFile(pathTo('data/market.json'),'utf8')));
function loadBars(stock,snapshot){
  const cache=history;
  if(snapshot!==data)return barsFor(stock,snapshot);
  return cache(stock.id,()=>barsFor(stock,snapshot));
}
let running,lastCheck=0;
const statusCache=requestCache(1,250);
async function refreshNational(force=false){
  const snapshot=await updateNational(data.date,force);
  if(snapshot.asOf===data.date)await publish(data);
  return snapshot;
}
async function check(){
  if(running)return running;
  if(Date.now()-lastCheck<30000)return;
  running=refresh().then(async snapshot=>{
    if(snapshot.date!==data.date||snapshot.updated!==data.updated||data.plan?.version!==3||data.plan.risk?.originalCap==null||
       data.plan.incomplete||data.strategy.policy?.missing.length){
      ({data,stocks,history,reports}=marketState(snapshot));
      await publish(data);
    }
    lastCheck=Date.now();
  }).finally(()=>{running=null});return running;
}
if(process.argv.includes('--build')){
  await publish(data);
}else{
  const preview=process.argv.includes('--preview');
  const storage=name=>preview?{load:async()=>null,save:async()=>{}}:encryptedStore(pathTo('data/'+name+'.local'));
  // These initializers only read their own stores. Callbacks run after all
  // services are ready, so a timer cannot see a partially loaded ledger.
  const deliver=()=>push(data).catch(()=>console.warn('飞书推送状态保存失败，请打开推送设置核对。'));
  const flow=preview?null:await createFlowMonitor({stocks:()=>data.stocks,universeDate:()=>data.date});
  const getQuotes=createQuoteService({live:()=>flow?.live()??{}});
  const minutes=requestCache(96,12000);
  const getBars=id=>minutes(closedSlot(clock())+id,()=>fiveMinuteBars(id));
  const [push,sequoia,radar,monitor,checkpoints]=await Promise.all([
    preview?async()=>false:makePush(),
    createSequoia({preview,send:text=>push(data,'holdings',{text})}).catch(()=>null),
    createRadar({storage:storage('radar'),market:()=>data,fetchQuotes:getQuotes,loadBars}).catch(()=>null),
    createMonitor({
      storage:storage('positions'),marketDate:()=>data.date,getBars,getQuotes,
      marketCap:()=>data.strategy.trialSectors?0:data.strategy.cap,notify:text=>push(data,'holdings',{text}),
      bound:()=>push(data,'bound'),stocks:()=>data.stocks
    }).catch(()=>null),
    preview?null:createCheckpoints({
      storage:storage('checkpoints'),market:()=>data,getBars,getQuotes,
      positions:()=>monitor?.positions()??null,watchIds:()=>radar?.watchIds()??[],
      close:async day=>{
        if(data.date!==day||data.plan?.version!==3||data.plan.risk?.originalCap==null||data.plan?.incomplete||data.strategy.policy?.missing.length)await check();
        if(data.date===day)await deliver();
        return data;
      }
    }).catch(()=>null),
    publish(data)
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
      if(['/api/live','/api/evidence','/api/aistock4a','/api/sequoia','/api/feishu','/api/positions','/api/research','/api/screen','/api/ai-screen','/api/radar','/api/unlocks','/api/national','/api/pulse'].includes(req.url)){
        if(req.method!=='POST'||req.headers['x-local']!=='1'||req.headers.origin!=='http://'+req.headers.host||req.headers['content-type']!=='application/json')return send({},403);
        let body='';req.setEncoding('utf8');
        for await(const chunk of req){body+=chunk;if(body.length>(req.url==='/api/aistock4a'?96000:2048))return send({},413)}
        let input;try{input=JSON.parse(body)}catch{return send({},400)}
        if(req.url==='/api/live'){
          const {phase,now,tape}=flow?.live()??{phase:'preview',now:clock(),tape:null};
          if(input?.sources===true){
            // Only public coverage and timestamps. Do not launch the workbench or read positions.
            const [sx,national,stage,job]=await Promise.all([
              sequoia?.request({op:'status'}).catch(()=>null),nationalSnapshot(),
              aistock({op:'summary'}).catch(()=>null),aistock({op:'progress'}).catch(()=>null)
            ]);
            const days=stage?.sectors?.map(row=>row.asOf).filter(Boolean).sort();
            return send({phase,now,close:data.date,updated:data.updated,total:data.stocks.length,
              unified:data.unified===1,traded:data.stocks.filter(s=>s.volume>0).length,sharedScan:sx?.market?.shared,flowAt:flow?.lastSample(),flowClose:flow?.status().close?.at,liveAt:tape?.at,scan:sx?.market?.day,provider:sx?.market?.source,
              scanBusy:!!sx?.busy,daily:sx?.config.daily,notice:sx?.notice?.day,
              stage:stage?.asOf,covered:stage?.covered,groups:stage?.total,stageStep:job?.status?.step,
              stageFailed:job?.status?.failed,sectorStart:days?.[0],sectorEnd:days?.at(-1),
              national:national?.asOf,missing:national?.missing});
          }
          const unchanged=!!tape&&input?.at===tape.at;
          return send({phase,now,unchanged,tape:unchanged?undefined:tape});
        }
        if(req.url==='/api/evidence'){
          const snapshot=data;
          if(input?.date!==snapshot.date)return send({problem:'收盘数据已更新，请刷新页面。'},409);
          if(!Array.isArray(input.ids)||!input.ids.length||input.ids.length>60||
             input.ids.some(id=>!stocks.has(id)))return send({},400);
          const [stage,sx]=await Promise.all([
            aistock({op:'summary'}).catch(()=>null),
            sequoia?.request({op:'status'}).catch(()=>null)
          ]);
          if(snapshot!==data)return send({problem:'收盘数据已更新，请刷新页面。'},409);
          return send(evidence(snapshot.date,new Set(input.ids),{stage,sx,updated:snapshot.updated,flow:flow?.status()}));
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
            await fillPulse(snapshot.date);
            const test=await localTest(snapshot.date);
            const result=await pulseSnapshot(snapshot,test?.version===4?test:null);
            if(snapshot!==data)return send({problem:'收盘数据已更新，请刷新页面。'},409);
            await publish(snapshot);
            return send(result);
          }catch{return send({problem:'未补齐历史截面，请稍后重试。已下载的交易日会保留。'},503)}
        }
        if(req.url==='/api/national'){
          try{return send(await refreshNational(input?.force===true))}
          catch{return send({problem:'国家队数据暂不可用，请稍后重试。'},503)}
        }
        if(req.url==='/api/unlocks'){
          try{return send(await unlocks(data.stocks))}
          catch{return send({problem:'解禁日历暂不可用，请稍后重试。'},503)}
        }
        if(req.url==='/api/radar'){
          if(!radar)return send({problem:'本机监控存储不可用'},503);
          try{return send(await radar.request(input))}catch{return send({problem:'请检查设置，最多可监控 30 只股票。'},400)}
        }
        if(req.url==='/api/ai-screen'){
          const snapshot=data;
          if(input?.date!==snapshot.date)return send({problem:'收盘数据已更新，请刷新页面。'},409);
          try{
            const result=await aiScreen(snapshot,input.fill===true);
            if(snapshot!==data)return send({problem:'收盘数据已更新，请刷新页面。'},409);
            return send(result);
          }catch(e){return send({problem:e.message},503)}
        }
        if(req.url==='/api/screen'){
          const snapshot = data;
          const rows=await universe(snapshot);
          if(snapshot!==data)return send({problem:'收盘数据已更新，请刷新页面。'},409);
          const result=screen(snapshot,rows,input);
          return send(result);
        }
        if(req.url==='/api/research'){
          const id = input?.id;
          if(!stocks.has(id))return send({},404);
          const snapshot=data;
          const result=await reports(id,()=>research(snapshot,id,loadBars));
          if(data!==snapshot)return send({problem:'收盘数据已更新，请刷新页面。'},409);
          return send(result);
        }
        if(req.url==='/api/positions'){
          if(!monitor)return send({problem:'持仓解密失败，请使用原 Windows 账户启动看板。'},503);
          if(!['status','add','edit','remove','trade','correct','void'].includes(input?.op))return send({},400);
          try{
            const result=await monitor.request(input);
            if(input.op==='status'){
              result.checkpoints=checkpoints?.status()??{warning:preview?'预览模式不执行监控':'节点记录解密失败，节点监控未启动'};
              try{result.review=await portfolioReview(result,data)}
              catch{result.reviewError='持仓复盘暂不可用，交易明细仍可查看。'}
            }
            return send(result);
          }catch{return send({problem:'持仓未保存，请检查本机加密存储。'},503)}
        }
        if(!['status','enable','retry','disable'].includes(input?.op))return send({},400);
        try{return send(await push(data,input.op,input))}catch{return send({problem:'无法保存本机加密配置，请检查系统权限及推送记录。'},503)}
      }
      if(req.url==='/api/flow'&&req.method==='GET')return send(flow?.status()??{active:false,warning:'预览模式不采集盘中资金。'});
      if(req.url==='/api/status'){
        const national=await statusCache('national',async()=>(await nationalSnapshot())?.updated);
        return send({date:data.date,research:true,updated:data.updated,national});
      }
      if(req.url==='/api/update'&&req.method==='POST'&&req.headers['x-local']==='1'){
        await check();await deliver();return send({date:data.date,updated:data.updated});
      }
      if(req.url.startsWith('/api/stock/')){
        const id=req.url.slice(11),s=stocks.get(id);
        if(!s)return send({},404);
        const snapshot=data,{date}=snapshot;
        const bars=await loadBars(s,snapshot);
        const result={bars,date,analysis:analyse(bars)};
        if(snapshot!==data)return send({},409);
        return send(result);
      }
      send({},404);
    }catch(e){console.error(e.message);send({error:'数据暂不可用'},503)}
  });
  server.listen(port,'127.0.0.1',()=>console.log(`http://127.0.0.1:${port}`));
  async function tick(initial=false){
    const now=clock(),day=now.slice(0,10),time=now.slice(11,16);
    if((day>data.date || !data.unified || data.plan?.version!==3||data.plan.risk?.originalCap==null || data.plan.incomplete || data.strategy.policy?.missing.length) && (initial || (time>='15:10' && ![0,6].includes(new Date(day).getUTCDay()))))await check().catch(err=>console.warn(err.message));
    if(day===data.date && time>='15:10'){
      void aistock({op:'daily'}).catch(()=>console.warn('阶段跟踪未启动'));
      void flow.afterClose(data).catch(()=>console.warn('盘后资金榜未通过校验'));
      await deliver();
    }
    const national=await nationalSnapshot();
    const due=day===data.date&&time>='15:10'&&Date.parse(now)-Date.parse(national?.updated+'Z')>=3600000;
    if(national?.asOf!==data.date||national.missing.length||due){
      void refreshNational().catch(err=>console.warn('国家队跟踪',err.message));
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



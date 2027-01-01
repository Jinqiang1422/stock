import {dsaApi} from './src/dsa/api.mjs';
import {createCodex} from './src/codex.mjs';
import {current} from './src/publication.mjs';
import {closeReadyAt,tradingDay} from './src/calendar.mjs';
import {publish,webPageFor,bookRevision} from './src/dashboard.mjs';
import {requestCache,revision,refreshQueue} from './src/snapshots.mjs';
import {createFlowMonitor,createQuoteService} from './src/flow.mjs';
import {access} from 'node:fs/promises';
import {barsFor} from './src/research.mjs';
import {createDecisions} from './src/decision-service.mjs';
import {clock,pathTo} from './src/runtime.mjs';
import {refresh} from './src/market.mjs';
import {localServer} from './src/http.mjs';
import {marketApi} from './src/api-market.mjs';
import {researchApi} from './src/api-research.mjs';
import {portfolioApi} from './src/api-portfolio.mjs';
import {notifications} from './src/api-notifications.mjs';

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
let active=await startup();
const state=()=>active,market=()=>active.data;
async function install(snapshot,expected){
  const next=await publish(snapshot,expected);
  active=marketState(next);
}
function loadBars(stock,snapshot){
  const cache=active.history;
  if(snapshot!==market())return barsFor(stock,snapshot);
  return cache(stock.id,()=>barsFor(stock,snapshot));
}
const check=refreshQueue(async force=>{
  const base=market();
  const snapshot=await refresh(force,{last:base});
  if(snapshot!==base)await install(snapshot,base.viewId);
});
if(build){
  if(market().exportPending)throw Error("离线导出待重试");
}else{
  const preview=process.argv.includes('--preview');
  const port=Number(process.env.PORT||5188);
  const {get,post,listen}=localServer({port,state,pageFor:webPageFor});
  const {storage,notify,bound,deliver}=await notifications({post,preview,market});
  const flow=preview?null:await createFlowMonitor({stocks:()=>market().stocks,universeDate:()=>market().date,universeRevision:()=>market().revision});
  const getQuotes=createQuoteService({live:()=>flow?.live()??{}});
  const health=()=>studio.health();
  const common={post,preview,market,storage,notify,flow,getQuotes,loadBars};
  let decisions;
  const {radar,monitor,checkpoints,morning,bulletins}=await portfolioApi({...common,evidence:id=>decisions?.evidence(id),state,health,bound,close:async day=>{
    const data=market();
    if(data.date!==day||data.plan?.version!==3||data.plan.risk?.originalCap==null||data.plan?.incomplete||data.strategy.policy?.missing.length)await check();
    if(market().date===day)await deliver();
    return market();
  }});
  const codex=createCodex();
  const {sequoia,automation,studio,aistock,strongScan,technical}=await researchApi({...common,monitor,codex});
  const bridge=dsaApi({...common,monitor,studio,codex,health});
  decisions=createDecisions({...common,technical,monitor,checkpoints,studio,bridge});
  void decisions.tick();
  setInterval(decisions.tick,15000).unref();
  marketApi({post,get,market,check,deliver,loadBars,install,flow,sequoia,aistock,health});
  listen();
  // Only the background job, never a page request, consumes external CLI updates.
  const pointer=()=>revision([pathTo('data/active.json')],true);
  let lastPointer,syncing=false;
  setInterval(async()=>{
    if(syncing||check.busy())return;
    syncing=true;
    try{
      const key=await pointer();
      if(lastPointer!==key){
        const {market:published,manifest,recovered}=await current();
        if(recovered||manifest?.viewId!==market().viewId)await install(published,manifest?.viewId??null);
        lastPointer=key;
      }else if(market().exportPending||await bookRevision()!==market().bookVersion){
        await install(market(),market().viewId);
      }
    }catch(e){console.warn('更新已发布数据失败',e.message)}
    finally{syncing=false}
  },15000);
  async function tick(initial=false){
    const data=market(),now=clock(),day=now.slice(0,10),time=now.slice(11,16);
    if((day>data.date || !data.unified || data.plan?.version!==3||data.plan.risk?.originalCap==null || data.plan.incomplete || data.strategy.policy?.missing.length) && (initial || (time>=closeReadyAt && tradingDay(day))))await check().catch(err=>console.warn(err.message));
    if(day===market().date && time>=closeReadyAt){
      void strongScan.daily();
      void aistock({op:'daily'}).catch(()=>console.warn('阶段跟踪未启动'));
      void flow.afterClose(market()).catch(()=>console.warn('盘后资金榜未通过校验'));
      await deliver();
    }
  }
  if(!preview&&radar){void radar.tick();setInterval(radar.tick,30000)}
  if(!preview && monitor){void monitor.tick();setInterval(monitor.tick,15000)}
  if(!preview){
    const updateStudio=()=>{
      void studio.capture();
      void automation?.tick().catch(()=>console.warn('研究提醒暂未完成'));
    };
    updateStudio();setInterval(updateStudio,15000);
    if(sequoia){
      const scan=()=>sequoia.tick().catch(()=>console.warn('Sequoia-X 定时扫描未启动'));
      scan();setInterval(scan,60000);
    }
    void flow.tick();setInterval(flow.tick,10000);
    if(checkpoints){void checkpoints.tick();setInterval(checkpoints.tick,5000)}
    if(bulletins){
      const check=()=>bulletins.tick().catch(()=>console.warn('持仓公告核查未完成'));
      check();setInterval(check,60000);
    }
    if(morning){void morning.tick();setInterval(morning.tick,2000)}
    tick(true);
    setInterval(tick,5*60000);
  }
}

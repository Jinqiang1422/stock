import http from 'node:http';
import {pageCache,acceptsGzip} from './src/snapshots.mjs';
import {createFlowMonitor} from './src/flow.mjs';
import {createSequoia} from './src/sequoia.mjs';
import {createCheckpoints,schedule} from './src/checkpoints.mjs';
import {pulseSnapshot,fillPulse} from './src/pulse-store.mjs';
import { createRadar } from './src/radar.mjs';
import { research, screen, universe } from './src/research.mjs';
import {aiScreen} from './src/ai-screen.mjs';
import {evidence} from './src/evidence.mjs';
import {createAistock} from './src/aistock4a.mjs';
import {following} from './src/calendar.mjs';
import {createMonitor} from './src/monitor.mjs';
import {portfolioReview} from './src/portfolio.mjs';
import {fiveMinuteBars} from './src/signals.mjs';
import {nationalSnapshot,updateNational} from './src/national.mjs';
import {createUnlocks} from './src/unlocks.mjs';
import {makePush,encryptedStore} from './src/feishu.mjs';
import {readFile,writeFile,rename} from 'node:fs/promises';
import {clock,refresh,daily,pathTo} from './src/market.mjs';
import {adjusted,analyse,report} from './src/model.mjs';

const raw=async file=>readFile(pathTo(file),'utf8');
let data=report(JSON.parse(await raw('data/market.json'))), running, lastCheck=0;
const cache=new Map();
function publicData(d){
  const {history,analysis,picks,stocks,plan,...rest}=d;
  const selected=obj=>Object.fromEntries(picks.map(id=>[id,obj[id]]));
  return {...rest,schedule,targetDate:following(d.date).toISOString().slice(0,10),picks,history:Object.fromEntries(picks.map(id=>[id,adjusted(history[id])])),analysis:selected(analysis),stocks,verified:Object.keys(history).length,qualified:Object.values(analysis).filter(x=>x?.eligible).length};
}
async function localTest(date){
  const test=await raw('data/backtest.json').then(JSON.parse).catch(()=>null);
  return test?.end<=date&&[2,3].includes(test.version)?test:null;
}
const assets=['index.html','style.css','app.js','national.js','pulse.js','flow.js','sequoia.js','ai-screen.js','aistock4a.js','navigation.js'].map(f=>'public/'+f);
const pageFor=pageCache([...assets,'data/backtest.json','data/national.json'].map(pathTo),document);
async function document(snapshot){
  const [html,css,js,nationalJs,pulseJs,flowJs,sequoiaJs,aiJs,stageJs,navJs]=await Promise.all(assets.map(raw));
  const backtest=await localTest(snapshot.date);
  const national=await nationalSnapshot();
  const page=publicData(snapshot);
  page.pulse=await pulseSnapshot(snapshot,backtest);
  if(national?.asOf<=snapshot.date)page.national=national;
  if (backtest) page.backtest=backtest;
  return html.replace('/*CSS*/',()=>css).replace('/*DATA*/',()=>JSON.stringify(page).replaceAll('<','\\u003c')).replace('/*NATIONAL*/',()=>nationalJs).replace('/*PULSE*/',()=>pulseJs).replace('/*FLOW*/',()=>flowJs).replace('/*JS*/',()=>[sequoiaJs,aiJs,stageJs,navJs,js].join('\n'));
}
let publishing=Promise.resolve();
function publish(){
  publishing=publishing.catch(()=>{}).then(async()=>{
    const {html}=await pageFor(data,true);
    await writeFile(pathTo('data/index.tmp'),html);
    await rename(pathTo('data/index.tmp'),pathTo('index.html'));
  });
  return publishing;
}
async function refreshNational(force=false){
  const snapshot=await updateNational(data.date,force);
  if(snapshot.asOf===data.date)await publish();
  return snapshot;
}
async function check(){
  if(running)return running;
  if(Date.now()-lastCheck<30000)return;
  running=refresh().then(async snapshot=>{
    if(snapshot.date!==data.date || snapshot.updated!==data.updated || data.plan?.version!==3 || data.plan.incomplete || data.strategy.policy?.missing.length){data=report(snapshot);cache.clear();await publish()}
    lastCheck=Date.now();
  }).finally(()=>{running=null});return running;
}
await publish();
if(!process.argv.includes('--build')){
  const preview = process.argv.includes('--preview');
  const flow=preview?null:await createFlowMonitor({stocks:()=>data.stocks,universeDate:()=>data.date});
  const push = preview ? async () => false : await makePush();
  const sequoia=await createSequoia({preview,send:text=>push(data,'holdings',{text})}).catch(()=>null);
  const radar = await createRadar({
    storage:preview ? {load:async()=>null,save:async()=>{}} : encryptedStore(pathTo('data/radar.local')),
    market:()=>data
  }).catch(()=>null);
  const reports = new Map();
  const unlocks=createUnlocks();
  const monitor=await createMonitor({
    storage:preview ? {load:async()=>null,save:async()=>{}} : encryptedStore(pathTo('data/positions.local')),
    marketDate:()=>data.date,getBars:fiveMinuteBars,marketCap:()=>data.strategy.cap,
    notify:text=>push(data,'holdings',{text}),bound:()=>push(data,'bound'),stocks:()=>data.stocks
  }).catch(()=>null);
  const aistock=createAistock({market:()=>data,positions:()=>monitor?.positions(),preview});
  const deliver=()=>push(data).catch(()=>console.warn('飞书推送状态保存失败，请打开推送设置核对。'));
  const checkpoints=preview?null:await createCheckpoints({
    storage:encryptedStore(pathTo('data/checkpoints.local')),market:()=>data,
    positions:()=>monitor?.positions()??null,watchIds:()=>radar?.watchIds()??[],
    close:async day=>{
      if(data.date!==day||data.plan?.version!==3||data.plan?.incomplete||data.strategy.policy?.missing.length)await check();
      if(data.date===day)await deliver();
      return data;
    }
  }).catch(()=>null);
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
        if(compressed)res.setHeader('Content-Encoding','gzip');
        res.end(compressed?page.gzip:page.html);return;
      }
      if(['/api/evidence','/api/aistock4a','/api/sequoia','/api/feishu','/api/positions','/api/research','/api/screen','/api/ai-screen','/api/radar','/api/unlocks','/api/national','/api/pulse'].includes(req.url)){
        if(req.method!=='POST'||req.headers['x-local']!=='1'||req.headers.origin!=='http://'+req.headers.host||req.headers['content-type']!=='application/json')return send({},403);
        let body='';req.setEncoding('utf8');
        for await(const chunk of req){body+=chunk;if(body.length>(req.url==='/api/aistock4a'?96000:2048))return send({},413)}
        let input;try{input=JSON.parse(body)}catch{return send({},400)}
        if(req.url==='/api/evidence'){
          const snapshot=data;
          if(input?.date!==snapshot.date)return send({problem:'收盘数据已更新，请刷新页面。'},409);
          if(!Array.isArray(input.ids)||!input.ids.length||input.ids.length>60||
             input.ids.some(id=>!snapshot.stocks.some(s=>s.id===id)))return send({},400);
          const [stage,sx]=await Promise.all([
            aistock({op:'summary'}).catch(()=>null),
            sequoia?.request({op:'status'}).catch(()=>null)
          ]);
          if(snapshot!==data)return send({problem:'收盘数据已更新，请刷新页面。'},409);
          return send(evidence(snapshot.date,new Set(input.ids),{stage,sx,flow:flow?.status()}));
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
            const result=await pulseSnapshot(snapshot,await localTest(snapshot.date));
            await publish();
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
          const result = screen(snapshot,await universe(snapshot),input);
          return send(result);
        }
        if(req.url==='/api/research'){
          const id = input?.id;
          if(!data.stocks.some(s=>s.id===id))return send({},404);
          const cached=reports.get(id);
          if(cached?.date===data.date && cached.expires>Date.now())return send(await cached.value);
          if(reports.size>=80)reports.delete(reports.keys().next().value);
          const value=research(data,id);
          reports.set(id,{date:data.date,expires:Date.now()+60000,value});
          try{return send(await value)}catch(err){reports.delete(id);throw err}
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
      if(req.url==='/api/status')return send({date:data.date,research:true,national:(await nationalSnapshot())?.updated});
      if(req.url==='/api/update'&&req.method==='POST'&&req.headers['x-local']==='1'){
        await check();await deliver();return send({date:data.date,updated:data.updated});
      }
      if(req.url.startsWith('/api/stock/')){
        const id=req.url.slice(11),s=data.stocks.find(s=>s.id===id);
        if(!s)return send({},404);
        const date=data.date;
        if(!cache.has(id)){
          const bars=data.history[id]?adjusted(data.history[id]):await daily(id,date);
          if(data.date!==date||Math.abs(bars.at(-1)[2]-s.close)>.006)throw Error('收盘数据不一致');
          cache.set(id,{bars,date,analysis:analyse(bars)});
        }
        return send(cache.get(id));
      }
      send({},404);
    }catch(e){console.error(e.message);send({error:'数据暂不可用'},503)}
  });
  server.listen(port,'127.0.0.1',()=>console.log(`http://127.0.0.1:${port}`));
  async function tick(initial=false){
    const now=clock(),day=now.slice(0,10),time=now.slice(11,16);
    if((day>data.date || data.plan?.version!==3 || data.plan.incomplete || data.strategy.policy?.missing.length) && (initial || (time>='15:10' && ![0,6].includes(new Date(day).getUTCDay()))))await check().catch(err=>console.warn(err.message));
    if(day===data.date && time>='15:10')await deliver();
    const national=await nationalSnapshot();
    const due=day===data.date&&time>='15:10'&&Date.parse(now)-Date.parse(national?.updated+'Z')>=3600000;
    if(national?.asOf!==data.date||national.missing.length||due){
      void refreshNational().catch(err=>console.warn('国家队跟踪',err.message));
    }
  }
  if(radar){void radar.tick();setInterval(radar.tick,30000)}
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



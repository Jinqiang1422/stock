import {groups as researchServices} from './dsa/api.mjs';
import {readFile} from 'node:fs/promises';
import {revision,pageCache} from './snapshots.mjs';
import {phase} from './lens.mjs';
import {pulseArchive,pulseSnapshot} from './pulse-store.mjs';
import {digest,readJson,saveJson} from './storage.mjs';
import {identify,commitView} from './publication.mjs';
import {schedule} from './checkpoints.mjs';
import {calendarThrough,following} from './calendar.mjs';
import {adjusted,report} from './model.mjs';
import {reviewArchive,archiveKeys} from './backtest.mjs';
import {swingTrack} from './swing-track.mjs';
import {pathTo} from './runtime.mjs';

const raw=file=>readFile(pathTo(file),'utf8');
function publicData(d){
  const {date,updated,indices,strategy,history,analysis,picks,stocks}=d;
  const selected=obj=>Object.fromEntries(picks.map(id=>[id,obj[id]]));
  return {revision:d.revision,decisionId:d.decisionId,viewId:d.viewId,date,updated,indices,strategy,incomplete:!!d.plan?.incomplete,schedule,calendarThrough,targetDate:following(d.date).toISOString().slice(0,10),picks,history:Object.fromEntries(picks.map(id=>[id,adjusted(history[id])])),analysis:selected(analysis),stocks,verified:Object.keys(history).length,qualified:Object.values(analysis).filter(x=>x?.eligible).length};
}
// Keep industry membership for evidence, without the full factor table for each stock.
export function marketOverview({groups,stockWeights,sectors,...rest}){
  return {...rest,phase:phase(rest.trend),sectors:sectors.map(({leaders,topics,...sector})=>({
    ...sector,leaders:leaders.map(({id,relative})=>({id,relative}))
  }))};
}

export async function localTest(date){
  const test=await raw('data/backtest.json').then(JSON.parse).catch(()=>null);
  return test?.end<=date&&[2,3,4].includes(test.version)?test:null;
}

const scripts=['pulse','flow','sequoia','serenity','ai-screen','strong-start','aistock4a','technical','navigation','decisions','app','positions','research','studio','live'];
const assets=['index.html','style.css',...scripts.map(s=>s+'.js')].map(f=>'public/'+f);
const researchGroups=researchServices.filter(group=>!['accounts','chips'].includes(group));
const modules=researchGroups.map(g=>'public/dsa/'+g+'.js');
const sources=[...assets,...modules].map(pathTo);
const json=value=>JSON.stringify(value).replaceAll('<','\\u003c');

async function reviewFor(book){
  if(!book)return null;
  const keys=archiveKeys(book);
  if(!keys.length)return reviewArchive(book);
  const files=[
    ...['backtest','model','rules','risk','history','review','strategy','calendar'].map(n=>pathTo('src/'+n+'.mjs')),
    ...keys.map(k=>pathTo('data/replay/'+k+'.gz'))
  ];
  const file=pathTo('data/review-cache.json');
  const source=digest(book);
  const signature=async()=>digest([source,await revision(files,true)]);
  const [key,cache]=await Promise.all([signature(),readJson(file).catch(()=>null)]);
  if(key===cache?.key&&cache.result?.comparison?.research&&digest(cache.result)===cache.digest)return cache.result;
  const result=await reviewArchive(book);
  if(key!==await signature())throw Error('回测日线已变化，请重试');
  if(result?.comparison?.research)await saveJson(file,{key,digest:digest(result),result}).catch(()=>console.warn('回测缓存未保存'));
  return result;
}

export const bookRevision=()=>revision([pathTo('data/backtest.json')],true);
const prepared=new WeakMap();
export async function prepareView(snapshot){
  const data=prepared.get(snapshot)??report(await identify(snapshot));
  const version=await bookRevision();
  const backtest=await localTest(data.date);
  const archive=pulseArchive(data);
  const [pulse,review,tracking]=await Promise.all([
    pulseSnapshot(data,backtest?.version===4?backtest:null,archive),
    reviewFor(backtest).catch(e=>{console.warn('回测档案未通过校验',e.message);return null}),
    swingTrack(data).catch(()=>({unavailable:true,rows:[]}))
  ]);
  if(version!==await bookRevision())throw Error('回测档案已更新，请重试');
  const overview=marketOverview(pulse);
  const viewId=digest([data.decisionId,data.updated,overview,review,tracking]);
  const view={...data,viewId,bookVersion:version,overview,tracking,archive};
  const page=publicData(view);
  page.backtestEnd=review?.end;
  page.pulse=overview;
  if(tracking){
    const {archive,...publicTracking}=tracking;
    page.tracking=publicTracking;
  }else page.tracking=null;
  page.stocks=page.stocks.map(s=>[s.id,s.name,s.close,s.pct,s.amount,s.volume,s.turn,s.open,s.high,s.low]);
  view.payload={DATA:json(page),TEST:json(review)};
  prepared.set(view,data);
  return view;
}

async function render(snapshot,asset){
  const [html,css,...js]=await Promise.all(assets.map(raw));
  const parts={CSS:css,...snapshot.payload,JS:js.join('\n')};
  parts.JS=`(()=>{ 'use strict';\n${parts.JS}\nroute();\n})();`;
  if(asset){
    const page=JSON.parse(parts.DATA),{stocks,pulse,strategy,picks}=page;
    const visible=new Set([...picks,...pulse.sectors.flatMap(g=>(g.risers??[]).map(r=>r.id)),...(strategy.originalPicks??[]),...(strategy.robustPicks??[])]);
    page.researchModules=Object.fromEntries(await Promise.all(modules.map(async(file,i)=>{
      const body=await raw(file).catch(()=>null);
      return [researchGroups[i],body?asset('export default '+body,'js'):null];
    })));
    page.files={stocks:asset(json(stocks)),pulse:asset(json(pulse)),backtest:asset(parts.TEST)};
    page.changes=stocks.filter(s=>s[5]>0).map(s=>s[3]);
    page.stocks=stocks.filter(([id],i)=>!i||visible.has(id));
    page.pulse={...pulse,sectors:pulse.sectors.map(({name,excess,leaders})=>({
      name,excess,leaders:leaders.filter(s=>visible.has(s.id))
    })).filter((g,i)=>i<3||g.leaders.length)};
    parts.DATA=json(page);
    parts.TEST='null';
    const url=asset(parts.JS,'js');
    parts.JS=`<script src="${url}" onerror="document.getElementById('content').textContent='页面资源已更新或读取失败，请刷新。'"></script>`;
  }else parts.JS=`<script>${parts.JS}</script>`;
  return html.replace(/\/\*(CSS|DATA|TEST|JS)\*\//g,(_,key)=>parts[key]);
}
export const pageFor=pageCache(sources,snapshot=>render(snapshot),250);
export const webPageFor=pageCache(sources,render,250);

export async function publish(snapshot,expected){
  const data=await prepareView(snapshot);
  const {html}=await pageFor(data);
  return commitView(data,html,expected);
}

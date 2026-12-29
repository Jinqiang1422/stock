import {readFile,writeFile,rename,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {pageCache} from './snapshots.mjs';
import {pulseSnapshot} from './pulse-store.mjs';
import {schedule} from './checkpoints.mjs';
import {following} from './calendar.mjs';
import {adjusted} from './model.mjs';
import {swingTrack} from './swing-track.mjs';
import {pathTo} from './market.mjs';

const raw=file=>readFile(pathTo(file),'utf8');
function publicData(d){
  const {date,updated,indices,strategy,history,analysis,picks,stocks}=d;
  const selected=obj=>Object.fromEntries(picks.map(id=>[id,obj[id]]));
  return {date,updated,indices,strategy,incomplete:!!d.plan?.incomplete,schedule,targetDate:following(d.date).toISOString().slice(0,10),picks,history:Object.fromEntries(picks.map(id=>[id,adjusted(history[id])])),analysis:selected(analysis),stocks,verified:Object.keys(history).length,qualified:Object.values(analysis).filter(x=>x?.eligible).length};
}
// Keep industry membership for evidence, without the full factor table for each stock.
export function marketOverview({groups,stockWeights,sectors,...rest}){
  return {...rest,sectors:sectors.map(({leaders,topics,...sector})=>({
    ...sector,leaders:leaders.map(({id,relative})=>({id,relative}))
  }))};
}

export async function localTest(date){
  const test=await raw('data/backtest.json').then(JSON.parse).catch(()=>null);
  return test?.end<=date&&[2,3,4].includes(test.version)?test:null;
}

const scripts=['pulse','flow','sequoia','serenity','ai-screen','aistock4a','navigation','app','positions','research','live'];
const assets=['index.html','style.css',...scripts.map(s=>s+'.js')].map(f=>'public/'+f);
const sources=[...assets,'data/backtest.json'].map(pathTo);
const json=value=>JSON.stringify(value).replaceAll('<','\\u003c');

async function render(snapshot){
  const [[html,css,...js],backtest]=await Promise.all([
    Promise.all(assets.map(raw)),localTest(snapshot.date)
  ]);
  const page=publicData(snapshot);
  page.pulse=marketOverview(await pulseSnapshot(snapshot,backtest?.version===4?backtest:null));
  page.tracking=await swingTrack(snapshot).catch(()=>({unavailable:true,rows:[]}));
  // One self-contained document for HTTP and file://. No executable quote literals.
  page.stocks=page.stocks.map(s=>[s.id,s.name,s.close,s.pct,s.amount,s.volume,s.turn,s.open,s.high,s.low]);
  const parts={CSS:css,DATA:json(page),TEST:json(backtest),JS:js.join('\n')};
  return html.replace(/\/\*(CSS|DATA|TEST|JS)\*\//g,(_,key)=>parts[key]);
}
export const pageFor=pageCache(sources,render,250);

let publishing=Promise.resolve();
export function publish(snapshot){
  publishing=publishing.catch(()=>{}).then(async()=>{
    const {html}=await pageFor(snapshot,true);
    const file=pathTo('data/index.'+randomUUID()+'.tmp');
    try{
      await writeFile(file,html);
      await rename(file,pathTo('index.html'));
    }finally{await rm(file,{force:true})}
  });
  return publishing;
}

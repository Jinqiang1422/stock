import {mkdir,readFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {setTimeout as wait} from 'node:timers/promises';
import {pathTo} from './market.mjs';
import {atomicWrite,digest,hashBytes,readJson,saveJson} from './storage.mjs';

const file=name=>pathTo('data/'+name);
const active=file('active.json'),previous=file('previous.json');
const algorithm=Promise.all(['model','rules','risk','strategy','history','policy','fundamentals','calendar']
  .map(name=>readFile(pathTo('src/'+name+'.mjs'),'utf8'))).then(digest);

export async function identify({date,updated,indices,stocks,history,unified,plan}){
  if(!/^\d{4}-\d\d-\d\d$/.test(date)||!stocks?.length||!history||!indices?.length||
    indices.some(i=>i.date!==date)||plan&&plan.date!==date||
    new Set(stocks.map(s=>s.id)).size!==stocks.length||stocks.some(s=>!s.id||!(s.close>0)))
    throw Error('收盘快照未通过完整性校验');
  if(unified===1&&(indices.length!==4||stocks.length<4000||stocks.some(s=>typeof s.traded!=='boolean'||
    !Number.isFinite(s.pct)||!Number.isSafeInteger(s.volume)||s.volume<0||s.traded!==(s.volume>0))||
    (plan?.total!=null&&plan.total!==stocks.length)))throw Error('收盘股票池不完整');
  const revision=digest([date,unified,indices,stocks]);
  const decisionId=digest([revision,history,plan,await algorithm]);
  return {date,updated,indices,stocks,history,unified,plan,revision,decisionId};
}

async function pointed(manifest){
  const {marketFile,revision,decisionId,date}=manifest;
  if(!/^versions\/[a-f0-9]{64}\/market\.json$/.test(marketFile))throw Error('收盘路径无效');
  const raw=await readFile(file(marketFile));
  const market=JSON.parse(raw);
  if(!/^[a-f0-9]{64}$/.test(manifest.viewId))throw Error('展示版本无效');
  if(market.revision!==revision||market.decisionId!==decisionId||market.date!==date||
     marketFile!=='versions/'+hashBytes(raw)+'/market.json')throw Error('收盘版本校验失败');
  return market;
}
export async function current({allowEmpty=false}={}){
  try{
    const manifest=await readJson(active);
    return {manifest,market:await pointed(manifest)};
  }catch(error){
    try{
      const manifest=await readJson(previous);
      return {manifest,market:await pointed(manifest),recovered:true};
    }catch{
      // On a first installation both pointers can reference the same close.
      // The compatibility copy may repair it only when its bytes match a committed path.
      for(const pointer of [active,previous]){
        const manifest=await readJson(pointer).catch(()=>null);
        if(!manifest?.marketFile)continue;
        const raw=await readFile(file('market.json')).catch(()=>null);
        if(!raw||manifest.marketFile!=='versions/'+hashBytes(raw)+'/market.json')continue;
        const market=JSON.parse(raw);
        if(market.revision===manifest.revision&&market.decisionId===manifest.decisionId&&market.date===manifest.date)
          return {manifest,market,recovered:true};
      }
      const exists=name=>readFile(name).then(()=>true,e=>e.code!=='ENOENT');
      if(error.code!=='ENOENT'||await exists(active)||await exists(previous))throw error;
      try{return {market:await readJson(file('market.json')),manifest:null}}
      catch(e){if(allowEmpty&&e.code==='ENOENT')return {manifest:null};throw e}
    }
  }
}
export const readMarket=async()=>(await current()).market;

// A local pipe is released by the OS even if a publisher exits mid-commit.
const key='zhishi-'+digest(active.toLowerCase()).slice(0,24);
const pipe=process.platform==='win32'?'\\\\.\\pipe\\'+key:'\0'+key;
async function exclusive(run){
  const lock=createServer(s=>s.destroy());
  for(let n=0;;n++){
    try{
      await new Promise((resolve,reject)=>{
        lock.once('error',reject);
        lock.listen(pipe,()=>{lock.off('error',reject);resolve()});
      });
      break;
    }catch(e){
      if(e.code!=='EADDRINUSE'||n>=100)throw e;
      await wait(50);
    }
  }
  try{return await run()}finally{lock.close()}
}

// Keep yesterday's published identity across today's retries and same-day revisions.
function swingIdentity({date,revision,decisionId,swingDigest}){
  return {date,revision,decisionId,swingDigest};
}
async function priorSwing(manifest,date){
  if(!manifest)return null;
  if(manifest.date<date)return swingIdentity(manifest);
  if(manifest.date!==date)return null;
  if('priorSwing' in manifest)return manifest.priorSwing;
  const legacy=await readJson(previous).catch(()=>null);
  return legacy?.date<date?swingIdentity(legacy):null;
}
export async function publishedSwing(date){
  return priorSwing(await readJson(active).catch(()=>null),date);
}

export async function commitView(data,html,expected){
  const {date,updated,indices,stocks,history,unified,plan,revision,decisionId,viewId}=data;
  const market={date,updated,indices,stocks,history,unified,plan,revision,decisionId};
  const contents=JSON.stringify(market);
  const folder='versions/'+hashBytes(contents);
  const next={date,updated,revision,decisionId,viewId,marketFile:folder+'/market.json'};
  return exclusive(async()=>{
    let old=await readJson(active).catch(()=>null),recovered=false;
    if(!old||old.viewId!==expected||old.marketFile!==next.marketFile||old.revision!==revision||old.decisionId!==decisionId||old.date!==date){
      ({manifest:old,recovered}=await current({allowEmpty:expected===null}));
    }else if(hashBytes(await readFile(file(next.marketFile)).catch(()=>''))!==folder.slice(9)){
      // A previously verified version was lost while the candidate was being prepared.
      await atomicWrite(file(next.marketFile),contents);
    }
    if((old?.viewId??null)!==expected||old?.date>date)throw Error('收盘数据已更新，放弃过期任务');
    next.priorSwing=await priorSwing(old,date);
    next.swingDigest=data.tracking?.archive?digest(data.tracking.archive):null;
    if(old?.marketFile!==next.marketFile||recovered){
      await mkdir(file(folder),{recursive:true});
      await atomicWrite(file(next.marketFile),contents);
      if(old&&!recovered)await saveJson(previous,old);
    }
    if(recovered||old?.viewId!==viewId||old?.swingDigest!==next.swingDigest)await saveJson(active,next);
    // The pointer is authoritative. Legacy files and the offline page are repairable exports.
    const swing=data.tracking?.archive??{date,revision,decisionId,gap:true,rows:[],pending:[]};
    const exports=[
      ['market.json',contents],['pulse-'+date+'.json',data.archive],['swing-'+date+'.json',swing]
    ];
    const repair=async(name,value)=>{
      const contents=typeof value==='string'?value:JSON.stringify(value);
      if(await readFile(file(name),'utf8').catch(()=>null)!==contents)await atomicWrite(file(name),contents);
    };
    const results=await Promise.allSettled([
      ...(!old?[saveJson(previous,next)]:[]),
      ...exports.filter(([,value])=>value).map(([name,value])=>repair(name,value)),
      atomicWrite(pathTo('index.html'),html)
    ]);
    data.exportPending=results.some(r=>r.status==='rejected');
    if(data.exportPending)console.warn('部分导出失败，已保留当前版本，待重新构建。');
    return data;
  });
}

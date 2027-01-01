import {createTechnical} from './technical.mjs';
import {requestCache,revision} from './snapshots.mjs';
import {publishedSwing} from './publication.mjs';
import {digest,readJson} from './storage.mjs';
import {pathTo} from './runtime.mjs';

async function previousQuotes(snapshot,cache){
  const days=snapshot.plan?.sessionDates;
  if(!days?.length||days.at(-1)!==snapshot.date||days.length<2)return null;
  const day=days.at(-2),file=pathTo('data/pulse-'+day+'.json');
  const version=()=>revision([pathTo('data/active.json'),pathTo('data/previous.json'),file],true);
  const stamp=await version();
  return cache(snapshot.date+stamp,async()=>{
    const prior=await publishedSwing(snapshot.date);
    if(prior?.date!==day||!prior.revision||!prior.decisionId)throw Error('缺少上一交易日版本');
    const p=await readJson(file);
    if(await version()!==stamp)throw Error('上期行情已更新');
    return p.date===day&&p.revision===prior.revision&&p.decisionId===prior.decisionId?p.quotes:null;
  });
}

export function technicalService({market,strongScan,sequoia,aistock,flow,preview},project=createTechnical){
  const reads=requestCache(2,0),updates=requestCache(1,0),previous=requestCache(2);
  let cached;
  async function load(snapshot){
    const [strong,sx,job,quotes]=await Promise.all([
      strongScan.request('status').catch(()=>null),
      sequoia?.request({op:'status'}).catch(()=>null),
      aistock({op:'technical'}).catch(()=>null),
      previousQuotes(snapshot,previous).catch(()=>null)
    ]);
    if(snapshot!==market())return null;
    const stage=job?.data,scan=sx?.market,start=strong?.result;
    if(cached?.snapshot!==snapshot||cached.stage!==stage||cached.scan!==scan||cached.start!==start||cached.quotes!==quotes){
      cached={snapshot,stage,scan,start,quotes,index:project(snapshot,{stage,sx,strong,quotes})};
    }
    const {index}=cached,{ready}=index;
    const partial=ready.scan&&index.scanPartial;
    const sources={
      start:{ready:ready.start,running:!!strong?.running,date:start?.date,updated:start?.updated,
        total:start?.funnel?.verified,missing:start?.missing?.map(r=>r.id)??[],
        error:!strong?'启动记录读取失败':preview?'':strong.problem||''},
      scan:{ready:ready.scan,running:!!sx?.busy,date:scan?.day,updated:scan?.scannedAt??(sx?.last?.op==='scan'&&!sx.last.note?sx.last.when:null),
        total:scan?.covered,excluded:ready.scan?scan.excluded?.length:null,error:!sx?'形态记录读取失败':!sx.installed?'形态组件未安装':
          !ready.scan&&sx.config?.source&&sx.config.source!=='tickflow'?'仅 TickFlow 支持统一收盘快照，请检查形态扫描设置':
          sx.failure||(!sx.busy&&sx.last?.op==='scan'&&sx.last.note)||''},
      stage:{ready:ready.stage,running:!!job?.status?.running,date:job?.date,updated:stage?.updated,
        total:stage?.universe,indices:stage?.indices,sectors:stage?.sectors,
        error:!job?'阶段记录读取失败':!job.installed?'阶段组件未安装':
          [...new Set([...(job.status?.failed??[]),...(stage?.failed??[])])].join('、')}
    };
    return {index,sources,partial,canRun:job?.canRun};
  }
  async function refresh(snapshot){
    const current=await load(snapshot);
    if(!current)return null;
    const {start,scan,stage}=current.sources;
    const errors={};
    const run=async(key,fn)=>{
      try{await fn()}catch{errors[key]='任务未启动，请查看原始明细'}
    };
    const work=[];
    if(!start.running&&(!start.ready||start.missing.length))work.push(run('start',()=>strongScan.request('scan')));
    if(sequoia&&!scan.running&&(!scan.ready||current.partial)){
      work.push(run('scan',()=>sequoia.request({op:'scan',closeOnly:true,revision:snapshot.revision})));
    }
    if(!stage.running&&!stage.ready){
      if(current.canRun)work.push(run('stage',()=>aistock({op:'refresh'})));
      else if(!stage.error)errors.stage='须在交易日 15:10 后取得当日收盘快照';
    }
    await Promise.all(work);
    const next=work.length?await load(snapshot):current;
    if(next)for(const [key,error] of Object.entries(errors)){
      const source=next.sources[key];
      if(!source.error&&!source.running)source.error=error;
    }
    return next;
  }
  return async (snapshot,{ids,op,signature,selection}={})=>{
    const result=op==='refresh'&&!preview?await updates(snapshot,()=>refresh(snapshot)):
      await reads(snapshot,()=>load(snapshot));
    if(!result||snapshot!==market())return null;
    const {index,sources}=result,book=flow?.forClose(snapshot.date);
    const version={revision:snapshot.revision,decisionId:snapshot.decisionId};
    if(selection)return {...index.selection(book),sources,...version};
    if(ids)return {...index.evidence(new Set(ids),book),startMissing:sources.start.missing.filter(id=>ids.includes(id)),...version};
    const data={...index.list(book),sources,preview:!!preview,...version};
    const next=digest(data);
    if(op!=='refresh'&&signature===next)return {unchanged:true,signature,date:data.date,...version};
    return {...data,signature:next};
  };
}

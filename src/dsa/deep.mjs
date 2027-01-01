import {randomUUID} from 'node:crypto';
import {clock} from '../runtime.mjs';
import {getScreenRecord} from './screen.mjs';

const roles={fundamental:'基本面',technical:'技术面',capital:'资金面',intel:'新闻与公告',risk:'风险'};
const stamp=()=>clock().slice(0,19);
const pending=new Map();
let busy=false;
function check(ctx){
  if(ctx.preview||ctx.input.consent!=='codex'||!ctx.input.configId)throw Error('请先确认调用 Codex。');
  if(ctx.market()!==ctx.snapshot)throw Error('收盘数据已更新，请重新发起研究。');
  ctx.signal.throwIfAborted();
}
async function ask(ctx,prompt,context){
  check(ctx);
  const {answer,modelName}=await ctx.codex.ask({configId:ctx.input.configId,consent:'codex',messages:[{role:'user',content:prompt}]},context,ctx.signal);
  check(ctx);return {answer,modelName};
}
async function evidence(ctx,id,withNews){
  const {studio,snapshot,flow,signal}=ctx;
  const report=await studio.request({op:'report',id},signal);
  if(!report||snapshot!==ctx.market())throw Error('行情已变化，请刷新。');
  const {name,close,pct,sector,pe,pb,turn,amountYuan}=report.stock;
  const data=flow?.forClose(snapshot.date)?.snapshot;
  const news=withNews?await studio.request({op:'news',id},signal).catch(()=>null):null;
  return {id,name,close,pct,sector,pe,pb,turn,amountYuan,date:snapshot.date,market:report.mood,industry:report.group?.lead,
    financial:report.f??null,technical:report.t??null,events:report.events?.slice(0,5).map(x=>({date:x.date,title:x.title}))??null,
    news:news?.items?.filter(x=>x.date.slice(0,10)<=snapshot.date).slice(0,3).map(({date,source,title})=>({date,source,title}))??null,
    funds:data?.universeRevision===snapshot.revision&&data?.samples>0?{at:data.at,netTopHits:data.tracked?.net?.[id]?.hits??null}:null};
}
export async function rerank(ctx){
  check(ctx);
  const {record,python,snapshot}=ctx;
  if(record.date!==snapshot.date||record.revision!==snapshot.revision)throw Error('请基于当前行情重新筛选，历史结果不混用新证据。');
  const picks=record.picks.slice(0,10),extra=[];
  for(const p of picks){check(ctx);extra.push(await evidence(ctx,p.id,true))}
  const payload={picks,hints:record.config.ranking_hints||''};
  const {prompt}=await python('prompt',payload);
  const {answer}=await ask(ctx,'按快照中 DSA 排序任务执行，只返回 JSON，不增加候选。',{task:prompt,publicEvidence:extra});
  const result=await python('rank',{...payload,response:answer});
  const names={financial:'财报',technical:'技术',events:'公告',news:'媒体',funds:'资金',industry:'行业',pe:'市盈率',pb:'市净率'};
  for(const row of result.rows){const data=extra.find(x=>x.id.slice(2)===row.code);row.missing=Object.keys(names).filter(k=>data?.[k]==null).map(k=>names[k]).join('、')||'未发现空字段'}
  return result;
}
const output='仅返回 JSON 对象，signal 为 buy、hold 或 sell 之一，confidence 为 0 到 1 的数值，reasoning 为不超过 250 字的中文，含快照日期、依据、反证与缺口。没有依据则中性并注明。';
function parse(text){
  const v=JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g,''));
  if(!['buy','sell','hold'].includes(v.signal)||!Number.isFinite(v.confidence)||v.confidence<0||v.confidence>1||typeof v.reasoning!=='string'||!v.reasoning.trim()||v.reasoning.length>1000)throw Error('观点格式无效');
  return {signal:v.signal,confidence:v.confidence,reasoning:v.reasoning};
}
async function analyze(ctx,id,mode){
  const src=await evidence(ctx,id,mode!=='local');
  const result={id,name:src.name,date:src.date,revision:ctx.snapshot.revision,at:stamp(),key:randomUUID(),mode,model:'本地公开快照',source:'知势收盘行情、财报与公告',opinions:[]};
  if(mode==='local'){
    const str=v=>Number.isFinite(v)?v.toFixed(2):'待核验';
    result.summary=`收盘 ${str(src.close)} 元，涨跌 ${str(src.pct)}%，行业 ${src.sector||'待核验'}。市盈率 ${str(src.pe)}，市净率 ${str(src.pb)}。归母净利同比 ${str(src.financial?.growth)}%，财报期 ${src.financial?.period||'待核验'}。近 30 天公告 ${src.events?.length?'见个股投研':'未取得可用标题'}。`;
    return result;
  }
  let synthesis;
  if(mode==='agents'){
    for(const [agent_name,label] of Object.entries(roles)){
      const {answer}=await ask(ctx,`独立担任${label}研究员，只分析本角色。${output}`,src);
      result.opinions.push({agent_name,...parse(answer)});
    }
    synthesis=await ctx.python('disagreement',{opinions:result.opinions});result.conflict=synthesis.conflict_type;
  }
  const {answer,modelName}=await ask(ctx,'综合公开证据与分歧，给出研究判断及失效条件。'+output+'另加整数 score（0~100，研究分而非概率）。',{src,opinions:result.opinions,synthesis});
  const final=parse(answer),score=JSON.parse(answer.replace(/^```(?:json)?\s*|\s*```$/g,'')).score;
  if(!Number.isInteger(score)||score<0||score>100)throw Error('缺少研究分');
  result.model=modelName;result.summary=final.reasoning;result.score=score;result.action=final.signal;
  result.brief=(await ctx.python('render',{date:src.date,report:{name:src.name,code:id.slice(2),action:final.signal,operation_advice:final.signal,trend_prediction:'待验证',sentiment_score:score,analysis_summary:result.summary,data_sources:result.source}})).text;
  return result;
}
async function processJob(ctx,job){
  job.running=true;
  const abort=job.abort=new AbortController();
  const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(1200000)]);
  const task={...ctx,signal,python:(op,payload)=>ctx.python(op,payload,signal)};
  try{
    for(const item of job.items){
      if(item.status==='完成')continue;
      if(signal.aborted||ctx.market()!==ctx.snapshot)break;
      item.status='执行中';
      try{
        const result=await analyze(task,item.id,job.mode);
        if(signal.aborted||ctx.market()!==ctx.snapshot)break;
        item.result=result;item.status='完成';
      }catch{item.status=signal.aborted?'取消':'失败';item.reason='公开数据缺失、模型不可用或响应未通过核验'}
    }
  }finally{
    for(const item of job.items)if(['等待','执行中'].includes(item.status))item.status='取消';
    job.running=false;
  }
}
export async function run(ctx){
  const {op,input,storage,stocks,snapshot,preview,codex}=ctx;
  const store=storage('dsa-reports'),get=async()=>await store.load()??[];
  if(op==='status')return {config:await codex.config(),preview,history:await get(),jobs:[...pending.values()].map(({key,items,running,mode})=>({key,items,running,mode}))};
  const job=pending.get(input.key);
  if(op==='cancel'&&job){job.abort.abort();return {cancelled:true}}
  if(busy)throw Error('已有操作正在处理。');busy=true;
  try{
    if(op==='start'||op==='retry'){
      if([...pending.values()].some(j=>j.running))throw Error('已有任务在执行。');
      const mode=op==='retry'?job?.mode:input.mode;
      if(!['local','single','agents'].includes(mode))throw Error('请选择研究模式。');
      if(mode!=='local')check(ctx);
      let next=job;
      if(op==='start'){
        let ids=[input.id];
        if(input.runId){
          const r=await getScreenRecord(storage,input.runId);
          if(r.revision!==snapshot.revision||r.date!==snapshot.date||!Number.isInteger(input.n)||input.n<1||input.n>10)throw Error('需本期筛选记录，最多 10 只。');
          ids=r.picks.slice(0,input.n).map(p=>p.id);
        }
        if(!ids.length||!ids.every(id=>stocks.has(id)))throw Error('候选为空或已不在股票池。');
        next={key:randomUUID(),revision:snapshot.revision,mode,items:ids.map(id=>({id,status:'等待'}))};
        if(pending.size>=5)pending.delete(pending.keys().next().value);
        pending.set(next.key,next);
      }else if(next.revision!==snapshot.revision)throw Error('行情已更新，不能继续旧任务。');
      for(const item of next.items)if(item.status!=='完成'){item.status='等待';delete item.reason}
      void processJob(ctx,next);return {key:next.key};
    }
    const rows=await get();
    if(op==='save'){
      const record=job?.items.find(x=>x.result?.key===input.report)?.result;
      if(!record)throw Error('未找到已完成报告。');
      if(!rows.some(x=>x.key===record.key))rows.unshift(record);
    }else if(op==='chat'&&stocks.has(input.id)&&Array.isArray(input.messages)&&input.messages.length&&input.messages.length<=16){
      const messages=input.messages.map(m=>{
        if(!['user','assistant'].includes(m.role)||typeof m.content!=='string')throw Error('对话格式不正确。');
        return {role:m.role,content:m.content.slice(0,5000),source:String(m.source||'').slice(0,80),day:String(m.day||'').slice(0,10)};
      });
      rows.unshift({id:input.id,name:stocks.get(input.id).name,mode:'chat',messages,key:randomUUID(),date:snapshot.date,at:stamp(),model:'本机会话'});
    }else if(op==='delete'&&input.confirm===true){const pos=rows.findIndex(x=>x.key===input.report);if(pos>=0)rows.splice(pos,1)}
    else throw Error('请确认操作。');
    if(rows.length>200)throw Error('已达 200 份，请先删除不需要的记录。');
    await store.save(rows);return {saved:true};
  }finally{busy=false}
}

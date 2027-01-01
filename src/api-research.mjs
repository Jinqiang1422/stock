import {CodexError} from './codex.mjs';
import {createStudio,globalQuotes} from './studio.mjs';
import {createBriefs} from './briefs.mjs';
import {createSequoia} from './sequoia.mjs';
import {readSerenity} from './serenity.mjs';
import {aiScreen} from './ai-screen.mjs';
import {technicalService} from './technical-service.mjs';
import {createAistock} from './aistock4a.mjs';
import {research,financialRevision} from './research.mjs';
import {createStrongScan} from './strong-scan.mjs';
import {stale} from './http.mjs';

export async function researchApi({post,preview,market,notify,storage,monitor,flow,getQuotes,loadBars,codex}){
  const sequoia=await createSequoia({preview,market,send:notify}).catch(()=>null);
  const automation=await createBriefs({market,storage:storage('studio'),loadBars,flow,getQuotes,globalQuotes,sequoia,
    push:notify,preview}).catch(()=>null);
  const studio=createStudio({market,monitor,loadBars,automation,flow,preview,codex});
  const aistock=createAistock({market,positions:()=>monitor?.positions(),preview});
  post('studio',async({input,size,send,res})=>{
    if(!['config','review','report','news','chat','ocr','heat','growth','world','risk','history','automation'].includes(input.op))return send({},400);
    if(input.op!=='ocr'&&size>48000)return send({},413);
    try{
      const abort=new AbortController();
      res.once('close',()=>{if(!res.writableEnded)abort.abort()});
      const result=await studio.request(input,abort.signal);
      return result===null?send(stale,409):send(result);
    }catch(e){
      const problem=e instanceof CodexError?e.message:
        ['ocr','chat'].includes(input.op)?'Codex 请求失败，请稍后重试。':
        input.op==='automation'?'请核对规则或本机加密存储。':input.op==='risk'?'持仓数据暂不可用。':
        e instanceof RangeError?'请检查筛选上下限。':'数据暂未通过核验，请稍后重试。';
      return send({problem},503);
    }
  },{versioned:true,limit:4200000});
  post('serenity',async({snapshot,stocks,send})=>{
    try{
      const news=await readSerenity(stocks);
      return snapshot===market()?send(news):send(stale,409);
    }
    catch{return send({problem:'监控记录暂时无法读取，请稍后重试。'},503)}
  });
  const strongScan=createStrongScan({market,preview});
  const technical=technicalService({market,strongScan,sequoia,aistock,flow,preview});
  post('technical',async({snapshot,stocks,input,send})=>{
    if(![undefined,'status','refresh'].includes(input.op))return send({},400);
    if(preview&&input.op==='refresh')return send({problem:'预览模式只读。'},403);
    const result=await technical(snapshot,{op:input.op,signature:input.signature});
    if(!result)return send(stale,409);
    if(input.quotes===true&&!result.unchanged){
      result.quotes=result.rows.map(({id})=>{
        const {name,close,pct}=stocks.get(id);
        return {id,name,close,pct};
      });
    }
    return send(result);
  },{versioned:true});
  post('evidence',async({snapshot,stocks,input,send})=>{
    if(!Array.isArray(input.ids)||!input.ids.length||input.ids.length>60||
       input.ids.some(id=>!stocks.has(id)))return send({},400);
    const result=await technical(snapshot,{ids:input.ids});
    return result?send(result):send(stale,409);
  },{versioned:true});
  post('aistock4a',async({snapshot,input,send})=>{
    if(!['status','refresh'].includes(input?.op))return send({},400);
    try{
      const result=await aistock(input);
      return input.op==='status'&&snapshot!==market()?send(stale,409):send(result);
    }
    catch(e){return send({problem:input.op==='refresh'?e.message:'阶段快照读取失败，请稍后重试。'},503)}
  },{limit:96000});
  post('sequoia',async({input,send})=>{
    if(!sequoia)return send({problem:'本机扫描记录无法读取，请检查 data/sequoia/state.json'},503);
    try{return send(await sequoia.request(input))}
    catch(e){return send({problem:e.code?'本机设置保存失败':e.message},400)}
  });
  post('strong-start',async({snapshot,input,send})=>{
    if(!['status','scan'].includes(input.op))return send({},400);
    try{
      const data=await strongScan.request(input.op);
      if(snapshot!==market())return send(stale,409);
      return send({...data,revision:snapshot.revision,decisionId:snapshot.decisionId});
    }catch{return send({problem:'强势启动记录无法读取，请检查本机归档。'},503)}
  },{versioned:true});
  post('ai-screen',async({snapshot,input,send})=>{
    try{
      const result=await aiScreen(snapshot,input.fill===true);
      if(snapshot!==market())return send(stale,409);
      return send({...result,revision:snapshot.revision,decisionId:snapshot.decisionId});
    }catch(e){return send({problem:e.message},503)}
  },{versioned:true});
  post('research',async({snapshot,stocks,reports,input,send})=>{
    const id = input?.id;
    if(!stocks.has(id))return send({},404);
    const key=await financialRevision(snapshot);
    const result=await reports(id+key,()=>research(snapshot,id,loadBars));
    if(market()!==snapshot)return send(stale,409);
    return send({...result,revision:snapshot.revision,decisionId:snapshot.decisionId});
  },{versioned:true});
  return {sequoia,automation,studio,aistock,strongScan};
}

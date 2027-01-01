import {clock} from '../runtime.mjs';
import {following,calendarThrough} from '../calendar.mjs';
export async function run({op,input,diagnostics,python,health,snapshot,flow,codex,preview,signal}){
  if(op==='probe'){
    if(preview||input.consent!=='codex')throw Error('请确认使用当前 Codex 模型测试。');
    const result=await codex.ask({configId:input.configId,consent:'codex',messages:[{role:'user',content:'连接测试，请只回复 OK。'}]}, {},signal);
    return {ok:!!result.answer};
  }
  if(op==='providers')return python('providers',{});
  if(op!=='status')throw Error('不支持该诊断操作。');
  const now=clock().slice(0,19),date=snapshot.date,archive=health();
  return {...diagnostics(),model:await codex.config(),usage:codex.usage(),preview,now,archive,
    last:flow?.lastSample(),coverage:flow?.status().coverage,universe:snapshot.stocks.length,
    current:now.slice(0,10)>calendarThrough?null:now<following(date).toISOString().slice(0,10)+'T15:10',
    updated:snapshot.updated,closeSource:snapshot.unified===1?'知势统一收盘快照':'本机历史收盘快照'};
}

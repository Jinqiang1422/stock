import {calendarThrough,closeReadyAt,tradingDay} from '../calendar.mjs';
import {indicators,sectorStats} from '../lens.mjs';
import {adjusted} from '../model.mjs';
import {clock,pathTo} from '../runtime.mjs';
import {readJson,stockId} from '../storage.mjs';

const fixed=(n,unit='')=>Number.isFinite(n)?n.toFixed(2)+unit:'待核验';
const pct=n=>fixed(n,'%');
const positive=n=>Number.isFinite(n)&&n>0;
const validId=id=>typeof id==='string'&&/^(sh6|sz[03]|bj[498])\d{5}$/.test(id);
function quoted(s,date){
  return s&&validId(s.id)&&(!s.date||s.date===date)&&s.traded!==false&&(s.traded===true||s.volume>0)&&
    positive(s.close)&&positive(s.previous)&&Number.isFinite(s.pct)&&Math.abs(100*(s.close/s.previous-1)-s.pct)<=.0001;
}
function marketSummary(rows,total,indices,date,groups){
  if(!rows.length)return `快照共 ${total} 只，无可核验的成交样本。`;
  const up=rows.filter(s=>s.pct>0).length,down=rows.filter(s=>s.pct<0).length;
  const amounts=rows.filter(s=>positive(s.amountYuan));
  const amount=amounts.length?fixed(amounts.reduce((a,s)=>a+s.amountYuan,0)/1e8,' 亿元'):'待核验';
  const index=(indices??[]).filter(i=>i.date===date&&i.time>='1500'&&Number.isFinite(i.pct));
  const sectors=[...groups.values()].filter(g=>g.n>=5).sort((a,b)=>b.pct-a.pct).slice(0,3);
  return [`涨 ${up} · 平 ${rows.length-up-down} · 跌 ${down}，上涨占比 ${pct(100*up/rows.length)}（有效成交 ${rows.length}/${total} 只）`,
    `个股成交额合计 ${amount}（${amounts.length}/${rows.length} 只，不含指数）`,
    `指数：${index.map(i=>i.name+' '+pct(i.pct)).join(' · ')||'待核验'}`,
    `行业均涨幅前三（至少 5 只）：${sectors.map(g=>g.key+' '+pct(g.pct)).join(' · ')||'样本不足'}`].join('\n');
}
function describe(code,stocks,snapshot,groups){
  const id=stockId(code),s=stocks.get(id);
  if(!s||s.id!==id)return `${code} · 不在收盘快照中`;
  if(!quoted(s,snapshot.date))return `${code} · 停牌或收盘量价待核验`;
  const rows=[`${s.name}（${code}）收盘 ${fixed(s.close,' 元')} · ${pct(s.pct)} · 成交额 ${positive(s.amountYuan)?fixed(s.amountYuan/1e8,' 亿元'):'待核验'}`];
  if(!groups)return rows[0];
  const group=groups.get(s.sector);
  rows.push(`${s.sector||'行业待核验'} · ${group?.n>=5?`较行业均值 ${fixed(s.pct-group.pct,' 个百分点')}（${group.n} 只）`:'行业样本不足'} · 换手 ${pct(s.turn)} · PE(TTM) ${fixed(s.pe)} · PB ${fixed(s.pb)}`);
  const bars=snapshot.history?.[id],last=bars?.at(-1);
  const t=last?.[0]===snapshot.date&&Math.abs(last[2]-s.close)<=.006&&bars.every((b,i)=>!i||b[0]>bars[i-1][0])?indicators(adjusted(bars)):null;
  rows.push(t?`前复权日线：5 日 ${pct(t.ch5)} · 20 日 ${pct(t.ch20)} · MA20 ${fixed(t.ma20,' 元')} · 收盘${s.close>t.ma20?'高于':s.close<t.ma20?'低于':'等于'} MA20`:'本机匹配日线不足，未计算趋势。');
  return rows.join('\n');
}

// Read only existing public close samples. Do not use archive(), which can write.
async function readArchive(){
  try{return await readJson(pathTo('data/research-signals.json'))}
  catch(e){if(e.code==='ENOENT')return [];throw Error('公开研究归档暂不可读。')}
}
async function history(code,{snapshot,preview,loadArchive=readArchive}){
  if(preview)return '预览模式不读取正式研究归档。';
  const days=await loadArchive(),id=stockId(code),lines=[];
  if(!Array.isArray(days))throw Error('公开研究归档格式异常。');
  for(let n=days.length-1;n>=0&&lines.length<5;n--){
    const day=days[n];
    if(!tradingDay(day?.date)||day.date>snapshot.date||!Array.isArray(day.samples))continue;
    if(day.date===snapshot.date&&(!snapshot.decisionId||day.decisionId!==snapshot.decisionId||
       !snapshot.plan||snapshot.plan.incomplete||snapshot.strategy?.problem))continue;
    const s=day.samples.find(row=>row?.id===id);
    if(s&&positive(s.close))lines.push(`${day.date} · 收盘 ${fixed(s.close,' 元')} · 5 日 ${pct(s.ch5)} · PE ${fixed(s.pe)} · 当时评分 ${fixed(s.score)}`);
  }
  return `${code} · 公开研究归档（非聊天记录）\n`+(lines.join('\n')||'没有可核验的归档样本，未事后回填。');
}

export async function run(ctx){
  const {op,input,stocks,snapshot,python,now=clock}=ctx;
  if(!['command','preview'].includes(op))throw Error('仅支持行情模拟和只读命令。');
  const allowed=['op','group','date','revision','decisionId',op==='preview'?'id':'text'];
  if(Object.keys(input).some(k=>!allowed.includes(k)))throw Error('请勿提交自定义正文、配置或其他参数。');
  const {date}=snapshot;
  if(op==='preview'){
    const s=stocks.get(input.id);
    if(!validId(input.id)||!s||s.id!==input.id)throw Error('请选择当前快照中的股票。');
    checkClose();
    if(!quoted(s,date))throw Error('停牌或收盘量价待核验，不能模拟。');
    return python('preview',{date,code:s.id.slice(2),name:s.name,close:s.close,pct:s.pct});
  }
  function checkClose(){
    if(!tradingDay(date)||date>calendarThrough||now()<date+'T'+closeReadyAt)throw Error('未取得已完成的收盘快照。');
  }
  if(typeof input.text!=='string'||!/^[a-zA-Z0-9\u4e00-\u9fff/? ,，]{1,120}$/.test(input.text))throw Error('请输入一行本机命令，不要提交链接或凭据。');
  const worker=ctx.diagnostics?.().worker;
  const {command,codes,full,reply}=await python('command',{text:input.text});
  if(command==='help')return {command,reply};
  if(command==='status')return {command,reply:`查询前的本机研究进程：${worker?(worker.running?'运行中':'未运行，按需启动'):'待核验'} · 在途任务 ${Number.isSafeInteger(worker?.queued)?worker.queued:'待核验'}（含排队）\n收盘快照 ${date} · 本页不提交分析任务，不连接外部机器人。`};
  checkClose();
  const prefix=`${date} 北京时间收盘快照 · 非实时\n`;
  if(command==='history')return {command,reply:prefix+await history(codes[0],ctx)};
  const detailed=command!=='analyze'||full;
  const rows=detailed?[...stocks.values()].filter(s=>quoted(s,date)):[];
  const groups=detailed?sectorStats(rows):null;
  if(command==='market')return {command,reply:prefix+marketSummary(rows,stocks.size,snapshot.indices,date,groups)};
  if(!['analyze','research','batch'].includes(command))throw Error('暂不支持此命令。');
  return {command,reply:prefix+codes.map(c=>describe(c,stocks,snapshot,groups)).join('\n\n')};
}

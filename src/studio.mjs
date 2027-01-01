import {createCodex,CodexError} from './codex.mjs';
import {periods,table,numeric} from './fundamentals.mjs';
import {archiveMonitor,researchHistory} from './research-history.mjs';
import {readReplay} from './history.mjs';
import {clock} from './runtime.mjs';
import {stockId} from './storage.mjs';
import {requestCache} from './snapshots.mjs';
import {research,universe} from './research.mjs';
import {lenses,indicators,phase,avg,change,eventKind,explain,sectorStats,correlation} from './lens.mjs';

// News is a separate, live information stream. It is never part of a historical decision.
export function headlines(rows,stock,stamp){
  const seen=new Set(),items=[];
  for(const row of rows){
    const date=String(row.date).replace(' ','T'),title=String(row.title||'').replace(/<[^>]*>/g,'').trim();
    const age=Date.parse(stamp.slice(0,19)+'Z')-Date.parse(date+'Z');
    if(!/^\d{16,22}$/.test(row.code)||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(date)||!(age>=0&&age<30*86400000)||
       !title.includes(stock.name)&&!title.includes(stock.id.slice(2))||seen.has(title))continue;
    seen.add(title);
    items.push({date:row.date,title,source:row.mediaName||'东方财富',kind:eventKind(title),url:'https://finance.eastmoney.com/a/'+row.code+'.html'});
  }
  return items.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,8);
}
export async function newsFor(stock){
  const param={uid:'',keyword:stock.name,type:['cmsArticle'],client:'web',clientType:'web',clientVersion:'curr',
    param:{cmsArticle:{searchScope:'default',sort:'time',pageIndex:1,pageSize:20,preTag:'',postTag:''}}};
  const query=new URLSearchParams({cb:'callback',param:JSON.stringify(param)});
  const r=await fetch('https://search-api-web.eastmoney.com/search/jsonp?'+query,{headers:{Referer:'https://so.eastmoney.com/'},signal:AbortSignal.timeout(7000)});
  const body=(await r.text()).trim(),payload=/^callback\((.*)\);?$/s.exec(body);
  if(!r.ok||!payload)throw Error('新闻源暂缺');
  const at=clock().slice(0,19);
  return {at,items:headlines(JSON.parse(payload[1]).result.cmsArticle,stock,at)};
}
const growthCache=requestCache(2,900000),cache=requestCache(80,120000);
const incomeFields = 'SECURITY_CODE,REPORT_DATE,NOTICE_DATE,OPERATE_PROFIT,OPERATE_PROFIT_RATIO,PARENT_NETPROFIT,PARENT_NETPROFIT_RATIO';
async function incomeAt(period,date,query) {
  const records=await query('RPT_DMSK_FN_INCOME',incomeFields,`(REPORT_DATE='${period}')(SECURITY_TYPE_CODE="058001001")`);
  return new Map(records.filter(row=>{
    const notice=row.NOTICE_DATE?.slice(0,10);
    return row.REPORT_DATE?.slice(0,10)===period && notice>period && notice<date;
  }).map(row=>[row.SECURITY_CODE,row]));
}
export async function buildInflectionUniverse(market,query=table) {
  const {date,stocks}=market, sequence=periods(date);
  let current,period;
  for (const end of sequence.slice(0,4)) {
    const report=await incomeAt(end,date,query);
    if(stocks.filter(s=>report.has(s.id.slice(2))).length >= stocks.length*0.9){
      current=report;period=end;break;
    }
  }
  if(!current)throw Error('可比利润表覆盖不足');
  const previousPeriod=sequence[sequence.indexOf(period)+1];
  const [previous,values]=await Promise.all([
    incomeAt(previousPeriod,date,query),
    query('RPT_VALUEANALYSIS_DET','SECURITY_CODE,TRADE_DATE,TOTAL_MARKET_CAP,CLOSE_PRICE,PE_TTM',`(TRADE_DATE='${date}')`)
  ]);
  const prices=new Map(values.filter(r=>r.TRADE_DATE?.slice(0,10)===date).map(r=>[r.SECURITY_CODE,r]));
  const rows={};
  for(const {id,close} of stocks){
    const code=id.slice(2), now=current.get(code), prior=previous.get(code), value=prices.get(code);
    if(!now||!prior||!value||value.CLOSE_PRICE!==close)continue;
    rows[id]={marketCap:numeric(value.TOTAL_MARKET_CAP)>0?value.TOTAL_MARKET_CAP/1e8:null,pe:numeric(value.PE_TTM),
      operatingProfit:numeric(now.OPERATE_PROFIT),operatingGrowth:numeric(now.OPERATE_PROFIT_RATIO),
      previousGrowth:numeric(prior.OPERATE_PROFIT_RATIO),profit:numeric(now.PARENT_NETPROFIT),growth:numeric(now.PARENT_NETPROFIT_RATIO)};
  }
  return {date,period,previousPeriod,rows};
}
export const inflectionDefaults={marketCapMin:50,marketCapMax:350,growthMin:0,accelerationMin:0,lowPeg:false};
export function inflectionScreen(market,data,criteria={}) {
  if(data.date!==market.date)throw Error('行情与估值日期不一致');
  const rules={...inflectionDefaults,...criteria};
  const {marketCapMin,marketCapMax,growthMin,accelerationMin,lowPeg}=rules;
  if(![marketCapMin,marketCapMax,growthMin,accelerationMin].every(Number.isFinite) || marketCapMin<=0 || marketCapMax<marketCapMin || growthMin<0 || accelerationMin<0 || typeof lowPeg!=='boolean')throw RangeError('请检查市值区间与增速下限');
  const matches=[];
  let missing=0,eligible=0;
  for(const stock of market.stocks){
    if(stock.traded===false||/ST|退|^[NC]/i.test(stock.name)||!(stock.close>0&&stock.amount>0))continue;
    eligible++;
    const f=data.rows[stock.id];
    if(!f||![f.marketCap,f.pe,f.operatingProfit,f.operatingGrowth,f.previousGrowth].every(Number.isFinite)){
      missing++;continue;
    }
    const growthAcceleration=f.operatingGrowth-f.previousGrowth;
    if(f.marketCap<marketCapMin||f.marketCap>marketCapMax||f.pe<=0||f.operatingProfit<=0)continue;
    if(f.operatingGrowth<=growthMin||growthAcceleration<=accelerationMin)continue;
    // Historical PEG is a comparison aid, not a forecast or an analyst-consensus surprise.
    const peg=f.profit>0&&f.growth>0?f.pe/f.growth:null;
    if(lowPeg&&(peg===null||peg>1))continue;
    matches.push({...stock,...f,growthAcceleration,peg});
  }
  matches.sort((a,b)=>b.growthAcceleration-a.growthAcceleration||a.id.localeCompare(b.id));
  return {mode:'inflection',date:data.date,period:data.period,previousPeriod:data.previousPeriod,total:eligible,covered:eligible-missing,missing,rules,matches};
}

async function heat(m,custom){
  const calendar=await readReplay('benchmark-'+m.date),days=[];
  if(calendar.at(-1)?.date!==m.date)throw Error('基准不匹配');
  for(const {date} of calendar.slice(-10)){
    const rows=await readReplay('values-'+date).catch(()=>[]);
    const stocks=rows.filter(v=>v.TRADE_DATE.startsWith(date)&&v.CLOSE_PRICE>0&&Number.isFinite(v.CHANGE_RATE)).map(v=>({id:stockId(v.SECURITY_CODE),sector:v.BOARD_NAME,pct:v.CHANGE_RATE}));
    const groups=sectorStats(stocks);
    for(const [i,ids] of custom.entries()){
      const subset=stocks.filter(s=>ids.includes(s.id));
      if(!subset.length||subset.length!==ids.length)continue;
      const group=sectorStats(subset.map(s=>({...s,sector:'custom'}))).get('custom');
      groups.set('@'+i,{...group,key:'@'+i,lead:group.pct-avg(stocks.map(s=>s.pct))});
    }
    days.push(groups);
  }
  const groups=Array.from(days.at(-1).values()).filter(g=>g.key.startsWith('@')||g.n>=5).map(g=>{
    const changes=days.map(d=>d.get(g.key)?.lead),sums=[1,3,5,10].map(n=>{
      const tail=changes.slice(-n);return tail.length===n&&tail.every(Number.isFinite)?tail.reduce((a,b)=>a+b,0):null;
    });
    return {...g,sums,stage:sums[1]==null?'待核验':g.lead>0?(sums[1]>g.lead?'延续':'转强'):(sums[1]>0?'分化':'走弱')};
  }).sort((a,b)=>b.lead-a.lead);
  return {groups,phase:phase(m.overview.trend),trend:m.overview.trend};
}
const etfs=['sh510300','sh510500','sh518880','sh512480','sz159915','sh513100','sh513180','sh513500','sh513520','sh512880','sh512800','sh512660'];
const symbols=['usIXIC','usINX','usDJI','hkHSI','hkHSTECH','usNVDA','usMSFT','usGOOGL','usMETA','usAAPL'];
async function download(url){
  const r=await fetch(url,{signal:AbortSignal.timeout(8500)});if(!r.ok)throw Error('行情暂缺');return r;
}
export async function globalQuotes(){
  const list=[...symbols,...etfs],response=await download('https://qt.gtimg.cn/q='+list.join(','));
  const body=new TextDecoder('gbk').decode(await response.arrayBuffer());
  const quotes={};
  for(const [,id,line] of body.matchAll(/v_(\w+)="([^"\r\n]+)"/g)){
    const q=line.split('~'),stamp=q[30]?.replace(/\D/g,'');
    if(!list.includes(id)||!q[1]||!(+q[3]>0)||!q[32]||!Number.isFinite(+q[32])||!stamp||stamp.length<8)continue;
    quotes[id]={id,name:q[1],price:+q[3],pct:+q[32],at:q[30],date:stamp.slice(0,8)};
  }
  if(!Object.keys(quotes).length)throw Error('报价不可用');return quotes;
}
const macroNames={hf_GC:'黄金 · 美元/盎司',hf_CL:'原油 · 美元/桶',hf_HG:'美铜 · 美分/磅',fx_susdcny:'美元/在岸人民币',fx_susdcnh:'美元/离岸人民币',DINIW:'美元指数'};
export function parseMacro(body){
  const rows=new Map();
  for(const [,id,line] of body.matchAll(/var hq_str_(\w+)="([^"]+)"/g)){
    if(!Object.hasOwn(macroNames,id))continue;
    const q=line.split(','),future=id.startsWith('hf_');
    const price=+q[future?0:8],base=+q[future?7:3],date=q[future?12:id==='DINIW'?10:17],time=q[future?6:0];
    if(!(price>0&&base>0&&Number.isFinite(price+base))||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d\d:\d\d:\d\d$/.test(time))continue;
    rows.set(id,{price,pct:change(price,base),at:date+' '+time});
  }
  return Object.entries(macroNames).map(([id,name])=>({id,name,...rows.get(id)}));
}
async function macroQuotes(){
  const r=await fetch('https://hq.sinajs.cn/list='+Object.keys(macroNames).join(','),{headers:{Referer:'https://finance.sina.com.cn/'},signal:AbortSignal.timeout(8500)});
  return parseMacro(r.ok?new TextDecoder('gbk').decode(await r.arrayBuffer()):'');
}
async function world(m){
  const [quotes,macro]=await Promise.all([globalQuotes().catch(()=>({})),macroQuotes().catch(()=>parseMacro(''))]);
  const etf=[];
  for(let i=0;i<etfs.length;i+=3)await Promise.all(etfs.slice(i,i+3).map(async id=>{
    const row={id,name:quotes[id]?.name||id};etf.push(row);
    try{
      const res=await download(`https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${id},day,,${m.date},26,qfq`);
      const b=(await res.json()).data?.[id]?.qfqday;
      if(!b||b.length<21||b.at(-1)[0]!==m.date||b.some((r,i)=>!(+r[2]>0)||i&&r[0]<=b[i-1][0]))return;
      row.week=change(+b.at(-1)[2],+b.at(-6)[2]);row.month=change(+b.at(-1)[2],+b.at(-21)[2]);
      row.score=.4*row.week+.6*row.month;
    }catch{}
  }));
  return {macro,quotes:symbols.map(id=>quotes[id]||{id}),etf:etf.sort((a,b)=>(b.score??-Infinity)-(a.score??-Infinity))};
}
async function risk(m,rows,loadBars){
  const series={},items=[];
  for(let i=0;i<rows.length;i+=3)await Promise.all(rows.slice(i,i+3).map(async p=>{
    const stock=m.stocks.find(s=>s.id===p.id),bars=stock?await loadBars(stock,m).catch(()=>[]):[];
    series[p.id]=Object.fromEntries(bars.slice(1).map((b,i)=>[bars[i][0]+'/'+b[0],change(b[2],bars[i][2])]).slice(-20));
    const t=indicators(bars),o=p.observation;
    items.push({id:p.id,name:p.name,sector:stock?.sector,qty:p.qty,price:p.mark?.price,date:p.mark?.date,value:p.value,lower:p.lower,
      ma20:t?.ma20,plan:o?.plan,held:o?.held,day:p.technical?.label});
  }));
  const pairs=[];for(const [i,a] of items.entries())for(const b of items.slice(i+1))pairs.push({a:a.id,b:b.id,r:correlation(series[a.id],series[b.id])});
  return {items,pairs:pairs.sort((a,b)=>Math.abs(b.r)-Math.abs(a.r))};
}
export function createStudio({market,monitor,loadBars,automation,flow,preview,codex=createCodex()}){
  const {capture,health,generation}=archiveMonitor({market,preview});
  const histories=requestCache(3,120000);
  async function request(input,signal){
    const m=market();
    const result=await execute(m,input,signal);
    const write=input.op==='automation'&&(['add','remove','schedule'].includes(input.action)||
      input.action==='equity'&&input.edit);
    if(!write&&market()!==m)return null;
    return {...result,date:m.date,revision:m.revision,decisionId:m.decisionId};
  }
  async function execute(m,input,signal){
    const {op,id}=input,stock=m.stocks.find(s=>s.id===id),key=m.decisionId;
    if(op==='config')return {...await codex.config(),preview};
    if((op==='chat'||op==='ocr')&&input.consent!=='codex')throw new CodexError('请刷新看板，确认使用 Codex 后重试。');
    if(op==='review')return {peers:explain(m),pool:m.plan?.pool?.length};
    if(op==='ocr')return codex.ask(input,null,signal);
    if(op==='growth'){
      const data=await growthCache(key,()=>buildInflectionUniverse(m));
      const result=inflectionScreen(m,data,input.filters);
      const finance=await universe(m).catch(()=>null);
      for(const s of result.matches){const f=finance?.rows[s.id];if(f?.period===data.period&&f.disclosed<m.date)Object.assign(s,{roe:f.roe,gross:f.gross,cash:f.cashPerShare,revenue:f.revenueGrowth})}
      return result;
    }
    if(op==='world')return cache(key+op,()=>world(m));
    if(op==='heat'){
      const groups=input.groups??[];
      if(!Array.isArray(groups)||groups.length>12||groups.some(a=>!Array.isArray(a)||a.length>50||a.some(id=>typeof id!=='string'||!/^(sh|sz|bj)\d{6}$/.test(id))))throw Error('主题范围无效');
      return cache(key+op+JSON.stringify(groups),()=>heat(m,groups));
    }
    if(op==='history'){
      await capture();const n=[20,60,120].includes(input.window)?input.window:120;
      const status=health();
      if(['failed','unverified'].includes(status.state))return {archive:status,rows:[],board:[]};
      const history=await histories(key+':'+generation()+':'+n,()=>researchHistory(m,n));
      return {...history,archive:status};
    }
    if(op==='risk'){
      if(!monitor)throw Error('账本不可用');
      const {rows,summary,asOf}=await monitor.request({op:'status'});
      return {...await risk(m,rows,loadBars),summary,asOf};
    }
    if(op==='automation')return automation.request(input);
    if(!stock)throw Error('股票不存在');
    if(op==='news')return cache(key+op+id,()=>newsFor(stock));
    const report=await cache(key+id,async()=>{
      const [r,bars]=await Promise.all([research(m,id,loadBars),loadBars(stock,m).catch(()=>[])]);
      const events=r.notices?.filter(e=>e.date<=m.date&&Date.parse(m.date)-Date.parse(e.date)<30*86400000).map(e=>({...e,kind:eventKind(e.title)}));
      const group=sectorStats(m.stocks).get(stock.sector),mood=phase(m.overview?.trend);
      const f=r.financials.find(f=>f.disclosed<m.date);
      const tests=lenses(bars,{s:stock,f,group,mood,events});
      const a=m.analysis[id];
      return {date:m.date,stock,events,f,group,mood,...tests,selected:m.picks.includes(id),score:a?.score,sectorRisk:m.strategy.label,
        previous:f&&r.financials.find(v=>v.disclosed<m.date&&v.period===periods(f.period)[0]),policy:m.strategy.policy?.summary,cap:m.strategy.cap};
    });
    if(op==='chat'){
      const tape=flow?.status()?.snapshot;
      const funds=tape?.day===m.date&&tape.samples>0?{at:tape.at,samples:tape.samples,netTop10:tape.tracked?.net?.[id]?.hits??null}:null;
      const a=m.analysis[id];
      const admission=report.selected&&a?{samples:a.trades.length,stops:a.stops,net:a.net,score:a.score,factors:a.factors}:null;
      if(m!==market()||signal?.aborted)throw new CodexError('请求已中止或数据已更新，请刷新页面。');
      return codex.ask(input,{...report,funds,admission},signal);
    }
    return report;
  }
  return {request,capture,health};
}

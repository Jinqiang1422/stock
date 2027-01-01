import {randomUUID} from 'node:crypto';
import {newsFor} from '../studio.mjs';
import {announcements} from '../research.mjs';
import {eventKind} from '../lens.mjs';
import {clock} from '../runtime.mjs';

const templates = [
  ['announcement','东方财富 · 公司公告','cn','正式公告'],
  ['eastmoney','东方财富 · 个股新闻','cn','媒体报道'],
  ['policy','知势 · 收盘政策快照','cn','政策信息'],
  ...[['cls-hot','财联社热门','cn'],['xueqiu-hotstock','雪球热门股票','cn'],['wallstreetcn-quick','华尔街见闻快讯','cn'],
    ['jin10','金十数据','global'],['gelonghui','格隆汇事件','hk']].map(([key,name,market])=>
    ['newsnow-'+key,'NewsNow '+name,market,key==='xueqiu-hotstock'?'社交媒体':'媒体报道','newsnow','https://newsnow.busiyi.world/api/s?id='+key]),
  ['sec-company-news','美国 SEC 新闻稿','us','监管发布','rss','https://www.sec.gov/news/pressreleases.rss'],
  ['hkex-news','港交所新闻稿','hk','监管发布','rss','https://www.hkex.com.hk/Services/RSS-Feeds/News-Releases?sc_lang=en'],
  ['global-marketwatch','MarketWatch 要闻','global','媒体报道','rss','https://feeds.content.dowjones.io/public/rss/mw_topstories']
].map(([key,name,market,level,format='local',url])=>({key,name,market,level,format,url}));
const indicators = {inflation:'通胀',unemployment:'失业率',gdp:'国内生产总值'};
const now = ()=>clock().slice(0,19).replace('T',' ');
const previewTemplates = templates.map(({url,...t})=>t);
const safeText = (v,max=80)=>typeof v==='string'?v.trim().slice(0,max):'';
const number = v=>Number.isFinite(v)?v:typeof v==='string'&&/^-?\d+(\.\d+)?$/.test(v.trim())?Number(v):null;
function beijing(value){
  if(typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value))return value;
  const stamp=number(value),ms=stamp!=null?stamp*(stamp<1e11?1000:1):
    typeof value==='string'&&/(?:Z|[+-]\d\d:?\d\d)$/.test(value)?Date.parse(value):NaN;
  return ms>=0&&ms<4102444800000?new Date(ms+28800000).toISOString().slice(0,19).replace('T',' '):null;
}
function link(url){
  if(typeof url!=='string'||url.length>1000||!/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,24}(?:[/?#]|$)/i.test(url))return null;
  try{
    const u=new URL(url);
    if(!u.username&&!u.password&&!/\.(?:localhost|local|internal)$/.test(u.hostname))return u.href;
  }catch{}
  return null;
}
async function read(url,signal){
  const timeout=AbortSignal.timeout(8000);
  let response;
  try{
    response=await fetch(url,{redirect:'error',credentials:'omit',signal:signal?AbortSignal.any([timeout,signal]):timeout});
    if(!response.ok)return {error:`来源返回 HTTP ${response.status}`};
    const chunks=[];let bytes=0;
    for await(const chunk of response.body){
      bytes+=chunk.length;
      if(bytes>524288)return {error:'来源响应超过 512 KB'};
      chunks.push(chunk);
    }
    return {text:Buffer.concat(chunks).toString('utf8')};
  }catch{return {error:timeout.aborted?'来源超时':'连接失败或来源要求跳转'}}
}

async function macro({input,signal,python}){
  const {indicator}=input;
  if(typeof indicator!=='string'||!Object.hasOwn(indicators,indicator))throw Error('请选择支持的美元指标');
  const payload={indicator},errors=[];
  await Promise.all(Object.entries({indicator_history:`announcements/USD/${indicator}?limit=24&official_only=true`,
    release_calendar:`calendar/USD?indicator=${indicator}`}).map(async([op,path])=>{
    const result=await read('https://api.fxmacrodata.com/v1/'+path,signal);
    try{payload[op]=JSON.parse(result.text)}catch{errors.push((op==='release_calendar'?'日历':'历史')+'：'+(result.error||'响应格式异常'))}
  }));
  signal?.throwIfAborted();
  const data=Object.keys(payload).length>1?await python('macro',payload):{};
  const at=now();
  function rows(records=[],history){
    return records.flatMap(r=>{
      if((r.currency&&r.currency!=='USD')||(r.indicator&&r.indicator!==indicator)||r.is_fallback||r.is_official===false)return [];
      const date=beijing(r.announcement_datetime??r.release_datetime??r.datetime??r.announcement_date??r.release_date??r.date);
      if(!date||history&&date>at)return [];
      const actual=history?number(r.val??r.actual):null;
      if(history&&actual==null)return [];
      return [{date,actual,previous:number(r.previous),consensus:number(r.market_consensus??r.consensus),
        period:safeText(r.reference_period??r.period),unit:safeText(r.unit,24),source:safeText(r.source),url:link(r.source_url)}];
    }).sort((a,b)=>history?b.date.localeCompare(a.date):a.date.localeCompare(b.date));
  }
  const history=rows(data.indicator_history,true),calendar=rows(data.release_calendar,false);
  for(const [i,row] of history.entries()){
    const prior=history[i+1];
    if(row.previous==null&&prior&&prior.date<row.date&&prior.unit===row.unit&&(!row.period||row.period!==prior.period)){
      row.previous=prior.actual;row.inferred=true;
    }
  }
  return {at,indicator,history,calendar,errors};
}

async function social({input,python}){
  const ticker=safeText(input.ticker).toUpperCase();
  if(!/^[A-Z]{1,5}(?:\.[A-Z])?$/.test(ticker)||input.authorized!==true)throw Error('请确认数据授权并输入美股代码');
  let data;
  try{data=JSON.parse(input.text)}catch{throw Error('需要已授权的 Adanos JSON 数据')}
  if(!data||typeof data!=='object'||data.reddit&&safeText(data.reddit.ticker).toUpperCase()!==ticker)throw Error('请核对 Reddit 美股代码');
  const at=beijing(data.asOf);
  if(!at||at>now())throw Error('请提供正确的 asOf 数据时间，须带时区');
  const result=await python('social',{ticker,data:{reddit:data.reddit,x:data.x,polymarket:data.polymarket}});
  return {...result,ticker,at};
}

function add(state,input){
  if(state.sources.length>=20)throw Error('已达 20 个来源上限');
  const template=previewTemplates.find(t=>t.key===input.template);
  const name=safeText(input.name,40)||template?.name;
  if(!name||state.sources.some(s=>s.name===name||template&&s.key===template.key))throw Error('来源已存在或名称为空');
  if(!template&&(input.template!=='manual'||!['rss','atom','newsnow'].includes(input.format)))throw Error('请选择受支持的模板或离线格式');
  const source=template??{key:randomUUID(),market:'global',format:input.format,level:'手动导入',manual:true};
  state.sources.push({...source,name,enabled:false});
}
async function collect(source,{input,stocks,snapshot,signal}){
  const {key}=source;
  if(source.manual)return {text:input.text};
  const url=templates.find(t=>t.key===key)?.url;
  if(url)return read(url,signal);
  if(key==='policy')return {rows:snapshot.strategy?.policy?.events??[]};
  const stock=stocks.get(input.id);
  if(!stock||!['eastmoney','announcement'].includes(key))return {error:'请先选择快照内的股票'};
  try{return {rows:key==='eastmoney'?(await newsFor(stock)).items:await announcements(stock.id)}}
  catch{return {error:'东方财富请求失败或数据格式变化'}}
}
function describe(item,source,stocks,scope,raw){
  const related=[],text=item.title+' '+item.summary;
  if(scope)related.push(stocks.get(scope));
  else if(['cn','hk','global'].includes(source.market))for(const stock of stocks.values()){
    if(stock.name?.length>=3&&text.includes(stock.name)||text.includes(stock.id.slice(2)))related.push(stock);
    if(related.length===6)break;
  }
  const original=raw?.find(r=>r.url===item.key);
  const date=original?original.date+(original.time?' '+original.time:''):item.published?beijing(item.published+'Z'):null;
  const url=link(item.key),missing=[!date&&'发布时间待核',!url&&'原文缺失',!item.summary&&'仅标题'].filter(Boolean);
  return {...item,url,date,at:beijing(item.fetched+'Z'),channel:source.key,scope,level:source.level,kind:eventKind(item.title),
    stocks:related.map(s=>s.id),sectors:[...new Set(related.map(s=>s.sector).filter(Boolean))],quality:missing.join(' · ')||'字段齐备，内容待核'};
}
async function refresh(state,ctx){
  const {input,op,stocks,python,signal}=ctx,test=op==='test';
  const selected=state.sources.filter(s=>op==='all'?s.enabled&&!s.manual:s.key===input.key);
  if(!selected.length)throw Error('请先添加并启用来源');
  if(!test&&selected.some(s=>!s.enabled))throw Error('请先启用来源');
  if(selected.some(s=>s.manual)&&!safeText(input.text))throw Error('请粘贴已授权的资讯内容');
  const inputs=await Promise.all(selected.map(async source=>{
    const raw=await collect(source,ctx),scope=['announcement','eastmoney'].includes(source.key)?input.id:null;
    const previous=test?[]:state.items.filter(r=>r.channel===source.key&&r.scope===scope);
    return {source,scope,raw,previous};
  }));
  signal?.throwIfAborted();
  const batches=inputs.filter(x=>!x.raw.error).map(({source,raw,previous})=>({name:source.name,market:source.market,format:source.format,...raw,previous}));
  const results=batches.length?(await python('ingest',{batches})).results:[];
  const updates=[];
  for(const {source,scope,raw} of inputs){
    const result=raw.error?raw:results.shift();
    const items=(result.items??[]).map(i=>describe(i,source,stocks,scope,raw.rows));
    if(test)return {sample:items.slice(0,5),error:result.error,count:result.count};
    source.last={at:now(),error:result.error,count:result.count,added:result.added,scope};
    updates.push(...items);
  }
  const seen=new Set();
  state.items=[...updates,...state.items].filter(r=>{
    const identity=JSON.stringify([r.channel,r.scope,r.key]);
    if(seen.has(identity))return false;
    seen.add(identity);return true;
  }).sort((a,b)=>(b.date||b.at).localeCompare(a.date||a.at)).slice(0,300);
  return {updated:updates.length,failed:selected.filter(s=>s.last.error).length};
}

let writing=false;
export async function run(ctx){
  const {op,input,storage,signal}=ctx;
  if(input.url!==undefined||input.text!==undefined&&(typeof input.text!=='string'||Buffer.byteLength(input.text)>40000))throw Error('不接收网址，导入内容上限 40 KB');
  if(op==='macro')return macro(ctx);
  if(op==='social')return social(ctx);
  if(!['status','test','add','toggle','fetch','all'].includes(op))throw Error('不支持的资讯操作');
  const write=!['status','test'].includes(op);
  if(write&&writing)throw Error('正在更新资讯，请稍后重试');
  if(write)writing=true;
  try{
    const store=storage('dsa-feeds');
    const state=structuredClone(await store.load()??{sources:previewTemplates.slice(0,3).map(t=>({...t,enabled:false})),items:[]});
    let summary;
    if(op==='add')add(state,input);
    if(op==='toggle'){
      const source=state.sources.find(s=>s.key===input.key);
      if(!source||typeof input.enabled!=='boolean')throw Error('请核对来源和启用状态');
      source.enabled=input.enabled;
    }
    if(op==='test')return await refresh(state,ctx);
    if(op==='fetch'||op==='all')summary=await refresh(state,ctx);
    signal?.throwIfAborted();
    if(write)await store.save(state);
    return {...state,templates:previewTemplates,indicators,summary};
  }finally{if(write)writing=false}
}

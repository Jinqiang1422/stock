import {encryptedStore} from '../src/feishu.mjs';
import {pathTo,clock} from '../src/runtime.mjs';
import {replay} from '../src/ledger.mjs';
import {readReplay,download} from '../src/history.mjs';
import {following,tradingDay} from '../src/calendar.mjs';
import {companyNews} from '../src/morning-exchange.mjs';
import {digest} from '../src/storage.mjs';
import {observation} from '../src/holding-journal.mjs';
import {relevance} from '../src/morning-policy.mjs';

const end=process.argv[2];
if(!tradingDay(end)||end+'T09:20:00'>clock())throw Error('请指定已到 09:20 并有本地基准存档的交易日');
const days=(await readReplay('benchmark-'+end)).slice(-21).map(r=>r.date);
if(days.length!==21||days.at(-1)!==end||days.slice(1).some((day,i)=>following(days[i]).toISOString().slice(0,10)!==day))throw Error('交易日基准不完整');
const ledger=await encryptedStore(pathTo('data/positions.local')).load();
if(!ledger?.trades)throw Error('缺少可回放的交易明细');
const samples=[],companies=new Map();
for(const [i,day] of days.slice(1).entries()){
  const previous=days[i];
  const values=await readReplay('values-'+previous).catch(()=>[]);
  const byCode=new Map(values.filter(v=>v.TRADE_DATE?.startsWith(previous)).map(v=>[v.SECURITY_CODE,v]));
  const book=replay(ledger.trades.filter(t=>t.date<day));
  const rows=[];
  for(const a of book.accounts.values()){
    if(!a.qty)continue;
    const v=byCode.get(a.id.slice(2));
    const stock={id:a.id,name:v?.SECURITY_NAME_ABBR||a.name,sector:v?.BOARD_NAME||''};
    companies.set(a.id,stock);
    const journal=ledger.journals?.find(j=>j.key===a.roundKey);
    const plan=journal?.entries.find(entry=>entry.date<day)?.plan??null;
    const {held}=observation(a,book,[],day);
    rows.push({...stock,previous:v?.CLOSE_PRICE??null,qty:a.qty,cost:a.cost,available:a.qty,basis:a.basis/100,realized:a.realized/100,held,plan,dailyRealized:0});
  }
  samples.push({day,previous,rows});
}
const span={start:days[0],end};
const cache=encryptedStore(pathTo('data/morning-replay.local'));
const key=digest([span,...companies.values()]);
let corpus=process.argv.includes('--cached')?await cache.load():null;
if(!corpus||corpus.key!==key){
  const issuers={};
  await download([...companies.keys()],async id=>{
    issuers[id]=await companyNews({id,...span}).catch(()=>({events:[],missing:['公司公告获取失败']}));
  },3);
  corpus={key,issuers};
  await cache.save(corpus);
}
if(process.argv.includes('--companies')){console.log('公司截面已加密缓存',companies.size);process.exit(0)}
if(!corpus.policy||process.argv.includes('--policy')){
  const {regulations}=await import('../src/morning-policy.mjs');
  corpus.policy=await regulations({...span,stocks:[...companies.values()]});
  await cache.save(corpus);
}
const {morningReport}=await import('../src/morning.mjs');
const archive=(await encryptedStore(pathTo('data/morning.local')).load())?.reports??[];
const results=[];
for(const mode of ['公告','公告和监管','公告、监管和行情']){
  const gov=mode!=='公告',market=mode.endsWith('行情');
  let events=0,verified=0,regulatory=0,previous=0,auction=0,gaps=0,positions=0,actionable=0,plans=0;
  const distinct=new Set();
  for(const sample of samples){
    const {day,rows}=sample;
    const quotes=new Map();
    const stored=archive.find(r=>r.day===day);
    for(const r of stored?.rows??[])if(market&&r.quoteTime)quotes.set(r.id,{time:r.quoteTime,bid:r.price,ask:r.price,previous:r.previous});
    const policyEvents=gov?corpus.policy.events.flatMap(({id,ids,scope,...e})=>{
      const match=relevance(rows,e.title,e.body);
      return match?[{...e,...match}]:[];
    }):[];
    const report=morningReport({day,rows:rows.map(r=>({...r,previous:market?r.previous:null})),issuers:corpus.issuers,
      policy:gov?{...corpus.policy,events:policyEvents}:{events:[],missing:[]},quotes,generatedAt:clock().slice(0,19),replay:true});
    positions+=report.rows.length;
    if(market&&day===end&&process.argv.includes('--example')){
      report.summary.unshift('历史回放，按前一交易日结束时的账本重建。公告网页可能事后修订，不代表当时已运行。');
      await encryptedStore(pathTo('data/morning-history.local')).save(report);
    }
    for(const r of report.rows){
      if(r.plan)plans++;
      if(r.events.length)events++;
      if(r.previous>0)previous++;
      if(r.price>0)auction++;
      if(!r.advice.includes('不足'))actionable++;
      if(r.events.some(e=>e.kind==='待核实'))gaps++;
      for(const event of r.events){
        if(event.verified)verified++;
        if(event.regulatory)regulatory++;
        distinct.add(event.url);
      }
    }
  }
  results.push({mode,positions,plans,events,distinct:distinct.size,verified,regulatory,previous,auction,gaps,actionable});
}
console.log(JSON.stringify({start:days[1],end,sessions:samples.length,companies:companies.size,results,regulatoryGaps:corpus.policy.missing},null,2));

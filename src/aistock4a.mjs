import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,readFile,rm,stat,utimes} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {closeReadyAt,tradingDay} from './calendar.mjs';
import {revision} from './snapshots.mjs';
import {exclusive} from './local-lock.mjs';
import {clock,pathTo} from './runtime.mjs';
import {atomicWrite,readJson,saveJson} from './storage.mjs';

const root=pathTo('data/aistock4a'),backend=root+'/upstream/backend';
const python=root+'/venv/'+(process.platform==='win32'?'Scripts/python.exe':'bin/python');
let probe;
function available(){
  if(!existsSync(python)||!existsSync(backend+'/main.py')||!existsSync(root+'/store/raw/sectors_meta.json'))return false;
  // An interrupted virtualenv install can leave python.exe but no packages.
  return probe??=new Promise(resolve=>{
    const child=launch(root+'/store',['-I','-c','import fastapi, uvicorn, apscheduler'],15000);
    child.once('error',()=>resolve(false));
    child.once('close',code=>resolve(code===0));
  }).then(ok=>{if(!ok)probe=null;return ok});
}
const reader=dir=>file=>readJson(dir+'/'+file).catch(()=>null);
const stockCode=/^(sh6|sz[03]|bj[498])\d{5}$/;

// Pass OS essentials only. Model settings, if configured, belong to the upstream instance.
function launch(store,args,timeout=1800000){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
    /^(path|systemroot|windir|temp|tmp|home|userprofile|appdata|localappdata|lang|comspec|pathext)$/i.test(key)));
  Object.assign(env,{ASTOCK_DATA_DIR:store,APP_PROFILE:'oss',STORAGE_READ:'files',PYTHONUTF8:'1',PYTHONUNBUFFERED:'1'});
  return spawn(python,args,{env,cwd:backend,windowsHide:true,stdio:['ignore','pipe','ignore'],
    timeout});
}


const subset=(r,keys)=>Object.fromEntries(keys.split(' ').map(k=>[k,r[k]]));
const endOf=series=>series?.nodes?.at(-1)?.date;
export function stageSummary(market,raw,sectors,pool,groups,stocks,charts){
  if(!market?.date||!raw)return null;
  const day=market.date,bench=endOf(raw.sh000300);
  const names=new Map(stocks.map(s=>[s.id,s]));
  const indices=market.indices.map(i=>({...i,asOf:endOf(raw[i.code])}));
  const sectorRows=sectors.map(s=>({...s,asOf:endOf(raw[s.code])})).filter(s=>s.has_chart&&s.asOf);
  const members=new Map();
  let covered=0;
  for(const g of groups){
    if(!g?.analyzed||g.as_of!==day||bench!==day)continue;
    covered++;
    for(const m of g.members){
      const stock=names.get(m.code);
      if(!stock||stock.traded===false||!stockCode.test(m.code)||!Number.isFinite(m.close)||!Number.isFinite(stock.close)||Math.abs(stock.close-m.close)>.006)continue;
      const prior=members.get(m.code);
      if(prior&&(prior.sig_date||'')>=(m.sig_date||''))continue;
      const row=subset(m,'code sub sub_confirmed rs60 dev250 ma250 slope_5w sig sig_date pivot stop grade quality close');
      members.set(m.code,{...row,industry:g.name});
    }
  }
  const current=covered>0&&stageCurrent(day,market,pool)&&!!pool.window_from;
  const focus=[];
  if(current)for(const s of pool.items){
    const m=members.get(s.code);
    if(!m||s.date!==m.sig_date||s.type!==m.sig||s.date<pool.window_from||s.date>day||s.close!==m.close)continue;
    if(s.type==='buy'&&(!['A','B'].includes(s.grade)||![1,2].includes(s.stage)))continue;
    // The upstream pool retains candidates when an adjusted chart fails validation.
    // Reconcile with the actual chart instead of treating their initial grade as verified.
    const chart=charts.get(s.code);
    const sig=chart?.signals?.find(x=>x.date===s.date&&x.type===s.type);
    if(!sig||chart.dates?.at(-1)!==day||chart.bars?.at(-1)?.[1]!==m.close||
       !Number.isFinite(s.pivot)||!Number.isFinite(s.price)||!(s.vol_ratio>=1.3)||
       ['pivot','price','grade','quality','stop','vol_ratio'].some(k=>sig[k]!==s[k])){
      m.unverified=true;
      continue;
    }
    focus.push({...m,...subset(sig,'grade quality pivot stop price vol_ratio status detail atr20')});
  }
  return {asOf:day,bench,indices,sectors:sectorRows,covered,total:sectors.length,universe:members.size,
    focus:current?focus:null,excluded:current?pool.items.length-focus.length:null,from:current?pool.window_from:null,members};
}

// Industry flows use sector codes and overlapping time windows, never stock prices.
export function sectorRadar(radar,day){
  if(!day||radar?.date!==day||!Array.isArray(radar.rows))return null;
  return {source:radar.source,rows:radar.rows.map(r=>subset(r,'code name main main5 main20 chg'))};
}

async function load(snapshot,store){
  const read=reader(store);
  const {stocks}=snapshot;
  const [market,raw,sectors,pool,index]=await Promise.all(['snapshot/market.json','raw/klines.json',
    'snapshot/sectors.json','snapshot/focus_pool.json','snapshot/members/_index.json'].map(read));
  if(!market?.date||!raw)return null;
  const groups=await Promise.all(Object.keys(index||{}).filter(k=>/^pt\d+$/.test(k)).map(k=>read('snapshot/members/'+k+'.json')));
  const charts=new Map(await Promise.all((pool?.items||[]).filter(s=>stockCode.test(s.code))
    .map(async s=>[s.code,await read('snapshot/charts/'+s.code+'.json')])));
  const state=stageSummary(market,raw,sectors||[],pool,groups,stocks,charts);
  const day=market.date;
  const prices=new Map(stocks.filter(s=>s.traded!==false).map(s=>[s.id,s]));
  if(day!==snapshot.date||!(Math.abs(raw.sh000300?.nodes?.at(-1)?.close-snapshot.plan?.close)<=.01)){
    state.members.clear();state.focus=null;state.universe=state.covered=0;
  }
  if(!/^\d{4}-\d\d-\d\d$/.test(day))return null;
  const [moves,dragon,first,radar]=await Promise.all(['screener/'+day,'dragon/pool-'+day,
    'dragon/watchlist-'+day,'radar/flow-radar-'+day].map(f=>read(f+'.json')));
  const pick=(d,fields)=>d?.date===day?d.items.filter(x=>day===snapshot.date&&prices.has(x.code)&&stockCode.test(x.code)).map(x=>subset(x,fields)):null;
  state.moves=pick(moves,'code name quote_date tag chg vol_ratio industry price')?.filter(r=>r.quote_date===day&&prices.get(r.code)?.close===r.price)
    .map(r=>({...r,chg:prices.get(r.code).pct}))??null;
  state.quotes=moves?.quotes;
  state.dragon=pick(dragon,'code name lbc zbc hybk industry reg');
  state.first=pick(first,'code name industry first_seal zbc');
  state.radar=sectorRadar(radar,snapshot.date);
  return state;
}

async function names(store,stocks){
  const file=store+'/snapshot/stock_names.json';
  const items=stocks.filter(s=>stockCode.test(s.id)).map(({id:code,name})=>({code,name}));
  if(!items.length)throw Error('股票名称缺失');
  await mkdir(store+'/snapshot',{recursive:true});
  await saveJson(file,{as_of:clock().slice(0,19),source:'zhishi',count:items.length,total_expected:items.length,items});
}

async function execute(store,module,args=[],progress){
  const shared=module==='shared';
  const command=shared?[pathTo('scripts/stage_market.py'),...args]:['-m',module,...args];
  // The provider throttles the full universe; leave time for fallback quotes.
  const task=launch(store,command,shared&&args[0]==='jobs.fetch_members'?3600000:1800000);
  createInterface({input:task.stdout}).on('line',line=>{
    const m=/^\[(\d+\/\d+)\]/.exec(line);
    if(m&&progress)progress(m[1]);
  });
  await new Promise((resolve,reject)=>{
    task.once('error',reject);
    task.once('close',code=>code===0?resolve():reject(Error(module)));
  });
}

// Only run public market jobs. In particular, EOD also writes P&L and can run simulated trades.
async function refreshStage(snapshot,status,store){
  const read=reader(store);
  const run=(...args)=>execute(store,...args);
  async function step(label,fn,required=false){
    status.step=label;
    try{await fn()}catch{
      status.failed.push(label);
      if(required)throw Error(label);
    }
  }
  const shared=(module,progress)=>run('shared',[module,snapshot.revision||snapshot.updated],progress);
  await step('股票名称',()=>names(store,snapshot.stocks),true);
  await step('指数与市场情绪',()=>run('jobs.fetch_daily',['--only','sh000001,sz399001,sz399006,sh000688,sh000300']),true);
  const raw=await read('raw/klines.json');
  if(endOf(raw?.sh000300)!==snapshot.date||!(Math.abs(raw.sh000300.nodes.at(-1).close-snapshot.plan.close)<=.01)){
    status.failed.push('沪深300 与知势收盘日期或点位不一致');throw Error('benchmark');
  }
  await step('行业日线',async()=>{
    if(!Object.keys(raw).some(k=>k.startsWith('pt')))await run('jobs.fetch_sector_klines');
    await run('jobs.fetch_sector_klines',['--no-seed']);
  });
  await step('阶段与关键点',()=>run('jobs.build_snapshot'),true);
  const map=await stat(store+'/snapshot/flow_sector_map.json').catch(()=>null);
  if(!map||Date.now()-map.mtimeMs>7*86400000||!existsSync(store+'/snapshot/flow_members.json'))
    await step('行业映射',()=>run('tools.build_flow_sector_map'));
  await step('成分股阶段',()=>shared('jobs.fetch_members',n=>status.step='成分股阶段 '+n),true);
  await step('突破与破位',()=>shared('jobs.build_focus_pool'),true);
  await step('量能异动',()=>shared('screener'));
  await step('擒龙与首板',()=>run('jobs.dragon_daily',['--date',snapshot.date]));
  await step('资金雷达',()=>run('jobs.flow_radar',['--date',snapshot.date]));
}

// An interrupted run can leave a new index beside an old focus pool.
export function stageCurrent(day,market,pool){
  return market?.date===day&&pool?.date===day&&pool.signals_as_of===day;
}

// The upstream jobs reuse same-day files and can read portfolios from their data dir.
// Carry only public history into an empty workspace. Never seed today's bars or signals.
async function seed(dir,work,day){
  for(const name of ['raw','snapshot','dragon'])await mkdir(work+'/'+name);
  const legacy=dir+'/store',history=dir+'/history';
  const raw=await reader(history)('raw/klines.json')||await reader(legacy)('raw/klines.json')||{};
  const bars={};
  for(const [code,series] of Object.entries(raw)){
    if(!/^(pt\d+|sh000001|sz399001|sz399006|sh000688|sh000300)$/.test(code))continue;
    const nodes=series?.nodes??series;
    if(Array.isArray(nodes))bars[code]={nodes:nodes.filter(b=>b.date<day)};
  }
  await saveJson(work+'/raw/klines.json',bars);
  const prior=bars.sh000300?.nodes.at(-1)?.date;
  const files=['raw/sectors_meta.json','raw/sector_bk_map.json','raw/sector_klines_seed.json',
    'snapshot/flow_sector_map.json','snapshot/flow_members.json'];
  if(/^\d{4}-\d\d-\d\d$/.test(prior))files.push('dragon/pool-'+prior+'.json');
  for(const file of files){
    const from=(existsSync(history+'/'+file)?history:legacy)+'/'+file;
    if(existsSync(from))await copyInput(from,work+'/'+file);
  }
}

async function copyInput(from,to){
  const {mtime}=await stat(from);
  await atomicWrite(to,await readFile(from));
  await utimes(to,mtime,mtime);
}

async function keepHistory(dir,work,day){
  const history=dir+'/history';
  for(const name of ['raw','snapshot','dragon'])await mkdir(history+'/'+name,{recursive:true});
  for(const file of ['raw/klines.json','snapshot/flow_sector_map.json','snapshot/flow_members.json','dragon/pool-'+day+'.json']){
    if(existsSync(work+'/'+file))await copyInput(work+'/'+file,history+'/'+file);
  }
}

export function createAistock({market,positions,preview=false,dir=root,installed=available,now=clock,refresh=refreshStage}){
  let status={running:false,failed:[]},cache,checked;
  const key=s=>s.date+':'+(s.revision||s.updated);
  const matches=(s,info)=>info?.asOf===s.date&&info.bench===s.date&&
    (s.revision?info.revision===s.revision:!!s.updated&&info.updated===s.updated);
  const published=dir+'/stage.json';
  async function completed(){
    const data=await reader(dir)('stage.json');
    if(!Array.isArray(data?.focus)||!Array.isArray(data?.members)||!data.members.length||
      data.members.some(row=>!Array.isArray(row)||row[0]!==row[1]?.code))return null;
    return data;
  }
  async function readStage(snapshot){
    const data=await completed();
    if(!data)return load(snapshot,dir+'/store');
    return {...data,members:new Map(data.members)};
  }
  async function update(snapshot){
    const work=await mkdtemp(dir+'/run-');
    try{
      await seed(dir,work,snapshot.date);
      await refresh(snapshot,status,work);
      status.step='核验阶段结果';
      const info=await load(snapshot,work);
      if(!info?.focus||!info.universe||info.bench!==snapshot.date){
        status.failed.push('阶段或信号数据不完整');
        return;
      }
      if(key(snapshot)!==key(market())){
        status.failed.push('收盘版本已变化，请重新更新');
        return;
      }
      await saveJson(published,{...info,failed:[...status.failed],members:[...info.members],revision:snapshot.revision,updated:snapshot.updated});
      await keepHistory(dir,work,snapshot.date).catch(()=>status.failed.push('缓存历史行情'));
    }finally{await rm(work,{recursive:true,force:true})}
  }
  return async input=>{
    if(!await installed())return input.op==='summary'?null:{installed:false};
    const snapshot=market();
    const stamp=now();
    const canRun=!preview&&tradingDay(snapshot.date)&&stamp.slice(0,10)===snapshot.date&&stamp.slice(11,16)>=closeReadyAt;
    if(input.op==='daily'){
      if(!canRun||status.running||checked===key(snapshot))return;
      checked=key(snapshot);
      const info=await completed();
      if(key(snapshot)!==key(market())||matches(snapshot,info))return;
    }
    if(input.op==='refresh'||input.op==='daily'){
      if(!canRun)throw Error('需在交易日 15:10 后取得当天知势收盘数据。');
      if(!status.running){
        checked=key(snapshot);
        status={running:true,step:'准备行情',failed:[]};
        void exclusive(published,()=>update(snapshot)).catch(error=>{
          if(error.code==='EADDRINUSE'){
            checked=null;
            status.failed.push('另一个进程正在更新阶段数据');
            return;
          }
          if(!status.failed.includes(status.step))status.failed.push(status.step);
        }).finally(()=>{
          status.running=false;status.step=null;cache=null;
        });
      }
    }
    if(!['status','summary','technical'].includes(input.op))return {status};
    // Cross-checking a shortlist needs only public local snapshots, never the Python UI or the ledger.
    const local=input.op==='summary';
    if(local&&status.running)return null;
    const stampKey=await revision([published],true);
    if(!cache||cache.key!==key(snapshot)||cache.stampKey!==stampKey||cache.legacy&&Date.now()-cache.at>60000){
      const value=readStage(snapshot).catch(error=>{
        if(cache?.value===value)cache=null;
        throw error;
      });
      cache={key:key(snapshot),stampKey,legacy:!existsSync(published),at:Date.now(),value};
    }
    const info=await cache.value;
    const current=key(snapshot)===key(market())&&matches(snapshot,info);
    if(local)return !status.running&&current?info:null;
    if(input.op==='technical')return {installed:true,canRun,status:{...status},date:info?.asOf,
      data:!status.running&&current?info:null};
    if(!info)return {installed:true,status,canRun};
    const {members,failed=[],...data}=info;
    const issues=new Set([...failed,...status.failed]);
    if(!data.radar?.rows?.length)issues.add('资金雷达');
    if(!data.moves)issues.add('量能异动');
    if(!data.first||!data.dragon)issues.add('擒龙与首板');
    const result={installed:true,status:status.running?status:{...status,failed:[...issues]},canRun,data};
    if(input.personal===true&&current){
      const held=positions()?.map(p=>p.id)??null;
      const ids=new Set([...(held||[]),...(Array.isArray(input.watch)?input.watch:[])]);
      result.personal={held,rows:[...ids].filter(id=>stockCode.test(id)).map(code=>members.get(code)||{code})};
    }
    return result;
  };
}

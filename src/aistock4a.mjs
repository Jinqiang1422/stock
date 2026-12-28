import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {readFile,writeFile,rename,mkdir,stat} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {setTimeout as wait} from 'node:timers/promises';
import {clock,pathTo} from './market.mjs';

const root=pathTo('data/aistock4a'), store=root+'/store', backend=root+'/upstream/backend';
const python=root+'/venv/'+(process.platform==='win32'?'Scripts/python.exe':'bin/python');
const installed=()=>existsSync(python)&&existsSync(backend+'/main.py');
const read=file=>readFile(store+'/'+file,'utf8').then(JSON.parse).catch(()=>null);
const stockCode=/^(sh6|sz[03]|bj[498])\d{5}$/;

// Pass OS essentials only. Model settings, if configured, belong to the upstream instance.
function launch(args,service=false){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
    /^(path|systemroot|windir|temp|tmp|home|userprofile|appdata|localappdata|lang|comspec|pathext)$/i.test(key)));
  Object.assign(env,{ASTOCK_DATA_DIR:store,APP_PROFILE:'oss',STORAGE_READ:'files',PYTHONUTF8:'1',PYTHONUNBUFFERED:'1'});
  return spawn(python,args,{env,cwd:backend,windowsHide:true,stdio:[service?'pipe':'ignore','pipe','ignore'],
    timeout:service?0:1800000});
}

function workbench(){
  let child,opening;
  async function start(){
    const proc=child=launch([pathTo('scripts/aistock4a.py')],true);
    const port=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{proc.kill();reject(Error('工作台启动超时'))},15000);
      createInterface({input:proc.stdout}).on('line',line=>{
        const m=/^@local (\d{1,5})$/.exec(line);
        if(m){clearTimeout(timer);resolve(+m[1])}
      });
      const stop=()=>{
        clearTimeout(timer);
        if(child===proc){child=null;opening=null}
        reject(Error('工作台未启动'));
      };
      proc.once('error',stop);proc.once('close',stop);
    });
    const url='http://127.0.0.1:'+port;
    for(let i=0;i<40&&proc===child;i++){
      try{
        const result=await fetch(url+'/api/health',{signal:AbortSignal.timeout(600)});
        if((await result.json()).data?.ok)return url;
      }catch{}
      await wait(125);
    }
    proc.kill();throw Error('工作台未就绪');
  }
  return ()=>opening??=start();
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
  const current=covered>0&&pool?.date===day&&pool.signals_as_of===day&&!!pool.window_from;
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

async function load(snapshot){
  const {stocks}=snapshot;
  const [market,raw,sectors,pool,index]=await Promise.all(['snapshot/market.json','raw/klines.json',
    'snapshot/sectors.json','snapshot/focus_pool.json','snapshot/members/_index.json'].map(read));
  if(!market||!raw)return null;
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

async function names(stocks){
  const file=store+'/snapshot/stock_names.json';
  const items=stocks.filter(s=>stockCode.test(s.id)).map(({id:code,name})=>({code,name}));
  if(!items.length)throw Error('股票名称缺失');
  await mkdir(store+'/snapshot',{recursive:true});
  await writeFile(file+'.tmp',JSON.stringify({as_of:clock().slice(0,19),source:'zhishi',count:items.length,total_expected:items.length,items}));
  await rename(file+'.tmp',file);
}

async function run(module,args=[],progress){
  const task=launch(module==='shared'?[pathTo('scripts/stage_market.py'),...args]:['-m',module,...args]);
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
async function refresh(snapshot,status){
  async function step(label,fn,required=false){
    status.step=label;
    try{await fn()}catch{
      status.failed.push(label);
      if(required)throw Error(label);
    }
  }
  const shared=(module,progress)=>run('shared',[module,snapshot.updated],progress);
  await step('股票名称',()=>names(snapshot.stocks),true);
  await step('指数与市场情绪',()=>run('jobs.fetch_daily',['--only','sh000001,sz399001,sz399006,sh000688,sh000300']),true);
  const raw=await read('raw/klines.json');
  if(endOf(raw?.sh000300)!==snapshot.date||!(Math.abs(raw.sh000300.nodes.at(-1).close-snapshot.plan.close)<=.01)){
    status.failed.push('沪深300 与知势收盘日期不一致');return;
  }
  await step('行业日线',async()=>{
    if(!Object.keys(raw).some(k=>k.startsWith('pt')))await run('jobs.fetch_sector_klines');
    await run('jobs.fetch_sector_klines',['--no-seed']);
  });
  await step('阶段与关键点',()=>run('jobs.build_snapshot'),true);
  const map=await stat(store+'/snapshot/flow_sector_map.json').catch(()=>null);
  if(!map||Date.now()-map.mtimeMs>7*86400000||!existsSync(store+'/snapshot/flow_members.json'))
    await step('行业映射',()=>run('tools.build_flow_sector_map'));
  await step('成分股阶段',()=>shared('jobs.fetch_members',n=>status.step='成分股阶段 '+n));
  await step('突破与破位',()=>shared('jobs.build_focus_pool'));
  await step('量能异动',()=>shared('screener'));
  await step('擒龙与首板',()=>run('jobs.dragon_daily',['--date',snapshot.date]));
  await step('资金雷达',()=>run('jobs.flow_radar',['--date',snapshot.date]));
}

// An interrupted run can leave a new index beside an old focus pool.
export function stageCurrent(day,market,pool){
  return market?.date===day&&pool?.date===day&&pool.signals_as_of===day;
}

export function createAistock({market,positions,preview=false}){
  const open=workbench();
  let status={running:false,failed:[]},cache,checkedDay;
  return async input=>{
    if(!installed())return {installed:false};
    const snapshot=market();
    const now=clock();
    const canRun=!preview&&now.slice(0,10)===snapshot.date&&now.slice(11,16)>='15:10';
    if(input.op==='daily'){
      if(!canRun||status.running||checkedDay===snapshot.date)return;
      checkedDay=snapshot.date;
      const [index,pool]=await Promise.all([read('snapshot/market.json'),read('snapshot/focus_pool.json')]);
      if(snapshot.date!==market().date||stageCurrent(snapshot.date,index,pool))return;
    }
    if(input.op==='refresh'||input.op==='daily'){
      if(!canRun)throw Error('需在交易日 15:10 后取得当天知势收盘数据。');
      if(!status.running){
        checkedDay=snapshot.date;
        status={running:true,step:'准备行情',failed:[]};
        void refresh(snapshot,status).catch(()=>{}).finally(()=>{
          status.running=false;status.step=null;cache=null;
        });
      }
    }
    if(!['status','summary'].includes(input.op))return {status};
    // Cross-checking a shortlist needs only public local snapshots, never the Python UI or the ledger.
    const local=input.op==='summary';
    if(local&&status.running)return null;
    const url=preview||local?null:await open().catch(()=>null);
    if(!cache||cache.snapshot!==snapshot||Date.now()-cache.at>60000){
      const value=load(snapshot).catch(error=>{
        if(cache?.value===value)cache=null;
        throw error;
      });
      cache={snapshot,at:Date.now(),value};
    }
    const info=await cache.value;
    if(local)return status.running||snapshot!==market()?null:info;
    if(!info)return {installed:true,url,status,canRun};
    const {members,...data}=info;
    const result={installed:true,url,status,canRun,data};
    if(input.personal===true&&info.asOf===snapshot.date){
      const held=positions()?.map(p=>p.id)??null;
      const ids=new Set([...(held||[]),...(Array.isArray(input.watch)?input.watch:[])]);
      result.personal={held,rows:[...ids].filter(id=>stockCode.test(id)).map(code=>members.get(code)||{code})};
    }
    return result;
  };
}

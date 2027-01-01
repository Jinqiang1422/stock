import {execFile,spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {promisify} from 'node:util';
import {tradingDay} from './calendar.mjs';
import {clock,pathTo} from './runtime.mjs';
import {readJson,saveJson} from './storage.mjs';

const root=pathTo('data/sequoia');
const python=pathTo('data/sequoia/venv/'+(process.platform==='win32'?'Scripts/python.exe':'bin/python'));
const providers=['tickflow','baostock','akshare','tushare'];
const labels={ma_volume:'均线放量',turtle:'海龟突破',flag:'高旗形',shakeout:'涨停回踩',limit_down:'上升趋势放量急跌',rps:'RPS 强势股',private_placement:'定向增发'};
const defaults={source:'tickflow',fallbacks:[],daily:true,notify:'off'};

export function settings(input){
  const {source,fallbacks,daily,notify}=input;
  if(!providers.includes(source)||!Array.isArray(fallbacks)||fallbacks.some(s=>!providers.includes(s))||
    new Set([source,...fallbacks]).size!==1+fallbacks.length||typeof daily!=='boolean'||!['off','dashboard','cards'].includes(notify))
    throw Error('请检查行情源顺序和推送设置');
  return {source,fallbacks,daily,notify};
}

async function repairLauncher(){
  // The bundled Node and Python live under the same versioned dependencies directory.
  const base=resolve(dirname(process.execPath),'../../python/python.exe');
  if(process.platform!=='win32'||!existsSync(base))throw Error();
  await promisify(execFile)(base,['-I',pathTo('scripts/setup-sequoia.py'),'--repair'],
    {cwd:root,windowsHide:true,timeout:20000});
}

export async function execute({op,source,fallbacks,cards,lastDay,revision,closeOnly},progress,{launch=spawn,repair=repairLauncher}={}){
  const args=['-X','utf8','-u',pathTo('scripts/sequoia.py'),op,source];
  if(op==='scan')args.push('--fallbacks',...fallbacks);
  if(op==='scan'&&lastDay)args.push('--last-day',lastDay);
  if(op==='scan'&&revision)args.push('--revision',revision);
  if(closeOnly)args.push('--close-only');
  else if(cards)args.push('--cards');
  const attempt=()=>new Promise((resolve,reject)=>{
    const task=launch(python,args,{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe'],
      timeout:op==='backfill'?12*3600_000:op==='sync'?3600_000:1800_000});
    let last,started=false,missingDependency=false;
    // Never echo raw SDK output, URLs or environment settings to the client.
    createInterface({input:task.stderr}).on('line',line=>{
      if(/^(ModuleNotFoundError|ImportError):/.test(line))missingDependency=true;
    });
    createInterface({input:task.stdout}).on('line',line=>{
      if(!line.startsWith('@sequoia '))return;
      try{
        const event=JSON.parse(line.slice(9));
        started=true;
        if(event.step)progress(event.step);
        else last=event;
      }catch{}
    });
    task.on('error',()=>reject(Error('无法启动 Python，请运行 scripts/setup-sequoia.py')));
    task.on('close',code=>{
      if(task.killed)reject(Error('任务超时，请检查行情源响应后重试'));
      else if(last?.problem||(code===0&&last?.done))resolve(last);
      else if(!started&&code===103)resolve(null);
      else if(!started&&missingDependency)reject(Error('Python 依赖缺失或不兼容，请运行 scripts/setup-sequoia.py'));
      else reject(Error('扫描进程异常退出'+(code==null?'':'（退出码 '+code+'）')));
    });
  });
  // Windows launcher error 103 occurs before Python starts. Never replay a started job.
  const result=await attempt();
  if(result)return result;
  progress('repair');
  const failed=Error('原 Python 运行时已失效，请使用兼容版本运行 scripts/setup-sequoia.py --repair');
  try{await repair()}catch{throw failed}
  const retry=await attempt();
  if(!retry)throw failed;
  return retry;
}

function summary(report){
  const lines=['知势 · Sequoia-X 盘后扫描',report.day?report.day+' · '+report.source+' · '+report.covered+' 只':'行情任务未完成'];
  for(const g of report.groups){
    const stocks=g.codes.slice(0,20).map(s=>(report.names[s]||'')+s);
    lines.push(labels[g.key]+' · '+(g.issues?'数据不完整':g.codes.length+' 只')+' '+stocks.join(' ')+(g.codes.length>20?' …':''));
  }
  return lines.join('\n')+'\n完整名单请查看知势看板。仅供研究。';
}

export async function createSequoia({dir=root,now=clock,run=execute,installed=()=>existsSync(python),send,preview=false,market=()=>null}={}){
  const file=dir+'/state.json';
  await mkdir(dir,{recursive:true});
  let state=await readJson(file).catch(e=>{if(e.code==='ENOENT')return {config:defaults};throw e});
  settings(state.config);
  let busy=null,queue=Promise.resolve(),failure='';
  const status=()=>({...state,busy,preview,installed:installed(),failure,labels,providers});
  const serial=fn=>{const job=queue.then(fn);queue=job.catch(()=>{});return job};
  async function save(next){await saveJson(file,next);state=next}
  async function finish(job,output){
    const {problem,count,day}=output;
    let {report}=output;
    const when=now().slice(0,19);
    let note=problem||'';
    const active=market();
    const shared=report?.revision||report?.shared&&job.revision;
    const outdated=job.revision!==active?.revision||(job.closeOnly||shared)&&(report?.revision!==job.revision||report?.day!==active?.date);
    const regressed=report?.day&&state.market?.day===active?.date&&active?.revision&&
      state.market.revision===active.revision&&(report.day<active.date||report.day===active.date&&!shared);
    if(report&&job.op==='scan'&&regressed&&!outdated){
      note='本次数据与当前收盘版本不匹配，保留已核验形态。';
      report={...report,day:null};
    }
    if(report&&job.op==='scan'&&outdated){
      note='收盘版本已变化，已保留上次扫描，请重新扫描。';
      report=null;
    }
    if(report){
      if(report.groups.some(g=>g.issues))note+=' 部分策略数据异常，请查看对应分组。';
      if(report.groups.some(g=>g.pushFailed))note+=' 飞书卡片未确认送达。';
      if(!regressed&&job.notify==='dashboard'&&report.groups.some(g=>g.codes.length)){
        try{note+=' '+(await send(summary(report))||'已推送飞书摘要')}catch{note+=' 飞书摘要未确认送达。'}
      }
    }
    const last={op:job.op,source:job.source,when,note:note.trim(),count,day};
    // An unavailable market must not erase the last validated market selection.
    const next={...state,last};
    if(report){
      if(report.day)next.market={...report,scannedAt:when,groups:report.groups.filter(g=>g.key!=='private_placement')};
      if(!job.closeOnly)next.notice={day:report.noticeDay,marketDay:problem?null:report.day,group:report.groups.find(g=>g.key==='private_placement')};
    }
    await save(next);
  }
  async function start(op,source,scheduledDay,closeOnly=false){
    if(!installed())throw Error('请先运行 scripts/setup-sequoia.py');
    if(!providers.includes(source))throw Error('未知数据源');
    // Reserve the scheduled run before any external notification, including on restart.
    if(scheduledDay)await save({...state,attempt:scheduledDay});
    const notify=scheduledDay?state.config.notify:'off';
    const revision=op==='scan'?market()?.revision:undefined;
    const job=busy={op,source,closeOnly,step:op,started:now().slice(0,19),notify,revision};
    failure='';
    const lastDay=scheduledDay?undefined:state.market?.day;
    Promise.resolve().then(()=>run({op,source,closeOnly,fallbacks:state.config.fallbacks,cards:notify==='cards',lastDay,revision},
      step=>{job.step=step})).catch(e=>({problem:e.message})).then(output=>serial(async()=>{
        try{await finish(job,output)}catch{failure='无法保存扫描结果，请检查本机存储'}
        finally{busy=null}
      }));
    return status();
  }
  function request(input){
    return serial(async()=>{
      if(input?.op==='status')return status();
      if(preview)throw Error('预览模式仅可查看结果');
      if(busy)throw Error('已有任务正在运行');
      if(input?.op==='configure'){
        await save({...state,config:settings(input)});
        return status();
      }
      if(!['scan','sync','backfill'].includes(input?.op))throw Error('未知操作');
      const closeOnly=input.op==='scan'&&input.closeOnly===true;
      if(closeOnly&&(!input.revision||input.revision!==market()?.revision))throw Error('收盘版本已变化');
      if(closeOnly&&state.config.source!=='tickflow')throw Error('当前行情源不支持统一收盘快照');
      return start(input.op,input.op==='scan'?state.config.source:input.source,undefined,closeOnly);
    });
  }
  function tick(){
    return serial(async()=>{
      const stamp=now(),day=stamp.slice(0,10);
      if(preview||busy||!state.config.daily||!installed()||stamp.slice(11,16)<'19:15'||
        !tradingDay(day)||state.attempt===day)return;
      return start('scan',state.config.source,day);
    });
  }
  return {request,tick};
}

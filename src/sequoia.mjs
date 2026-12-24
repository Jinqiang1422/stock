import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {tradingDay} from './calendar.mjs';
import {clock,pathTo} from './market.mjs';
import {readJson,saveJson} from './research.mjs';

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

export function execute({op,source,fallbacks,cards},progress){
  const args=['-X','utf8','-u',pathTo('scripts/sequoia.py'),op,source];
  if(op==='scan')args.push('--fallbacks',...fallbacks);
  if(cards)args.push('--cards');
  return new Promise((resolve,reject)=>{
    const task=spawn(python,args,{cwd:root,windowsHide:true,stdio:['ignore','pipe','ignore'],
      timeout:op==='backfill'?12*3600_000:op==='sync'?3600_000:1800_000});
    let last;
    // Never echo raw SDK output, URLs or environment settings to the client.
    createInterface({input:task.stdout}).on('line',line=>{
      if(!line.startsWith('@sequoia '))return;
      try{
        const event=JSON.parse(line.slice(9));
        if(event.step)progress(event.step);
        else last=event;
      }catch{}
    });
    task.on('error',()=>reject(Error('无法启动 Python，请运行 scripts/setup-sequoia.py')));
    task.on('close',code=>{
      if(last?.problem||(code===0&&last?.done))resolve(last);
      else reject(Error('任务中断或超时，请检查 Python 环境和网络后重试'));
    });
  });
}

function summary(report){
  const lines=['知势 · Sequoia-X 盘后扫描',report.day?report.day+' · '+report.source+' · '+report.covered+' 只':'行情任务未完成'];
  for(const g of report.groups){
    const stocks=g.codes.slice(0,20).map(s=>(report.names[s]||'')+s);
    lines.push(labels[g.key]+' · '+(g.issues?'数据不完整':g.codes.length+' 只')+' '+stocks.join(' ')+(g.codes.length>20?' …':''));
  }
  return lines.join('\n')+'\n完整名单请查看知势看板。仅供研究。';
}

export async function createSequoia({dir=root,now=clock,run=execute,installed=()=>existsSync(python),send,preview=false}={}){
  const file=dir+'/state.json';
  await mkdir(dir,{recursive:true});
  let state=await readJson(file).catch(e=>{if(e.code==='ENOENT')return {config:defaults};throw e});
  settings(state.config);
  let busy=null,queue=Promise.resolve(),failure='';
  const status=()=>({...state,busy,preview,installed:installed(),failure,labels,providers});
  const serial=fn=>{const job=queue.then(fn);queue=job.catch(()=>{});return job};
  async function save(next){await saveJson(file,next);state=next}
  async function finish(job,output){
    const {report,problem,count,day}=output;
    const when=now().slice(0,19);
    let note=problem||'';
    if(report){
      if(report.groups.some(g=>g.issues))note+=' 部分策略数据异常，请查看对应分组。';
      if(report.groups.some(g=>g.pushFailed))note+=' 飞书卡片未确认送达。';
      if(job.notify==='dashboard'&&report.groups.some(g=>g.codes.length)){
        try{note+=' '+(await send(summary(report))||'已推送飞书摘要')}catch{note+=' 飞书摘要未确认送达。'}
      }
    }
    const last={op:job.op,source:job.source,when,note:note.trim(),count,day};
    // An unavailable market must not erase the last validated market selection.
    const next={...state,last};
    if(report){
      if(report.day)next.market={...report,groups:report.groups.filter(g=>g.key!=='private_placement')};
      next.notice={day:report.noticeDay,marketDay:report.day,group:report.groups.find(g=>g.key==='private_placement')};
    }
    await save(next);
  }
  async function start(op,source,scheduledDay){
    if(!installed())throw Error('请先运行 scripts/setup-sequoia.py');
    if(!providers.includes(source))throw Error('未知数据源');
    // Reserve the scheduled run before any external notification, including on restart.
    if(scheduledDay)await save({...state,attempt:scheduledDay});
    const notify=scheduledDay?state.config.notify:'off';
    const job=busy={op,source,step:op,started:now().slice(0,19),notify};
    failure='';
    Promise.resolve().then(()=>run({op,source,fallbacks:state.config.fallbacks,cards:notify==='cards'},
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
      return start(input.op,input.op==='scan'?state.config.source:input.source);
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

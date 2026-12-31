import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {clock,pathTo} from './runtime.mjs';

async function akshare(start,end){
  const python=pathTo(process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python');
  const args=['-I','-X','utf8',pathTo('scripts/unlocks.py'),start.replaceAll('-',''),end.replaceAll('-','')];
  const {stdout}=await promisify(execFile)(python,args,{timeout:12000,windowsHide:true,maxBuffer:2_000_000});
  return JSON.parse(stdout);
}

// Same public table as stock_restricted_release_detail_em. Eastmoney uses
// ten thousand shares, whereas AKShare has already converted amounts to shares.
async function direct(start,end){
  const rows=[],signal=AbortSignal.timeout(8000);
  let count,pages;
  for(let page=1;page===1||page<=pages;page++){
    const params=new URLSearchParams({reportName:'RPT_LIFT_STAGE',source:'WEB',client:'WEB',
      columns:'SECURITY_CODE,FREE_DATE,FREE_SHARES_TYPE,ABLE_FREE_SHARES,FREE_RATIO',
      filter:"(FREE_DATE>='"+start+"')(FREE_DATE<='"+end+"')",sortColumns:'FREE_DATE,SECURITY_CODE',
      sortTypes:'1,1',pageSize:'500',pageNumber:String(page)});
    const res=await fetch('https://datacenter-web.eastmoney.com/api/data/v1/get?'+params,{signal});
    if(!res.ok)throw Error('解禁日历请求失败');
    const {result}=await res.json();
    if(page===1)({count,pages}=result);
    if(!Number.isInteger(pages)||pages<1||pages>20||result.count!==count||result.pages!==pages)throw Error('解禁分页异常');
    for(const row of result.data)rows.push({code:row.SECURITY_CODE,day:row.FREE_DATE.slice(0,10),
      type:row.FREE_SHARES_TYPE,shares:row.ABLE_FREE_SHARES==null?null:row.ABLE_FREE_SHARES*10000,ratio:row.FREE_RATIO});
  }
  if(count!==rows.length)throw Error('解禁数据不完整');
  return rows;
}

export function normalizeUnlocks(rows,start,end){
  if(!Array.isArray(rows)||!rows.length)throw Error('解禁日历为空');
  const events=new Map();
  for(const {code,day,type,shares,ratio} of rows){
    if(typeof code!=='string'||!/^\d{6}$/.test(code)||!/^\d{4}-\d{2}-\d{2}$/.test(day)||day<start||day>end||
      new Date(day).toISOString().slice(0,10)!==day)throw Error('解禁日期或证券代码异常');
    const item={code,day,type:typeof type==='string'&&type.trim()?type.trim():'类型待核实',
      shares:Number.isFinite(shares)&&shares>0?Math.round(shares):null,
      percent:Number.isFinite(ratio)&&ratio>=0?ratio*100:null};
    events.set(JSON.stringify(item),item);
  }
  return [...events.values()].sort((a,b)=>a.day.localeCompare(b.day)||b.percent-a.percent||a.code.localeCompare(b.code));
}

export function createUnlocks({now=clock,primary=akshare,fallback=direct}={}){
  let cache,pending,retryAt=0;
  return async stocks=>{
    const stamp=now(),start=stamp.slice(0,10),ms=Date.parse(stamp);
    const end=new Date(Date.parse(start)+29*86400000).toISOString().slice(0,10);
    if(cache?.start!==start||ms-Date.parse(cache.updated)>=3600000){
      if(ms>=retryAt&&!pending){
        pending=(async()=>{
          for(const [source,load] of [['AKShare · 东方财富',primary],['东方财富直连',fallback]]){
            try{
              const events=normalizeUnlocks(await load(start,end),start,end);
              cache={start,end,updated:now(),source,events};
              retryAt=0;
              return;
            }catch{}
          }
          retryAt=Date.parse(now())+60000;
        })().finally(()=>{pending=null});
      }
      await pending;
    }
    if(cache?.start!==start||now().slice(0,10)!==start)throw Error('当日解禁日历不可用');
    const ids=new Map(stocks.filter(s=>/^(sh6|sz[03]|bj[489])\d{5}$/.test(s.id)).map(s=>[s.id.slice(2),s.id]));
    const events=cache.events.filter(e=>ids.has(e.code)).map(e=>({...e,id:ids.get(e.code)}));
    if(!events.length)throw Error('与 A 股列表无匹配');
    return {...cache,stale:retryAt>0,events};
  };
}

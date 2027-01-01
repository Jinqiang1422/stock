import {requestCache} from '../snapshots.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fetchFlows} from '../flow.mjs';
import {clock,pathTo} from '../runtime.mjs';
import {tradingDay} from '../calendar.mjs';
const cache=requestCache(80,300000);
const num=x=>x!==null&&x!==''&&['string','number'].includes(typeof x)&&Number.isFinite(+x)?+x:null;
const day=(d,end)=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&d<=end&&tradingDay(d);
async function query(base,params){
  const url=base+'?'+new URLSearchParams(params);
  return cache(url,async()=>{
    const r=await fetch(url,{signal:AbortSignal.timeout(8100),redirect:'error'});
    if(!r.ok)throw Error('公开行情源暂不可用。');
    const data=await r.json();return {data,at:clock().slice(0,19)};
  });
}
export function costBars(stock,date,data){
  const code=stock.id.slice(2);
  if(!stock.traded||data?.code!==code||!Array.isArray(data.klines))throw Error('缺少可核验的原始日线或当日停牌。');
  const bars=data.klines.map((line,i)=>{
    const [d,o,c,h,l,v,a,,,delta,t]=line.split(',');
    if(!day(d,date)||[o,c,h,l,v,a,delta,t].some(x=>num(x)==null))throw Error('日线不完整，无法核实除权参考价和换手率。');
    if((i&&d<=data.klines[i-1].slice(0,10))||Math.min(+o,+c,+l,+v,+a,+c-delta)<=0||
       +l>Math.min(+o,+c)||+h<Math.max(+o,+c)||+t<0||+t>100)throw Error('成交量、价格、换手或日期不符合估算条件。');
    return {date:d,code:stock.id.slice(0,2)+'.'+code,open:+o,close:+c,high:+h,low:+l,volume:+v*100,amount:+a,turn:+t,preclose:Math.round((+c-delta)*100)/100,adjustflag:'3',tradestatus:'1'};
  });
  if(bars.at(-1)?.date!==date||bars.at(-1).close!==stock.close)throw Error('末日与收盘快照不一致。');
  return bars;
}
const push='https://push2his.eastmoney.com/api/qt/stock/';
const runFile=promisify(execFile);
async function fallback(code,date){
  if(!/^(60[0135]|68[89]|00[0123]|30[01])\d{3}$/.test(code))throw Error('此代码不在筹码估算范围内。');
  return cache('bao'+code+date,async()=>{
    const {stdout}=await runFile(pathTo('data/dsa/venv/'+(process.platform==='win32'?'Scripts/python.exe':'bin/python')),
      ['-I','-B','-X','utf8',pathTo('integrations/dsa/bao.py'),code,date],{cwd:pathTo('data/dsa'),timeout:22000,windowsHide:true,maxBuffer:65536,
        env:{SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,PYTHON_DOTENV_DISABLED:'1'}});
    return {at:clock().slice(0,19),provider:'证券宝',...JSON.parse(stdout)};
  });
}
export async function run({op,input,stocks,snapshot,python,signal}){
  const stock=stocks.get(input.id);if(!stock)throw Error('请先选择股票');
  const {date}=snapshot,code=stock.id.slice(2),secid=(stock.id.startsWith('sh')?'1.':'0.')+code;
  if(op==='cost'){
    if(stock.id.startsWith('bj'))throw Error('上游筹码估算未覆盖北交所。');
    if(!stock.traded)throw Error('停牌不估算筹码。');
    try{
      const {data,at}=await query(push+'kline/get',{secid,klt:101,fqt:0,end:date.replaceAll('-',''),lmt:500,fields1:'f1,f2,f3,f4,f5,f6',fields2:'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61'});
      const bars=costBars(stock,date,data.data);
      const result=await python('cost',{date,bars,code});
      if(result.estimate)return {at,provider:'东方财富',...result};
    }catch{signal?.throwIfAborted()}
    try{
      const result=await fallback(code,date);
      if(result.estimate&&result.close!==stock.close)throw Error('备用日线价格不匹配');
      return result;
    }catch{throw Error('未能取得完整原始日线。东财与证券宝均未通过核验，没有估算筹码。')}
  }
  if(op==='dragon'){
    const {data,at}=await query('https://datacenter-web.eastmoney.com/api/data/v1/get',{reportName:'RPT_DAILYBILLBOARD_DETAILSNEW',columns:'ALL',filter:`(SECURITY_CODE="${code}")(TRADE_DATE<='${date}')`,pageSize:60,pageNumber:1,sortColumns:'TRADE_DATE',sortTypes:-1});
    if(!data.success||!Array.isArray(data.result?.data))throw Error('龙虎榜来源未返回可确认的记录，不能断言未上榜。');
    const rows=data.result.data.map(r=>({代码:r.SECURITY_CODE,日期:r.TRADE_DATE?.slice(0,10),reason:r.EXPLAIN||r.EXPLANATION,buy:num(r.BILLBOARD_BUY_AMT),sell:num(r.BILLBOARD_SELL_AMT),net:num(r.BILLBOARD_NET_AMT)}));
    if(rows.some(x=>x.代码!==code||!day(x.日期,date)))throw Error('龙虎榜标的或上榜日期不匹配。');
    return {rows,at,flag:await python(op,{code,stock_lhb_stock_statistic_em:rows})};
  }
  if(op==='industry'){
    const {rows,at}=await cache('shared-flow'+snapshot.revision,async()=>{
      const raw=await fetchFlows([...stocks.values()]);
      return {rows:raw.rows,at:clock().slice(0,19)};
    });
    const groups=new Map(),seen=new Set();let selected=null;
    for(const v of rows){
      if(!Number.isFinite(v.f124)||!Number.isFinite(v.f62))continue;
      const time=new Date(v.f124*1000+28800000).toISOString();
      if(time.slice(0,10)!==date||time.slice(11,16)<'15:00')continue;
      const id=(v.f13===1?'sh':/^[489]/.test(v.f12)?'bj':'sz')+v.f12,s=stocks.get(id);
      if(!s?.traded||!s.sector||seen.has(id)||s.close!==v.f2)continue;
      seen.add(id);const item=groups.get(s.sector)??{名称:s.sector,'今日主力净流入-净额':0,count:0};
      item['今日主力净流入-净额']+=v.f62;item.count++;groups.set(s.sector,item);
      if(id===stock.id)selected=v.f62;
    }
    if(!groups.size)throw Error('没有与收盘日匹配的行业资金。');
    const sectors=[...groups.values()];
    return {at,sectors:groups.size,covered:seen.size,selected,own:groups.get(stock.sector),rows:[],...await python('funds',{code,stock_sector_fund_flow_rank:sectors})};
  }
  if(op!=='funds')throw Error('请选择查询内容。');
  const [fund,sector]=await Promise.allSettled([
    query(push+'fflow/daykline/get',{secid,klt:101,lmt:60,fields1:'f1,f2,f3,f7',fields2:'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63'}),
    query('https://push2.eastmoney.com/api/qt/clist/get',{fs:'m:90+t:2',fields:'f12,f14,f62,f124',fid:'f62',fltt:2,pn:1,pz:100,po:1})]);
  const f=fund.value?.data?.data,rows=[];
  if(f?.code===code&&Array.isArray(f.klines))for(const raw of f.klines){
    const [d,net,small,medium,large,huge,,,,,,close,pct]=raw.split(',');
    if(day(d,date)&&(!rows.length||rows.at(-1).日期<d))rows.push({日期:d,'主力净流入-净额':num(net),small:num(small),medium:num(medium),large:num(large),huge:num(huge),close:num(close),pct:num(pct)});
  }
  const sectors=Object.values(sector.value?.data?.data?.diff??{}).filter(r=>r.f14&&num(r.f62)!=null&&Number.isFinite(r.f124)&&new Date(r.f124*1000+28800000).toISOString().slice(0,10)===date&&new Date(r.f124*1000+28800000).toISOString().slice(11,16)>='15:00').map(r=>({名称:r.f14,'今日主力净流入-净额':num(r.f62)}));
  if(!rows.length&&!sectors.length)throw Error('未取得匹配日期的资金记录。可重试，不补造本机采样。');
  return {at:fund.value?.at??sector.value?.at,rows,sectors:sectors.length,...await python(op,{code,stock_individual_fund_flow:rows,stock_sector_fund_flow_rank:sectors})};
}

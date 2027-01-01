import {requestCache} from '../snapshots.mjs';
const daily=requestCache(40,600000);
import {clock} from '../runtime.mjs';
import {closeReadyAt} from '../calendar.mjs';

const isETF = code => typeof code==='string' && /^(?:51|52|56|58|15|16|18)\d{4}$/.test(code);
const validDate = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;

function settings(input){
  function number(key,min,max,integer=true){
    const value=input[key];
    if(!Number.isFinite(value)||integer&&!Number.isInteger(value)||value<min||value>max)throw Error('请检查轮动参数范围');
    return value;
  }
  const {pool,safe,scoring_mode,weighting,rebalance}=input;
  if(!Array.isArray(pool)||!pool.length||pool.length>10||!pool.every(isETF)||safe!==''&&!isETF(safe))
    throw Error('请输入 1 至 10 个沪深 ETF 六位代码，防守资产可留空');
  if(!['return','vol_adjusted','trend_r2','composite'].includes(scoring_mode)||
     !['equal','inverse_vol'].includes(weighting)||!['weekly','monthly'].includes(rebalance))throw Error('不支持的轮动模式');
  return {pool:[...new Set(pool)],safe,years:number('years',1,8),params:{
    scoring_mode,weighting,rebalance,lookback_days:number('lookback_days',5,500),
    vol_lookback_days:number('vol_lookback_days',2,500),top_n:number('top_n',1,10),
    switch_buffer_pct:number('switch_buffer_pct',0,100,false),cost_bps:number('cost_bps',0,500,false)
  }};
}

async function quotes(code,start,end,signal){
  const sh=code.startsWith('5'),id=(sh?'sh':'sz')+code;
  const params=new URLSearchParams({secid:(sh?'1.':'0.')+code,klt:101,fqt:1,
    beg:start.replaceAll('-',''),end:end.replaceAll('-',''),fields1:'f1,f2,f3,f4,f5,f6',fields2:'f51,f52,f53,f54,f55,f56'});
  const sources=[
    ['东财 fqt=1','https://push2his.eastmoney.com/api/qt/stock/kline/get?'+params],
    ['腾讯 qfqday',`https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${id},day,,${end},800,qfq`]
  ];
  for(const [source,url] of sources){
    signal?.throwIfAborted();
    try{
      const timeout=AbortSignal.timeout(5000);
      const response=await fetch(url,{redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout});
      if(!response.ok)continue;
      const {data}=await response.json();
      const raw=source==='腾讯 qfqday'?data?.[id]?.qfqday:
        data?.code===code&&data.klines?.map(line=>line.split(','));
      if(!Array.isArray(raw)||!raw.length||raw.length>3000)continue;
      const rows=[];
      for(const bar of raw){
        if(!Array.isArray(bar)||!validDate(bar[0])||bar[0]<start||bar[0]>end)continue;
        if(rows.length&&rows.at(-1)[0]>=bar[0])throw Error('行情日期重复或乱序');
        if(!['number','string'].includes(typeof bar[2])||!Number.isFinite(+bar[2])||+bar[2]<=0)continue;
        rows.push([bar[0],+bar[2]]);
      }
      if(rows.length)return {source,rows};
    }catch{signal?.throwIfAborted()}
  }
  return null;
}

export async function run({op,input,snapshot,stocks,python,signal}){
  const {date}=snapshot;
  if(!validDate(date))throw Error('看板基准日不可用');
  if(op==='identify'){
    const {symbol}=input;
    if(typeof symbol!=='string'||!/^[a-z0-9.\-]{1,20}$/i.test(symbol))throw Error('请输入完整证券代码');
    const result=await python('identify',{date,symbol});
    const stock=result.id&&stocks.get(result.id);
    return {...result,stock:stock?{id:stock.id,name:stock.name}:null};
  }
  if(op!=='backtest')throw Error('不支持的轮动操作');
  const now=clock();
  if(date>now.slice(0,10)||date===now.slice(0,10)&&now.slice(11,16)<closeReadyAt)throw Error('请使用已结束的收盘快照');
  const options=settings(input);
  const start=new Date(Date.parse(date)-Math.floor(options.years*365.25)*86400000).toISOString().slice(0,10);
  const codes=[...new Set([...options.pool,options.safe].filter(Boolean))],series={};
  for(let i=0;i<codes.length;i+=4){
    await Promise.all(codes.slice(i,i+4).map(async code=>{
      const quote=await daily(`${code}:${start}:${date}`,async()=>{const result=await quotes(code,start,date);if(!result)throw Error('日线缺失');return result}).catch(()=>null);
      if(quote)series[code]=quote;
    }));
  }
  signal?.throwIfAborted();
  if(!options.pool.some(code=>series[code]))throw Error('未取得风险池前复权日线，请稍后重试。未使用未复权价格补算。');
  return python('backtest',{date,...options,series});
}

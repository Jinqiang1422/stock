import {setTimeout as pause} from 'node:timers/promises';
import {clock, pathTo} from './market.mjs';
import {policyArchive} from './policy.mjs';
import {cached, sessions} from './history.mjs';
import {periods, readJson, saveJson} from './research.mjs';

const file=pathTo('data/national.json');
const institutions={
  '中央汇金投资有限责任公司':'中央汇金', '中央汇金资产管理有限责任公司':'汇金资管',
  '中国证券金融股份有限公司':'中国证金', '国新投资有限公司':'国新投资',
  '中国国新控股有限责任公司':'中国国新', '中国诚通控股集团有限公司':'中国诚通'
};
const funds={
  '510300':'沪深300 · 华泰柏瑞','510310':'沪深300 · 易方达','510330':'沪深300 · 华夏',
  '159919':'沪深300 · 嘉实','510050':'上证50 · 华夏','510500':'中证500 · 南方',
  '512100':'中证1000 · 南方','159915':'创业板 · 易方达'
};
const filter=`(HOLDER_NAME in (${Object.keys(institutions).map(name=>`"${name}"`).join(',')}))`;
const day=value=>value?.slice(0,10);
const validDate=s=>/^\d{4}-\d\d-\d\d$/.test(s);
async function request(url,referer){
  for(let attempt=1;attempt<=3;attempt++){
    try{
      const res=await fetch(url,{headers:{Referer:referer},signal:AbortSignal.timeout(10000)});
      if(!res.ok)throw Error('HTTP '+res.status);
      return await res.json();
    }catch(error){
      if(attempt===3)throw error;
      await pause(attempt*700);
    }
  }
}
async function disclosure(reportName,columns,where){
  const params=new URLSearchParams({reportName,columns,filter:filter+where,pageSize:5000,sortColumns:'NOTICE_DATE',sortTypes:'-1'});
  const {result,success}=await request('https://datacenter-web.eastmoney.com/api/data/v1/get?'+params,'https://data.eastmoney.com/');
  if(!success||!result?.data?.length||result.data.length!==Number(result.count))throw Error('股东披露不完整');
  return result.data;
}

// Compare quarter ends only after the reporting window. Never assign a missing holder a zero balance.
function completed(date){
  return periods(date).filter(end=>{
    const year=Number(end.slice(0,4));
    const deadline={'03-31':year+'-04-30','06-30':year+'-08-31','09-30':year+'-10-31','12-31':(year+1)+'-04-30'};
    return deadline[end.slice(5)]<date;
  }).slice(0,4);
}
export function holdings(rows,end,date){
  const seen=new Set();
  return rows.map(r=>{
    const holder=institutions[r.HOLDER_NAME],ticker=r.SECURITY_CODE,notice=day(r.NOTICE_DATE);
    const key=holder+ticker;
    if(!holder||!/^\d{6}$/.test(ticker)||!validDate(notice)||notice>date||day(r.END_DATE)!==end||
      !Number.isFinite(r.HOLD_NUM)||r.HOLD_NUM<=0||seen.has(key))throw Error('持股明细不完整或重复');
    seen.add(key);
    const pure=r.SHARES_TYPE==='A股';
    return {holder,ticker,name:r.SECURITY_NAME_ABBR,notice,shares:r.HOLD_NUM,type:r.SHARES_TYPE,
      value:pure&&r.HOLDER_MARKET_CAP>0?r.HOLDER_MARKET_CAP:null,ratio:pure?r.FREE_HOLDNUM_RATIO:null};
  }).sort((a,b)=>(b.value||0)-(a.value||0));
}
async function quarter(end,date){
  const rows=await disclosure('RPT_F10_EH_FREEHOLDERS',
    'HOLDER_NAME,SECURITY_CODE,SECURITY_NAME_ABBR,NOTICE_DATE,END_DATE,HOLD_NUM,SHARES_TYPE,HOLDER_MARKET_CAP,FREE_HOLDNUM_RATIO',
    `(END_DATE='${end}')(IS_REPORT="1")(SECURITY_TYPE_CODE="058001001")(NOTICE_DATE<='${date}')`);
  return {end,rows:holdings(rows,end,date)};
}
export function purchases(rows,date){
  const unique=new Map();
  for(const r of rows){
    const start=day(r.START_DATE),end=day(r.END_DATE),notice=day(r.NOTICE_DATE);
    const holder=institutions[r.HOLDER_NAME],ticker=r.SECURITY_CODE;
    if(!holder||r.DIRECTION!=='增持'||r.MARKET!=='二级市场'||!validDate(notice)||notice>date||
      !validDate(end)||end>notice||!Number.isFinite(r.CHANGE_NUM)||r.CHANGE_NUM<=0||!/^\d{6}$/.test(ticker))continue;
    const shares=Math.round(r.CHANGE_NUM*10000); // Source unit: 万股
    const from=validDate(start)&&start<=end?start:null;
    unique.set([holder,ticker,from,end,shares].join('/'),{holder,ticker,name:r.SECURITY_NAME_ABBR,start:from,end,notice,shares});
  }
  return [...unique.values()].sort((a,b)=>b.end.localeCompare(a.end));
}
async function transactions(date){
  const rows=await disclosure('RPT_SHARE_HOLDER_INCREASE',
    'HOLDER_NAME,SECURITY_CODE,SECURITY_NAME_ABBR,DIRECTION,MARKET,START_DATE,END_DATE,NOTICE_DATE,CHANGE_NUM',
    `(DIRECTION="增持")(MARKET="二级市场")(NOTICE_DATE<='${date}')`);
  return purchases(rows,date);
}

// A fund's shareholder table is separate from its own portfolio of constituent stocks.
export function namedHolders(text){
  const section=text.replace(/\s/g,'').match(/期末上市基金前十名持有人(.+?)(?:期末基金管理人|期末基金从业人员|基金管理人的从业人员)/)?.[1];
  if(!section){
    if(/前十名持有人/.test(text.replace(/\s/g,'')))throw Error('持有人表格式待核对');
    return null;
  }
  const rows=[];
  // Some PDF text layers wrap the last characters of the legal name after both numbers.
  const pattern=/(?:10|[1-9])(中央汇金(?:资产管理|投资)[\u4e00-\u9fff]*?|中国证券金融[\u4e00-\u9fff]*?)([\d,]+\.\d{2})(\d{1,3}\.\d{2})%?([\u4e00-\u9fff]*?公司)?/g;
  for(const [,prefix,num,percent,suffix] of section.matchAll(pattern)){
    const holder=institutions[prefix+(suffix||'')],shares=Number(num.replaceAll(',',''));
    if(holder&&shares>0&&+percent<=100&&!rows.some(r=>r.holder===holder))rows.push({holder,shares,percent:+percent});
  }
  if(!rows.length&&/中央汇金|中国证券金融/.test(section))throw Error('具名持有人待核对');
  return rows;
}
async function fundReport(item){
  const id=item.ID;
  if(!/^AN\d+$/.test(id))throw Error('报告编号异常');
  return cached('national-fund-v1-'+id,async()=>{
    async function page(index){
      const {data}=await request(`https://np-cnotice-stock.eastmoney.com/api/content/ann?art_code=${id}&page_index=${index}&client_source=web`,'https://data.eastmoney.com/');
      if(data?.art_code!==id||!data.notice_content)throw Error('报告缺页');
      return data;
    }
    const count=Number((await page(1)).page_size);
    if(!Number.isInteger(count)||count<1||count>200)throw Error('报告页数异常');
    let text='';
    for(let i=count;i>Math.max(0,count-12);i--){
      text=(await page(i)).notice_content+text;
      if(/期末基金份额持有人户数/.test(text.replace(/\s/g,'')))break;
    }
    const section=text.replace(/\s/g,'');
    if(!section.includes('期末基金份额持有人户数')||!section.includes('开放式基金份额变动'))throw Error('缺少持有人章节');
    const end=item.TITLE.match(/(\d{4})年(?:年度|中期)报告$/)[1];
    return {end:end+(item.TITLE.endsWith('中期报告')?'-06-30':'-12-31'),id,notice:day(item.PUBLISHDATE),rows:namedHolders(text)};
  });
}
async function fundHistory(code,date){
  const {Data}=await request(`https://api.fund.eastmoney.com/f10/JJGG?fundcode=${code}&pageIndex=1&pageSize=18&type=3`,'https://fundf10.eastmoney.com/');
  const reports=Data.filter(r=>r.FUNDCODE===code&&day(r.PUBLISHDATE)<=date&&/\d{4}年(?:年度|中期)报告$/.test(r.TITLE));
  if(!reports.length)throw Error('缺少定期报告');
  const history=[];
  for(const r of reports.slice(0,3)){
    const report=await fundReport(r);
    history.push(report);
    if(report.rows?.length)break;
  }
  return history;
}
async function shanghai(date){
  const url='https://query.sse.com.cn/commonQuery.do?sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L&isPagination=false&STAT_DATE='+date;
  const {result}=await request(url,'https://www.sse.com.cn/market/funddata/volumn/etfvolumn/');
  const values={};
  for(const code of Object.keys(funds).filter(k=>k.startsWith('5'))){
    const row=result.find(x=>x.SEC_CODE===code&&x.STAT_DATE===date);
    if(!(Number(row?.TOT_VOL)>0))throw Error('沪市份额缺失');
    values[code]=Math.round(Number(row.TOT_VOL)*10000);
  }
  return values;
}
async function shenzhen(code){
  const url='https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=1945&TABKEY=tab1&txtQueryKeyAndJC='+code;
  const [table]=await request(url,'https://www.szse.cn/');
  const row=table.data.find(r=>r.sys_key.includes('>'+code+'<'));
  const shares=Math.round(Number(row?.dqgm?.replaceAll(',',''))*10000);
  if(!(shares>0)||!validDate(table.metadata.subname))throw Error('深市份额缺失');
  return {date:table.metadata.subname,shares};
}

export async function nationalSnapshot(){
  const data=await readJson(file).catch(()=>null);
  return data?.version===1?data:null;
}
async function collect(date,previous){
  const benchmark=await sessions(date,21,true,true);
  const days=benchmark.slice(-21).map(d=>d.date);
  const ends=completed(date);
  const volumes=Object.fromEntries(days.map(d=>[d,{...previous?.volumes[d]}]));
  const missing=[],reports={},quarters=[],tasks=[];
  let buys=null,events=[];
  function add(label,run){
    tasks.push(async()=>{
      try{await run()}catch(error){missing.push(label);console.warn(label,error.cause?.code||error.message)}
    });
  }
  add('政策公告',async()=>{
    const archive=await policyArchive(benchmark);
    events=archive.events.filter(e=>e.kind==='purchase'&&e.date<=date);
    if(archive.missing.length)throw Error('来源缺失');
  });
  add('增持披露',async()=>{buys=await transactions(date)});
  for(const end of ends)add(end+' 股东',async()=>{quarters.push(await quarter(end,date))});
  for(const d of days){
    if(d!==date&&volumes[d]['510300'])continue;
    add(d+' 沪市份额',async()=>Object.assign(volumes[d],await shanghai(d)));
  }
  for(const code of Object.keys(funds)){
    if(code.startsWith('1'))add(code+' 深市份额',async()=>{
      const row=await shenzhen(code);
      if(volumes[row.date])volumes[row.date][code]=row.shares;
      if(row.date!==date&&!volumes[date][code])throw Error('清算日期与看板不一致');
    });
    add(code+' 基金报告',async()=>{reports[code]=await fundHistory(code,date)});
  }
  async function worker(){while(tasks.length)await tasks.shift()()}
  await Promise.all(Array.from({length:4},worker));
  if(!quarters.length&&!buys&&missing.includes(date+' 沪市份额'))throw Error('公开数据暂不可用');
  for(const q of previous?.quarters||[])if(ends.includes(q.end)&&!quarters.some(x=>x.end===q.end))quarters.push(q);
  quarters.sort((a,b)=>b.end.localeCompare(a.end));
  const snapshot={version:1,asOf:date,updated:clock().slice(0,19),institutions,funds,days,volumes,quarters,
    buys:buys??previous?.buys??null,buysAsOf:buys?date:previous?.buysAsOf||null,
    events:missing.includes('政策公告')?previous?.events||events:events,
    reports:{...previous?.reports,...reports},missing};
  await saveJson(file,snapshot);
  return snapshot;
}
let running;
export async function updateNational(date,force=false){
  if(running){
    const last=await running;
    if(last.asOf>=date)return last;
  }
  const old=await nationalSnapshot();
  if(old?.asOf>date)throw Error('请更新行情日期');
  const age=old?Date.parse(clock())-Date.parse(old.updated+'Z'):Infinity;
  if(old?.asOf===date&&age<(force?30000:old.missing.length?300000:3600000))return old;
  if(!running)running=collect(date,old).finally(()=>{running=null});
  return running;
}

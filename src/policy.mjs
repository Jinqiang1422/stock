import {closeReadyAt} from './calendar.mjs';
import {cached} from './history.mjs';

const shanghai='https://www.sse.com.cn/aboutus/mediacenter/hotandd/';
const shenzhen='https://www.szse.cn/aboutus/trends/news/';
export const regulator='https://www.csrc.gov.cn/searchList/a1a078ee0bc54721ab6b148884c784a8?_isAgg=true&_isJson=true&_pageSize=20&_template=index&_rangeTimeGte=&_channelName=&page=';
const feeds=['上交所','深交所','证监会'];
const horizon=60;
const activeDays=20;

// Supplement the exchanges' coverage with a dated, independently confirmed purchase.
const confirmed=[{
  date:'2025-04-07',time:'15:19:07',source:'新华社',kind:'purchase',title:'中央汇金公司公告已再次增持交易型开放式指数基金',
  url:'https://www.news.cn/fortune/20250407/81777dc25fde47c2b426ffe088fe68c0/c.html'
}];

function clean(text){
  return text.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi,'')
    .replace(/<[^>]+>|&(?:nbsp|ensp|emsp);|\s+/g,'');
}

export function classifyPolicy(title,body){
  if(/征求意见|谣言|辟谣|传闻|不属实|未增持|否认增持|不动产投资信托基金/.test(title))return null;
  const text=clean(body);
  // Only a named buyer with an explicit execution statement. Intent and ETF volume do not qualify.
  const executed=/(?:中央汇金(?:投资有限责任公司|公司)?|中国证券金融(?:股份有限公司)?)(?:今日|近日|日前)?(?:已|已经)(?:再次|继续|于\d+月\d+日)?(?:增持|买入)了?(?:部分|宽基|沪深300|上证50|股票型|A股)*(?:ETF|交易型开放式指数基金)/i;
  const confirmedBuy=[title,...text.split(/[。！？；]/)].some(sentence=>
    executed.test(sentence)&&!/网传|消息称|传闻|据悉|不实|谣言|尚未证实|去年|往年|此前|回顾|曾经/.test(sentence));
  if(confirmedBuy)return 'purchase';
  if(/融资保证金|融资交易保证金/.test(title)){
    // Later paragraphs often recount the preceding change in the opposite direction.
    const move=text.match(/(?:最低保证金比例|融资保证金最低比例|融资保证金比例)[由从][\d.]+[%％](调低|降低|下调|调高|提高|上调)至[\d.]+[%％]/);
    if(move)return /低|降|下调/.test(move[1])?'easing':'tightening';
  }
  if(/国新办举行新闻发布会/.test(title)&&/创设证券、基金、保险公司互换便利|股票回购增持再贷款，这两个工具的额度合并使用/.test(text))return 'easing';
  if(/批准暂停转融券业务|下调股票交易经手费|证券交易印花税减半征收|设立股票回购增持再贷款|扩大互换便利参与机构范围|同意证券、基金公司申请互换便利/.test(title))return 'easing';
  if(/处罚|纪律审查|执法情况|专项行动进展|转发.*意见|巡视整改/.test(title))return null;
  if(/稳市机制|稳市作用|稳市工作|稳市合力|平准基金|全力维护(?:股票|资本|证券)?市场(?:运行)?稳定|维护(?:资本)?市场平稳运行|加强IPO、再融资、融资融券等逆周期调节/.test(text))return 'statement';
  return null;
}

export function exchangeList(source,html){
  const sse=source==='上交所';
  const base=sse?shanghai:shenzhen;
  const rows=[];
  for(const [block] of html.matchAll(sse?/<dd>[\s\S]*?<\/dd>/g:/<li\b[^>]*>[\s\S]*?<\/li>/g)){
    const date=block.match(/<span[^>]*>\s*(\d{4}-\d\d-\d\d)\s*<\/span>/)?.[1];
    if(!date)continue;
    const href=sse?block.match(/href="([^"]+)"/)?.[1]:block.match(/var curHref\s*=\s*'([^']+)'/)?.[1];
    const title=sse?block.match(/title="([^"]+)"/)?.[1]:block.match(/^\s*var curTitle\s*=\s*'([^']+)'/m)?.[1];
    if(!href||!title)throw Error(source+'新闻列表字段缺失');
    const url=new URL(href,base);
    rows.push({date,title,source,url:url.href});
  }
  return rows;
}

async function request(url){
  const res=await fetch(url,{signal:AbortSignal.timeout(9000)});
  if(!res.ok)throw Error('HTTP '+res.status);
  return res;
}

async function list(source,page){
  if(source==='证监会'){
    const {data}=await (await request(regulator+page)).json();
    return data.results.map(({title,content,publishedTimeStr:stamp,url})=>{
      if(!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(stamp)||!title||!url)throw Error('证监会要闻字段缺失');
      return {date:stamp.slice(0,10),time:stamp.slice(11),source,title,body:content,url:new URL(url,regulator).href};
    });
  }
  const url=source==='上交所'?shanghai+(page===1?'s_list.shtml':`s_list_${page}.shtml`):shenzhen+(page===1?'':`index_${page-1}.html`);
  return exchangeList(source,await (await request(url)).text());
}

async function collect(source,start,end){
  const events=[];
  for(let page=1;page<=80;page++){
    const rows=await list(source,page);
    if(!rows.length||rows.some(row=>!/^\d{4}-\d\d-\d\d$/.test(row.date)))throw Error('列表缺失');
    for(const {body,...row} of rows){
      if(row.date<start||row.date>end)continue;
      if(source!=='证监会'&&!/汇金|证金公司|国家队|稳市|市场稳定|平稳运行|增持ETF|逆周期|融资保证金|融资交易保证金|转融券|经手费|印花税|党委传达|经济工作会议|市场专家座谈|资本市场平稳/.test(row.title))continue;
      if(!/^https?:\/\/www\.(?:sse\.com\.cn|szse\.cn|csrc\.gov\.cn)\//.test(row.url))continue;
      const article=body||await (await request(row.url)).text();
      const kind=classifyPolicy(row.title,article);
      if(kind)events.push({...row,kind});
    }
    if(rows.at(-1).date<start)return events;
  }
  throw Error('历史覆盖不足');
}

export async function policyArchive(days,persist=true){
  const end=days.at(-1).date;
  const start=persist?days[0].date:days.at(-activeDays-1).date;
  const load=async()=>{
    const results=await Promise.allSettled(feeds.map(source=>collect(source,start,end)));
    const events=confirmed.filter(item=>item.date>=start&&item.date<=end);
    const missing=[];
    for(const [index,result] of results.entries()){
      if(result.status==='fulfilled')events.push(...result.value);
      else{
        missing.push(feeds[index]);
        console.warn(feeds[index],result.reason.message);
      }
    }
    const unique=new Map(events.map(event=>[event.date+event.title,event]));
    const archive={start,end,missing,events:[...unique.values()].sort((a,b)=>b.date.localeCompare(a.date))};
    if(missing.length)throw Object.assign(Error('政策来源缺失'),{archive});
    return archive;
  };
  try{return persist?await cached(`policy-v4-${start}-${end}`,load):await load()}
  catch(error){if(error.archive)return error.archive;throw error}
}

// A date without a publication time first becomes actionable at the next trading close.
function available(item,date){
  return item.date<date || (item.date===date&&item.time&&item.time<=closeReadyAt+':00');
}

export function policyTiming(risk,days,archive,preview=false){
  const date=days.at(-1).date,prior=days.at(-activeDays-1).date;
  const events=archive.events.filter(item=>available(item,date)&&!available(item,prior));
  const pending=preview?archive.events.filter(item=>item.date===date&&!available(item,date)):[];
  const has=kind=>events.some(event=>event.kind===kind);
  const purchase=has('purchase'),easing=has('easing'),tightening=has('tightening');
  const recovery=risk.last>risk.average&&risk.rising&&risk.week>=2&&risk.breadth>=55;
  const policy={events,pending,missing:archive.missing,purchase,easing,tightening,recovery,baseCap:risk.cap};
  const evidence=[];
  if(tightening)evidence.push('融资收紧');
  if(easing)evidence.push('支持措施已公布');
  if(purchase)evidence.push('官方确认增持');
  if(!evidence.length&&has('statement'))evidence.push('稳市表态');
  if(archive.missing.length)evidence.push('部分来源缺失');
  policy.summary=(evidence.join('、')||'近20日未检出稳市信号')+' · '+(recovery?'市场反弹已确认':'市场反弹待确认');
  let cap=risk.cap,label=risk.label;
  if(tightening&&cap>15){cap=15;label='政策收紧 · 谨慎'}
  const early=!archive.missing.length&&!tightening&&recovery&&risk.last<=risk.medium;
  if(early&&purchase){
    cap=15;
    label='政策修复 · 试仓';
  }
  policy.trialCap=early&&easing?15:cap;
  return {...risk,cap,label,policy};
}

// Each episode starts at the first eligible close. Count only completed, disjoint forward windows.
function episodes(days,events){
  const outcomes=[];
  for(let i=1;i+horizon<days.length;i++){
    const trigger=events.find(e=>available(e,days[i].date)&&!available(e,days[i-1].date));
    if(!trigger)continue;
    const end=days[i+horizon];
    const gain=100*(end.close/days[i].close-1);
    outcomes.push({date:days[i].date,end:end.date,gain,title:trigger.title,url:trigger.url});
    i+=horizon-1;
  }
  const hits=outcomes.filter(x=>x.gain>=10-1e-8).length;
  return {hits,outcomes};
}

export function policyStudy(days,archive){
  if(archive.missing.length||archive.start>days[0].date)return null;
  const supportive=archive.events.filter(e=>e.kind!=='tightening');
  const actions=supportive.filter(e=>e.kind!=='statement');
  return {start:days[0].date,end:days.at(-1).date,horizon,
    support:episodes(days,supportive),actions:episodes(days,actions)};
}

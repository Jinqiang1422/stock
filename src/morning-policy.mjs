import {exchangeList,regulator} from './policy.mjs';
import {clock} from './runtime.mjs';

const sources=[
  ['证监会',regulator,/class="article-content"/],
  ['上交所','https://www.sse.com.cn/aboutus/mediacenter/hotandd/',/class="allZoom"/],
  ['深交所','https://www.szse.cn/aboutus/trends/news/',/id="desContent"/],
  ['北交所','https://www.bse.cn/info/listse.do',/class="in_main clearfix"/],
  ['国务院','https://www.gov.cn/zhengce/zuixin/ZUIXINZHENGCE.json',/class="[^"]*TRS_UEDITOR[^"]*"/i],
  ['国家发改委','https://www.ndrc.gov.cn/xxgk/zcfb/tz/',/class="article_con"/],
  ...['tz','gg','tg','yj'].map(type=>['工信部','https://www.miit.gov.cn/zwgk/zcwj/wjfb/'+type+'/index.html',/id="con_con"/])
];

function plain(s){
  return s.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'').replace(/<[^>]+>|&(?:nbsp|emsp|ensp);|\s+/g,'')
    .replaceAll('&amp;','&').replaceAll('&quot;','"');
}
function article(html,marker){
  const index=html.search(marker);
  if(index<0)return '';
  const content=html.slice(html.indexOf('>',index)+1);
  let depth=1;
  for(const m of content.matchAll(/<\/?div\b[^>]*>/gi)){
    depth+=m[0][1]==='/'?-1:1;
    if(!depth)return plain(content.slice(0,m.index));
  }
  return '';
}
function publication(html){
  const stamp=html.match(/<meta name="(?:firstpublishedtime|PubDate)" content="(\d{4}-\d\d-\d\d)[ -](\d\d:\d\d(?::\d\d)?)"/i);
  if(!stamp)return null;
  const visible=html.match(/id="con_time">发布时间：(\d{4}-\d\d-\d\d \d\d:\d\d)/)?.[1];
  if(visible&&visible!==stamp[1]+' '+stamp[2].slice(0,5))return null;
  return stamp[1]+'T'+stamp[2]+(stamp[2].length===5?':00':'');
}
async function listings(source,base,page,read){
  if(source==='证监会'){
    const {data}=JSON.parse(await read(base+page));
    return data.results.map(({title,url,content,publishedTimeStr:t})=>({title,url,date:t.slice(0,10),publishedAt:t.replace(' ','T'),body:plain(content||'')}));
  }
  if(source==='国务院'){
    return JSON.parse(await read(base)).map(r=>({title:r.TITLE,url:r.URL,date:r.DOCRELPUBTIME}));
  }
  if(source==='北交所'){
    const body=new URLSearchParams({page:page-1,pageSize:20,'nodeIds[]':'1289'});
    for(const f of ['title','linkUrl','htmlUrl','publishDate'])body.append('needFields[]',f);
    const json=(await read(base,{method:'POST',body})).replace(/^null\((.*)\);?\s*$/s,'$1');
    const [result]=JSON.parse(json);
    return result.data.content.map(r=>({title:r.title,url:r.linkUrl||r.htmlUrl,date:r.publishDate.slice(0,10),publishedAt:r.publishDate.replace(' ','T')}));
  }
  if(source==='国家发改委'){
    const html=await read(base+(page===1?'':'index_'+(page-1)+'.html'));
    return Array.from(html.matchAll(/href="(\.\/\d{6}\/t\d{8}_\d+\.html)"[^>]+title="([^"]+)"[\s\S]*?<span>(\d{4}\/\d\d\/\d\d)<\/span>/g),
      ([,url,title,date])=>({url,date:date.replaceAll('/','-'),title}));
  }
  if(source==='工信部'){
    const html=await read(base);
    const params=JSON.parse(html.match(/queryData="([^"]+)"/)[1].replaceAll("'",'"'));
    if(page>1)params.paramJson=JSON.stringify({pageNo:page,pageSize:'24'});
    const endpoint=new URL('/api-gateway/jpaas-publish-server/front/page/build/unit',base);
    endpoint.search=new URLSearchParams(params);
    const {data}=JSON.parse(await read(endpoint.href));
    return Array.from(data.html.matchAll(/<a class="fl" href="([^"]+)"[^>]+title="([^"]+)"[^>]*>[\s\S]*?<\/a>\s*<span class="fr">(?:<font[^>]*>.*?<\/font>)?(\d{4}-\d\d-\d\d)<\/span>/g),
      ([,url,title,date])=>({url,title,date}));
  }
  const path=source==='上交所'?(page===1?'s_list.shtml':'s_list_'+page+'.shtml'):(page===1?'':'index_'+(page-1)+'.html');
  return exchangeList(source,await read(base+path));
}

const market=/融资(?:交易)?保证金|证券交易印花税|转融券|股票交易经手费|稳定(?:股票|资本|证券)市场|资本市场平稳|稳市|降准|下调存款准备金率|汇金.*增持/;
const sectorTerms=[/芯片|半导体|集成电路/,/锂电|动力电池|储能电池/,/数字通信|通信设备|通信网络/,/汽车零部件|新能源汽车|汽车制造/,/光伏|太阳能电池/,/钢铁|粗钢/,/光学光电子|显示面板/];
export function relevance(stocks,title,body){
  const text=title+'。'+body;
  if(market.test(title)||/融资(?:交易)?保证金比例|证券交易印花税|下调存款准备金率|汇金.{0,15}增持.{0,10}ETF/.test(body))return {scope:'市场情绪影响'};
  const direct=stocks.filter(s=>s.name?.length>=3&&title.includes(s.name)||text.includes('证券代码：'+s.id.slice(2)));
  if(direct.length)return {scope:'公司直接影响',ids:direct.map(s=>s.id),...(direct.length===1?{id:direct[0].id}:{})};
  if(/在(?:深交所|上交所|北交所)上市$/.test(title))return;
  const sector=stocks.filter(s=>s.sector?.length>=2&&!['其他','综合','未知'].includes(s.sector)&&
    (title.replaceAll('人民银行','').includes(s.sector)||sectorTerms.some(re=>re.test(s.sector)&&re.test(title))||
      ['行业','产业','产能','产品','企业','市场准入'].some(suffix=>body.includes(s.sector+suffix))));
  if(sector.length)return {scope:'产业链影响',ids:sector.map(s=>s.id)};
  const names=stocks.filter(s=>s.name?.length>=3&&body.includes(s.name));
  if(names.length)return {scope:'弱关联',ids:names.map(s=>s.id)};
}

export async function regulations({start,end,stocks,request=fetch}){
  const missing=new Set(),events=new Map(),gaps=[],budget=AbortSignal.timeout(22000);
  async function read(url,options={}){
    const signal=AbortSignal.any([budget,AbortSignal.timeout(6000)]);
    const r=await request(url,{...options,signal,redirect:'error'});
    if(!r.ok){await r.body?.cancel();throw Error('官网不可用')}
    return r.text();
  }
  async function scan([source,base,marker]){
    const rows=new Map();
    try{
      for(let page=1;page<=6;page++){
        const batch=await listings(source,base,page,read);
        if(!batch.length)throw Error('缺失列表');
        for(const row of batch){
          if(!/^\d{4}-\d\d-\d\d$/.test(row.date)||!row.title||!row.url){missing.add(source);continue}
          if(row.date<start||row.date>end)continue;
          const url=new URL(row.url,base);
          if(url.origin!==new URL(base).origin||url.username||url.password){missing.add(source+' 原文链接');continue}
          rows.set(url.href,{...row,title:plain(row.title),url:url.href});
        }
        if(batch.at(-1).date<start)break;
        if(page===6||source==='国务院'){missing.add(source+' 列表覆盖不足');break}
      }
    }catch{missing.add(source)}
    const queue=rows.values();
    async function worker(){
      for(const row of queue){
        if(budget.aborted){missing.add(source+' 超时');return}
        let {title,date,url,body='',publishedAt=null}=row;
        let revisedAt=null;
        if(!body){
          try{
            const html=await read(url);
            body=article(html,marker);
            publishedAt??=publication(html);
            const revised=html.match(/name="lastmodifiedtime" content="(\d{4}-\d\d-\d\d)-(\d\d:\d\d:\d\d)"/i);
            if(revised)revisedAt=revised[1]+'T'+revised[2];
          }catch{}
        }
        if(publishedAt&&(!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(publishedAt)||publishedAt.slice(0,10)!==date))publishedAt=null;
        if(publishedAt>=end+'T09:20:00')continue;
        const match=relevance(stocks,title,body);
        if(!match)continue;
        const issue=date===end&&!publishedAt?'当日发布时间不明':revisedAt>=end+'T09:20:00'?'正文已在截止后修订':'';
        if(issue){
          gaps.push({ids:match.ids,date,message:source+' '+issue});
          continue;
        }
        events.set(url,{...match,source,title,url,date,publishedAt,revisedAt,body,fetchedAt:clock().slice(0,19)});
      }
    }
    await Promise.all([worker(),worker()]);
  }
  await Promise.all(sources.map(scan));
  const unavailable=[...missing].sort();
  for(const gap of gaps)missing.add(gap.message);
  return {events:[...events.values()].sort((a,b)=>a.url.localeCompare(b.url)),missing:[...missing].sort(),unavailable,gaps};
}

import {execFile} from 'node:child_process';
import {clock,pathTo} from './runtime.mjs';

const cninfo='https://www.cninfo.com.cn/new/';
const hosts=new Set(['static.cninfo.com.cn','www.sse.com.cn','www.szse.cn','disc.static.szse.cn','www.bse.cn']);
const maxPdf=8*1024*1024;
const python=pathTo(process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python');

async function extract(url){
  const u=new URL(url);
  if(u.protocol!=='https:'||!hosts.has(u.host)||u.username||u.password||!/\.pdf$/i.test(u.pathname))return '';
  const res=await fetch(u,{signal:AbortSignal.timeout(5000),redirect:'error'});
  if(!res.ok||Number(res.headers.get('content-length'))>maxPdf){
    await res.body?.cancel();
    return '';
  }
  const chunks=[];
  let size=0;
  for await(const chunk of res.body){
    size+=chunk.length;
    if(size>maxPdf)return '';
    chunks.push(chunk);
  }
  const bytes=Buffer.concat(chunks);
  if(!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))return '';
  return new Promise(resolve=>{
    const child=execFile(python,['-I','-X','utf8',pathTo('scripts/morning_pdf.py')],
      {timeout:5000,maxBuffer:512000,windowsHide:true},(error,stdout)=>resolve(error?'':stdout.trim()));
    child.stdin?.on('error',()=>{});
    child.stdin?.end(bytes);
  });
}

const pdfWorkers=Array(4).fill(Promise.resolve());
export function pdfText(url){
  const work=pdfWorkers.shift().then(()=>extract(url)).catch(()=>'');
  pdfWorkers.push(work);
  return work;
}

async function json(request,url,body){
  const response=await request(url,{signal:AbortSignal.timeout(6500),redirect:'error',
    ...(body?{method:'POST',body,headers:{Referer:cninfo}}:{})});
  if(!response.ok){await response.body?.cancel();throw Error('公告接口异常')}
  return response.json();
}

let directory;
async function issuers(request){
  const day=clock().slice(0,10);
  if(directory?.day===day&&directory.request===request)return directory.job;
  const job=json(request,cninfo+'data/szse_stock.json').then(({stockList})=>{
    if(!Array.isArray(stockList)||!stockList.length)throw Error('证券目录缺失');
    return new Map(stockList.filter(s=>s.category==='A股').map(s=>[s.code,s.orgId]));
  });
  directory={day,request,job};
  try{return await job}
  catch(error){if(directory?.job===job)directory=null;throw error}
}

async function notices(request,code,start,end){
  const orgId=(await issuers(request)).get(code);
  if(!orgId||!/^\w+$/.test(orgId))throw Error('证券不在巨潮目录');
  const items=[];
  let count;
  for(let page=1;page<=8;page++){
    // A blank column includes Beijing issuers and investor relations records.
    const body=new URLSearchParams({stock:code+','+orgId,column:'',tabName:'fulltext',pageSize:100,
      pageNum:page,seDate:start+'~'+end,sortName:'time',sortType:'desc',isHLtitle:'false'});
    const result=await json(request,cninfo+'hisAnnouncement/query',body);
    count??=result.totalAnnouncement;
    if(!Number.isInteger(count)||result.totalAnnouncement!==count)break;
    if(count===0&&!result.hasMore&&result.announcements==null)return {items,orgId,complete:true};
    if(!Array.isArray(result.announcements))break;
    items.push(...result.announcements);
    if(!result.hasMore)return {items,orgId,complete:items.length===count};
  }
  return {items,orgId,complete:false};
}

const compact=s=>s.normalize('NFKC').replace(/\s+/g,'');
async function observations(request,code,start,end){
  const params=new URLSearchParams({sr:-1,page_size:100,page_index:1,ann_type:'A',
    stock_list:code,begin_time:start,end_time:end});
  const {data}=await json(request,'https://np-anotice-stock.eastmoney.com/api/security/ann?'+params);
  const matches=new Map();
  for(const item of data.list){
    const time=item.display_time?.slice(0,19).replace(' ','T');
    const stock=item.codes?.find(s=>s.stock_code===code);
    if(!stock||!/^AN\d+$/.test(item.art_code)||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(time)||
       time.endsWith('T00:00:00')||!Number.isFinite(Date.parse(time+'+08:00')))continue;
    const title=compact(item.title),prefix=compact(stock.short_name)+':';
    const key=item.notice_date.slice(0,10)+(title.startsWith(prefix)?title.slice(prefix.length):title);
    matches.set(key,matches.has(key)?null:{observedAt:time,
      observedUrl:'https://data.eastmoney.com/notices/detail/'+code+'/'+item.art_code+'.html'});
  }
  return matches;
}

export async function corporate({id,start,end,request=fetch,read=pdfText}){
  if(!/^(sh6|sz[03]|bj[498])\d{5}$/.test(id)||![start,end].every(d=>/^\d{4}-\d\d-\d\d$/.test(d))||start>end)
    throw Error('公告查询条件错误');
  const code=id.slice(2),missing=[],events=[];
  const [feed,index]=await Promise.all([notices(request,code,start,end).catch(()=>null),
    observations(request,code,start,end).catch(()=>new Map())]);
  if(!feed)return {events,missing:['巨潮公告及投资者关系记录未取得']};
  if(!feed.complete)missing.push('巨潮公告列表覆盖不足');
  const seen=new Set(),titles=new Set();
  let invalid=false;
  for(const item of feed.items){
    const title=typeof item?.announcementTitle==='string'?item.announcementTitle.trim():'',ms=item?.announcementTime;
    if(!title||item.secCode!==code||item.orgId!==feed.orgId||!Number.isSafeInteger(ms)||
       ms<0||ms>4102444800000||!/^finalpage\/\d{4}-\d\d-\d\d\/\d+\.pdf$/i.test(item.adjunctUrl)){
      invalid=true;continue;
    }
    const stamp=new Date(ms+8*3600000).toISOString().slice(0,19),date=stamp.slice(0,10);
    if(date<start||date>end||item.adjunctUrl.slice(10,20)!==date){invalid=true;continue}
    if(seen.has(item.adjunctUrl))continue;
    seen.add(item.adjunctUrl);
    const publishedAt=stamp.endsWith('T00:00:00')?null:stamp;
    const key=date+compact(title);
    if(titles.has(key))index.delete(key);
    titles.add(key);
    events.push({id,source:'巨潮资讯',title,url:'https://static.cninfo.com.cn/'+item.adjunctUrl,date,
      publishedAt,body:'',fetchedAt:clock().slice(0,19)});
  }
  for(const event of events){
    if(!event.publishedAt)Object.assign(event,index.get(event.date+compact(event.title)));
  }
  if(invalid)missing.push('部分巨潮公告的证券、日期或链接待核对');
  const selected=events.slice(0,60);
  await Promise.all(selected.map(async event=>{
    try{event.body=await read(event.url)||''}catch{}
    event.fetchedAt=clock().slice(0,19);
  }));
  const unavailable=missing.slice();
  if(selected.length<events.length)missing.push('巨潮公告超出单次正文读取上限');
  if(selected.some(event=>!event.body))missing.push('部分巨潮公告正文缺失或无法完整提取');
  return missing.length===unavailable.length?{events,missing}:{events,missing,unavailable};
}

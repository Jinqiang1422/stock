import {clock} from './runtime.mjs';
import {corporate,pdfText} from './morning-corporate.mjs';

const key=title=>title.normalize('NFKC').replace(/^.{1,12}:/,'').replace(/\s+/g,'');
async function exchange({id,start,end}){
  const code=id.slice(2),sh=id.startsWith('sh');
  const host=sh?'https://www.sse.com.cn':'https://www.szse.cn';
  const headers={Referer:host+'/'};
  const query=new URLSearchParams({isPagination:'true',productId:code,securityType:'0101,120100,020100,020200,120200',
    beginDate:start,endDate:end,'pageHelp.pageSize':100,'pageHelp.pageNo':1,'pageHelp.beginPage':1,'pageHelp.cacheSize':1,'pageHelp.endPage':1});
  const response=await fetch(sh?'https://query.sse.com.cn/security/stock/queryCompanyBulletin.do?'+query:host+'/api/disc/announcement/annList',{
    signal:AbortSignal.timeout(8000),redirect:'error',headers:{...headers,'Content-Type':'application/json'},
    ...sh?{}:{method:'POST',body:JSON.stringify({seDate:[start,end],stock:[code],channelCode:['listedNotice_disc'],pageSize:100,pageNum:1})}
  });
  if(!response.ok)throw Error();
  const data=await response.json(),fetchedAt=clock().slice(0,19);
  const list=sh?data.pageHelp.data:data.data;
  const events=[];
  for(const r of list){
    if(sh?r.SECURITY_CODE!==code:!r.secCode?.includes(code))continue;
    const date=sh?r.SSEDATE:r.publishTime?.slice(0,10);
    const path=sh?r.URL:r.attachPath;
    const title=sh?r.TITLE:r.title;
    if(!path?.startsWith('/')||!title||!date||date<start||date>end)continue;
    const url=new URL(path,sh?host:'https://disc.static.szse.cn');
    if(url.hostname!==(sh?'www.sse.com.cn':'disc.static.szse.cn'))continue;
    const publish=sh?null:r.publishTime?.replace(' ','T');
    events.push({id,title,date,source:sh?'上交所':'深交所',url:url.href,fetchedAt,
      publishedAt:publish&&!publish.endsWith('00:00:00')?publish:null,body:''});
  }
  return {events,complete:events.length===Number(sh?data.pageHelp.total:data.announceCount)};
}

export async function companyNews(query){
  const {id}=query;
  if(id.startsWith('bj'))return corporate(query);
  const label=id.startsWith('sh')?'上交所':'深交所';
  const [first,second]=await Promise.all([
    corporate(query).catch(()=>({events:[],missing:['巨潮资讯']})),
    exchange(query).catch(()=>null)
  ]);
  if(!second?.complete){
    first.missing.push(label+'公告覆盖待核实');
    first.unavailable?.push(label+'公告覆盖待核实');
  }
  const extras=[];
  for(const item of second?.events??[]){
    const prior=first.events.find(e=>e.date===item.date&&key(e.title)===key(item.title));
    if(prior){
      prior.publishedAt??=item.publishedAt;
      if(prior.body)continue;
    }
    if(extras.length<30)extras.push([item,prior]);
    if(!prior)first.events.push(item);
  }
  for(let i=0;i<extras.length;i+=3){
    await Promise.all(extras.slice(i,i+3).map(async ([item,prior])=>{
      const body=await pdfText(item.url).catch(()=>'');
      if(body)Object.assign(prior??item,{body,url:item.url,source:item.source,fetchedAt:clock().slice(0,19)});
    }));
  }
  return first;
}

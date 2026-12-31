import {readFile} from 'node:fs/promises';
import {pathTo} from './runtime.mjs';

function secureLink(value){
  if(typeof value!=='string')return null;
  try{
    const u=new URL(value);
    if(u.protocol==='https:'&&!u.username&&!u.password)return u.href;
  }catch{}
  return null;
}
const isTime=t=>typeof t==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(t)&&Number.isFinite(Date.parse(t));
const text=v=>typeof v==='string'?v.trim():'';

const feeds=[
  {account:'aleabitoreddit',name:'Serenity',dir:'serenity'},
  {account:'WJWYZTB',name:'乌江望月',dir:'wjwyztb'}
];

// Keep journals independent. A malformed or missing feed must not hide the other.
async function readAccount(stocks,{account,dir}){
  let raw;
  try{raw=await readFile(pathTo('data/'+dir+'/seen.json'),'utf8')}
  catch(e){
    if(e.code==='ENOENT')return {posts:[],checkedAt:null,pending:0,missing:true};
    throw e;
  }
  const log=JSON.parse(raw.replace(/^\uFEFF/,''));
  if(text(log.account).toLowerCase()!==account.toLowerCase()||!Array.isArray(log.posts))throw Error('Invalid journal');
  const posts=new Map();
  let pending=Array.isArray(log.pending)?log.pending.length:0;
  for(const row of log.posts){
    const id=text(row?.id),type=text(row?.type)||'发帖';
    const url=secureLink(row?.url);
    const link=url?.match(/^https:\/\/(?:www\.)?(?:x|twitter)\.com\/(\w{1,15})\/status\/(\d+)(?:[?#/]|$)/i);
    if(!link||link[2]!==id||(link[1].toLowerCase()!==account.toLowerCase()&&!['转发','转帖','纯转发'].includes(type))||
      !isTime(row.time)||!text(row.summary)||!text(row.analysis)){pending++;continue}
    const analysis=text(row.analysis);
    // Older entries store the stock name and code together in the Chinese analysis.
    const codes=Array.isArray(row.codes)?row.codes:analysis.match(/(?<!\d)\d{6}(?!\d)/g)||[];
    const ids=new Set();
    for(const code of codes){
      if(typeof code!=='string'||!/^\d{6}$/.test(code))continue;
      const key=['sh','sz','bj'].map(m=>m+code).find(k=>stocks.has(k));
      if(key&&(Array.isArray(row.codes)||analysis.includes(stocks.get(key).name)))ids.add(key);
    }
    const evidence=Array.isArray(row.evidence)?row.evidence.map(secureLink).filter(Boolean):[];
    posts.set(id,{id,account,type,time:row.time,url:'https://x.com/'+link[1]+'/status/'+id,summary:text(row.summary),
      analysis,ids:[...ids],evidence:[...new Set(evidence)]});
  }
  return {checkedAt:isTime(log.checkedAt)?log.checkedAt:null,pending,posts:[...posts.values()]};
}

export async function readSerenity(stocks){
  const results=await Promise.all(feeds.map(feed=>readAccount(stocks,feed)
    .catch(()=>({failed:true,checkedAt:null,pending:0,posts:[]}))));
  if(results.some(r=>r.failed)&&results.every(r=>r.failed||r.missing))throw Error('No readable feed');
  const accounts=results.map(({posts,...state},i)=>({
    account:feeds[i].account,name:feeds[i].name,...state,count:posts.length
  }));
  const posts=results.flatMap(r=>r.posts).sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
  const checkedAt=accounts.map(a=>a.checkedAt).filter(Boolean).sort((a,b)=>Date.parse(b)-Date.parse(a))[0]||null;
  return {accounts,posts,checkedAt,pending:accounts.reduce((n,a)=>n+a.pending,0),missing:accounts.every(a=>a.missing)};
}

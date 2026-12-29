import {readFile} from 'node:fs/promises';
import {pathTo} from './market.mjs';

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

// Only expose public post fields. Never copy the monitoring journal into the HTML.
export async function readSerenity(stocks){
  let raw;
  try{raw=await readFile(pathTo('data/serenity/seen.json'),'utf8')}
  catch(e){
    if(e.code==='ENOENT')return {posts:[],checkedAt:null,pending:0,missing:true};
    throw e;
  }
  const log=JSON.parse(raw.replace(/^\uFEFF/,''));
  if(log.account!=='aleabitoreddit'||!Array.isArray(log.posts))throw Error('Invalid journal');
  const posts=new Map();
  let pending=Array.isArray(log.pending)?log.pending.length:0;
  for(const row of log.posts){
    const id=text(row?.id),type=text(row?.type)||'发帖';
    const url=secureLink(row?.url);
    const link=url?.match(/^https:\/\/(?:www\.)?(?:x|twitter)\.com\/(\w{1,15})\/status\/(\d+)(?:[?#/]|$)/i);
    if(!link||link[2]!==id||(link[1].toLowerCase()!==log.account&&!['转发','转帖','纯转发'].includes(type))||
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
    posts.set(id,{id,type,time:row.time,url:'https://x.com/'+link[1]+'/status/'+id,summary:text(row.summary),
      analysis,ids:[...ids],evidence:[...new Set(evidence)]});
  }
  return {checkedAt:isTime(log.checkedAt)?log.checkedAt:null,pending,
    posts:[...posts.values()].sort((a,b)=>Date.parse(b.time)-Date.parse(a.time))};
}

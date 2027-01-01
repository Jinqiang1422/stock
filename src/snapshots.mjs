import {createHash} from 'node:crypto';
import {stat} from 'node:fs/promises';
import {gzip} from 'node:zlib';
import {promisify} from 'node:util';

const compress=promisify(gzip);

// Background checks may reuse a recent run. Manual reloads must reach the
// source, even when a background check is already reading the previous view.
export function refreshQueue(load){
  let pending,forced,last=-Infinity;
  function check(force=false){
    if(forced)return forced;
    if(!force&&pending)return pending;
    if(!force&&performance.now()-last<30000)return Promise.resolve();
    const start=pending?.catch(()=>{})??Promise.resolve();
    const job=start.then(()=>load(force)).then(()=>{last=performance.now()}).finally(()=>{
      if(job===pending)pending=null;
      if(job===forced)forced=null;
    });
    pending=job;
    if(force)forced=job;
    return job;
  }
  check.busy=()=>!!pending;
  return check;
}
// Atomic replacements can have the same size and timestamp. Include file identity too.
export async function revision(files,optional=false){
  return JSON.stringify(await Promise.all(files.map(async file=>{
    try{
      const s=await stat(file,{bigint:true});
      return [file,String(s.ino),String(s.size),String(s.mtimeNs),String(s.ctimeNs)];
    }catch(error){
      if(optional&&error.code==='ENOENT')return [file,null];
      throw error;
    }
  })));
}

function packed(body){
  const html=Buffer.from(body);
  const hash=createHash('sha256').update(html).digest('hex');
  return {html,etag:'W/"'+hash+'"',hash};
}
export function pageCache(files,render,checkMs=0){
  let current,checking;
  return function page(snapshot,force=false){
    if(!force&&current?.snapshot===snapshot&&performance.now()<current.until)return current.value;
    return resolve(snapshot,force);
  };
  async function resolve(snapshot,force){
    if(!checking||force){
      const check=revision(files,true).finally(()=>{if(checking===check)checking=null});
      checking=check;
    }
    const key=await checking;
    if(current?.key===key)current.until=performance.now()+checkMs;
    if(!force&&current?.key===key&&current.snapshot===snapshot)return current.value;
    const value=(async()=>{
      const assets=new Map();
      const asset=(body,extension='json')=>{
        const item=packed(body),url=`/assets/${item.hash}.${extension}`;
        assets.set(url,item);
        return url;
      };
      const page=packed(await render(snapshot,asset));
      await Promise.all([page,...assets.values()].map(async item=>{item.gzip=await compress(item.html,{level:3})}));
      return {...page,assets};
    })();
    current={snapshot,key,value,until:performance.now()+checkMs};
    try{return await value}
    catch(error){if(current?.value===value)current=null;throw error}
  };
}

// A new market snapshot owns new caches. Never let an older failed request
// delete a newer entry, and never evict work still in flight.
export function requestCache(limit,ttl=Infinity){
  const ready=new Map(),pending=new Map();
  return function get(key,load){
    const hit=ready.get(key);
    if(hit){
      ready.delete(key);
      if(hit.until>performance.now()){
        ready.set(key,hit);
        return Promise.resolve(hit.value);
      }
    }
    if(pending.has(key))return pending.get(key);
    if(pending.size>=limit)return Promise.reject(Error('请求过多，请稍后重试'));
    const job=Promise.resolve().then(load).then(value=>{
      if(ready.size>=limit)ready.delete(ready.keys().next().value);
      ready.set(key,{value,until:performance.now()+ttl});
      return value;
    }).finally(()=>pending.delete(key));
    pending.set(key,job);
    return job;
  };
}

export function acceptsGzip(header=''){
  return header.split(',').some(item=>{
    const [name,quality]=item.trim().toLowerCase().split(/\s*;\s*/);
    return name==='gzip'&&(quality===undefined||(/^q=/.test(quality)&&Number(quality.slice(2))>0));
  });
}

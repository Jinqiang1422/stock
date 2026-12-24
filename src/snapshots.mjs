import {stat} from 'node:fs/promises';
import {gzip} from 'node:zlib';
import {promisify} from 'node:util';

const compress=promisify(gzip);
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

// Only the public HTML is shared. The JSON APIs always execute their own handlers.
export function pageCache(files,render){
  let current;
  return async function page(snapshot,force=false){
    const key=await revision(files,true);
    if(!force&&current?.key===key&&current.snapshot===snapshot)return current.value;
    const value=(async()=>{
      const html=Buffer.from(await render(snapshot));
      const gzip=await compress(html,{level:3});
      return {html,gzip};
    })();
    current={snapshot,key,value};
    try{return await value}
    catch(error){if(current?.value===value)current=null;throw error}
  };
}

export function acceptsGzip(header=''){
  return header.split(',').some(item=>{
    const [name,quality]=item.trim().toLowerCase().split(/\s*;\s*/);
    return name==='gzip'&&(quality===undefined||(/^q=/.test(quality)&&Number(quality.slice(2))>0));
  });
}

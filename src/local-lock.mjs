import {createServer} from 'node:net';
import {setTimeout as wait} from 'node:timers/promises';
import {resolve} from 'node:path';
import {digest} from './storage.mjs';

// An OS-owned local pipe is released even if the process exits mid-write.
// Publication waits for short commits. A second long scan must not queue.
export async function exclusive(file,run,retries=0){
  const path=resolve(file);
  const key='zhishi-'+digest(process.platform==='win32'?path.toLowerCase():path).slice(0,24);
  const pipe=process.platform==='win32'?'\\\\.\\pipe\\'+key:'\0'+key;
  const lock=createServer(s=>s.destroy());
  for(let n=0;;n++){
    try{
      await new Promise((resolve,reject)=>{
        lock.once('error',reject);
        lock.listen(pipe,()=>{lock.off('error',reject);resolve()});
      });
      break;
    }catch(e){
      if(e.code!=='EADDRINUSE'||n>=retries)throw e;
      await wait(50);
    }
  }
  try{return await run()}finally{lock.close()}
}

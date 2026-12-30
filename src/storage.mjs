import {readFile,writeFile,rename,rm} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {createHash,randomUUID} from 'node:crypto';

export const hashBytes=value=>createHash('sha256').update(value).digest('hex');
export const digest=value=>hashBytes(JSON.stringify(value));
export const stockId=code=>(code.startsWith('6')?'sh':/^[489]/.test(code)?'bj':'sz')+code;
export const readJson=file=>readFile(file,'utf8').then(JSON.parse);
export async function atomicWrite(file,contents){
  const temp=file+'.'+randomUUID()+'.tmp';
  try{
    await writeFile(temp,contents,{flag:'wx'});
    for(let n=0;;n++){
      try{await rename(temp,file);break}
      catch(error){
        if(n===4||!['EPERM','EBUSY','EACCES'].includes(error.code))throw error;
        await pause(10*2**n);
      }
    }
  }catch(error){await rm(temp,{force:true}).catch(()=>{});throw error}
}
export const saveJson=(file,value)=>atomicWrite(file,JSON.stringify(value));


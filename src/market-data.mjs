import {setTimeout as pause} from 'node:timers/promises';

export async function json(url){
  for(let i=0;i<3;i++){
    try{
      const res=await fetch(url,{signal:AbortSignal.timeout(9000)});
      if(!res.ok){await res.body?.cancel();throw Error('HTTP '+res.status)}
      return await res.json();
    }catch(e){if(i===2)throw e; await pause((i+1)*650);}
  }
}

export async function sinaBody(ids,request=fetch,timeout=3000){
  if(!ids.length||ids.some(id=>!/^(sh|sz|bj)[0-9]{6}$/.test(id)))throw Error('行情代码无效');
  const res=await request('https://hq.sinajs.cn/list='+ids.join(','),{
    headers:{Referer:'https://finance.sina.com.cn/'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(timeout)});
  if(!res.ok){await res.body?.cancel();throw Error('新浪行情暂不可用')}
  return new TextDecoder('gb18030').decode(await res.arrayBuffer());
}

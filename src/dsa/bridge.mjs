import {spawn} from 'node:child_process';
import {pathTo} from '../runtime.mjs';

const executable=pathTo('data/dsa/venv/'+(process.platform==='win32'?'Scripts/python.exe':'bin/python'));
const unavailable='独立研究环境未安装或上游校验失败，请运行 scripts/setup-dsa.py 检查。';
export function createBridge({file=executable,timeout=90000,idle=90000}={}){
  let child,active,timer,queued=0,tail=Promise.resolve(),starts=0,requests=0;
  function stop(){clearTimeout(timer);child?.stdin.end();child?.kill();child=null}
  function open(){
    const env={OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1',PYTHON_DOTENV_DISABLED:'1',DATABASE_PATH:':memory:'};
    for(const key of ['SystemRoot','WINDIR','TEMP','TMP','LANG'])if(process.env[key])env[key]=process.env[key];
    const proc=spawn(file,['-I','-B','-X','utf8',pathTo('integrations/dsa/worker.py')],{
      env,cwd:pathTo('research/dsa-upstream'),windowsHide:true,stdio:['pipe','pipe','ignore']});
    starts++;
    const closed=()=>{if(child===proc){child=null;active?.reject(Error(unavailable))}};
    proc.once('error',closed);proc.once('close',closed);proc.stdin.on('error',closed);
    proc.stdout.setEncoding('utf8');
    let buffer='';
    proc.stdout.on('data',chunk=>{
      if(child!==proc||!active)return;
      buffer+=chunk;
      if(buffer.length>32*1024*1024){active.reject(Error('计算结果过大，请缩小范围。'));stop();return}
      if(!buffer.endsWith('\n'))return;
      try{const result=JSON.parse(buffer);if(result.problem)active.reject(Error(result.problem));else active.resolve(result.value)}
      catch{active.reject(Error('研究模块返回格式异常。'));stop()}
      buffer='';
    });
    return proc;
  }
  function call(group,op,payload,signal){
    if(queued>=8)return Promise.reject(Error('研究任务较多，请稍后重试。'));
    queued++;
    const job=tail.then(async()=>{
      signal?.throwIfAborted();clearTimeout(timer);
      const text=JSON.stringify({group,op,payload})+'\n';
      if(Buffer.byteLength(text)>32*1024*1024)throw Error('输入过大，请分批处理。');
      child??=open();requests++;
      active=Promise.withResolvers();
      const cancel=()=>{active.reject(Error(signal?.aborted?'已取消研究任务。':'计算超时，请缩小范围后重试。'));stop()};
      const deadline=setTimeout(cancel,timeout);
      signal?.addEventListener('abort',cancel,{once:true});
      try{child.stdin.write(text);return await active.promise}
      finally{active=null;signal?.removeEventListener('abort',cancel);clearTimeout(deadline);timer=setTimeout(stop,idle);timer.unref()}
    }).finally(()=>{queued--});
    tail=job.catch(()=>{});return job;
  }
  return {call,close(){active?.reject(Error('任务已停止。'));stop()},status:()=>({running:!!child,queued,starts,requests})};
}

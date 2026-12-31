import {spawn} from 'node:child_process';
import {validConfig,buildText,due,sendTo} from './notify.mjs';
import {atomicWrite} from './storage.mjs';
import {readFile,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {clock,pathTo} from './runtime.mjs';
export * from './notify.mjs';

// The encrypted blob is tied to the current Windows user. Never give it to the browser.
export function protect(text,decode=false){
  const op=decode?'Unprotect':'Protect';
  const program=`$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security; $inputBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd());$result=[Security.Cryptography.ProtectedData]::${op}($inputBytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Write([Convert]::ToBase64String($result))`;
  return new Promise((ok,fail)=>{
    const ps=spawn(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-Command',program],{windowsHide:true,stdio:['pipe','pipe','ignore'],timeout:10000});
    let output='';
    ps.on('error',fail);ps.stdin.on('error',fail);
    ps.stdout.on('data',chunk=>output+=chunk);
    ps.on('close',code=>{if(code!==0||!output)return fail(Error('Windows 加密存储不可用'));ok(decode?Buffer.from(output,'base64').toString('utf8'):output)});
    ps.stdin.end(decode?text:Buffer.from(text).toString('base64'));
  });
}
export function encryptedStore(file){
 return {
  async load(){
    let text;
    try{text=await readFile(file,'utf8')}catch(e){if(e.code==='ENOENT')return null;throw e}
    return JSON.parse(await protect(text,true));
  },
  async save(value){
    if(value===null){await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e});return}
    const encrypted=await protect(JSON.stringify(value));
    await atomicWrite(file,encrypted);
  }
};
}
export const vault=encryptedStore(pathTo('data/feishu.local'));
export async function makePush(storage=vault,send=sendTo,time=clock){
  let state=null,locked=false;
  try{state=await storage.load()}catch{locked=true}
  // Serialize timer, refresh and UI commands; reserve the date before the network call.
  let queue=Promise.resolve();
  async function save(next){await storage.save(next);state=next;locked=false}
  function status(d){
    const ready=due(d,time());
    const error=locked?'无法读取本机加密配置，请重新绑定机器人。':state?.error||'';
    return {enabled:!!state,ready,date:d.date,preview:buildText(d),lastSent:state?.lastSent||'',error};
  }
  async function action(d,op,input){
    if(op==='bound')return !!state&&!locked;
    if(op==='holdings')return state&&!locked?send(state,input.text):'未绑定飞书';
    if(op==='disable'){await save(null);return status(d)}
    if(op==='enable'){
      if(!validConfig(input))return {...status(d),problem:'请填写正确的飞书自定义机器人 Webhook 和签名密钥。'};
      const same=state?.hook===input.hook;
      await save({...(same?state:{lastSent:''}),hook:input.hook,secret:input.secret});
    }
    if(!state||!due(d,time())||state.lastSent===d.date||op==='status')return status(d);
    if(state.attempt===d.date && op!=='retry')return status(d);
    await save({...state,attempt:d.date,attemptDecisionId:d.decisionId,error:'未确认送达。请先查看飞书群，再决定是否重试。'});
    let error;
    try{error=await send(state,buildText(d))}catch{return status(d)}
    if(error){await save({...state,error});return status(d)}
    await save({...state,lastSent:d.date,lastDecisionId:d.decisionId,error:''});return status(d);
  }
  return (d,op='auto',input={})=>{
    const job=queue.then(()=>action(d,op,input));queue=job.catch(()=>{});return job;
  };
}


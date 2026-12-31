import {runWatch} from './watch.mjs';
import {closeReadyAt} from '../src/calendar.mjs';
import {clock} from '../src/runtime.mjs';
import {refresh} from '../src/market.mjs';
import {report} from '../src/model.mjs';
import {buildText,due,sendTo,validConfig} from '../src/notify.mjs';
import {setTimeout as pause} from 'node:timers/promises';

// The only delivery path is a same-day invocation from the configured timer.
// An empty console test returns a preview and does not call Feishu.
export function createRunner({now=clock,load=()=>refresh(true,{persist:false}),send=sendTo,env=process.env,wait=pause}={}){
  let reserved='';
  return async function run(raw){
    const event=Buffer.isBuffer(raw)||typeof raw==='string'?JSON.parse(raw.toString()||'{}'):raw||{};
    if(event.triggerName==='stock-watch')return runWatch(event,{now,send,env,wait});
    const stamp=now(),day=stamp.slice(0,10);
    const scheduled=event.triggerName==='stock-close' && event.payload==='daily-report';
    const config={hook:(env.FEISHU_WEBHOOK||'').trim(),secret:(env.FEISHU_SECRET||'').trim()};
    if(scheduled){
      const when=Date.parse(event.triggerTime);
      if(!Number.isFinite(when)||new Date(when+28800000).toISOString().slice(0,10)!==day)return '过期事件，不发送';
      if(!validConfig(config))throw Error('请检查飞书机器人的云端配置');
      if(reserved===day)return '该实例本期已处理';
    }
    if([0,6].includes(new Date(day).getUTCDay())||stamp.slice(11,16)<closeReadyAt)return '非工作日或尚未收盘，不发送';
    let data;
    for(let n=0;n<3;n++){
      try{
        const snapshot=await load();
        if(!snapshot||snapshot.date!==day)return '无当日收盘数据，不发送';
        data=report(snapshot);
        if(!due(data,now()))throw Error('核验失败');
        break;
      }catch{
        if(n===2)throw Error('行情获取或核验失败，未向飞书推送');
        await wait(15000);
      }
    }
    const text=buildText(data);
    if(!scheduled)return {preview:text,configured:validConfig(config),sent:false};
    if(!due(data,now())||reserved===day)return '已处理或数据过期';
    reserved=day;
    let error;
    try{error=await send(config,text)}catch{throw Error('未确认飞书送达，请检查群消息，不自动重发')}
    if(error)throw Error(error);
    console.log('飞书已接收',day,data.picks.length);
    return {sent:true,date:day,count:data.picks.length};
  };
}
export const handler=createRunner();


import {createHmac} from 'node:crypto';
import {following,closeReadyAt,tradingDay} from './calendar.mjs';
export function validConfig({hook,secret}){
  return typeof hook==='string'&&/^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[a-zA-Z0-9_-]{16,128}$/.test(hook)&&typeof secret==='string'&&/^[!-~]{0,256}$/.test(secret);
}
export function buildText(d){
  const target=following(d.date).toISOString().slice(0,10);
  const lines=[`知势｜${target} 选股 · ${d.date} 收盘`];
  if(d.strategy?.problem||d.plan?.incomplete)return lines.concat('收盘数据待核验，暂不提供候选。').join('\n');
  if(!d.picks.length){
    lines.push(d.strategy?.cap?'暂无合适股票。':'暂停开仓。');
    if(d.strategy?.reasons?.length)lines.push(d.strategy.reasons.join('，')+'。');
    return lines.join('\n');
  }
  lines.push(`${d.strategy.label} · 新仓合计上限 ${d.strategy.cap}%`);
  for(const [i,id] of d.picks.entries()){
    const s=d.stocks.find(x=>x.id===id),a=d.analysis[id];
    lines.push(`\n${i+1}. ${s.name.replace(/[<>\r\n]/g,'')}（${id.slice(2)}）`,
      `参考限价 ${a.buy.toFixed(2)} 元 · 收盘 ${s.close.toFixed(2)} 元`,
      `单股上限 ${a.weight}% · 按限价测算，初始止损 ${a.lower.toFixed(2)} 元，跟踪启动价 ${a.upper.toFixed(2)} 元`,
      `近 5 日 ${a.gain>=0?'+':''}${a.gain.toFixed(2)}% · 14 日平均波幅占比 ${a.atrPct.toFixed(2)}%`);
  }
  lines.push('\n仅下一交易日有效，未到参考价不追高。按成交价重算，初始止损 2 倍 ATR、最宽 5%。达到 +10% 后次日起跟踪回撤 4%，最长 20 个交易日。跳空可能扩大损失。');
  return lines.join('\n');
}
export function payload(text,secret,now=Date.now()){
  const body={msg_type:'text',content:{text}};
  if(secret){body.timestamp=String(Math.floor(now/1000));body.sign=createHmac('sha256',body.timestamp+'\n'+secret).digest('base64')}
  return body;
}
export function due(d,now){
  return !d.strategy?.problem && !d.plan?.incomplete && d.date===now.slice(0,10)&&now.slice(11,16)>=closeReadyAt&&tradingDay(d.date)&&d.indices.length===4&&d.indices.every(i=>i.date===d.date&&i.time>='1500')&&d.picks.every(id=>d.history[id]?.at(-1)?.[0]===d.date&&d.analysis[id]?.eligible);
}
export async function sendTo(config,text,transport=fetch){
  if(!validConfig(config))throw Error('无效的群机器人地址');
  const res=await transport(config.hook,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json; charset=utf-8'},body:JSON.stringify(payload(text,config.secret)),signal:AbortSignal.timeout(12000)});
  if(!res.ok)return `飞书返回 HTTP ${res.status}，请检查机器人设置。`;
  const body=await res.json();
  const code=body.code??body.StatusCode;
  if(code===0)return '';
  return ({19021:'签名校验失败，请核对签名密钥和系统时间。',19022:'飞书未允许本机 IP，请检查机器人白名单。',19024:'关键词不匹配，请在飞书中设置关键词「知势」。'})[Number(code)]||`飞书拒绝了消息（${Number.isInteger(code)?code:'未知错误'}），请核对机器人设置。`;
}



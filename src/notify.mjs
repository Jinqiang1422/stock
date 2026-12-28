import {createHmac} from 'node:crypto';
import {following} from './calendar.mjs';
export function validConfig({hook,secret}){
  return typeof hook==='string'&&/^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[a-zA-Z0-9_-]{16,128}$/.test(hook)&&typeof secret==='string'&&/^[!-~]{0,256}$/.test(secret);
}
export function buildText(d){
  const target=following(d.date).toISOString().slice(0,10);
  const lines=[`知势｜A 股操作参考 · 下一交易日（预计 ${target}）`,`${d.date} 收盘数据 · ${d.stocks.length} 只股票初筛`];
  if(d.strategy) lines.push(d.strategy.problem || `${d.strategy.label} · 新仓组合上限 ${d.strategy.cap}% · 市场上涨占比 ${d.strategy.breadth.toFixed(1)}%`);
  const policy=d.strategy?.policy;
  if(policy)lines.push('政策择时 · '+policy.summary);
  for(const [i,id] of d.picks.entries()){
    const s=d.stocks.find(x=>x.id===id),a=d.analysis[id];
    lines.push(`\n${i+1}. ${s.name.replace(/[<>\r\n]/g,'')}（${id.slice(2)}）`,
      `参考限价 ${a.buy.toFixed(2)} 元 · 收盘 ${s.close.toFixed(2)} 元`,
      `单股上限 ${a.weight}% · 按限价测算，初始止损 ${a.lower.toFixed(2)} 元，跟踪启动价 ${a.upper.toFixed(2)} 元`,
      `近 5 日 ${a.gain>=0?'+':''}${a.gain.toFixed(2)}% · 14 日平均波幅占比 ${a.atrPct.toFixed(2)}%`);
  }
  lines.push(d.picks.length?'\n模拟规则：仅在下一交易日回落至参考价或更低时考虑，未触及则跳过，不追价。':'\n本期没有符合条件的股票，暂时观望。',
    '精选按低波动优先。初始止损取信号日 2 倍 ATR、最宽 5%。触及 +10% 后，次日起按此前持有高点回撤 4% 跟踪。T+1 起可卖，第 20 日收盘退出。跳空可能扩大损失。');
  return lines.join('\n');
}
export function payload(text,secret,now=Date.now()){
  const body={msg_type:'text',content:{text}};
  if(secret){body.timestamp=String(Math.floor(now/1000));body.sign=createHmac('sha256',body.timestamp+'\n'+secret).digest('base64')}
  return body;
}
export function due(d,now){
  return !d.strategy?.problem && !d.plan?.incomplete && d.date===now.slice(0,10)&&now.slice(11,16)>='15:10'&&![0,6].includes(new Date(d.date).getUTCDay())&&d.indices.length===4&&d.indices.every(i=>i.date===d.date&&i.time>='1500')&&d.picks.every(id=>d.history[id]?.at(-1)?.[0]===d.date&&d.analysis[id]?.eligible);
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



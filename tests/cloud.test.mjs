import {createRunner} from '../cloud/index.mjs';
import snapshot from './fixtures/market.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const day=snapshot.date;
const env={FEISHU_WEBHOOK:'https://open.feishu.cn/open-apis/bot/v2/hook/00000000-0000-0000-0000-000000000000'};
const event={triggerName:'stock-close',payload:'daily-report',triggerTime:day+'T07:10:00Z'};
const config={load:async()=>snapshot,now:()=>day+'T15:10:30',env,wait:async()=>{}};
test('云端：预览不发送，定时触发只发送当日建议，同一实例去重',async()=>{
 let messages=[];const run=createRunner({...config,send:async(c,text)=>messages.push(text)&&''});
 const preview=await run(Buffer.from('{}'));assert.equal(preview.sent,false);assert.equal(messages.length,0);
 await Promise.all([run(Buffer.from(JSON.stringify(event))),run(event)]);
 assert.deepEqual(messages,[preview.preview]);assert.ok(!messages[0].includes(env.FEISHU_WEBHOOK));
});
test('云端：过期、周末、盘中、休市、缺少密钥时均不发群消息',async()=>{
 let n=0;const make=opts=>createRunner({...config,send:async()=>{n++;return ''},...opts});
 await make({})({...event,triggerTime:'2020-09-10T07:10:00Z'});
 await make({now:()=>day+'T13:00:00'})(event);
 await make({now:()=>'2026-12-19T16:00:00'})({...event,triggerTime:'2026-12-19T07:10:00Z'});
 await make({load:async()=>null})(event);
 await assert.rejects(make({env:{}})(event));assert.equal(n,0);
});
test('云端：行情异常可重试，发送超时不在实例内重发',async()=>{
 let n=0,sent=0;const run=createRunner({...config,load:async()=>{if(++n<3)throw Error();return snapshot},send:async()=>{sent++;throw Error()}});
 await assert.rejects(run(event),/未确认/);await run(event);assert.equal(sent,1);assert.equal(n,3);
});

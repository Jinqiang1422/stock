import test from 'node:test';
import assert from 'node:assert/strict';
import {regulations} from '../src/morning-policy.mjs';

const start='2026-12-30',end='2026-12-31';
const stocks=[{id:'sz000001',name:'甲乙银行',sector:'银行'},{id:'sh600000',name:'甲乙科技',sector:'半导体'}];
const unavailable=()=>new Response('',{status:503});
const old={title:'早期',publishedTimeStr:'2026-12-20 10:00:00',url:'/old'};

test('盘前监管筛查按实际发布时刻、官方站点和关联对象隔离，保留故障来源',async()=>{
  const results=[
    ['甲乙科技收到监管函','09:19:59','/issuer'],
    ['甲乙科技收到监管函','09:19:59','/issuer'],
    ['甲乙科技新消息','09:20:00','/late'],
    ['甲乙科技新消息','08:00:00','https://www.csrc.gov.cn.example.org/untrusted'],
    ['集成电路行业通知','08:15:00','/sector'],
    ['中国人民银行召开会议','08:20:00','/unrelated'],
    ['调整融资保证金比例','08:30:00','/all'],
    ['会议纪要','08:40:00','/reference','嘉宾包括甲乙银行代表。']
  ].map(([title,time,url,content='会议正文'])=>({title,publishedTimeStr:end+' '+time,url,content}));
  const request=async url=>url.startsWith('https://www.csrc.gov.cn/searchList/')?
    Response.json({data:{results:[...results,old]}}):unavailable();
  const {events,missing}=await regulations({stocks,start,end,request});
  assert.deepEqual(events.map(e=>[e.url.split('/').at(-1),e.scope,e.ids]),[
    ['all','市场情绪影响',undefined],['issuer','公司直接影响',['sh600000']],['reference','弱关联',['sz000001']],['sector','产业链影响',['sh600000']]
  ]);
  assert.equal(events[1].publishedAt,'2026-12-31T09:19:59');
  assert.equal(events[1].id,'sh600000');
  assert.match(events[1].fetchedAt,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/);
  assert.ok(missing.includes('上交所')&&missing.includes('证监会 原文链接'));
});

test('国务院原文只取正文，排除当日无时刻、已修订和截止后披露的消息',async()=>{
  const request=async url=>{
    if(!url.startsWith('https://www.gov.cn/'))return unavailable();
    if(url.endsWith('.json'))return Response.json(['ok','unknown','late','revised','old'].map(key=>({
      TITLE:'关于芯片的通知',URL:'/'+key,DOCRELPUBTIME:key==='old'?'2026-12-01':end
    })));
    const pub=url.endsWith('/late')?'09:25:00':'09:15:00';
    return new Response((url.endsWith('/unknown')?'':'<meta name="firstpublishedtime" content="2026-12-31-'+pub+'">')+
      (url.endsWith('/revised')?'<meta name="lastmodifiedtime" content="2026-12-31-10:15:00">':'')+
      '<div class="TRS_UEDITOR"><div>正文</div><script>禁用脚本</script>说明</div><div>页脚</div>');
  };
  const {events,missing}=await regulations({stocks,start,end,request});
  assert.deepEqual(events.map(e=>[e.url,e.body]),[['https://www.gov.cn/ok','正文说明']]);
  assert.ok(missing.includes('国务院 当日发布时间不明')&&missing.includes('国务院 正文已在截止后修订'));
});

test('交易所仅有公告日时不得伪造当日公开时间，前日可供核对',async()=>{
  const request=async url=>{
    if(!url.startsWith('https://www.sse.com.cn/'))return unavailable();
    if(url.endsWith('s_list.shtml'))return new Response([end,start,'2026-12-29'].map(date=>
      '<dd><span>'+date+'</span><a title="甲乙银行业务" href="/'+date+'"></a></dd>').join(''));
    return new Response('<div class="allZoom"><p>银行公告</p></div>');
  };
  const {events,missing}=await regulations({stocks,start,end,request});
  assert.deepEqual(events.map(e=>[e.date,e.publishedAt,e.body]),[[start,null,'银行公告']]);
  assert.ok(missing.includes('上交所 当日发布时间不明'));
});

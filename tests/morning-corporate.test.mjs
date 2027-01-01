import {test} from 'node:test';
import assert from 'node:assert/strict';
import {corporate,pdfText} from '../src/morning-corporate.mjs';

const query={id:'bj920001',start:'2026-12-30',end:'2026-12-31'};
const item={announcementTitle:'投资者关系活动记录表',secCode:'920001',orgId:'9900037542',
  announcementTime:Date.parse('2026-12-31T00:00:00+08:00'),adjunctUrl:'finalpage/2026-12-31/123.PDF'};
const match={art_code:'AN77',title:'纬达光电:投资者关系活动记录表',notice_date:'2026-12-31 00:00:00',
  display_time:'2026-12-30 19:08:14:234',codes:[{stock_code:'920001',short_name:'纬达光电'}]};

function sample(announcements,list=[match],count=announcements.length){
  return async(url,{body})=>{
    if(url.endsWith('/szse_stock.json'))
      return Response.json({stockList:[{code:'920001',orgId:item.orgId,category:'A股'}]});
    if(url.endsWith('/hisAnnouncement/query')){
      if(body.get('column')||body.get('stock')!=='920001,9900037542')return new Response(null,{status:400});
      return Response.json({announcements,totalAnnouncement:count,hasMore:false});
    }
    return Response.json({data:{list}});
  };
}

test('北交所投资者关系记录保留原始链接，索引可见时间与公告日、原始发布时间分开',async()=>{
  const {events,missing}=await corporate({...query,request:sample([item,item]),read:async()=> '正式正文'});
  assert.deepEqual(missing,[]);
  assert.equal(events.length,1);
  const [row]=events;
  assert.equal(row.body,'正式正文');
  assert.equal(row.url,'https://static.cninfo.com.cn/finalpage/2026-12-31/123.PDF');
  assert.equal(row.date,'2026-12-31');
  assert.equal(row.publishedAt,null);
  assert.equal(row.observedAt,'2026-12-30T19:08:14');
  assert.match(row.observedUrl,/920001\/AN77\.html$/);
  assert.match(row.fetchedAt,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/);
});

test('按北京时间读取巨潮时间，索引提前出现也不能覆盖真实发布时刻',async()=>{
  const row={...item,announcementTime:Date.parse('2026-12-31T01:20:01Z')};
  const {events}=await corporate({...query,request:sample([row]),read:async()=> '正文'});
  assert.equal(events[0].publishedAt,'2026-12-31T09:20:01');
  assert.equal(events[0].observedAt,undefined);
});

test('索引重名、异股、异日均不当作可见证据，缺失正文和分页缺口须报告',async()=>{
  for(const list of [[match,match],[{...match,codes:[]}],[{...match,notice_date:'2026-12-30'}],[]]){
    const {events,missing}=await corporate({...query,request:sample([item],list,2),read:async()=>{throw Error()}});
    assert.equal(events[0].observedAt,undefined);
    assert.equal(events[0].body,'');
    assert.equal(missing.length,2);
  }
  const duplicate={...item,adjunctUrl:'finalpage/2026-12-31/456.PDF'};
  const {events}=await corporate({...query,request:sample([item,duplicate]),read:async()=> '正文'});
  assert.deepEqual(events.map(e=>e.observedAt),[undefined,undefined]);
});

test('没有公告与源不可用、错误证券、非白名单 PDF 分开处理',async()=>{
  assert.deepEqual(await corporate({...query,request:sample([])}),{events:[],missing:[]});
  for(const request of [async()=>{throw Error()},sample([{...item,secCode:'600519'}]),sample([{...item,adjunctUrl:'https://example.com/123.pdf'}])]){
    const {events,missing}=await corporate({...query,request});
    assert.deepEqual(events,[]);
    assert.ok(missing.length);
  }
  assert.equal(await pdfText('http://static.cninfo.com.cn/test.pdf'),'');
  assert.equal(await pdfText('https://www.sse.com.cn@example.org/test.pdf'),'');
});

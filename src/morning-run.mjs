import {clock} from './runtime.mjs';
import {calendarThrough,following,tradingDay} from './calendar.mjs';
import {morningReport,priorSession} from './morning.mjs';
import {companyNews} from './morning-exchange.mjs';
import {regulations} from './morning-policy.mjs';
import {newsFor} from './studio.mjs';
import {download} from './history.mjs';

function snapshot({rows,trades},market,day){
  const prior=priorSession(day);
  const stocks=new Map(market.date===prior?market.stocks.map(s=>[s.id,s]):[]);
  return rows.map(p=>{
    const stock=stocks.get(p.id);
    const today=trades.filter(t=>t.id===p.id&&t.date===day);
    return {id:p.id,name:p.name,roundKey:p.observation.key,sector:stock?.sector??'',previous:stock?.close??null,
      qty:p.qty,available:p.available??null,cost:p.cost,basis:p.basis??null,realized:p.realized??null,
      dailyRealized:p.qty?today.reduce((sum,t)=>sum+Math.round((t.pnl??0)*100),0)/100:null,todayTrade:!!today.length,
      held:p.observation.held,plan:p.observation.plan};
  });
}

export async function collectMorning({day,rows,quotes},{company=companyNews,government=regulations,news=newsFor,now=clock}={}){
  const span={start:priorSession(day),end:day};
  const stocks=rows.map(({id,name,sector})=>({id,name,sector}));
  const issuers={};
  let policy={events:[],missing:[]};
  if(stocks.length){
    const [regulatory]=await Promise.all([
      government({...span,stocks}).catch(()=>({events:[],missing:['监管及行业来源暂不可用']})),
      download(stocks,async stock=>{
        const [official,media]=await Promise.all([
          company({id:stock.id,...span}).catch(()=>({events:[],missing:['公司公告未取得']})),
          news(stock).catch(()=>null)
        ]);
        const clues=(media?.items??[]).map(item=>({id:stock.id,scope:'弱关联',title:item.title,source:item.source+' · 转载线索',
          url:item.url,date:item.date.slice(0,10),observedAt:item.date.replace(' ','T').slice(0,19),publishedAt:null,
          fetchedAt:media.at,clue:true}));
        const missing=[...(official.unavailable??official.missing)];
        if(!media)missing.push('新闻线索暂缺');
        issuers[stock.id]={events:[...official.events,...clues],missing};
      },4)
    ]);
    policy=regulatory;
  }
  return morningReport({day,rows,issuers,policy,quotes:new Map(quotes),generatedAt:now().slice(0,19)});
}

function alignHoldings(source,current,day){
  const today=source?.day===day&&!source.replay?source:null;
  const byId=new Map(today?.rows.map(r=>[r.id,r]));
  let matched=0;
  const rows=current.map(p=>{
    const r=byId.get(p.id);
    const sameRound=r?.roundKey&&r.roundKey===p.observation.key;
    const plan=p.observation.plan;
    if(sameRound&&r.name===p.name&&r.qty===p.qty&&r.cost===p.cost&&r.costBasis===(p.basis??null)&&
       r.available===(p.available??null)&&r.realized===(p.realized??null)&&r.held===p.observation.held&&
       r.plan?.days===plan?.days&&r.plan?.reason===plan?.reason&&r.plan?.invalid===plan?.invalid){
      matched++;
      return r;
    }
    const pending=!today?'待核查':!sameRound?'本轮持仓未核查':'持仓或计划已变动';
    return {id:p.id,name:p.name,qty:p.qty,available:p.available??null,cost:p.cost,plan,
      pending,events:[],conclusion:pending,advice:'观察，不足以形成操作建议'};
  });
  if(today&&matched===rows.length&&matched===byId.size)return {...today,rows};
  const summary=today&&rows.length?['持仓已变动。保留 '+matched+' 只持仓的盘前结果，原组合结论已失效。']:[];
  return {day,rows:rows.map(r=>r.pending?r:{...r,weight:null}),summary,missing:[],
    start:today?.start,cutoff:today?.cutoff,generatedAt:today?.generatedAt,changed:!!today};
}

export async function createMorning({storage,history,monitor,market,getQuotes,now=clock,collect=collectMorning}){
  let {reports=[],pending=null}=await storage.load()??{};
  const example=!reports.length&&history?await history.load().catch(()=>null):null;
  let running=false,failedDay='',retry=0,sample=null;
  function archive(){return reports[0]??example}
  function status(current){
    const stamp=current.asOf??now(),day=stamp.slice(0,10),time=stamp.slice(11,16);
    const next=following(day).toISOString().slice(0,10);
    const saved=archive(),report=alignHoldings(saved,current.rows,day);
    const historical=saved&&(saved.day<day||report.changed||saved.replay);
    const base={nextDay:next<=calendarThrough?next:null,report,
      archive:historical?{day:saved.day,replay:saved.replay}:null};
    if(day>calendarThrough)return {...base,state:'error',message:'交易日历待更新'};
    if(!tradingDay(day))return {...base,state:'closed',message:'休市日不执行核查'};
    if(report.changed)return {...base,state:'changed',message:'以当前持仓为准，变动项等待下一次盘前核查'};
    if(reports[0]?.day===day)return {...base,state:'done',message:'今日核查已完成，仅供研究参考'};
    if(running)return {...base,state:'running',message:'正在核对公告、监管原文及竞价'};
    if(failedDay===day)return {...base,state:'error',message:'核查未完成，正在重试'};
    if(time>='09:30')return {...base,state:'error',message:'错过盘前时段，未使用盘后数据补算'};
    return {...base,state:'waiting',message:'交易日北京时间 09:20 自动核查，请保持看板服务运行'};
  }
  async function auction(ids){
    if(!ids.length)return [];
    const data=await getQuotes(ids,true).catch(()=>new Map());
    const at=now().slice(0,19);
    return [...data].filter(([,q])=>q.time<=at&&q.time<=at.slice(0,10)+'T09:20:00');
  }
  async function tick(){
    const stamp=now().slice(0,19),day=stamp.slice(0,10),time=stamp.slice(11);
    if(running||time<'09:19:50'||reports[0]?.day===day||day>calendarThrough||!tradingDay(day))return;
    if(time<'09:20:00'){
      if(sample?.day!==day)sample={day,job:auction(monitor.positions().map(p=>p.id))};
      return;
    }
    if(pending?.day!==day&&time>='09:30:00'||Date.parse(stamp+'Z')<retry)return;
    running=true;
    try{
      if(pending?.day!==day){
        const current=await monitor.request({op:'status'});
        const rows=snapshot(current,market(),day);
        const before=sample?.day===day?await sample.job:[];
        const latest=time<'09:21:00'?await auction(rows.map(p=>p.id)):[];
        const quotes=new Map(before);
        for(const [id,q] of latest)if(q.bid>0&&q.bid===q.ask&&(!quotes.has(id)||quotes.get(id).time<=q.time))quotes.set(id,q);
        pending={day,rows,quotes:[...quotes]};
        await storage.save({reports,pending});
      }
      const report=await collect(pending,{now});
      const next=[report,...reports].slice(0,20);
      await storage.save({reports:next});
      reports=next;pending=null;sample=null;failedDay='';retry=0;
    }catch{
      failedDay=day;retry=Date.parse(now().slice(0,19)+'Z')+30000;
    }finally{running=false}
  }
  return {status,tick,archive};
}

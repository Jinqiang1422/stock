import {tradingDay} from './calendar.mjs';
import {clock} from './runtime.mjs';
import {announcements} from './research.mjs';

const interval=15*60_000;
const compact=text=>text.normalize('NFKC').replace(/\s+/g,'');

function classify(title){
  if(/澄清|更正|修正|辟谣|否认|不|未|无|取消|撤销|撤回|解除|豁免|暂缓|延期|中止|回购注销|中标候选|减持计划.*(?:届满|结束)|问询回复/.test(title))return '待核实';
  if(/终止|停止/.test(title))return /终止上市|终止重大合同|终止重大资产重组/.test(title)?'利空线索':'待核实';
  if(/减持|预减|预亏|首亏|续亏|亏损|业绩下滑|业绩下修|净利润下降|立案|处罚|监管函|警示|退市|诉讼|仲裁|冻结|违约|逾期|质押/.test(title))return '利空线索';
  if(/预增|扭亏|中标|获得重大订单|签订重大合同|签署重大合同|增持|回购股份|股份回购|现金分红/.test(title))return '利好线索';
  return '待核实';
}

function headline(title,{id,name}){
  if(typeof title!=='string'||title.length>300||/[<>\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\ufeff]/.test(title))return '';
  const text=compact(title),code=id.slice(2);
  const prefix=text.match(/^([^:]{1,20}):/u)?.[1];
  if(prefix&&name&&prefix!==compact(name)&&prefix!==code&&prefix!==id)return '';
  const stated=text.match(/(?:^|(?:股票|证券)代码:?|\()(?:sh|sz|bj)?(\d{6})(?!\d)/i);
  if(stated&&stated[1]!==code)return '';
  const body=prefix?text.slice(prefix.length+1):text;
  return /[\u4e00-\u9fff]{2}/.test(body)?body:'';
}

function select(news,stock,day){
  if(!Array.isArray(news))return {items:[],error:'公告接口返回格式异常'};
  const start=new Date(Date.parse(day)-6*86_400_000).toISOString().slice(0,10);
  const items=[],seen=new Set();
  let invalid=false;
  for(const entry of news){
    const {date,title,url}=entry??{};
    if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date){
      invalid=true;continue;
    }
    if(date<start||date>day)continue;
    const match=typeof url==='string'&&url.match(/^https:\/\/data\.eastmoney\.com\/notices\/detail\/(\d{6})\/AN\d+\.html$/);
    const body=headline(title,stock);
    if(!body||!match||match[1]!==stock.id.slice(2)){invalid=true;continue}
    if(seen.has(url))continue;
    seen.add(url);
    items.push({title:title.trim(),date,url,kind:classify(body)});
  }
  items.sort((a,b)=>b.date.localeCompare(a.date));
  if(invalid)return {items,error:'部分公告日期、链接或标题无法核验'};
  return items.length?{items}:{items,error:'近7个自然日无可用公告数据'};
}

const due=(row,stamp)=>!row.at||row.at>stamp||Date.parse(stamp+'Z')-Date.parse(row.at+'Z')>=interval;

function inWindow(stamp){
  const time=stamp.slice(11,16);
  return time>='09:30'&&time<='18:00'&&tradingDay(stamp.slice(0,10));
}

export function createHoldingBulletins({positions,now=clock,getNews=announcements}){
  let tracked=new Map(),busy=false;
  // A removed holding loses its slot. Late responses can only update the detached slot.
  function current(){
    const next=new Map();
    for(const p of positions()){
      const id=p?.id;
      if(typeof id!=='string'||!/^(sh6|sz[03]|bj[498])\d{5}$/.test(id)||(p.qty!=null&&!(p.qty>0)))continue;
      const name=typeof p.name==='string'?p.name:'';
      const old=tracked.get(id);
      next.set(id,old?.name===name?old:{id,name,row:{id,at:null,items:[],error:'尚未查询持仓公告'}});
    }
    tracked=next;
    return [...next.values()];
  }

  async function tick(){
    const stocks=current(),stamp=now().slice(0,19);
    if(busy||!inWindow(stamp)||!stocks.some(s=>due(s.row,stamp)))return;
    const claimed=new Set();
    async function worker(){
      while(true){
        const at=now().slice(0,19);
        if(!inWindow(at))return;
        const stock=current().find(s=>!claimed.has(s)&&due(s.row,at));
        if(!stock)return;
        claimed.add(stock);
        const {id}=stock;
        try{
          const news=await getNews(id);
          stock.row={id,at,...select(news,stock,at.slice(0,10))};
        }catch{
          stock.row={id,at,items:[],error:'公告查询失败，请核对原始披露'};
        }
      }
    }
    busy=true;
    try{await Promise.all(Array.from({length:Math.min(3,stocks.length)},worker))}
    finally{busy=false}
  }

  function status(){
    const stamp=now().slice(0,19);
    let at=null;
    const rows=current().map(({row})=>{
      if(row.at&&(!at||row.at>at))at=row.at;
      if(row.at&&due(row,stamp)){
        const sameDay=row.at.slice(0,10)===stamp.slice(0,10);
        const archive=sameDay&&stamp.slice(11,16)>'18:00'&&row.at<stamp?structuredClone(row.items):[];
        return {id:row.id,at:row.at,items:[],archive,error:'公告查询已过期，待重新核验'};
      }
      return structuredClone(row);
    });
    let state='idle';
    if(busy&&rows.length)state='loading';
    else if(at){
      if(!rows.some(row=>row.error))state='ok';
      else state=rows.some(row=>row.items.length)?'partial':'error';
    }
    return {state,at,rows};
  }
  return {tick,status};
}

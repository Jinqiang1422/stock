import {tradingDay} from './calendar.mjs';

function requiredText(value,label){
  if(typeof value!=='string'||!value.trim()||value.length>200)throw Error(label+'必填，最多 200 字');
  return value.trim();
}

function readPlan(input){
  const reason=requiredText(input?.reason,'买入理由');
  const days=input.days;
  if(!Number.isInteger(days)||days<1||days>9999)throw Error('预期持有时间须为 1 至 9999 个交易日');
  return {reason,days,invalid:requiredText(input.invalid,'认错条件')};
}

// The first transaction identifies one continuous holding, even after a full sale and undo.
function round(row,book){
  const a=book.accounts.get(row.id);
  return {id:row.id,name:row.name,key:a?.roundKey??'legacy-'+row.id,start:a?.started??row.bought};
}

export function writeJournal(journals,row,book,input,day){
  const current=round(row,book),plan=readPlan(input.plan);
  const prior=journals.find(j=>j.key===current.key);
  let entries=prior?.entries??[];
  if(input.op==='observe'){
    if(input.date!==day)throw Error('北京时间已跨日，请刷新后填写今日观察');
    if(!['hold','exit'].includes(input.decision))throw Error('请选择今天是否继续持有');
    const reason=requiredText(input.reason,'今日判断理由');
    const entry={date:day,decision:input.decision,reason,plan};
    entries=[entry,...entries.filter(e=>e.date!==day)];
  }
  return [{...current,plan,initialPlan:prior?.initialPlan??plan,entries},...journals.filter(j=>j!==prior)];
}

// Backfilling or removing the first buy can change the round key. Only carry
// notes across when a surviving transaction still belongs to the same round.
export function reconcileJournals(journals,id,before,after){
  const relevant=journals.filter(j=>j.id===id);
  if(!relevant.length)return journals;
  const next=new Map(after.history.filter(t=>t.id===id).map(t=>[t.key,t.roundKey]));
  const taken=new Set(relevant.map(j=>j.key));
  return journals.map(j=>{
    if(j.id!==id)return j;
    let key=j.key;
    if(next.get(key)!==key){
      if(key==='legacy-'+id)key=after.accounts.get(id)?.roundKey;
      else if(next.has(key))key=next.get(key);
      else {
        const shared=before.history.find(t=>t.id===id&&t.side!=='sell'&&t.roundKey===key&&next.has(t.key));
        key=next.get(shared?.key);
      }
      if(!key||taken.has(key))return j;
      taken.add(key);
    }
    const first=after.history.find(t=>t.id===id&&t.key===key);
    return first?{...j,key,start:first.date}:j;
  });
}

export function observation(row,book,journals,day){
  const {key,start}=round(row,book);
  const journal=journals.find(j=>j.key===key);
  const latest=journal?.entries[0];
  const first=journal?null:book.history.find(t=>t.key===key);
  let held=0;
  for(let d=new Date(start),end=Date.parse(day);d.getTime()<=end;d.setUTCDate(d.getUTCDate()+1)){
    if(tradingDay(d.toISOString().slice(0,10)))held++;
  }
  return {key,start,held,plan:journal?.plan??null,initialReason:journal?undefined:first?.reason,
    today:latest?.date===day?latest:null,lastDate:latest?.date??null,count:journal?.entries.length??0};
}

// Join by market-qualified ticker and closing date. No score, weights or trading instructions.
export function evidence(date,ids,{stage,sx,flow,updated,revision}){
  const scan=sx?.market,book=flow?.snapshot;
  const stageMatches=!revision||stage?.revision===revision;
  const scanMatches=revision?scan?.revision===revision:!updated||!scan?.shared||scan.shared===updated;
  const current=stageMatches&&stage?.asOf===date&&stage.bench===date;
  const groups=scanMatches&&scan?.day===date&&Array.isArray(scan.groups)?scan.groups:[];
  const usable=groups.filter(g=>!g.issues&&Array.isArray(g.codes));
  const funds=book?.day===date&&book.at?.startsWith(date+'T')&&book.samples>0&&book.tracked?.net&&book.tracked?.inflow;
  const rows={};
  for(const id of ids){
    const member=current?stage.members?.get(id):null;
    const signal=member&&!member.unverified&&member.sig_date===date?
      stage.focus?.find(s=>s.code===id&&s.sig_date===date&&s.sig===member.sig):null;
    const match=usable.filter(g=>g.codes.includes(id.slice(2)));
    const hits=key=>{
      const row=book.tracked[key][id];
      if(!row)return 0;
      return Number.isInteger(row.hits)&&row.hits>0&&row.hits<=book.samples?row.hits:null;
    };
    rows[id]={
      stage:member?{phase:member.sub??null,rs60:member.rs60??null,
        signal:signal?.sig??null,pivot:signal?.pivot??null,failed:signal?.status==='false_break',
        unverified:member.sig_date===date&&!!member.sig&&!signal}:null,
      patterns:usable.length&&!scan.excluded?.includes(id.slice(2))?match.map(g=>sx.labels?.[g.key]||g.key):null,
      funds:funds?{net:hits('net'),inflow:hits('inflow')}:null
    };
  }
  return {date,rows,stageDate:stageMatches?stage?.asOf??null:null,scanDate:scanMatches?scan?.day??null:null,
    scanPartial:usable.length<groups.length,flowAt:book?.at??null,samples:funds?book.samples:null,
    warning:flow?.warning||''};
}

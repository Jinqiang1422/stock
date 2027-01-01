import {createTechnical} from './technical.mjs';

export function evidence(date,ids,sources){
  const stocks=Array.from(ids,id=>({id}));
  const {updated,revision,flow}=sources;
  const result=createTechnical({date,updated,revision,stocks},sources).evidence(stocks.map(s=>s.id),flow);
  if(!('strong' in sources)){
    delete result.startDate;
    for(const row of Object.values(result.rows))delete row.start;
  }
  return result;
}

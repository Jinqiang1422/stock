import {mkdir,readFile} from 'node:fs/promises';
import {atomicWrite} from './storage.mjs';
import { gzipSync, gunzipSync } from 'node:zlib';
import {pathTo} from './runtime.mjs';
import {json} from './market-data.mjs';
import {table, fields, financial} from './fundamentals.mjs';

export const barKey=(id,end)=>(id.startsWith('bj')?'beijing':'raw')+'-'+end+'-'+id;
const root = pathTo('data/replay');
export async function readReplay(key) {
  return JSON.parse(gunzipSync(await readFile(`${root}/${key}.gz`)));
}
const loading=new Map();
export function cached(key,load){
  if(!loading.has(key)){
    const result=readOrSave(key,load).finally(()=>{if(loading.get(key)===result)loading.delete(key)});
    loading.set(key,result);
  }
  return loading.get(key);
}
async function readOrSave(key, load) {
  try { return await readReplay(key); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return saveReplay(key,await load());
}
async function saveReplay(key,result){
  const file = root+'/'+key+'.gz';
  await mkdir(root, {recursive:true});
  await atomicWrite(file,gzipSync(JSON.stringify(result),{level:2}));
  return result;
}

export async function sessions(end, count, persist=true, full=false) {
  const load = async () => {
    const rows=await json('https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh000300&scale=240&ma=no&datalen=640');
    const available=rows.filter(row=>row.day<=end).map(row=>({date:row.day,close:Number(row.close)}));
    if (available.at(-1)?.date!==end || available.some((d,i)=>!(d.close>0) || (i && available[i-1].date>=d.date))) throw Error('沪深300交易日或基准不足');
    return available;
  };
  const result=persist ? await cached('benchmark-'+end,load) : await load();
  if(!Array.isArray(result)||result.length<count||result.at(-1)?.date!==end||
    result.some((d,i)=>!Number.isFinite(d.close)||d.close<=0||i&&result[i-1].date>=d.date))
    throw Error('沪深300历史交易日不足或截止日不符');
  return full ? result : result.slice(-count);
}

export async function download(items, fetchItem, concurrency=3) {
  let cursor=0;
  const failures=[];
  async function worker() {
    while (cursor<items.length) {
      const item = items[cursor++];
      try { await fetchItem(item); }
      catch (error) { failures.push(`${item.id||item} ${error.message}`); }
    }
  }
  await Promise.all(Array.from({length:concurrency}, worker));
  if (failures.length) throw Error(`缺失 ${failures.length} 项数据：${failures.slice(0,6).join('，')}`);
}

// A forced close replaces the replay only after quote and plan verification.
export function saveValuations(date,rows){
  const key='values-'+date;
  const prior=loading.get(key);
  const write=Promise.resolve(prior).catch(()=>{}).then(()=>saveReplay(key,rows));
  loading.set(key,write);
  return write.finally(()=>{if(loading.get(key)===write)loading.delete(key)});
}
export function valuations(date,persist=true) {
  const load=async () => {
    const columns = 'SECURITY_CODE,SECURITY_NAME_ABBR,TRADE_DATE,BOARD_NAME,FREE_SHARES_A,PE_TTM,CLOSE_PRICE,CHANGE_RATE,PB_MRQ,TRADE_MARKET';
    const all = await table('RPT_VALUEANALYSIS_DET',columns,`(TRADE_DATE='${date}')`);
    if (all.length<4000 || all.some(row=>!row.TRADE_DATE.startsWith(date))) throw Error('历史估值日期或覆盖不足');
    return all;
  };
  return persist ? cached(`values-${date}`,load) : load();
}

export const accounts = async period => {
  const rows = await table('RPT_LICO_FN_CPD',fields,`(REPORTDATE='${period}')(SECURITY_TYPE_CODE="058001001")`);
  return rows.map(row=>[row.SECURITY_CODE,financial(row)]);
};

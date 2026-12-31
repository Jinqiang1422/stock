import {json} from './market-data.mjs';

export const accountKey=(period,date)=>Date.parse(date)-Date.parse(period)>140*86400000
  ? 'accounts-'+period : 'accounts-'+period+'-'+date;

// Compare one common reporting period. Only switch once most companies have filed.
export function periods(date) {
  const year = Number(date.slice(0,4));
  return [year, year-1, year-2].flatMap(y => ['12-31','09-30','06-30','03-31'].map(md => `${y}-${md}`))
    .filter(end => end < date);
}
export async function table(reportName, columns, filter) {
  async function page(number) {
    const params = new URLSearchParams({reportName, columns, filter, sortColumns:'SECURITY_CODE', sortTypes:'1', pageSize:'6000', pageNumber:String(number)});
    const { result, success } = await json('https://datacenter-web.eastmoney.com/api/data/v1/get?' + params);
    if (success===false) throw Error('公开财务数据暂不可用');
    if (number === 1 && ['RPT_LICO_FN_CPD','RPT_DMSK_FN_INCOME'].includes(reportName) && !result?.data?.length) return {pages:0,count:0,data:[]};
    if (!result?.data?.length || !(result.pages >= 1 && result.pages <= 40)) throw Error('数据尚未发布或暂不可用');
    return result;
  }
  const first = await page(1);
  const rows = [...first.data];
  for (let i = 2; i <= first.pages; i += 2) {
    const pages = await Promise.all([page(i), ...(i < first.pages ? [page(i+1)] : [])]);
    for (const part of pages) rows.push(...part.data);
  }
  if (rows.length !== Number(first.count) || new Set(rows.map(row => row.SECURITY_CODE)).size !== rows.length) throw Error('分页数据不完整');
  return rows;
}
export const numeric = n => typeof n === 'number' && Number.isFinite(n) ? n : null;
export function financial(row) {
  return {
    period:row.REPORTDATE.slice(0,10), disclosed:row.NOTICE_DATE?.slice(0,10),
    revenue:numeric(row.TOTAL_OPERATE_INCOME), profit:numeric(row.PARENT_NETPROFIT),
    revenueGrowth:numeric(row.YSTZ), growth:numeric(row.SJLTZ), gross:numeric(row.XSMLL),
    cashPerShare:numeric(row.MGJYXJJE), roe:numeric(row.WEIGHTAVG_ROE)
  };
}
export const fields = 'SECURITY_CODE,REPORTDATE,NOTICE_DATE,TOTAL_OPERATE_INCOME,PARENT_NETPROFIT,YSTZ,SJLTZ,XSMLL,MGJYXJJE,WEIGHTAVG_ROE';

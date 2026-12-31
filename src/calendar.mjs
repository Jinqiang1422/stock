// Exchange closures; weekends stay closed even on make-up working days.
// https://www.sse.com.cn/disclosure/announcement/general/c/c_20261223_10841920.shtml
// https://www.szse.cn/disclosure/notice/t20261223_624535.html
// https://www.bse.cn/important_news/200030305.html
const closed={
  2026:['01-01','01-02','02-16','02-17','02-18','02-19','02-20','02-23','04-06',
    '05-01','05-04','05-05','06-19','09-25','10-01','10-02','10-05','10-06','10-07'],
  2027:['01-01','02-05','02-08','02-09','02-10','02-11','02-12','04-05',
    '05-03','05-04','05-05','06-09','09-15','10-01','10-04','10-05','10-06','10-07']
};
export const calendarThrough=Object.keys(closed).at(-1)+'-12-31';
const holidays=new Set(Object.entries(closed).flatMap(([year,days])=>days.map(day=>year+'-'+day)));
export function following(date){
  const d=new Date(date);
  do{d.setUTCDate(d.getUTCDate()+1)}while(!tradingDay(d.toISOString().slice(0,10)));
  return d;
}

export function tradingDay(day){
  const d=new Date(day);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===day && ![0,6].includes(d.getUTCDay()) && !holidays.has(day);
}

export const closeReadyAt='15:10';
// Minute labels include both the opening and the final quote of each session.
const windows=[[570,690],[780,900]];
const minute=stamp=>Number(stamp.slice(11,13))*60+Number(stamp.slice(14,16));
export function inSession(now){
  const t=minute(now);
  return tradingDay(now.slice(0,10))&&windows.some(([start,end])=>t>=start&&t<=end);
}
export function completedMinutes(now){
  if(!tradingDay(now.slice(0,10)))return 0;
  const t=minute(now);
  return windows.reduce((sum,[start,end])=>sum+Math.max(0,Math.min(t,end+1)-start),0);
}

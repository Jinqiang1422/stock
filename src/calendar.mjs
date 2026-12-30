const holidays=new Set(['2026-01-01','2026-01-02','2026-02-16','2026-02-17','2026-02-18','2026-02-19','2026-02-20','2026-02-23','2026-04-06','2026-05-01','2026-05-04','2026-05-05','2026-06-19','2026-09-25','2026-10-01','2026-10-02','2026-10-05','2026-10-06','2026-10-07','2027-01-01']);
export function following(date){const d=new Date(date); do{d.setUTCDate(d.getUTCDate()+1)}while([0,6].includes(d.getUTCDay())||holidays.has(d.toISOString().slice(0,10)));return d}

export function tradingDay(day){
  const d=new Date(day);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===day && ![0,6].includes(d.getUTCDay()) && !holidays.has(day);
}

export const closeReadyAt='15:10';
export function inSession(now){
  const t=now.slice(11,16);
  return tradingDay(now.slice(0,10))&&((t>='09:30'&&t<='11:30')||(t>='13:00'&&t<='15:00'));
}

import { backtest } from './src/backtest.mjs';
import { parseArgs } from 'node:util';
import { readJson, research, screen, universe } from './src/research.mjs';
import { pathTo } from './src/market.mjs';

const {values,positionals} = parseArgs({allowPositionals:true,options:{
  growth:{type:'string'},pe:{type:'string'},revenue:{type:'string'},amount:{type:'string'},
  end:{type:'string'}, days:{type:'string',default:'81'}, 'any-cash':{type:'boolean'},limit:{type:'string',default:'20'}
}});
const [action,symbol] = positionals;
const market = action==='backtest' && values.end ? null : await readJson(pathTo('data/market.json'));
const print = data => console.log(JSON.stringify(data,null,2));
try {
  if (action === 'backtest') {
    const result=await backtest(values.end || market.date,Number(values.days));
    const {trades,curve,decisions,...stats}=result;
    print({...stats,closed:trades.length});
  } else if (action === 'research' && symbol) {
    const stock = market.stocks.find(s => [s.name,s.id,s.id.slice(2)].includes(symbol));
    if (!stock) throw Error('请提供准确的股票名称或六位代码');
    print(await research(market, stock.id));
  } else if (action === 'screen') {
    const limit=Number(values.limit);
    if (!Number.isInteger(limit) || limit < 1) throw Error('请指定正整数条数');
    const input = {cash:!values['any-cash']};
    for (const key of ['growth','pe','amount','revenue']) if (values[key] !== undefined) input[key] = Number(values[key]);
    const {matches,...info} = screen(market,await universe(market),input);
    print({...info,count:matches.length,matches:matches.slice(0,limit)});
  } else if (action === 'watch' || action === 'sequoia') {
    const origin='http://127.0.0.1:5188';
    const scan=action==='sequoia',op=scan&&symbol?symbol:'status';
    if(!['status','scan','backfill','sync'].includes(op))throw Error('可用操作为 status、scan、backfill、sync');
    const response=await fetch(origin+'/api/'+(scan?'sequoia':'radar'),{method:'POST',headers:{origin,'Content-Type':'application/json','X-Local':'1'},body:JSON.stringify({op,source:positionals[2]||'tickflow'})});
    const result=await response.json();
    if (!response.ok) throw Error(result.problem||'请先启动新版看板');
    print(result);
  } else {
    console.log('node stock.mjs research 300476\nnode stock.mjs screen --growth 30 --pe 20 --amount 2 --revenue 0 --limit 20\nnode stock.mjs watch\nnode stock.mjs sequoia [status|scan|sync|backfill] [tickflow|baostock|akshare|tushare]\nnode stock.mjs backtest --days 81');
  }
} catch (error) { console.error(error.message);process.exitCode=1; }

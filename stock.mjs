import {clock} from './src/runtime.mjs';
import {report} from './src/model.mjs';
import {buildText} from './src/notify.mjs';
import {following} from './src/calendar.mjs';
import { backtest } from './src/backtest.mjs';
import { parseArgs } from 'node:util';
import {readMarket} from './src/publication.mjs';
import { research } from './src/research.mjs';


const {values,positionals} = parseArgs({allowPositionals:true,options:{
  end:{type:'string'}, days:{type:'string',default:'81'}
}});
const [action,symbol] = positionals;
const market = action==='backtest' && values.end ? null : await readMarket();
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
  } else if (action === 'watch' || action === 'sequoia') {
    const origin='http://127.0.0.1:5188';
    const scan=action==='sequoia',op=scan&&symbol?symbol:'status';
    if(!['status','scan','backfill','sync'].includes(op))throw Error('可用操作为 status、scan、backfill、sync');
    const response=await fetch(origin+'/api/'+(scan?'sequoia':'radar'),{method:'POST',headers:{origin,'Content-Type':'application/json','X-Local':'1'},body:JSON.stringify({op,source:positionals[2]||'tickflow'})});
    const result=await response.json();
    if (!response.ok) throw Error(result.problem||'请先启动新版看板');
    print(result);
  } else if(!action||action==='screen'){
    const data=report(market);
    const target=following(data.date).toISOString().slice(0,10);
    console.log(clock()>=target+'T15:00'?data.date+' 收盘数据已过期，请更新看板。':buildText(data));
  } else throw Error('可用命令为 research、watch、sequoia、backtest');
} catch (error) { console.error(error.message);process.exitCode=1; }

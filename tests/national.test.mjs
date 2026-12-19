import {test} from 'node:test';
import assert from 'node:assert/strict';
import {holdings,namedHolders,purchases} from '../src/national.mjs';

const date='2026-12-18';
const stock={HOLDER_NAME:'中央汇金投资有限责任公司',SECURITY_CODE:'601939',SECURITY_NAME_ABBR:'样本',NOTICE_DATE:'2026-10-31',END_DATE:'2026-09-30'};
test('只统计已披露且可分离的 A 股市值，合并股类保留股数',()=>{
  const row={...stock,HOLD_NUM:123456,HOLDER_MARKET_CAP:870000,FREE_HOLDNUM_RATIO:2,SHARES_TYPE:'A股'};
  const [pure]=holdings([row],row.END_DATE,date);
  assert.equal(pure.value,870000);
  const [mixed]=holdings([{...row,SHARES_TYPE:'A股,H股'}],row.END_DATE,date);
  assert.equal(mixed.value,null);assert.equal(mixed.ratio,null);assert.equal(mixed.shares,123456);
  assert.throws(()=>holdings([row,row],row.END_DATE,date));
  assert.throws(()=>holdings([row],row.END_DATE,'2026-10-30'));
});
test('只将明确单日的二级市场增持作为每日量，按万股换算，排除未来、重复和非交易记录',()=>{
  const row={...stock,DIRECTION:'增持',MARKET:'二级市场',START_DATE:stock.END_DATE,CHANGE_NUM:1.1234};
  const records=purchases([row,row,{...row,START_DATE:null},{...row,START_DATE:'2026-09-20'},
    {...row,HOLDER_NAME:'其他机构'},{...row,MARKET:'其他'},{...row,NOTICE_DATE:'2027-01-02'},
    {...row,DIRECTION:'减持'},{...row,CHANGE_NUM:null}],date);
  assert.equal(records.length,3);
  assert.deepEqual(records.filter(r=>r.start===r.end).map(r=>r.shares),[11234]);
  assert.ok(records.some(r=>r.start===null));
});
test('ETF 仅取具名持有人，兼容跨行机构名并区分没有名单与未列名',()=>{
  const section=rows=>`期末上市基金前十名持有人 序号 持有人名称 ${rows} 期末基金管理人的从业人员`;
  const sample=section('1 中央汇金资产管理有 37,858,474,974.00 42.62\n限责任公司 2 中央汇金投资有限责 35,654,598,859.00 40.14 任公司 3 其他机构 8,000.00 0.01');
  assert.deepEqual(namedHolders(sample),[{holder:'汇金资管',shares:37858474974,percent:42.62},{holder:'中央汇金',shares:35654598859,percent:40.14}]);
  assert.equal(namedHolders('机构投资者 100.00%'),null);
  assert.deepEqual(namedHolders(section('1 某公司 9,500.00 10.00%')),[]);
  assert.equal(namedHolders(section('1中央汇金投资有限责任公司1,000.0040.00%2中央汇金资产管理有限责任公司900.0036.00%')).length,2);
});

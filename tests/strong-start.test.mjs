import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceStrongStart, isGain, isSetup } from '../src/strong-start.mjs';

const setup = { pct: 4, turn: 6 };
const start = { setup, volume: 360, high: 10.5 };
const pullback = { high: 10.25, low: 10.03, volume: 252 };

function date(i) {
  return new Date(Date.UTC(2025, 2, 3 + i + 2 * Math.floor(i / 5))).toISOString().slice(0, 10);
}

function market(prices = Array(20).fill(10)) {
  const bars = prices.map((p, i) => [date(i), p, p, p, p, 100, null, null, prices[i - 1] ?? p]);
  let previous = null;
  return (close, { open = close, high = close, low = close, volume = 100, setup = null } = {}) => {
    bars.push([date(bars.length), open, close, high, low, volume, null, null, bars.at(-1)[2]]);
    const window = bars.slice(-20);
    const result = advanceStrongStart(previous, window, setup);
    previous = Object.freeze(result.row);
    return { ...result, window };
  };
}

function trending() {
  const day = market();
  day(10.4, start);
  return day;
}

test('涨幅和换手均含边界，缺失值不补算', () => {
  for (const pct of [3, 5]) {
    assert.equal(isGain({ pct }), true);
    for (const turn of [3, 10]) assert.equal(isSetup({ pct, turn }), true);
  }
  for (const pct of [2.99, 5.01, null, undefined, NaN]) {
    assert.equal(isGain({ pct }), false);
    assert.equal(isSetup({ pct, turn: 6 }), false);
  }
  for (const turn of [2.99, 10.01, null, undefined, NaN]) {
    assert.equal(isSetup({ pct: 4, turn }), false);
  }
  assert.equal(isSetup(null), false);
});

test('只比此前五日均量，严格超过两倍且有当日合格快照才启动', () => {
  for (const [volume, snapshot] of [[200, setup], [201, null], [201, { pct: 4, turn: 11 }]]) {
    const { started, row } = market()(10.4, { volume, setup: snapshot });
    assert.equal(started, false);
    assert.equal(row, null);
  }
  const day = market();
  for (const volume of [5000, 60, 80, 100, 120, 140]) day(10, { volume });
  const { started, row } = day(10.4, { ...start, volume: 200.01 });
  assert.equal(started, true);
  assert.partialDeepStrictEqual(row, {
    stage: 'S2', startDate: date(26), startHigh: 10.5, startRatio: 2.0001, startVolume: 20001, priorMean: 10000, startPct: 4, startTurn: 6,
    pullbackDate: null, signalDate: null, close: 10.4, ma5: 10.08, ma10: 10.04, ma20: 10.02,
  });
});

test('以整数股比较，前五日各 12.81 手时恰好 25.62 手不启动，多一股才启动', () => {
  for (const volume of [25.62, 25.63]) {
    const day = market();
    for (let i = 0; i < 5; i++) day(10, { volume: 12.81 });
    assert.equal(day(10.4, { volume, setup }).started, volume === 25.63);
  }
});

test('保留量窗口之前的前复权收盘价精度，只对均值消噪', () => {
  const prices = Array(20).fill(10);
  prices[1] = 10.3998765432;
  prices[12] = 10.0043210987;
  const { row } = market(prices)(10.4, start);
  assert.equal(row.ma10, 10.04043211);
  assert.equal(row.ma20, 10.04020988);
  assert.equal(row.stage, 'S2');
});

test('均线相等仍是 S1，确认前跌破 MA10 不进 S7，缺快照也可在后续确认趋势', () => {
  const day = market([10, 10.4, ...Array(18).fill(10)]);
  assert.equal(day(10.4, start).row.stage, 'S1');
  assert.equal(day(9.95).row.stage, 'S1');
  const { row, started } = day(10.5);
  assert.equal(started, false);
  assert.equal(row.stage, 'S2');
  assert.equal(row.startDate, date(20));
  assert.equal(day(10).row.stage, 'S7');
});

test('S3 以昨收判收跌，日内触线、收盘守住 MA10 且量不超启动量七成', () => {
  for (const [close, high, low, volume, stage] of [
    [10.4, 10.45, 10.1, 100, 'S2'],
    [10.2, 10.3, 10.13, 100, 'S2'],
    [10.2, 10.3, 10.12, 252.01, 'S2'],
    [10.2, 10.3, 10.12, 252, 'S3'],
    [10.06, 10.08, 10.05, 100, 'S2'],
    [10.04, 10.2, 10.03, 100, 'S7'],
  ]) {
    const { row } = trending()(close, { open: low, high, low, volume });
    assert.equal(row.stage, stage);
  }
  const day = market();
  day(10.45, { ...start, setup: { pct: 4.5, turn: 6 } });
  assert.equal(day(10.05, { high: 10.08 }).row.stage, 'S3');
});

test('回踩后须另一天收涨并站回 MA5，信号后可转弱、恢复，破 MA10 优先退出', () => {
  const day = trending();
  const rows = [
    day(10.05, pullback), day(10.1), day(10.2), day(10.24), day(10.14), day(10.3), day(10),
  ].map(result => result.row);
  assert.deepEqual(rows.map(row => row.stage), ['S3', 'S3', 'S4', 'S5', 'S6', 'S5', 'S7']);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.pullbackDate, date(21));
    assert.equal(row.pullbackRatio, 0.7);
    assert.equal(row.signalDate, i < 2 ? null : date(23));
    assert.match(row.reason, /日线.*非实盘/);
  }
  assert.equal(day(10).row, null);
});

test('未经回踩不追高，回踩后平收或继续收跌不确认', () => {
  const day = trending();
  assert.equal(day(10.6).row.stage, 'S2');
  assert.equal(day(10.4, { low: 10.2 }).row.stage, 'S3');
  assert.equal(day(10.4).row.stage, 'S3');
  assert.equal(day(10.39).row.stage, 'S3');
});

test('尚未站回 MA5 时，盘中越过或收平启动高点不算收盘突破', () => {
  const day = trending();
  day(11.2);
  day(11.2);
  assert.equal(day(10.45, { high: 10.8 }).row.stage, 'S3');
  assert.equal(day(10.5, { high: 10.7 }).row.stage, 'S3');
  const { row } = day(10.51);
  assert.ok(row.close < row.ma5);
  assert.equal(row.stage, 'S4');
  assert.match(row.reason, /突破/);
});

test('重复启动可刷新待观察记录，但不得覆盖当日 S4 或已有信号；同日重放不推进', () => {
  const refresh = trending()(10.82, { setup: { pct: 4.04, turn: 5 }, volume: 400 });
  assert.equal(refresh.started, true);
  assert.equal(refresh.row.startDate, date(21));
  const day = trending();
  day(10.05, pullback);
  const rebound = { pct: 3.98, turn: 7 };
  const signal = day(10.45, { setup: rebound, volume: 500 });
  const follow = day(10.87, { setup: { pct: 4.02, turn: 5 }, volume: 800 });
  assert.equal(signal.row.stage, 'S4');
  assert.equal(follow.row.stage, 'S5');
  assert.equal(signal.row.breakoutDate, null);
  assert.equal(follow.row.breakoutDate, date(23));
  assert.equal(day(11).row.breakoutDate, date(23));
  for (const { started, row } of [signal, follow]) {
    assert.equal(started, true);
    assert.equal(row.startDate, date(20));
    assert.equal(row.startHigh, 10.5);
    assert.equal(row.signalDate, date(22));
  }
  assert.deepEqual(advanceStrongStart(signal.row, signal.window, rebound), { started: true, row: signal.row });
});

test('S7 只保留退出日，次日可重新启动且不继承原信号', () => {
  const day = trending();
  day(10.05, pullback);
  day(10.2);
  assert.equal(day(10).row.stage, 'S7');
  const { row } = day(10.4, { ...start, volume: 500 });
  assert.equal(row.startDate, date(24));
  assert.equal(row.signalDate, null);
  assert.equal(row.pullbackDate, null);
});

test('S1 第 20 日仍可确认，第 21 日不补确认，过期的 S2 跌破 MA10 不补 S7', () => {
  for (const confirm of [true, false]) {
    const day = market([...Array(10).fill(11), ...Array(10).fill(10)]);
    assert.equal(day(10.4, start).row.stage, 'S1');
    for (let i = 2; i < 20; i++) assert.equal(day(10.4).row.stage, 'S1');
    assert.equal(day(confirm ? 10.6 : 10.4).row.stage, confirm ? 'S2' : 'S1');
    assert.equal(day(confirm ? 10 : 10.7).row, null);
  }
});

test('第 20 日仍可确认 S4，第 21 日不再补发，已确认信号持续到退出', () => {
  for (const confirm of [true, false]) {
    const day = trending();
    for (let i = 1; i <= 17; i++) day((1040 + i * 5) / 100);
    assert.equal(day(11.15, { high: 11.25 }).row.stage, 'S3');
    assert.equal(day(confirm ? 11.25 : 11.14).row.stage, confirm ? 'S4' : 'S3');
    if (!confirm) {
      assert.equal(day(11.3).row, null);
      continue;
    }
    for (let i = 0; i < 25; i++) assert.equal(day(11.4).row.stage, 'S5');
    assert.equal(day(11).row.stage, 'S7');
  }
});

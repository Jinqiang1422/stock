export function isGain(stock) {
  const pct = stock?.pct;
  return Number.isFinite(pct) && pct >= 3 && pct <= 5;
}

export function isSetup(stock) {
  return isGain(stock) && Number.isFinite(stock.turn) && stock.turn >= 3 && stock.turn <= 10;
}

function mean(bars) {
  const avg = bars.reduce((sum, bar) => sum + bar[2], 0) / bars.length;
  return Math.round(avg * 1e8) / 1e8;
}

function shares(bar) {
  return Math.round(bar[5] * 100);
}

export function advanceStrongStart(previous, bars, setup) {
  const today = bars.at(-1);
  const [date, , close, high, low, , , , previousClose] = today;
  const volume = shares(today);
  const priorFive = bars.slice(-6, -1).reduce((sum, bar) => sum + shares(bar), 0);
  const started = isSetup(setup) && priorFive > 0 && volume * 5 > priorFive * 2;
  if (previous?.lastDate === date) return { started, row: previous };

  const startBar = previous && bars.find(bar => bar[0] === previous.startDate);
  const active = previous?.stage !== 'S7' && Boolean(startBar || previous?.signalDate);
  if (!active && !started) return { started, row: null };

  const ma5 = mean(bars.slice(-5));
  const ma10 = mean(bars.slice(-10));
  const ma20 = mean(bars);

  function result(stage, reason, base = previous) {
    return {
      started,
      row: { ...base, stage, lastDate: date, close, ma5, ma10, ma20, reason: `日线观察（非实盘）：${reason}` },
    };
  }

  if (active) {
    if (previous.stage !== 'S1' && close < ma10) {
      return result('S7', '收盘跌破 MA10，退出跟踪');
    }
    if (previous.signalDate) {
      if (close < ma5) return result('S6', '信号后收盘跌破 MA5，仍守住 MA10');
      if (!previous.breakoutDate && close > previous.startHigh && previousClose <= previous.startHigh) {
        return result('S5', '候选确认后收盘突破启动高点，复核第二段条件', { ...previous, breakoutDate: date });
      }
      return result('S5', '信号后收盘守住 MA5，继续跟踪');
    }
    const breakout = close > previous.startHigh;
    if (previous.stage === 'S3' && close > previousClose && (breakout || close > ma5)) {
      const confirmation = breakout ? '突破启动高点' : '站回 MA5';
      return result('S4', `回踩后收涨并${confirmation}，列为候选`, { ...previous, signalDate: date });
    }
  }

  if (started || previous.stage === 'S1') {
    const base = started ? {
      startDate: date, startHigh: high, startRatio: volume * 5 / priorFive,
      startPct: setup.pct, startTurn: setup.turn, startVolume: volume, priorMean: priorFive / 5,
      pullbackDate: null, signalDate: null, breakoutDate: null,
    } : previous;
    return ma5 > ma10 && ma10 > ma20 && close > ma5
      ? result('S2', 'MA5 > MA10 > MA20 且收盘高于 MA5，趋势确认', base)
      : result('S1', '放量启动，等待均线多头排列且收盘高于 MA5', base);
  }

  if (previous.stage === 'S2') {
    const touched = [ma5, ma10].some(line => low <= line && line <= high);
    if (close < previousClose && volume * 10 <= shares(startBar) * 7 && touched) {
      return result('S3', '收跌缩量回踩 MA5 或 MA10，收盘守住 MA10', { ...previous, pullbackDate: date, pullbackRatio: volume / shares(startBar) });
    }
    return result('S2', '趋势已确认，等待缩量回踩 MA5 或 MA10');
  }

  return result('S3', '已回踩，等待收涨并站回 MA5 或突破启动高点');
}

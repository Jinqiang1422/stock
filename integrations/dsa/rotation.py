"""Read-only adapter for DSA's ETF rotation service and market routing."""
from datetime import date
import math

import pandas as pd
from data_provider.base import DataFetcherManager, _is_etf_code
from data_provider.tencent_fetcher import _to_tencent_symbol
from src.core import trading_calendar as calendar
from src.services import etf_rotation_service as etf
from src.services.market_symbol_utils import normalize_suffix_market_symbol
from src.services.stock_code_utils import normalize_code


MARKETS = {'cn': '沪深京', 'hk': '港股', 'us': '美股', 'jp': '日股',
           'kr': '韩股', 'tw': '台股', 'au': '澳股'}


def identify(raw, day):
    symbol = normalize_suffix_market_symbol(raw) or normalize_code(raw)
    if symbol and symbol.endswith('.US'):
        symbol = symbol[:-3]
    market = calendar.get_market_for_stock(symbol)
    if market not in MARKETS:
        raise ValueError('代码格式或市场不明确，请核对交易所前缀或后缀')
    sessions = calendar.get_trading_dates(market, day, day)
    following = calendar.get_next_trading_date(market, day)
    return {
        'code': symbol, 'market': market, 'label': MARKETS[market],
        'id': _to_tencent_symbol(symbol) if market == 'cn' else None,
        'etf': market == 'cn' and _is_etf_code(symbol),
        'calendar': calendar.MARKET_EXCHANGE[market], 'zone': calendar.MARKET_TIMEZONE[market],
        'date': day.isoformat(), 'session': None if sessions is None else not sessions.empty,
        'next': following.isoformat() if following else None,
        'providers': [name.removesuffix('Fetcher') for name, markets in
                      DataFetcherManager._DAILY_MARKET_FETCHER_SUPPORT.items() if market in markets],
    }


class ForwardPrices:
    """Only Node's bounded, explicitly forward-adjusted daily quotes enter DSA."""
    def __init__(self, series):
        self.series = series

    def get_daily_data(self, code, start_date, end_date):
        source = self.series.get(code, {})
        if not _is_etf_code(code) or source.get('source') not in ('东财 fqt=1', '腾讯 qfqday'):
            raise ValueError('缺少可确认的前复权日线')
        frame = pd.DataFrame(source['rows'], columns=['date', 'close'])
        frame = frame[frame.date.between(start_date, end_date)]
        if frame.empty:
            raise ValueError('请求区间无可用日线')
        frame.attrs['price_adjustment'] = 'forward'
        return frame, source['source']


def finite(values):
    return {key: value if math.isfinite(value) else None for key, value in values.items()}


def rotation(payload, day):
    params = etf.RotationParams(**payload['params'])
    pool, safe = payload['pool'], payload['safe'] or None
    codes = pool + ([safe] if safe and safe not in pool else [])
    prices = ForwardPrices(payload['series'])
    try:
        loaded = etf.load_closes(prices, codes, payload['years'], end=day)
    except ValueError:
        raise ValueError('无法核实沪深交易日历，已停止回测') from None
    frame = loaded.closes
    notes = etf.data_quality_warnings(loaded)
    risk = [code for code in pool if code in frame and frame[code].notna().any()]
    if not risk or frame.empty:
        raise ValueError('风险池没有可用的前复权日线。' + '；'.join(notes[:2]))
    try:
        result = etf.run_backtest(frame, risk, safe, params)
    except ValueError:
        raise ValueError('没有足够的有效历史行情，请延长回测区间或缩短动量窗口。' + '；'.join(notes[:2])) from None
    as_of, factors = etf.factor_snapshot(frame, risk, params)
    following = calendar.get_next_trading_date('cn', as_of.date())
    due = etf.is_rebalance_day(as_of, pd.Timestamp(following), params.rebalance) if following else None
    usable = safe if safe in frame and pd.notna(frame.loc[as_of, safe]) else None
    if safe and not usable:
        notes.append(f'防守资产 {safe} 不可用，防守仓位按现金（收益为 0）计算')
    chosen = etf.select_holdings(factors['score'], result.final_holdings, params)
    target = etf.holdings_to_weights(chosen, params.top_n, usable, weighting=params.weighting,
                                     vols=factors['ann_vol'])
    changed = etf.is_rebalance_needed(result.final_weights, target, result.final_holdings, chosen,
                                       weighting=params.weighting, reference_weights=result.final_target_weights or None)
    quality = []
    for code in codes:
        series = frame[code].dropna() if code in frame else None
        quality.append({'code': code, 'source': loaded.sources.get(code),
                        'bars': len(series) if series is not None else None,
                        'start': str(series.index[0].date()) if series is not None and len(series) else None,
                        'end': str(series.index[-1].date()) if series is not None and len(series) else None})
    report = {
        'asOf': str(as_of.date()), 'next': str(following) if following else None,
        'due': due, 'changed': changed, 'target': target, 'current': result.final_weights,
        'quality': quality, 'warnings': notes,
        'ranking': [{'code': code, **finite(row)} for code, row in factors.to_dict('index').items()],
        'backtest': None,
    }
    equity, bench = result.equity, result.benchmark_equity
    start, end = equity.index[0], equity.index[-1]
    if (end - start).days / etf.DAYS_PER_YEAR < etf.MIN_BACKTEST_YEARS:
        notes.append(f'可回测区间仅 {start:%Y-%m-%d} ~ {end:%Y-%m-%d}，不足 1 年，'
                     '已省略回测表现、分年度收益、参数平原检验和调仓记录，只给出最新信号')
        return report
    sweep = etf.parameter_sweep(frame, risk, safe, params, min_years=etf.MIN_BACKTEST_YEARS)
    comparisons = etf.compare_strategies(frame, risk, safe, params, min_years=etf.MIN_BACKTEST_YEARS,
                                          precomputed=result)
    annual, base = etf.annual_returns(equity), etf.annual_returns(bench)
    report['backtest'] = {
        'strategy': finite(etf.compute_extended_metrics(equity, bench, result.trades)),
        'benchmark': finite(etf.compute_extended_metrics(bench)),
        'curve': [[str(dt.date()), v, b] for dt, v, b in zip(equity.index, equity, bench)],
        'annual': [[int(year), v, base[year]] for year, v in annual.items()],
        'trades': [{'signal': str(t.signal_date.date()), 'exec': str(t.exec_date.date()),
                    'before': t.from_weights, 'after': t.to_weights, 'turnover': t.turnover}
                   for t in result.trades],
        'sweep': [{'days': window, **finite(metrics)} for window, metrics in sweep],
        'comparison': [{'label': etf.PRESET_LABELS.get(key, '当前配置'), **finite(metrics)}
                       for key, metrics in comparisons],
    }
    return report


def run(op, payload):
    day = date.fromisoformat(payload['date'])
    if op == 'identify':
        return identify(payload['symbol'], day)
    if op == 'backtest':
        return rotation(payload, day)
    raise ValueError('不支持的轮动操作')

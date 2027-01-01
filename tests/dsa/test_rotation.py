import json
from datetime import date
from pathlib import Path
import sys

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'research/dsa-upstream'), str(ROOT / 'integrations/dsa')]
from rotation import run
from src.core import trading_calendar as cal
from src.services import etf_rotation_service as dsa


@pytest.mark.parametrize('symbol,market,code', [
    ('sh600000', 'cn', '600000'), ('920001.BJ', 'cn', '920001'), ('159915.SZ', 'cn', '159915'),
    ('510300', 'cn', '510300'), ('700.hk', 'hk', '00700'), ('AAPL.US', 'us', 'AAPL'),
    ('BRK.B', 'us', 'BRK.B'), ('7203.t', 'jp', '7203.T'), ('130A.T', 'jp', '130A.T'),
    ('005930.ks', 'kr', '005930.KS'), ('247540.kq', 'kr', '247540.KQ'),
    ('2330.tw', 'tw', '2330.TW'), ('6505.TWO', 'tw', '6505.TWO'), ('BHP.ax', 'au', 'BHP.AX')])
def test_identity(symbol, market, code):
    row = run('identify', {'symbol': symbol, 'date': '2024-12-31'})
    assert (row['market'], row['code']) == (market, code)
    assert row['etf'] == (code in ('159915', '510300'))
    assert row['calendar'] == cal.MARKET_EXCHANGE[market]
    assert row['next'] == str(cal.get_next_trading_date(market, date(2024, 12, 31)))
    assert 'Yfinance' in row['providers']


@pytest.mark.parametrize('symbol', ['2330', '7203.KS', 'SH000001', 'ABC.XX'])
def test_reject_unknown(symbol):
    with pytest.raises(ValueError):
        run('identify', {'symbol': symbol, 'date': '2024-12-31'})


def fixture(n=570):
    days = cal.get_trading_dates('cn', date(2022, 1, 1), date(2024, 12, 31))[-n:]
    t = np.arange(len(days))
    frame = pd.DataFrame({'510300': np.exp(t*.0005+.09*np.sin(t/13)),
                          '159915': np.exp(.08*np.cos(t/27)), '511880': np.exp(t*.0001)}, index=days)
    frame.iloc[-19, 0] = np.nan
    series = {code: {'source': '腾讯 qfqday', 'rows': [[str(d.date()), v] for d, v in prices.dropna().items()]}
              for code, prices in frame.items()}
    data = {'date': '2024-12-31', 'years': 3, 'series': series, 'pool': ['510300', '159915'],
            'safe': '511880', 'params': {'lookback_days': 40, 'top_n': 2, 'cost_bps': 12.5}}
    return frame, data


@pytest.mark.parametrize('mode,weight,period', [('return','equal','weekly'), ('composite','equal','monthly'),
                                               ('trend_r2','inverse_vol','monthly'), ('vol_adjusted','inverse_vol','weekly')])
def test_upstream_equivalence(mode, weight, period):
    frame, data = fixture()
    data['params'].update(scoring_mode=mode, weighting=weight, rebalance=period)
    result = run('backtest', data)
    json.dumps(result, allow_nan=False)
    args = (frame, data['pool'], data['safe'], dsa.RotationParams(**data['params']))
    direct = dsa.run_backtest(*args)
    report = dsa.build_report(*args, names={}, next_session=lambda d: cal.get_next_trading_date('cn', d))
    bt = result['backtest']
    assert result['target'] == report.target_weights
    assert result['current'] == direct.final_weights
    assert result['due'] == (period == 'monthly')
    assert result['ranking'][0]['code'] == dsa.factor_snapshot(frame, data['pool'], args[-1])[1].index[0]
    assert bt['curve'] == [[str(d.date()), x, y] for d, x, y in zip(direct.equity.index, direct.equity, direct.benchmark_equity)]
    assert bt['trades'] and len(bt['trades']) == len(direct.trades)
    for item, original in zip(bt['trades'], direct.trades):
        assert item['signal'] == str(original.signal_date.date())
        assert item['exec'] == str(original.exec_date.date()) == str(cal.get_next_trading_date('cn', original.signal_date.date()))
        assert item['after'] == original.to_weights and item['turnover'] == original.turnover
    assert bt['strategy']['total_return'] == direct.equity.iloc[-1]-1
    assert bt['strategy']['max_drawdown'] == dsa.compute_extended_metrics(direct.equity)['max_drawdown']
    assert 40 in [row['days'] for row in bt['sweep']]
    assert len(bt['comparison']) >= 4
    assert any('缺失' in s for s in result['warnings'])


def test_missing_and_invalid_quotes():
    _, data = fixture(185)
    data['series']['159915']['source'] = 'day'
    data['series']['511880']['rows'][-1][1] *= 2
    data['series']['510300']['rows'].append(['2025-01-02', 123])
    result = run('backtest', data)
    assert not result['backtest'] and result['asOf'] == '2024-12-31'
    assert [r['code'] for r in result['ranking']] == ['510300']
    assert 'CASH' in result['target']
    assert any('2024-12-31' in note and '复权' in note for note in result['warnings'])
    data['series'].pop('510300')
    with pytest.raises(ValueError):
        run('backtest', data)

from base64 import b64encode
from copy import deepcopy
from pathlib import Path
import sys

import pytest

root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root/'integrations/dsa'), str(root/'research/dsa-upstream')]
import accounts


def case():
    return dict(state=dict(version=1, accounts=[], alerts=[]), end='2026-12-28', cap=45,
                quotes={'600000':dict(close=15, sector='银行', pct=2)})


def submit(p, kind, day='2026-12-21', **kw):
    r = accounts.run('preview', dict(deepcopy(p), action=dict(kind=kind, day=day, **kw)))
    if r['next']:
        p.update(account=r['view']['scope'], state=r['next'])
    return r['view']


def funded():
    p = case()
    v = submit(p, 'create', name='甲')
    assert v['totals']['total_cash'] is None
    submit(p, 'initial', amount=10000)
    return p


def fill(p, price=10, side='buy', day='2026-12-21', quantity=100, fee=0):
    return submit(p, 'trade', day=day, symbol='600000', price=price, quantity=quantity, fee=fee, tax=0, side=side)


def test_account_replay_and_funding():
    p = funded()
    fill(p)
    fill(p, 14)
    view = fill(p, 15, 'sell', '2026-12-22', fee=5)
    t = view['totals']
    assert (t['realized_pnl'], t['fifo_realized'], t['pnl']) == (295, 495, 595)
    assert t['available'] == pytest.approx(10595*.45-1500)
    assert view['risk']['industry']['top_sectors'][0]['sector'] == '银行'
    p['end'] = '2026-12-29'
    view = submit(p, 'in', day=p['end'], amount=10000)
    assert view['history'][-1]['nav'] == 1
    p['end'] = '2026-12-30'
    p['quotes']['600000']['close'] = 10
    view = submit(p, 'out', day=p['end'], amount=10000)
    assert view['risk']['drawdown']['max_drawdown_pct'] == round(500/10595*100,4)
    submit(p, 'create', name='乙')
    assert accounts.run('overview', dict(deepcopy(p), account=0))['view']['totals']['total_cash'] is None
    submit(p, 'initial', amount=2000)
    assert accounts.run('overview', dict(deepcopy(p), account=0))['view']['totals']['total_equity'] == 12095


def test_corporate_and_missing_price():
    p = funded()
    fill(p)
    submit(p, 'bonus', '2026-12-22', symbol='600000', value=2)
    v = submit(p, 'dividend', '2026-12-22', symbol='600000', value=.3)
    assert v['totals']['total_cash'] == 9030
    pos = v['selected'][0]['positions'][0]
    assert pos['quantity'] == 200 and pos['avg_cost'] == pos['fifo_cost'] == 5
    with pytest.raises(ValueError,match='不可重复'):
        submit(p, 'dividend', '2026-12-22', symbol='600000', value=.3)
    with pytest.raises(ValueError,match='卖出'):
        fill(p, side='sell', quantity=300)
    p['quotes'] = {}
    v = accounts.run('overview',deepcopy(p))['view']
    assert v['totals']['total_equity'] is v['totals']['unrealized_pnl'] is None
    assert [r['type'] for r in v['risk']['alerts']] == ['price_stale']


@pytest.mark.parametrize('broker,header',[('huatai','成交时间,买卖标志,成交均价,成交编号'),
    ('citic','发生日期,业务名称,成交价格,合同编号'),('cmb','日期,交易方向,成交价,流水号')])
def test_parser(broker,header):
    p = funded()
    raw = header+',证券代码,成交数量,证券名称,成交金额,手续费,印花税\n20261221,买入,10,00001,600000,100,浦发银行,1000,5,0\n'
    data = b64encode(raw.encode('gbk')).decode()
    v = submit(p,'csv',csv=data)
    assert v['changes']['broker'] == broker
    assert v['totals']['total_cash'] == 8995
    assert submit(p,'csv',csv=data)['changes']['duplicates'] == 1
    with pytest.raises(ValueError):
        submit(p,'csv',csv=b64encode((raw+'无效行').encode()).decode())



def test_no_guessed_dates_or_fees():
    p = funded()
    data = '成交时间,买卖标志,成交均价,成交编号,证券代码,成交数量\n10:05,买入,10,001,600000,100'
    with pytest.raises(ValueError,match='完整年月日'):
        submit(p, 'csv', csv=b64encode(data.encode()).decode())
    raw = data.replace('10:05', '2026-12-21 10:05')
    v = submit(p, 'csv', csv=b64encode(raw.encode()).decode())
    assert v['changes']['missingFees'] == ['手续费','税费']

from pathlib import Path
import sys
import pytest

root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root/'integrations/dsa'), str(root/'research/dsa-upstream')]
import alarms


def test_expansion_over_multiple_dsa_batches_and_accounts():
    watch = [str(600000+i) for i in range(220)]
    buy = dict(kind='trade', day='2026-12-25', symbol='000001', price=10, quantity=100, fee=5, tax=0, side='buy')
    first = [dict(kind='initial', amount=10000, day='2026-12-24'),buy]
    second = first + [dict(buy,day='2026-12-28',side='sell')]
    data = dict(date='2026-12-31', watch=watch + watch, holdings=['600000','600000'], accounts=[
        dict(id=1,name='甲',events=first),dict(id=2,name='乙',events=second)])
    result = alarms.run('expand', data)['scopes']
    assert result == {'watch':watch, 'holdings':['600000'], 'account:1':['000001'], 'account:2':[]}


@pytest.mark.parametrize('direction,threshold,hit',[
    ('above',10,True),('below',10,True),('above',10.01,False),('below',9.99,False),
    ('up',3,False),('down',3,True),('down',3.01,False)])
def test_dsa_price_and_change_boundaries(direction, threshold, hit):
    quote = dict(price=10, pct=-3, stamp='2026-12-31T09:38:00')
    job = dict(id=1, direction=direction, threshold=threshold, quotes={'000001':quote})
    row = alarms.run('evaluate', {'jobs':[job]})['results']['1']['000001']
    assert row == {'hit':hit, 'failed':False, 'value':10 if direction in ('above','below') else -3}

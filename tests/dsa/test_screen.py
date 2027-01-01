import json
import sys
from pathlib import Path
from unittest.mock import patch

import pandas as pd
import pytest

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / 'integrations/dsa'))
if (root / 'research/dsa-upstream/src').exists():
    sys.path.append(str(root / 'research/dsa-upstream'))
import screen
from src.services.screening import pipeline


@pytest.fixture
def payload():
    row = dict(code='600000', name='样本', price=10, change_pct=2, amount=500000000,
               total_mv=60000000000, turnover_rate=3, volume_ratio=3, pe_ratio=12, pb_ratio=1, industry='银行')
    bars = [[str(d.date()), 9.9, 10., 10.2, 9.8, 1200] for d in pd.bdate_range(end='2026-12-31', periods=120)]
    return dict(strategy='balanced_alpha', date='2026-12-31', rows=[row,dict(row,code='600001',name='ST样本')],
                profiles={}, bars={'600000':bars})


def test_templates_and_batch_against_pinned_pipeline(payload):
    items = screen.run('catalog', {})['items']
    assert len(items) == 12 and sum('cn' in s['market_scope'] for s in items) == 10
    for item in items:
        key = item['name']
        if 'cn' not in item['market_scope']:
            with pytest.raises(ValueError):
                screen.run('plan', dict(payload,strategy=key))
            continue
        request = dict(payload, strategy=key)
        out = screen.run('plan', request)
        if 'need' in out:
            assert out['need'] == ['600000']
            out = screen.run('screen', request)
        json.dumps(out, allow_nan=False)
        with patch.object(pipeline, 'fetch_snapshot_with_fallback', return_value=pd.DataFrame(payload['rows'])):
            baseline = pipeline.screen(key, config=screen.CONFIG, use_llm=False,
                daily_history_fetcher=lambda code, **kw: screen._history(payload,code))
        assert out['after_filter_count'] == baseline.after_filter_count
        assert out['picks'] == [screen.asdict(p) for p in baseline.picks]
        assert out['stages'][0]['steps'][0]['removed'] == 1
        if item['requires_daily_features']:
            assert out['daily_enrich_count'] == 1


def test_single_conditions_missing_and_version_isolation(payload):
    payload['rows'] = payload['rows'][:1]
    payload['profiles'] = {'balanced_alpha':{'hard_filters':{'price_min':11}}}
    rows = screen.run('check',payload)['results']
    json.dumps(rows, allow_nan=False)
    assert len(rows) == 10
    assert any(c['status']=='fail' and c['filter']=='price_min' for c in rows[0]['checks'])
    assert not screen.run('plan',dict(payload,changes=payload['profiles']['balanced_alpha']))['picks']
    assert screen.run('plan',payload)['picks']
    payload['rows'][0]['total_mv'] = None
    assert not screen.run('plan',payload)['picks']
    assert any(c['status']=='missing' for c in screen.run('check',payload)['results'][0]['checks'])
    with pytest.raises(ValueError):
        screen.run('validate',dict(payload,changes={'hard_filters':{'other':1}}))

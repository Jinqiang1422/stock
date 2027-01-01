"""DSA screening on a date-checked Zhishi close, with no upstream IO."""
from dataclasses import asdict, replace
from math import isfinite
from threading import RLock
from unittest.mock import patch

from src.services.screening.config import Config
from src.services.screening.filter import (apply_hard_filters, check_hard_filters,
    hard_filter_waterfall, requires_daily_features, without_daily_filters)
from src.services.screening.scorer import compute_screen_scores, normalized_factor_weights
from src.services.screening.strategy import list_strategies, load_all_strategies

CONFIG = Config(runtime_env={})
LOCK = RLock()


def _editable(strategy):
    cfg = strategy.screening
    return {section: {key: value for key, value in values.items() if type(value) in (float, int)}
            for section, values in [('hard_filters', asdict(cfg.hard_filters)),
                                    ('factor_weights', cfg.factor_weights), ('risk_profile', cfg.risk_profile)]}


def _custom(strategy, changes):
    if not isinstance(changes, dict) or 'cn' not in strategy.screening.market_scope:
        raise ValueError('请选择有效的 A 股策略和参数')
    editable = _editable(strategy)
    for section, values in changes.items():
        if section not in editable or not isinstance(values, dict):
            raise ValueError('仅允许调整模板中的数值条件、权重和风险参数')
        for key, value in values.items():
            if (key not in editable[section] or type(value) not in (float, int)
                    or not -1e15 <= value <= 1e15 or not isfinite(value)):
                raise ValueError('模板参数不在允许范围内')
            if (section == 'factor_weights' or key.endswith('_points')) and value < 0:
                raise ValueError('权重与风险扣分不能为负')
            editable[section][key] = value
    if editable['factor_weights'] and not sum(editable['factor_weights'].values()) > 0:
        raise ValueError('请至少保留一个正权重因子')
    hard = editable['hard_filters']
    for key, value in hard.items():
        if key.endswith('_min') and value > hard.get(key[:-4] + '_max', value):
            raise ValueError('筛选条件下限不能超过上限')
    cfg = strategy.screening
    return replace(strategy, screening=replace(cfg, hard_filters=replace(cfg.hard_filters, **hard),
        factor_weights=editable['factor_weights'], risk_profile={**cfg.risk_profile, **editable['risk_profile']}))


def _history(payload, code, **kwargs):
    import pandas as pd
    bars = payload.get('bars', {}).get(code)
    if not bars or bars[-1][0] != payload['date']:
        raise ValueError('缺少同日收盘日线')
    frame = pd.DataFrame(bars[-CONFIG.daily_lookback_days:], columns=['date','open','close','high','low','volume'])
    frame.attrs['daily_source'] = 'zhishi_qfq'
    return frame


def _inspect(payload, strategies):
    import pandas as pd
    from src.services.screening import daily, pipeline, risk
    row = payload['rows'][0]
    features = {}
    if row['code'] in payload.get('bars', {}):
        features = daily.compute_daily_features(_history(payload, row['code']))
    results = []
    for base in strategies.values():
        if 'cn' not in base.screening.market_scope:
            continue
        cfg = _custom(base, payload['profiles'].get(base.name, {})).screening
        current = {**row, **features} if requires_daily_features(cfg.hard_filters) else row
        checks = check_hard_filters(current, cfg.hard_filters)
        pick = pipeline._df_to_picks(pd.DataFrame([current]))[0]
        risk.apply_risk_overlay([pick], max_penalty=CONFIG.risk_max_penalty, profile=cfg.risk_profile)
        results.append(dict(strategy=base.name, checks=checks, risk_score=pick.risk_score,
                            risk_flags=pick.risk_flags, risk_profile=cfg.risk_profile))
    return {'results': results}


def _batch(payload, strategy, plan):
    import pandas as pd
    from src.services.screening import pipeline, factor_mapping
    frame = pd.DataFrame(payload['rows'])
    frame.attrs.update(snapshot_source='zhishi_close', snapshot_meta={'as_of':payload['date']})
    cfg = strategy.screening
    hard = cfg.hard_filters
    snapshot_filters = without_daily_filters(hard)
    if plan and requires_daily_features(hard):
        filtered = apply_hard_filters(frame, snapshot_filters)
        if not filtered.empty:
            ordered = pipeline._sort_screened_candidates(compute_screen_scores(filtered, cfg), cfg)
            return {'need': ordered.head(CONFIG.daily_enrich_max_candidates)['code'].tolist()}
    stages = []
    def observe(df, filters):
        stages.append({'phase': 'daily' if requires_daily_features(filters) else 'snapshot',
                       'count': len(df), 'steps': hard_filter_waterfall(df, filters)})
        return apply_hard_filters(df, filters)

    # The pinned screen() has a daily provider hook but no snapshot or template hooks.
    # Bind only for this call, including when the host reuses a Python process.
    with LOCK, patch.object(pipeline, 'load_all_strategies', lambda *_: {strategy.name:strategy}), \
            patch.object(pipeline, 'fetch_snapshot_with_fallback', lambda *a, **kw: frame), \
            patch.object(pipeline, 'apply_hard_filters', observe):
        result = pipeline.screen(strategy.name, config=CONFIG, use_llm=False,
                                 daily_history_fetcher=lambda code, **kw: _history(payload, code))
    header = factor_mapping.screen_result_to_pool_run(result).model_dump(mode='json')
    return {**header, 'display_name':strategy.display_name, 'config':asdict(cfg), 'stages':stages,
            'daily_enrich_count':result.daily_enrich_count, 'picks':[asdict(p) for p in result.picks],
            'missing':{key:int(frame[key].isna().sum()) for key in ('total_mv','volume_ratio','turnover_rate','pe_ratio','pb_ratio')}}


def run(op, payload):
    strategies = load_all_strategies(CONFIG.strategies_dir)
    if op == 'catalog':
        return {'items': [{**asdict(info), 'editable':_editable(strategies[info.name]),
            'yaml':(CONFIG.strategies_dir / (info.name + '.yaml')).read_text(encoding='utf8')}
            for info in list_strategies(CONFIG.strategies_dir)]}
    if op == 'check':
        return _inspect(payload, strategies)
    key = payload.get('strategy')
    if not isinstance(key, str) or key not in strategies:
        raise ValueError('策略不存在')
    strategy = _custom(strategies[key], payload.get('changes', {}))
    if op == 'validate':
        return {'weights':normalized_factor_weights(strategy.screening)}
    if op in ('plan','screen'):
        return _batch(payload, strategy, op == 'plan')
    raise ValueError('不支持的选股操作')

from datetime import date
import pandas as pd
from data_provider.chip_estimate import estimate_chips, supports_estimate
from data_provider.realtime_types import fetch_chip_with_reason
from data_provider.fundamental_adapter import AkshareFundamentalAdapter
from src.core.trading_calendar import get_trading_dates


class LocalProvider(AkshareFundamentalAdapter):
    def __init__(self, payload):
        self.inputs = payload

    def _call_df_candidates(self, candidates):
        key = candidates[0][0]
        rows = self.inputs.get(key)
        return (pd.DataFrame(rows) if rows else None), 'eastmoney', []


def run(op, payload):
    code = payload['code']
    if op == 'cost':
        if not supports_estimate(code):
            raise ValueError('此代码不在上游估算范围内。')
        bars = payload['bars']
        target = date.fromisoformat(payload['date'])
        index = get_trading_dates('cn',date.fromisoformat(bars[0]['date']), target)
        sessions = list(index.date) if index is not None else None
        cost, why = fetch_chip_with_reason(lambda c: estimate_chips(c, target, bars, sessions), code)
        if not cost:
            return {'missing':why}
        return {'estimate':dict(cost.to_dict(),cost_70_low=cost.cost_70_low,cost_70_high=cost.cost_70_high)}
    provider = LocalProvider(payload)
    if op == 'funds':
        return provider.get_capital_flow(code, top_n=10)
    if op == 'dragon':
        return provider.get_dragon_tiger_flag(code)
    raise ValueError('未知查询。')

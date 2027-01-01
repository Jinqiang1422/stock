"""One-shot public quote fallback, kept separate from the offline account worker."""
import contextlib, json, runpy, sys
from unittest.mock import patch
from datetime import date
from pathlib import Path

root = Path(__file__).resolve().parents[2]
setup = runpy.run_path(str(root/'scripts/setup-dsa.py'))
setup['verify']()
sys.path.insert(0,str(setup['UP']))
with contextlib.redirect_stdout(sys.stderr):
    from data_provider.baostock_fetcher import BaostockFetcher
    from data_provider.chip_estimate import supports_estimate
    from data_provider.realtime_types import fetch_chip_with_reason
    from src.services.history_loader import set_frozen_target_date, reset_frozen_target_date
    from data_provider import chip_history
    chip_history.CACHE = root / 'data/dsa/chip-history'
    code,day = sys.argv[1:]
    if not supports_estimate(code):
        raise SystemExit(2)
    token = set_frozen_target_date(date.fromisoformat(day))
    try:
        prices = []
        original = chip_history.estimate_chips
        def checked(symbol, target, sample, sessions):
            if symbol == code and sample[-1]['date'] == day:
                prices.append(float(sample[-1]['close']))
            return original(symbol, target, sample, sessions)
        with patch.object(chip_history, 'estimate_chips', checked):
            c,why = fetch_chip_with_reason(BaostockFetcher().get_chip_distribution,code)
        result = {'missing': why}
        if c and c.code == code and c.date == day:
            result = {'close': prices[-1], 'estimate': dict(c.to_dict(), cost_70_low=c.cost_70_low,cost_70_high=c.cost_70_high)}
    finally:
        reset_frozen_target_date(token)
print(json.dumps(result,allow_nan=False))

"""Local subprocess bridge. Only tagged JSON events reach the dashboard."""
import argparse
import gc
import json
import logging
import os
import re
import sqlite3
import tempfile
from contextlib import closing, contextmanager
from pathlib import Path

import pandas as pd

from dotenv import load_dotenv
from sequoia_x.core.config import DATA_PROVIDERS, Settings
from sequoia_x.data.engine import DataEngine, shanghai_today
from sequoia_x.data.providers.base import ProviderError
from sequoia_x.data.selection import select_daily_engine
from sequoia_x.notify.feishu import FeishuNotifier
from sequoia_x.strategy.high_tight_flag import HighTightFlagStrategy
from sequoia_x.strategy.limit_up_shakeout import LimitUpShakeoutStrategy
from sequoia_x.strategy.ma_volume import MaVolumeStrategy
from sequoia_x.strategy.private_placement import PrivatePlacementStrategy
from sequoia_x.strategy.rps_breakout import RpsBreakoutStrategy
from sequoia_x.strategy.turtle_trade import TurtleTradeStrategy
from sequoia_x.strategy.uptrend_limit_down import UptrendLimitDownStrategy

MARKET = (MaVolumeStrategy, TurtleTradeStrategy, HighTightFlagStrategy,
          LimitUpShakeoutStrategy, UptrendLimitDownStrategy, RpsBreakoutStrategy)


def emit(**event):
    print("\n@sequoia " + json.dumps(event, ensure_ascii=False), flush=True)


class Issues(logging.Handler):
    def __init__(self):
        super().__init__(logging.WARNING)
        self.count = 0

    def emit(self, record):
        self.count += 1


@contextmanager
def observe(cls):
    # Some upstream strategies log failures and return an empty list.
    logger = logging.getLogger(cls.__module__)
    issues = Issues()
    logger.addHandler(issues)
    try:
        yield issues
    finally:
        logger.removeHandler(issues)


class ScanWindow:
    """Share one read across strategies without sharing mutable indicator columns."""
    def __init__(self, engine, symbols, folder):
        self.trade_date = engine.trade_date
        self.source = engine.source
        self.get_circulating_market_caps = engine.get_circulating_market_caps
        self.get_instrument = engine.get_instrument
        self.frames = {}
        self.db_path = str(Path(folder) / "strength.db")
        # RPS reads SQLite directly. Only symbols trading on the validated day
        # can enter its latest-date ranking. Keep 121 actual bars per symbol,
        # including suspended shares whose lookback spans more calendar days.
        with closing(sqlite3.connect(engine.db_path)) as db, closing(sqlite3.connect(self.db_path)) as rps:
            rps.execute("CREATE TABLE stock_daily(symbol TEXT, date TEXT, close REAL, high REAL)")
            for symbol in symbols:
                cursor = db.execute(
                    "SELECT date,close,high,open,low,volume,turnover FROM stock_daily "
                    "WHERE symbol=? AND date<=? ORDER BY date DESC LIMIT ?",
                    (symbol, self.trade_date.isoformat(), RpsBreakoutStrategy.rps_period + 1))
                rows = cursor.fetchall()[::-1]
                self.frames[symbol] = pd.DataFrame(rows, columns=[c[0] for c in cursor.description])
                rps.executemany("INSERT INTO stock_daily VALUES (?,?,?,?)",
                                ((symbol, *row[:3]) for row in rows))
            rps.commit()

    def get_local_symbols(self):
        return list(self.frames)

    def get_ohlcv(self, symbol):
        return self.frames[symbol].copy()


def run_strategy(cls, engine, settings, notify):
    key = cls.webhook_key
    emit(step=key)
    try:
        with observe(cls) as issues:
            codes = cls(engine=engine, settings=settings).run()
        codes = list(dict.fromkeys(str(s) for s in codes if re.fullmatch(r"[0-9]{6}", str(s))))
        group = dict(key=key, codes=codes, issues=issues.count)
    except Exception:
        return dict(key=key, codes=[], issues=1)
    if notify and codes and not issues.count:
        try:
            url = settings.get_webhook_url(key)
            if not re.fullmatch(r"https://open\.feishu\.cn/open-apis/bot/v2/hook/[a-zA-Z0-9_-]{16,128}", url):
                raise ValueError()
            with observe(FeishuNotifier) as delivery:
                notifier = FeishuNotifier(settings, engine=engine, show_market_source=cls in MARKET)
                # Large RPS screens can exceed the per-card payload limit.
                for start in range(0, len(codes), 100):
                    notifier.send(codes[start:start + 100], cls.__name__, key)
            group["pushFailed"] = bool(delivery.count)
        except Exception:
            group["pushFailed"] = True
    return group


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("op", choices=["scan", "sync", "backfill"])
    parser.add_argument("source", choices=DATA_PROVIDERS)
    parser.add_argument("--fallbacks", nargs="*", choices=DATA_PROVIDERS, default=[])
    parser.add_argument("--cards", action="store_true")
    args = parser.parse_args()
    load_dotenv(".env")
    if "tushare" in (args.source, *args.fallbacks) and not os.getenv("TUSHARE_TOKEN", "").strip():
        emit(problem="请先在 data/sequoia/.env 配置 TUSHARE_TOKEN")
        return 1
    settings = Settings(data_provider=args.source, data_provider_fallbacks=args.fallbacks,
                        feishu_webhook_url=os.getenv("FEISHU_WEBHOOK_URL", ""))
    emit(step=args.op)
    if args.op == "backfill":
        count = DataEngine(settings, args.source).backfill()
        emit(done=True, count=count)
        return 0
    if args.op == "sync":
        engine = select_daily_engine(settings, only=args.source)
        emit(done=True, day=engine.trade_date.isoformat() if engine else None)
        return 0

    engine = None
    problem = ""
    try:
        engine = select_daily_engine(settings)
    except ProviderError as exc:
        problem = "行情覆盖或历史校验未通过，请确认数据源可用并回填历史"
        if "回填" in str(exc):
            problem = "历史行情不足，请先回填所选数据源"
    groups = []
    symbols = []
    if engine:
        symbols = engine.get_local_symbols()
        emit(step="prepare")
        with tempfile.TemporaryDirectory(dir=".") as folder:
            window = ScanWindow(engine, symbols, folder)
            try:
                for cls in MARKET:
                    groups.append(run_strategy(cls, window, settings, args.cards))
            finally:
                # The upstream RPS connection's transaction context does not close
                # the handle. Release its reference cycle before Windows unlinks it.
                gc.collect()
    groups.append(run_strategy(PrivatePlacementStrategy, engine, settings, args.cards))
    names = {}
    if engine:
        for code in {c for group in groups for c in group["codes"]}:
            item = engine.get_instrument(code)
            if item:
                names[code] = item.name
    emit(done=True, problem=problem, report=dict(
        day=engine.trade_date.isoformat() if engine else None,
        noticeDay=shanghai_today().isoformat(),
        source=engine.source if engine else None, covered=len(symbols), groups=groups, names=names))
    return int(bool(problem))


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        emit(problem=f"任务未完成（{type(exc).__name__}），请检查数据源、配置或历史库")
        raise SystemExit(1)

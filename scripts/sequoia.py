"""Local subprocess bridge. Only tagged JSON events reach the dashboard."""
import argparse
import gc
import gzip
import json
import logging
import math
import os
import re
import sqlite3
import tempfile
from contextlib import closing, contextmanager
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pandas as pd

from dotenv import load_dotenv
from stage_market import active_close, ChangedClose
from sequoia_x.core.config import DATA_PROVIDERS, Settings
from sequoia_x.data.engine import A_SHARE_CLOSE, DataEngine, shanghai_now, shanghai_today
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


def shared_close(settings, root, revision=None, close_only=False):
    """Use the same completed session as the dashboard. TickFlow supplies history only."""
    if settings.data_provider != "tickflow":
        return None
    data = active_close(root, revision)
    day = data["date"]
    now = shanghai_now()
    today = now.date().isoformat()
    if (not data.get("unified") or day > today or (day == today and now.time() < A_SHARE_CLOSE)
            or (day < today and not (revision and close_only))
            or data["plan"]["date"] != day or len(data["stocks"]) < 4000):
        return None

    def replay(key):
        with gzip.open(root / "replay" / (key + ".gz"), "rt", encoding="utf-8") as f:
            return json.load(f)

    calendar = replay("benchmark-" + day)
    previous = calendar[-2]["date"]
    if calendar[-1]["date"] != day or previous >= day:
        return None
    prior = {v["SECURITY_CODE"]: v["CLOSE_PRICE"] for v in replay("values-" + previous)
             if v["TRADE_DATE"].startswith(previous)}
    path = Path(settings.database_path()).resolve()
    if not path.is_file():
        return None
    # A local bridge never advances the provider's checkpoint. Catch up any
    # missing previous session through the normal provider before bridging.
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        count = db.execute("SELECT COUNT(*) FROM stock_daily WHERE date=?", (previous,)).fetchone()[0]
    if count < len(data["stocks"]) * .98:
        emit(step="validate")
        if not select_daily_engine(settings, target=date.fromisoformat(previous), only="tickflow"):
            return None

    active = {s["id"][2:]: s for s in data["stocks"] if s.get("traded")}
    if len(active) < len(data["stocks"]) * .98:
        return None
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        anchors = dict(db.execute("SELECT symbol,close FROM stock_daily WHERE date=?", (previous,)))
        seasoned = set(r[0] for r in db.execute(
            "SELECT symbol FROM stock_daily WHERE date<=? GROUP BY symbol HAVING COUNT(*)>=120", (previous,)))
        listings = dict(db.execute("SELECT symbol,listed_on FROM stock_instrument"))
    bars = {}
    for code, s in active.items():
        bar = shared_bar(s, prior.get(code), anchors.get(code), day)
        if bar:
            bars[code] = bar
    for exchange in ("sh", "sz", "bj"):
        codes = {code for code, s in active.items() if s["id"].startswith(exchange)}
        old = {code for code in codes if not listings.get(code) or listings[code] <= calendar[-121]["date"]}
        if (not codes or len(codes.intersection(bars)) < len(codes) * max(.98, settings.data_min_daily_coverage)
                or len(old.intersection(seasoned)) < len(old) * settings.data_min_daily_coverage):
            return None
    return SimpleNamespace(
        source="tickflow", trade_date=date.fromisoformat(day), db_path=str(path), previous=previous,
        shared=bars, excluded=sorted(active.keys() - bars.keys()), updated=data["updated"],
        revision=data.get("revision"),
        get_local_symbols=lambda: list(bars),
        get_instrument=lambda code: SimpleNamespace(name=active[code]["name"]) if code in active else None,
        get_circulating_market_caps=lambda codes: {
            code: active[code]["shares"] * active[code]["close"] for code in codes if active[code].get("shares")})


def shared_bar(stock, prior, adjusted, day):
    # Do not infer a corporate-action factor or carry a suspended price forward.
    if not stock.get("traded") or prior != stock.get("previous"):
        return None
    values = [prior, adjusted, stock["close"], stock["high"], stock["open"], stock["low"],
              stock["volume"], stock["amountYuan"]]
    if not all(isinstance(x, (int, float)) and math.isfinite(x) and x > 0 for x in values):
        return None
    if (stock["low"] > min(stock["open"], stock["close"]) or
            stock["high"] < max(stock["open"], stock["close"]) or
            abs(100 * (stock["close"] / prior - 1) - stock["pct"]) > .0001):
        return None
    return (day, *(adjusted if x == prior else x * adjusted / prior for x in values[2:6]),
            stock["volume"], stock["amountYuan"])


class ScanWindow:
    """Share one read across strategies without sharing mutable indicator columns."""
    def __init__(self, engine, symbols, folder):
        self.trade_date = engine.trade_date
        self.source = engine.source
        self.get_circulating_market_caps = engine.get_circulating_market_caps
        self.get_instrument = engine.get_instrument
        self.frames = {}
        shared = getattr(engine, "shared", None)
        end = engine.previous if shared else self.trade_date.isoformat()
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
                    (symbol, end, RpsBreakoutStrategy.rps_period + (0 if shared else 1)))
                rows = cursor.fetchall()[::-1]
                if shared:
                    if not rows or rows[-1][0] != end:
                        raise ValueError("历史行情衔接失败")
                    rows.append(shared[symbol])
                self.frames[symbol] = pd.DataFrame(rows, columns=[c[0] for c in cursor.description])
                rps.executemany("INSERT INTO stock_daily VALUES (?,?,?,?)",
                                ((symbol, *row[:3]) for row in rows))
            rps.commit()

    def get_local_symbols(self):
        return list(self.frames)

    def get_ohlcv(self, symbol):
        return self.frames[symbol].copy()


def run_strategy(cls, engine, settings, notify, check=None):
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
                    if check:
                        check()
                    notifier.send(codes[start:start + 100], cls.__name__, key)
            group["pushFailed"] = bool(delivery.count)
        except Exception:
            group["pushFailed"] = True
    return group


def select_market(settings, last_day=None):
    try:
        return select_daily_engine(settings), ""
    except ProviderError as exc:
        detail = str(exc)
    if "回填" in detail:
        return None, "历史行情不足，请先回填所选数据源"
    reason = "行情同步或覆盖校验未通过"
    if "时间预算" in detail:
        reason = "行情源响应超时"
    elif "访问被拒绝" in detail:
        reason = "行情源拒绝访问，请检查授权"
    elif "有效成交行情" in detail:
        reason = "尚未取得目标日的有效日线"

    # A delayed close can still have filled intervening sessions. Only a manual
    # scan can advance to one of those days, subject to the full upstream checks.
    now = shanghai_now()
    if (last_day is None or settings.provider_order() != ["tickflow"]
            or now.time() < A_SHARE_CLOSE or now.weekday() >= 5):
        return None, reason
    path = Path(settings.database_path()).resolve()
    if not path.is_file():
        return None, reason
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            latest = db.execute("SELECT MAX(date) FROM stock_daily").fetchone()[0]
        if not latest or latest >= now.date().isoformat():
            return None, reason
        note = f"{now.date()} {reason}，本地日线截至 {latest}"
        if latest <= last_day.isoformat():
            return None, note
        emit(step="validate")
        engine = select_daily_engine(settings, target=date.fromisoformat(latest))
        if engine:
            return engine, note + "，已按该日重新扫描"
    except (ProviderError, sqlite3.Error, ValueError):
        pass
    return None, reason + "，未取得更新且通过校验的日线"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("op", choices=["scan", "sync", "backfill"])
    parser.add_argument("source", choices=DATA_PROVIDERS)
    parser.add_argument("--fallbacks", nargs="*", choices=DATA_PROVIDERS, default=[])
    parser.add_argument("--cards", action="store_true")
    parser.add_argument("--last-day", type=date.fromisoformat)
    parser.add_argument("--revision")
    parser.add_argument("--close-only", action="store_true")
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

    root = Path(__file__).resolve().parents[1] / "data"
    check = (lambda: active_close(root, args.revision)) if args.revision else None
    try:
        engine = shared_close(settings, root, args.revision, args.close_only)
    except ChangedClose:
        emit(problem="收盘版本已变化，请重新扫描")
        return 1
    except (ProviderError, OSError, sqlite3.Error, ValueError, KeyError, IndexError, TypeError):
        engine = None
    problem = ""
    if not engine and args.close_only:
        emit(problem="同版收盘快照或历史行情未通过核验，请在形态明细中检查行情源与历史覆盖")
        return 1
    if not engine:
        engine, problem = select_market(settings, None if args.cards else args.last_day)
    groups = []
    symbols = []
    if engine:
        symbols = engine.get_local_symbols()
        emit(step="prepare")
        with tempfile.TemporaryDirectory(dir=".") as folder:
            window = ScanWindow(engine, symbols, folder)
            try:
                for cls in MARKET:
                    groups.append(run_strategy(cls, window, settings, args.cards, check))
            finally:
                # The upstream RPS connection's transaction context does not close
                # the handle. Release its reference cycle before Windows unlinks it.
                gc.collect()
    if not args.close_only:
        groups.append(run_strategy(PrivatePlacementStrategy, engine, settings, args.cards, check))
    names = {}
    if engine:
        for code in {c for group in groups for c in group["codes"]}:
            item = engine.get_instrument(code)
            if item:
                names[code] = item.name
    emit(done=True, problem=problem, report=dict(
        day=engine.trade_date.isoformat() if engine else None,
        noticeDay=shanghai_today().isoformat(),
        revision=getattr(engine, "revision", None),
        shared=getattr(engine, "updated", None), excluded=getattr(engine, "excluded", []),
        source=engine.source if engine else None, covered=len(symbols), groups=groups, names=names))
    return int(bool(problem))


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        emit(problem=f"任务未完成（{type(exc).__name__}），请检查数据源、配置或历史库")
        raise SystemExit(1)

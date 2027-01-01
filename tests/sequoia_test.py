"""Run with the private Sequoia interpreter. All providers and deliveries are offline."""
import gc
import json
from hashlib import sha256
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from datetime import date, datetime, timedelta
from multiprocessing import TimeoutError as PoolTimeout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from sequoia import (DataEngine, FeishuNotifier, MARKET, ScanWindow, Settings, run_strategy, select_market, shared_bar)
from stage_market import align, source
from sequoia_x.data.providers.baostock import BaoStockProvider
from sequoia_x.data.providers.base import BarRequest, Instrument, ProviderError, provider_deadline


class SequoiaTests(unittest.TestCase):
    def test_active_close_rejects_switched_wrong_or_missing_revisions(self):
        from stage_market import active_close
        root = Path(self.folder)
        (root / "market.json").write_text('{"updated":"old"}')
        self.assertEqual(active_close(root)["updated"], "old")
        revision = "a" * 64
        fields = {"revision": revision, "date": "2026-12-23", "decisionId": "id"}
        raw = json.dumps({**fields, "updated": "new"}).encode()
        market = root / "versions" / sha256(raw).hexdigest() / "market.json"
        market.parent.mkdir(parents=True)
        market.write_bytes(raw)
        pointer = root / "active.json"
        pointer.write_text(json.dumps({**fields, "marketFile": market.relative_to(root).as_posix()}))
        self.assertEqual(active_close(root, revision)["updated"], "new")
        with self.assertRaises(ValueError):
            active_close(root, "old")
        market.write_bytes(raw.replace(b'new', b'old'))
        with self.assertRaises(ValueError):
            active_close(root)
        market.write_bytes(raw)
        pointer.rename(root / "previous.json")
        pointer.write_text(json.dumps({"revision": revision, "marketFile": "../market.json"}))
        self.assertEqual(active_close(root, revision)["updated"], "new")
        (root / "previous.json").unlink()
        with self.assertRaises(ValueError):
            active_close(root)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(gc.collect)
        self.folder = tmp.name
        self.settings = Settings(_env_file=None, db_path=str(Path(tmp.name) / "prices.db"),
                                 feishu_webhook_url="", data_provider="tickflow")
        self.engine = DataEngine(self.settings)
        self.engine.trade_date = date(2026, 12, 22)
        self.engine.get_circulating_market_caps = lambda codes: {k: 1 for k in codes}
        self.day = self.engine.trade_date
        with closing(sqlite3.connect(self.engine.db_path)) as db, db:
            for n in range(3):
                for i in range(-1, 150):
                    # Future row and intermittent suspensions must not shift the lookback.
                    price = 200 - i * (n + 1) / 10
                    day = self.day - timedelta(days=i * (n + 1))
                    db.execute("INSERT INTO stock_daily VALUES(NULL,?,?,?,?,?,?,?,?)",
                               (f"{n:06}", day.isoformat(), price-1, price, price-1, price,
                                1000, 200_000_000))

    @patch("sequoia.shanghai_now", return_value=datetime(2026, 12, 24, 16))
    def test_delayed_close_requires_newer_validated_day(self, now):
        previous = self.day + timedelta(days=1)
        with closing(sqlite3.connect(self.engine.db_path)) as db, db:
            db.execute("DELETE FROM stock_daily WHERE date > ?", (previous.isoformat(),))
        missing = ProviderError("没有有效成交行情")
        with patch("sequoia.select_daily_engine", side_effect=[missing, self.engine]) as choose:
            engine, note = select_market(self.settings, self.day)
            choose.assert_called_with(self.settings, target=previous)
            self.assertIs(engine, self.engine)
            self.assertIn(previous.isoformat(), note)
        with patch("sequoia.select_daily_engine", side_effect=missing) as choose:
            self.assertIsNone(select_market(self.settings, self.day)[0])
            self.assertEqual(choose.call_count, 2)
        for last in (None, previous, now.return_value.date()):
            with patch("sequoia.select_daily_engine", side_effect=missing) as choose:
                self.assertIsNone(select_market(self.settings, last)[0])
                choose.assert_called_once_with(self.settings)

    @patch("sequoia.shanghai_now", return_value=datetime(2027, 1, 1, 9))
    def test_only_pinned_close_scan_can_replay_a_completed_prior_day(self, now):
        from sequoia import shared_close
        from types import SimpleNamespace

        settings = SimpleNamespace(data_provider="tickflow")
        data = dict(unified=True, date="2026-12-31", plan={"date": "2026-12-31"}, stocks=[{}] * 5000)
        with patch("sequoia.active_close", return_value=data), patch("sequoia.gzip.open", side_effect=FileNotFoundError):
            self.assertIsNone(shared_close(settings, Path("."), "rev"))
            self.assertIsNone(shared_close(settings, Path("."), None, True))
            with self.assertRaises(FileNotFoundError):
                shared_close(settings, Path("."), "rev", True)
            for day in ["2027-01-01", "2027-01-02"]:
                data["date"] = data["plan"]["date"] = day
                self.assertIsNone(shared_close(settings, Path("."), "rev", True))

    def test_shared_day_replaces_only_temporary_window_including_rps(self):
        s = dict(traded=True, close=11, previous=10, high=12, low=9, open=10,
                 pct=10, volume=12500, amountYuan=134500)
        day = (self.day + timedelta(days=1)).isoformat()
        for prior, adjusted in ((9, 200), (None, 200), (10, None), (10, float("nan"))):
            self.assertIsNone(shared_bar(s, prior, adjusted, day))
        self.assertIsNone(shared_bar(dict(s, traded=False), 10, 200, day))
        bar = shared_bar(s, 10, 200, day)
        self.assertEqual(bar, (day, 220, 240, 200, 180, 12500, 134500))
        self.engine.previous = self.day.isoformat()
        self.engine.trade_date = date.fromisoformat(day)
        self.engine.shared = {"000001": bar}
        window = ScanWindow(self.engine, ["000001"], self.folder)
        self.assertEqual(len(window.frames["000001"]), 121)
        self.assertEqual(window.frames["000001"].iloc[-1].close, 220)
        with closing(sqlite3.connect(window.db_path)) as db:
            self.assertEqual(db.execute("SELECT close FROM stock_daily WHERE date=?", (day,)).fetchone(), (220,))
        with closing(sqlite3.connect(self.engine.db_path)) as db:
            self.assertNotEqual(db.execute("SELECT close FROM stock_daily WHERE date=? AND symbol='000001'",
                                           (day,)).fetchone(), (220,))

    def test_stage_uses_main_benchmark_and_preserves_volume_units(self):
        day = self.day.isoformat()
        s = dict(id="sz000001", traded=True, close=11, previous=10, high=12, low=9, open=10,
                 name="test", pct=10, volume=12508, amountYuan=134500, amount=13.45, turn=1)
        bar = dict(date=day, close=11, high=12, low=9, open=10, volume=125)
        self.assertEqual(align([bar], s, day)[0]["volume"], 125.08)
        self.assertEqual(align([dict(bar, volume=12508)], s, day)[0]["volume"], 12508)
        for patch in (dict(close=12), dict(volume=500), dict(date="2026-12-21")):
            self.assertIsNone(align([dict(bar, **patch)], s, day))

        class Base:
            def fetch_kline(self, ids, limit):
                assert ids == ["sz000001"]
                return {"sz000001": [bar]}

            def snapshots(self, ids):
                return {"sz000001": dict(quote_date=day, price=11, vol_ratio=2, chg=0)}

        bench = [dict(date=day, close=3900)]
        feed = source(Base, dict(date=day, stocks=[s]), bench)()
        got = feed.fetch_kline(["sh000300", "sz000001"])
        self.assertEqual(got["sh000300"], bench)
        self.assertEqual(got["sz000001"][0]["volume"], 125.08)
        self.assertEqual(feed.snapshots(["sz000001"])["sz000001"]["chg"], 10)

    def test_windows_unique_and_release(self):
        with closing(sqlite3.connect(self.engine.db_path)) as db, db:
            with self.assertRaises(sqlite3.IntegrityError):
                db.execute("INSERT INTO stock_daily(symbol,date) VALUES(?,?)", ("000001", self.day.isoformat()))
            self.assertEqual(db.execute("SELECT COUNT(*) FROM stock_daily WHERE symbol=? AND date=?",
                                        ("000001", self.day.isoformat())).fetchone()[0], 1)

    def test_deadline_before_baostock_first_batch(self):
        requests = [BarRequest(Instrument(f"{i:06}", "SZ", ""), self.day) for i in range(8)]
        with patch("sequoia_x.data.providers.baostock.Pool") as factory, \
             patch("sequoia_x.data.providers.base.monotonic", return_value=100.25), \
             provider_deadline(101.0):
            pool = factory.return_value.__enter__.return_value
            response = pool.imap_unordered.return_value
            response.next.side_effect = PoolTimeout
            with self.assertRaises(ProviderError):
                next(BaoStockProvider().iter_daily_bars(requests, self.day))
            response.next.assert_called_once_with(timeout=0.75)
            factory.return_value.__exit__.assert_called_once()

    def test_window_and_original_produce_same_lists(self):
        engine = self.engine
        window = ScanWindow(engine, engine.get_local_symbols(), self.folder)
        self.assertEqual(len(window.get_ohlcv("000001")), 121)
        self.assertEqual(window.get_ohlcv("000001").iloc[-1].date, self.day.isoformat())
        for cls in MARKET:
            original = run_strategy(cls, engine, self.settings, False)
            self.assertEqual(original["issues"], 0)
            self.assertEqual(run_strategy(cls, window, self.settings, False), original)

    def test_card_routing_and_chunking(self):
        self.settings.strategy_webhooks["rps"] = "https://open.feishu.cn/open-apis/bot/v2/hook/" + "a"*24
        with patch.object(MARKET[-1], "run", return_value=[f"{i:06}" for i in range(201)]), \
             patch.object(FeishuNotifier, "send") as send:
            run_strategy(MARKET[-1], self.engine, self.settings, False)
            send.assert_not_called()
            group = run_strategy(MARKET[-1], self.engine, self.settings, True)
            self.assertFalse(group["pushFailed"])
            self.assertEqual([len(c.args[0]) for c in send.call_args_list], [100, 100, 1])
            self.assertTrue(all(c.args[2] == "rps" for c in send.call_args_list))
            send.reset_mock()
            def guard():
                if send.call_count:
                    raise ValueError("版本已替换")
            group = run_strategy(MARKET[-1], self.engine, self.settings, True, guard)
            self.assertTrue(group["pushFailed"])
            self.assertEqual(send.call_count, 1)


if __name__ == "__main__":
    unittest.main()

"""Run with the private Sequoia interpreter. All providers and deliveries are offline."""
import gc
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from datetime import date, timedelta
from multiprocessing import TimeoutError as PoolTimeout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from sequoia import (DataEngine, FeishuNotifier, MARKET, ScanWindow, Settings, run_strategy)
from sequoia_x.data.providers.baostock import BaoStockProvider
from sequoia_x.data.providers.base import BarRequest, Instrument, ProviderError, provider_deadline


class SequoiaTests(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()

"""Bind the pinned AIStock4A jobs to one verified, public Zhishi close."""
import gzip
import json
from pathlib import Path
import sys


def align(rows, stock, day):
    if not rows or not stock or not stock["traded"] or rows[-1]["date"] != day:
        return None
    end = rows[-1]
    if any(abs(end[k] - stock[k]) > .006 for k in ("open", "close", "high", "low")):
        return None
    # Tencent returns lots, its Sina fallback shares. Keep one unit per series.
    volume = stock["volume"]
    if abs(end["volume"] * 100 - volume) <= 100:
        volume /= 100
    elif end["volume"] != volume:
        return None
    return rows[:-1] + [dict(end, volume=volume, amount=stock["amountYuan"],
                             **{k: stock[k] for k in ("open", "close", "high", "low")})]


def source(base, data, benchmark):
    day = data["date"]
    stocks = {s["id"]: s for s in data["stocks"] if s["traded"]}

    class SharedSource(base):
        def fetch_kline(self, codes, limit=420, **options):
            result = {}
            if "sh000300" in codes:
                result["sh000300"] = benchmark[-limit:]
            ids = [c for c in codes if c in stocks]
            if ids:
                for code, rows in super().fetch_kline(ids, limit=limit, **options).items():
                    valid = align(rows, stocks.get(code), day)
                    if valid:
                        result[code] = valid
            return result

        def snapshots(self, codes):
            # Only the provider-specific volume ratio and 52-week range need a supplement.
            extra = super().snapshots([c for c in codes if c in stocks])
            result = {}
            for code, q in extra.items():
                s = stocks.get(code)
                if not s or q.get("quote_date") != day or q.get("price") != s["close"]:
                    continue
                result[code] = dict(name=s["name"], price=s["close"], prev=s["previous"],
                                    open=s["open"], high=s["high"], low=s["low"], chg=s["pct"],
                                    volume=s["volume"] / 100, amount=s["amount"], turnover=s["turn"],
                                    amplitude=100 * (s["high"] - s["low"]) / s["previous"],
                                    vol_ratio=q.get("vol_ratio"), high52=q.get("high52"),
                                    low52=q.get("low52"), quote_date=day)
            if len(result) < .95 * len(stocks):
                raise ValueError("量比行情覆盖不足")
            return result

    return SharedSource


def main(module, updated):
    root = Path(__file__).resolve().parents[1] / "data"
    sys.path.insert(0, str(root / "aistock4a" / "upstream" / "backend"))
    data = json.loads((root / "market.json").read_text(encoding="utf-8"))
    if not data.get("unified") or data["updated"] != updated:
        raise ValueError("收盘快照已变化")
    with gzip.open(root / "replay" / ("benchmark-" + data["date"] + ".gz"), "rt", encoding="utf-8") as f:
        benchmark = json.load(f)
    if benchmark[-1]["date"] != data["date"] or benchmark[-1]["close"] != data["plan"]["close"]:
        raise ValueError("沪深 300 日期或收盘不符")
    from datasource.tencent import TencentSource
    provider = source(TencentSource, data, benchmark)
    if module == "jobs.fetch_members":
        from jobs import fetch_members
        fetch_members.TencentSource = provider
        sys.argv = [sys.argv[0], "--all"]
        fetch_members.main()
    elif module == "jobs.build_focus_pool":
        from jobs import build_focus_pool
        build_focus_pool.TencentSource = provider
        build_focus_pool.build()
    elif module == "screener":
        import screener
        screener.TencentSource = provider
        screener.scan()
    else:
        raise ValueError("未知任务")


if __name__ == "__main__":
    main(*sys.argv[1:])

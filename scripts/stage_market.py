"""Bind the pinned AIStock4A jobs to one verified, public Zhishi close."""
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
import sys


class ChangedClose(ValueError):
    pass


def _pointed(root, pointer):
    manifest = json.loads(pointer.read_text(encoding="utf-8"))
    name = manifest["marketFile"]
    if not re.fullmatch(r"versions/[0-9a-f]{64}/market\.json", name):
        raise ChangedClose("收盘路径无效")
    path = (root / name).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ChangedClose("收盘路径无效")
    raw = path.read_bytes()
    if name != f"versions/{sha256(raw).hexdigest()}/market.json":
        raise ChangedClose("收盘内容校验失败")
    data = json.loads(raw)
    if any(not manifest[k] or data[k] != manifest[k] for k in ("revision", "decisionId", "date")):
        raise ChangedClose("收盘清单与快照不符")
    return data


def active_close(root, expected=None):
    """Match the dashboard's recovery order. A revision mismatch never selects an older file."""
    current, previous = root / "active.json", root / "previous.json"
    if not current.exists() and not previous.exists():
        data = json.loads((root / "market.json").read_text(encoding="utf-8"))
    else:
        for pointer in (current, previous):
            try:
                data = _pointed(root, pointer)
                break
            except (OSError, ValueError, KeyError, TypeError):
                continue
        else:
            raise ChangedClose("收盘版本校验失败")
    if expected and (data.get("revision") or data.get("updated")) != expected:
        raise ChangedClose("收盘快照已变化")
    return data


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


def main(module, revision):
    root = Path(__file__).resolve().parents[1] / "data"
    sys.path.insert(0, str(root / "aistock4a" / "upstream" / "backend"))
    data = active_close(root, revision)
    if not data.get("unified"):
        raise ValueError("收盘尚未核验")
    with gzip.open(root / "replay" / ("benchmark-" + data["date"] + ".gz"), "rt", encoding="utf-8") as f:
        benchmark = json.load(f)
    if benchmark[-1]["date"] != data["date"] or benchmark[-1]["close"] != data["plan"]["close"]:
        raise ValueError("沪深 300 日期或收盘不符")
    from datasource.tencent import TencentSource
    provider = source(TencentSource, data, benchmark)
    if module == "jobs.fetch_members":
        from jobs import fetch_members
        fetch_members.TencentSource = provider
        sys.argv = [sys.argv[0], "--all", "--force"]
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

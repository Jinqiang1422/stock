"""Read only the public, market-wide calendar. No portfolio input."""
import sys

import akshare as ak

ak.set_timeout(5)
frame = ak.stock_restricted_release_detail_em(
    start_date=sys.argv[1], end_date=sys.argv[2]
)
fields = {
    "股票代码": "code",
    "解禁时间": "day",
    "限售股类型": "type",
    "解禁数量": "shares",
    "占解禁前流通市值比例": "ratio",
}
events = frame[list(fields)].rename(columns=fields)
events["day"] = events["day"].astype(str)
print(events.to_json(orient="records", double_precision=14))

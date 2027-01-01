"""Adapt local, confirmed A-share events to upstream DSA replay. No database or quote provider."""
from base64 import b64decode
from collections import defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation
import re
from types import SimpleNamespace as Row

from src.services.portfolio_service import PortfolioService, PortfolioOversellError, _ResolvedPositionPrice
from src.services.portfolio_import_service import PortfolioImportService, DEFAULT_PARSER_SPECS
from src.services.portfolio_risk_service import PortfolioRiskService
from src.services.portfolio_alerts import PortfolioRiskAlert, evaluate_portfolio_risk_alert


CASH = {'initial', 'in', 'out', 'adjustIn', 'adjustOut'}
CORP = {'dividend', 'bonus', 'transfer', 'split'}
PRIORITY = {**dict.fromkeys(CASH, 0), 'dividend': 1, 'bonus': 2, 'transfer': 2, 'split': 2, 'trade': 3}
DEFAULTS = {'concentration': 35, 'loss': 10, 'drawdown': 15, 'exposure': 80}


def number(raw, *, minimum=0, limit=1e12, decimals=6):
    if isinstance(raw, bool) or not re.fullmatch(r'\d{1,14}(?:\.\d{1,10})?', str(raw)):
        raise ValueError('请输入有效的非负数字，不能留空。')
    value = Decimal(str(raw))
    if not minimum <= value <= limit or value.normalize().as_tuple().exponent < -decimals:
        raise ValueError('数字超出范围或小数位过多，请核对金额、数量及比例。')
    return float(value)


def text(raw, length=60):
    if not isinstance(raw, str) or len(raw) > length or any(ord(c) < 32 for c in raw):
        raise ValueError('请检查名称或编号的长度及格式。')
    return raw.strip()


def day(raw, end):
    try:
        parsed = date.fromisoformat(str(raw)).isoformat()
    except ValueError:
        raise ValueError('请选择有效日期。') from None
    if raw != parsed or not '1990-01-01' <= parsed <= end:
        raise ValueError('记账日期须在本机收盘快照日及以前。')
    return parsed


def symbol(raw):
    code = text(raw, 12).upper()
    match = re.fullmatch(r'(?:(SH|SZ|BJ))?([034689][0-9]{5})(?:\.(SH|SS|SZ|BJ))?', code)
    if not match:
        raise ValueError('仅支持沪深京六位股票代码。')
    prefix, digits, suffix = match.groups()
    exchange = 'SH' if digits[0] == '6' else 'SZ' if digits[0] in '03' else 'BJ'
    if any(s and s.replace('SS', 'SH') != exchange for s in (prefix, suffix)):
        raise ValueError('交易所与股票代码不匹配。')
    return digits


def trade(data, end):
    if data.get('side') not in ('buy', 'sell') or data.get('currency') not in (None, '', 'CNY', '人民币', 'RMB'):
        raise ValueError('仅支持人民币普通买卖成交。')
    qty = number(data.get('quantity'), minimum=1, limit=1e9, decimals=0)
    price = number(data.get('price'), minimum=.000001, limit=1e6)
    if price * qty > 1e12:
        raise ValueError('成交金额超出范围。')
    return dict(kind='trade', day=day(data.get('day'), end), symbol=symbol(data.get('symbol')),
                side=data['side'], price=price, quantity=int(qty), fee=number(data.get('fee')),
                tax=number(data.get('tax')), uid=text(data.get('uid') or ''), name=text(data.get('name') or ''))


def parse_csv(data, end):
    repo = Row()
    parser = PortfolioImportService(portfolio_service=PortfolioService(repo=repo), repo=repo)
    try:
        content = b64decode(data.get('csv', ''), validate=True)
        frame = parser._read_csv(content)
    except Exception:
        raise ValueError('无法读取 CSV，请使用 UTF-8 或 GB18030 券商成交明细。') from None
    if not 1 <= len(frame) <= 1000 or len(frame.columns) > 80 or any(re.search(r'\.\d+$', c) for c in frame.columns):
        raise ValueError('CSV 须含 1 至 1000 行，最多 80 列，不可有重名列。')
    matches = {}
    for spec in DEFAULT_PARSER_SPECS:
        matches[spec.broker] = {key: next((col for col in cols if col in frame), None)
                                for key, cols in spec.column_hints.items()}
    broker = data.get('broker', 'auto')
    if broker == 'auto':
        scores = {key: sum((4 if field != 'trade_uid' else 1) for field, col in fields.items() if col)
                  for key, fields in matches.items()}
        best = [k for k, v in scores.items() if v == max(scores.values())]
        if len(best) != 1:
            raise ValueError('多家券商共用这些字段，请手选华泰、中信或招商模板。')
        broker = best[0]
    if broker not in matches:
        raise ValueError('请选择上游支持的券商模板。')
    columns = matches[broker]
    for field, fallback in {'trade_date': ('成交日期','发生日期','日期','成交时间'),
                            'side': ('买卖标志','买卖方向','交易方向','业务名称','操作'),
                            'price': ('成交均价','成交价格','价格','成交价','均价'),
                            'trade_uid': ('成交编号','成交序号','合同编号','委托编号','流水号')}.items():
        if not columns[field]:
            columns[field] = next((c for c in fallback if c in frame), None)
    if not columns['trade_date'] or any(not re.match(r'^\d{4}[-/.]?\d{1,2}[-/.]?\d{1,2}', d.strip())
                                        for d in frame[columns['trade_date']]):
        raise ValueError('成交记录须含完整年月日，不能仅凭成交时间推测日期。')
    try:
        parsed = parser.parse_trade_csv(broker=broker, content=content)
    except Exception:
        raise ValueError('CSV 数值或格式错误，整批未写入。') from None
    if len(parsed['records']) != len(frame):
        raise ValueError('存在无法解析的日期、方向、股数或价格，整批未写入。请仅保留普通成交。')
    fee_cols = ('手续费', '佣金', '交易费', '规费', '过户费')
    tax_cols = ('印花税', '税费', '其他税费')
    absent = [name for name, keys in [('手续费', fee_cols), ('税费', tax_cols)] if not any(c in frame for c in keys)]
    events = []
    for (_, raw), row in zip(frame.iterrows(), parsed['records']):
        for col in fee_cols + tax_cols:
            if col in frame:
                number(raw[col].strip().replace(',', ''))
        item = trade(dict(row, day=row['trade_date'].isoformat(), uid=row['trade_uid'],
                          name=parser._pick(raw, '证券名称', '股票名称', '名称')), end)
        amount = parser._pick(raw, '成交金额', '发生金额(不含费)', '成交额')
        if amount is not None and abs(number(amount.replace(',', '')) - item['price'] * item['quantity']) > .010001:
            raise ValueError('成交金额与价格乘股数相差超过 1 分，请核对券商精度。')
        events.append(dict(item, broker=broker, missingFees=absent))
    return events, dict(broker=broker, columns=matches[broker], count=len(frame),
                        missingFees=absent, fees=[col for col in frame if col in fee_cols + tax_cols])


def new_events(data, account, end):
    kind = data.get('kind')
    old = account['events']
    if (kind == 'initial') == bool(old):
        raise ValueError('请先确认初始现金，每个账户只能初始化一次。')
    info = {}
    if kind == 'csv':
        rows, info = parse_csv(data, end)
    elif kind == 'trade':
        rows = [trade(data, end)]
    elif kind in CASH:
        rows = [dict(kind=kind, day=day(data.get('day'), end), amount=number(data.get('amount'),
                     minimum=0 if kind == 'initial' else .01, decimals=2), note=text(data.get('note', '')))]
    elif kind in CORP:
        value = number(data.get('value'), minimum=.000001, limit=1000)
        if kind != 'dividend' and value <= 1:
            raise ValueError('送转或拆股请填变更后股数 ÷ 变更前股数，须大于 1。')
        item = dict(kind=kind, day=day(data.get('day'), end), symbol=symbol(data.get('symbol')), value=value)
        if any(r['kind'] in CORP and r['day'] == item['day'] and r['symbol'] == item['symbol'] and
               (r['kind'] == 'dividend') == (kind == 'dividend') for r in old):
            raise ValueError('同日该股票已有分红或股数调整，不可重复记入。')
        rows = [item]
    else:
        raise ValueError('不支持此记账类型。')
    if old and any(row['day'] < old[0]['day'] for row in rows):
        raise ValueError('成交或流水日期不可早于现金初始化。')
    uids, fills, fresh = {}, defaultdict(set), []
    for index, row in enumerate(old + rows):
        if row['kind'] == 'trade':
            fill = tuple(row[key] for key in ('day', 'symbol', 'side', 'quantity', 'price'))
            uid = row['uid']
            key = (row['day'], uid)
            if uid and key in uids:
                if uids[key] != (fill, row['fee'], row['tax']):
                    raise ValueError('同日成交编号冲突，请核实后再导入。')
                continue
            if fills[fill] and (not uid or '' in fills[fill]):
                raise ValueError('疑似重复成交且缺少编号，请补齐唯一成交编号后再核对。')
            fills[fill].add(uid)
            if uid:
                uids[key] = (fill, row['fee'], row['tax'])
        if index >= len(old):
            fresh.append(row)
    return fresh, dict(info, added=len(fresh), duplicates=len(rows)-len(fresh))


class Ledger:
    """DSA repository projection for a single account, already cut at the valuation date."""
    def __init__(self):
        self.trades, self.cash, self.actions = [], [], []

    def list_trades(self, account_id, *, as_of):
        return self.trades

    def list_cash_ledger(self, account_id, *, as_of):
        return self.cash

    def list_corporate_actions(self, account_id, *, as_of):
        return self.actions


def replay(account, quotes, end):
    repo = Ledger()
    service = PortfolioService(repo=repo)
    identity = Row(id=account['id'], name=account['name'], owner_id=None, broker=None, market='cn', base_currency='CNY')
    as_of = date.fromisoformat(end)

    def close(market, code):
        price = quotes.get(code, {}).get('close')
        return _ResolvedPositionPrice(price or 0, 'history_close' if price else 'missing',
                                      as_of if price else None, not price, bool(price))

    balance = capital = 0
    movements = []
    for index, event in sorted(enumerate(account['events']), key=lambda x: (x[1]['day'], PRIORITY[x[1]['kind']], x[0])):
        kind = event['kind']
        when = date.fromisoformat(event['day'])
        row = Row(id=len(movements)+1, market='cn', currency='CNY', **event)
        if kind in CASH:
            row.event_date = when
            row.direction = 'out' if kind in ('out', 'adjustOut') else 'in'
            delta = row.amount if row.direction == 'in' else -row.amount
            capital += delta
            repo.cash.append(row)
        elif kind == 'trade':
            row.trade_date = when
            delta = row.price * row.quantity * (1 if row.side == 'sell' else -1) - row.fee - row.tax
            repo.trades.append(row)
        else:
            key = service._position_key(row.symbol, 'cn', 'CNY')
            _, held = service._replay_position_quantities(account_id=identity.id, key=key, as_of_date=when)
            if held.quantity <= 0:
                raise ValueError('公司行为生效前没有持股，请核对权益登记日和持仓记录。')
            row.effective_date = when
            row.action_type = 'cash_dividend' if kind == 'dividend' else 'split_adjustment'
            row.cash_dividend_per_share = row.split_ratio = row.value
            delta = float(held.quantity) * row.value if kind == 'dividend' else 0
            if kind != 'dividend' and (Decimal(str(float(held.quantity))) * Decimal(str(row.value))) % 1:
                raise ValueError('送转后出现零碎股，请先向券商核验实际股数。')
            repo.actions.append(row)
        balance += delta
        if balance < -.000001:
            raise ValueError('流水中途现金不足，请检查入金、佣金及同日成交顺序。')
        movements.append(dict(event, index=index, delta=round(delta, 6), balance=round(balance, 6)))

    def method(cost):
        return service._replay_account(account=identity, as_of_date=as_of, lookup_close=close,
                                       cost_method=cost, include_realtime=False)
    avg, fifo = method('avg'), method('fifo')
    result = avg['public']
    if abs(result['total_cash'] - balance) > .00001:
        raise ValueError('现金流水与持仓回放结果不一致，未写入。')
    lots = {pos['symbol']: pos for pos in fifo['public']['positions']}
    result.update(fifo_realized=fifo['public']['realized_pnl'], fifo_unrealized=fifo['public']['unrealized_pnl'],
                  movements=movements, capital=round(capital, 6) if movements else None)
    for pos in result['positions']:
        code = pos['symbol']
        pos.update(fifo_cost=lots[code]['avg_cost'], name=quotes.get(code, {}).get('name', ''))
        if not pos['price_available']:
            pos.update(last_price=None, market_value_base=None, unrealized_pnl_base=None, unrealized_pnl_pct=None)
            result.update(total_equity=None, total_market_value=None, unrealized_pnl=None, fifo_unrealized=None)
    if not movements:
        result.update(total_cash=None, total_equity=None)
    result['pnl'] = round(result['total_equity']-capital, 6) if result['total_equity'] is not None else None
    return result, avg['raw_positions']


def sum_known(rows, key):
    return round(sum(r[key] for r in rows), 6) if rows and all(r[key] is not None for r in rows) else None


def history(accounts, end):
    # Only dates observed for every selected account. Net external flows enter at period start.
    points = []
    if not accounts:
        return points
    common = set.intersection(*(set(a['points']) for a in accounts))
    for stamp in sorted(common):
        values = [a['points'][stamp] for a in accounts]
        if stamp > end or any(p.get('invalid') for p in values):
            continue
        point = {key: sum_known(values, key) for key in ('total_cash','total_market_value','total_equity','capital')}
        equity = point['total_equity']
        prev = points[-1] if points else None
        base = prev['total_equity'] + point['capital'] - prev['capital'] if prev else 0
        nav = prev['nav'] * equity / base if base > 0 and prev['nav'] else (1 if equity > 0 else None)
        if base <= 0 or not prev['nav']:
            points = []
        if nav is not None:
            points.append(dict(point, day=stamp, nav=nav))
    return points


def risks(selected, raw, totals, quotes, series, limits, end, scope):
    as_of = date.fromisoformat(end)
    rows = [Row(total_equity=p['nav'], snapshot_date=date.fromisoformat(p['day']), base_currency='CNY',
                fx_stale=False) for p in series if (as_of-date.fromisoformat(p['day'])).days < 180]
    repo = Row(list_daily_snapshots_for_risk=lambda **kwargs: rows)
    service = PortfolioService(repo=repo)
    risk = PortfolioRiskService(repo=repo, portfolio_service=service, decision_signal_service=Row(), config=Row())
    risk._fetch_belong_boards = lambda code: [{'name': quotes.get(code, {}).get('sector'), 'type':'行业'}]
    snapshot = dict(accounts=selected, currency='CNY', as_of=end, total_market_value=totals['total_market_value'])
    thresholds = dict(concentration_alert_pct=limits['concentration'], drawdown_alert_pct=limits['drawdown'],
                      stop_loss_alert_pct=limits['loss'], stop_loss_near_ratio=.8)
    report = dict(account_id=scope or None, as_of=end, currency='CNY', thresholds=thresholds)
    priced = [dict(account_id=r['account_id'], positions=[p for p in raw[r['account_id']] if p['price_available']])
              for r in selected]
    report['stop_loss'] = risk._build_stop_loss(dict(accounts=priced), thresholds)
    if totals['total_market_value'] is not None:
        report['concentration'] = risk._build_concentration(snapshot, limits['concentration'], as_of_date=as_of)
        report['industry'] = risk._build_sector_concentration(snapshot, limits['concentration'], as_of_date=as_of)
    if len(rows) >= 2 and rows[-1].snapshot_date == as_of:
        report['drawdown'] = risk._build_drawdown(account_id=scope or None, as_of_date=as_of, cost_method='avg',
                                                  threshold_pct=limits['drawdown'], lookback_days=180)
    adapter = Row(get_portfolio_snapshot=lambda **kwargs: snapshot, get_risk_report=lambda **kwargs: report)
    alerts = []
    for key in ('price_stale', 'concentration', 'stop_loss', 'drawdown'):
        if key != 'price_stale' and key not in report:
            continue
        rule = PortfolioRiskAlert('portfolio_account', str(scope or 'all'), 'portfolio_'+key, {'mode':'breach'})
        result = evaluate_portfolio_risk_alert(rule, portfolio_service=adapter, risk_service=adapter)
        if result['triggered']:
            alerts.append(dict(type=key, value=result['observed_value'], threshold=result['threshold']))
    if totals['exposure'] is not None and totals['exposure'] >= limits['exposure']:
        alerts.append(dict(type='exposure', value=totals['exposure'], threshold=limits['exposure']))
    report.update(alerts=alerts, limits=limits)
    return report


def _run(op, payload):
    if op not in ('overview', 'preview'):
        raise ValueError('未知的账户操作。')
    state, end, quotes = payload['state'], payload['end'], payload['quotes']
    accounts = state['accounts']
    scope = int(number(payload.get('account', 0), limit=len(accounts), decimals=0))
    action = payload.get('action', {}) if op == 'preview' else {}
    kind = action.get('kind')
    if any(e['day'] > end for a in accounts for e in a['events']):
        raise ValueError('当前快照早于已记流水，请更新行情后再试。')
    changes = {}
    if kind == 'create':
        name = text(action.get('name'), 30)
        if not name or any(a['name'] == name for a in accounts) or len(accounts) >= 30:
            raise ValueError('请输入未使用的账户名，最多 30 个独立账户。')
        scope = len(accounts)+1
        accounts.append(dict(id=scope, name=name, events=[], points={}))
    elif op == 'preview' and kind != 'snapshot':
        if not scope:
            raise ValueError('请先选择一个独立账户。')
        target = accounts[scope-1]
        fresh, changes = new_events(action, target, end)
        changes['start'] = len(target['events'])
        target['events'].extend(fresh)
        if len(target['events']) > 10000:
            raise ValueError('单个账户最多支持一万条流水。')
        if fresh:
            earliest = min(e['day'] for e in fresh)
            invalidated = [p for day_, p in target['points'].items() if earliest <= day_ < end and not p.get('invalid')]
            changes['invalidated'] = len(invalidated)
            for p in invalidated:
                p['invalid'] = True
    chosen = [a for a in accounts if not scope or scope == a['id']]
    selected, raw = [], {}
    for account in chosen:
        row, positions = replay(account, quotes, end)
        raw[account['id']] = positions
        selected.append(row)
        if row['total_equity'] is not None:
            point = {k:row[k] for k in ('total_cash','total_market_value','total_equity','capital')}
            point['returns'] = {p['symbol']:quotes[p['symbol']].get('pct') for p in positions}
            account['points'][end] = point
        else:
            account['points'].pop(end, None)
    totals = {k:sum_known(selected, k) for k in ('total_cash','total_market_value','total_equity','realized_pnl',
              'unrealized_pnl','fifo_realized','fifo_unrealized','fee_total','tax_total','capital','pnl')}
    equity, mv, cash = totals['total_equity'], totals['total_market_value'], totals['total_cash']
    cap = payload.get('cap')
    totals.update(exposure=100*mv/equity if equity else None, cashRatio=100*cash/equity if equity else None,
                  available=min(cash, max(0, equity*cap/100-mv)) if equity and cap is not None else None, cap=cap)
    series = history(chosen, end)
    limits = {key:number(payload.get('limits', {}).get(key, default), minimum=.01, limit=100, decimals=2)
              for key, default in DEFAULTS.items()}
    report = risks(selected, raw, totals, quotes, series, limits, end, scope)
    writable = op == 'preview' and changes.get('added', 1) > 0
    if kind == 'snapshot' and equity is None:
        raise ValueError('现金或价格尚未核实，不能记录资产快照。')
    if writable:
        for alert in report['alerts']:
            record = dict(alert, day=end, scope=scope)
            if record not in state['alerts']:
                state['alerts'].append(record)
    response = dict(scope=scope, asOf=end, accounts=[dict(id=a['id'],name=a['name']) for a in accounts],
                    selected=selected, totals=totals, history=series, risk=report, changes=changes,
                    log=[r for r in state['alerts'] if r['scope']==scope][-100:])
    return dict(view=response, next=state if writable else None)


def run(op, payload):
    try:
        return _run(op, payload)
    except PortfolioOversellError:
        raise ValueError('卖出超过已有持股，请核对期初持仓和成交顺序。') from None
    except (TypeError, KeyError, InvalidOperation, OverflowError):
        raise ValueError('账户数据不完整，请检查输入后重试。') from None

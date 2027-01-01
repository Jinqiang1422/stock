"""Local DSA target expansion and predicate evaluation. No repository, provider or sender."""
from types import SimpleNamespace as Row

from src.services.alert_service import AlertService
from src.services.portfolio_alerts import EXPANDED_TARGET_SOFT_CAP, expand_symbol_targets

from accounts import replay


def _expand(scope, values, account=None):
    # Batch long browser lists at DSA's original limit. Symbols are already unique in each book.
    result = []
    for start in range(0, len(values), EXPANDED_TARGET_SOFT_CAP):
        chunk = values[start:start + EXPANDED_TARGET_SOFT_CAP]
        config = Row(stock_list=chunk if scope == 'watch' else [])
        def snapshot(*, account_id, cost_method, read_only):
            if account_id != account or not read_only:
                raise ValueError('预警账户范围不匹配。')
            return {'accounts': [{'positions': chunk}]}
        rows, overflow = expand_symbol_targets(
            target_scope='watchlist' if scope == 'watch' else 'portfolio_holdings',
            target=str(account or 'all'), config=config, read_only=True,
            portfolio_service=Row(get_portfolio_snapshot=snapshot))
        if overflow:
            raise ValueError('本批预警股票未完整展开。')
        result.extend(row.symbol for row in rows)
    return list(dict.fromkeys(result))


def targets(payload):
    scopes = {}
    if 'watch' in payload:
        scopes['watch'] = _expand('watch', payload['watch'])
    if 'holdings' in payload:
        # positions() exposes active symbols, not lot sizes. One marks membership solely for the >0 predicate.
        scopes['holdings'] = _expand('holdings', [{'symbol': code, 'quantity': 1} for code in payload['holdings']])
    for account in payload.get('accounts', []):
        key = 'account:' + str(account['id'])
        if any(row['day'] > payload['date'] for row in account['events']):
            continue
        try:
            # Reuse the independent account adapter; never treat a historical buy as a current position.
            summary, _ = replay(account, {}, payload['date'])
            scopes[key] = _expand('account', summary['positions'], account['id'])
        except (ValueError, KeyError, TypeError):
            continue
    return {'scopes': scopes}


class LocalQuote:
    def __init__(self, data):
        self.quote = Row(price=data['price'], change_pct=data['pct'], timestamp=data['stamp'])

    async def _get_realtime_quote(self, symbol):
        return self.quote


def _local_result(coroutine):
    # The in-memory await never suspends. A Windows asyncio event loop would create a socket pair.
    try:
        coroutine.send(None)
    except StopIteration as finished:
        return finished.value
    finally:
        coroutine.close()
    raise ValueError('预警计算出现非本地等待，未执行。')


def evaluate(payload):
    service = AlertService(db_manager=Row())
    results = {}
    for item in payload['jobs']:
        direction = item['direction']
        is_price = direction in ('above', 'below')
        kind = 'price_cross' if is_price else 'price_change_percent'
        field = 'price' if is_price else 'change_pct'
        params = service._normalize_parameters(kind, {'direction': direction, field: item['threshold']})
        check = service._evaluate_price if is_price else service._evaluate_price_change
        values = {}
        for code, observation in item['quotes'].items():
            rule = service._to_runtime_rule(Row(target=code), dict(id=item['id'], target=code,
                                            parameters=params, alert_type=kind))
            result = _local_result(check(rule, LocalQuote(observation)))
            values[code] = dict(hit=result['triggered'], value=result['observed_value'],
                                failed=result.get('record_status') in ('failed', 'skipped'))
        results[str(item['id'])] = values
    return {'results': results}


def run(op, payload):
    if op == 'expand':
        return targets(payload)
    if op == 'evaluate':
        return evaluate(payload)
    raise ValueError('不支持的预警计算。')

"""Offline adapters for the upstream intelligence, macro and social services."""
from datetime import datetime, timezone
from types import SimpleNamespace
from urllib.parse import urlsplit
import json
import re


def _news(batches):
    from sqlalchemy import create_engine, select
    from sqlalchemy.orm import sessionmaker
    from src.repositories.intelligence_repo import IntelligenceRepository
    from src.services.intelligence_service import IntelligenceService, IntelligenceServiceError, FeedEntry
    from src.storage import IntelligenceItem, IntelligenceSource

    class OfflineFeeds(IntelligenceService):
        def _validate_url(self, raw_url, *, allow_no_url=False):
            # Links are display-only. DSA's network validator would resolve every article via DNS.
            try:
                parsed = urlsplit(raw_url)
                if (allow_no_url and len(raw_url) <= 1000 and parsed.scheme == 'https'
                        and parsed.username is None and parsed.port in (None, 443)
                        and re.fullmatch(r'(?:[a-z0-9-]+\.)+[a-z]{2,24}', parsed.hostname or '')
                        and not parsed.hostname.endswith(('.local', '.localhost', '.internal'))
                        and not re.search(r'[\s\\\x00-\x1f]', raw_url)):
                    return
            except ValueError:
                pass
            raise IntelligenceServiceError('原文地址不可用')

    engine = create_engine('sqlite:///:memory:')
    IntelligenceSource.__table__.create(engine)
    IntelligenceItem.__table__.create(engine)
    db = SimpleNamespace(get_session=sessionmaker(bind=engine))
    repo = IntelligenceRepository(db)
    svc = OfflineFeeds(repo, SimpleNamespace(newsnow_base_url='https://newsnow.busiyi.world'))
    results = []
    try:
        for index, batch in enumerate(batches, 1):
            try:
                src = SimpleNamespace(id=index, name=batch['name'], source_type=batch['format'],
                                      scope_type='market', scope_value=None, market=batch['market'])
                text = batch.get('text', '')
                if src.source_type == 'local':
                    entries = [svc._build_entry(row['title'], row.get('summary') or '', row.get('url') or '',
                                                row.get('source') or src.name, svc._parse_datetime(row.get('date')))
                               for row in batch['rows'][:50]]
                    entries = [entry for entry in entries if entry]
                elif src.source_type == 'newsnow':
                    entries = svc._parse_newsnow_payload(json.loads(text), source_name=src.name, limit=50)
                elif src.source_type in ('rss', 'atom') and not re.search(r'<!DOCTYPE|<!ENTITY|\x00', text, re.I):
                    entries = svc._parse_feed(text.encode(), source_name=src.name, limit=50)
                else:
                    raise ValueError()
                if not entries:
                    results.append({'error': '未取得有效条目，请检查来源、格式和原文链接'})
                    continue
                previous = batch.get('previous', [])
                repo.upsert_items(svc._entry_to_item_fields(
                    FeedEntry(r['title'], r['summary'], r['key'], r['source'], svc._parse_datetime(r['published']), {}),
                    src, datetime.fromisoformat(r['fetched'])) for r in previous)
                now = datetime.now(timezone.utc).replace(tzinfo=None)
                added = repo.upsert_items(svc._entry_to_item_fields(e, src, now) for e in entries)
                with db.get_session() as session:
                    rows = session.scalars(select(IntelligenceItem).filter_by(source_id=index, fetched_at=now))
                    items = [dict(title=r.title, summary=r.summary, key=r.url, source=r.source,
                                  published=svc._iso(r.published_at), fetched=svc._iso(r.fetched_at)) for r in rows]
                results.append({'items': items, 'added': added, 'count': len(entries)})
            except (ValueError, TypeError, KeyError, OverflowError, RecursionError):
                results.append({'error': '解析失败，请核对 RSS、Atom 或 NewsNow 格式'})
    finally:
        engine.dispose()
    return {'results': results}


def _social(payload):
    from src.services.social_sentiment_service import SocialSentimentService

    ticker = payload['ticker']
    if not re.fullmatch(r'[A-Z]{1,5}(?:\.[A-Z])?', ticker):
        raise ValueError('仅支持美股代码')
    data = payload['data']

    class ExportService(SocialSentimentService):
        @property
        def is_available(self):
            return True

        def _fetch_json(self, url, params=None):
            return data.get(url.split('/')[3])

    try:
        context = ExportService().get_social_context(ticker)
    except (ValueError, AttributeError, TypeError, KeyError, IndexError):
        raise ValueError('请核对授权导出的数据格式') from None
    if not context:
        raise ValueError('没有匹配该美股的社交记录')
    return {'context': context[:6000]}


def run(op, payload):
    if op == 'ingest':
        return _news(payload['batches'])
    if op == 'social':
        return _social(payload)
    if op == 'macro':
        return _macro(payload)
    raise ValueError('不支持的资讯操作')


def _macro(payload):
    from fxmacrodata_public import Result
    from src.agent.tools.fxmacrodata_tools import build_fxmacrodata_tools

    class OfflineClient:
        def execute(self, operation, arguments):
            return Result(operation, payload[operation])

    tools = {tool.name: tool for tool in build_fxmacrodata_tools(OfflineClient())}
    result = {}
    for op in ('indicator_history', 'release_calendar'):
        if op not in payload:
            continue
        args = {'currency': 'USD', 'indicator': payload['indicator']}
        if op == 'indicator_history':
            args.update(limit=24, official_only=True)
        native = tools['fxmacrodata_' + op].handler(**args)
        fields = ('announcement_datetime', 'release_datetime', 'datetime', 'announcement_date',
                  'release_date', 'date', 'period', 'reference_period', 'indicator', 'currency',
                  'val', 'actual', 'previous', 'consensus', 'market_consensus', 'source_url',
                  'source', 'unit', 'is_official', 'is_fallback')
        result[op] = [{key: row[key] for key in fields if key in row and isinstance(row[key], (str, int, float))}
                      for row in native['records'][:100]]
    return result

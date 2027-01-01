import json
import sys
from pathlib import Path
from unittest.mock import patch
import pytest

root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root / 'integrations/dsa'), str(root / 'research/dsa-upstream')]
import decisions, feeds, deep, chips
from src.services.screening import ranker


def opinion(action='buy'):
    row = dict(id='sh600000',name='样本',key='a',at='2026-12-29T15:30:00',asOf='2026-12-29',
               anchor='2026-12-30',close=10,action=action,score=77,quality='usable',horizon='3d',
               confidence='medium',source='样本',strategy='test',thesis='逻辑',invalid='',stop=9.8,
               target=11,next='价格',support='证据',against='',catalyst='',risk='风险',
               opinions=[dict(skill='trend',reason='证据',signal='buy',confidence=.7)])
    return {**row,**decisions.analyze(row)}


def test_decision_windows_and_missing_benchmark():
    row = opinion()
    assert [p['profile'] for p in row['profiles']] == ['conservative','balanced','aggressive']
    row.update(bars=[['2026-12-30',10,10.2,9.9],['2026-12-31',11,11,10]], benchmark={'1d':2},comparable=True,elapsed=3)
    windows = decisions.evaluate([row])['windows']
    assert [x['outcome'] for x in windows] == ['hit','missing','pending','pending','pending']
    assert windows[0]['excess'] == pytest.approx(8)
    assert windows[0]['target'] == '2026-12-31' and windows[0]['stop'] is False
    row.update(comparable=False,benchmark={})
    head = decisions.evaluate([row])['windows'][0]
    assert head['excess'] is None and head['target'] is None


def test_high_score_watch_is_not_a_trade():
    row = opinion('watch')
    assert row['action'] == 'watch'
    row.update(bars=[['2026-12-30',10,10.2,9.9],['2026-12-31',11,11,10]],benchmark={},comparable=True,elapsed=1)
    assert decisions.evaluate([row])['windows'][0]['outcome'] == 'observe'


def test_rss_dedup_and_xml_boundary():
    item = '<item><title>样本</title><link>https://example.com/a</link></item>'
    src = dict(format='rss',name='测试',market='cn',text='<rss version="2.0"><channel>'+item+'</channel></rss>')
    def fetch(**kw):
        return feeds.run('ingest',{'batches':[{**src,**kw}]})['results'][0]
    first = fetch()
    assert first['added'] == 1 and len(first['items']) == 1
    assert fetch(previous=first['items'])['added'] == 0
    assert 'error' in fetch(text='<!DOCTYPE rss>'+src['text'])


def test_net_flow_order_not_gross():
    result = chips.run('funds',{'code':'600000','stock_sector_fund_flow_rank':[
        {'名称':name, '今日主力净流入-净额':value} for name,value in [('甲',-3),('乙',9),('丙',5)]]})
    assert result['sector_rankings']['top'][0] == {'name':'乙','net_inflow':9}
    assert result['sector_rankings']['bottom'][0]['name'] == '甲'


def test_ranking_matches_native_and_rejects_empty():
    pick = dict(name='样本',code='600000',rank=1,screen_score=75,final_score=75,price=10,amount=42000000,change_pct=1)
    answer = json.dumps([dict(code='600000',llm_score=68,reason='test',risk='test')])
    with patch.object(ranker,'_call_llm',return_value=answer):
        base = ranker.rank_candidates_with_metadata([ranker.Pick(**pick)],'','','codex',max_retries=0)
    result = deep.run('rank',dict(picks=[pick],hints='',response=answer))
    assert result['rows'][0]['score'] == base.picks[0].final_score
    with pytest.raises(ValueError):
        deep.run('rank',dict(picks=[pick],hints='',response='[]'))


def test_disagreement_matches_upstream():
    from src.agent.protocols import AgentContext, AgentOpinion
    from src.agent.disagreement import build_agent_disagreement_summary
    rows = [dict(agent_name=name,signal=signal,confidence=.8,reasoning='样本') for name,signal in [('technical','buy'),('risk','sell')]]
    base = build_agent_disagreement_summary(AgentContext(opinions=[AgentOpinion(**row) for row in rows]))
    assert deep.run('disagreement',{'opinions':rows}) == base

from dataclasses import fields
from unittest.mock import patch


def run(op, payload):
    if op == 'disagreement':
        from src.agent.protocols import AgentContext, AgentOpinion
        from src.agent.disagreement import build_agent_disagreement_summary
        ctx = AgentContext(opinions=[AgentOpinion(**row) for row in payload['opinions']])
        return build_agent_disagreement_summary(ctx)
    if op == 'render':
        from src.analyzer import AnalysisResult
        from src.services.report_renderer import render
        result = AnalysisResult(**payload['report'])
        from src.schemas.decision_action import display_action_fields_for_result
        if display_action_fields_for_result(result, report_language='zh')['action'] != result.action:
            return {'text':None}
        text = render('brief', [result], report_date=payload['date'])
        if not text:
            raise ValueError('摘要渲染不可用')
        return {'text': text}
    if op not in ('prompt','rank'):
        raise ValueError('未知研究请求')
    from src.services.screening import ranker
    valid = {x.name for x in fields(ranker.Pick)}
    picks = [ranker.Pick(**{k:v for k,v in row.items() if k in valid}) for row in payload['picks']]
    hints = payload['hints']
    if op == 'prompt':
        return {'prompt':ranker._RANKING_SYSTEM_INSTRUCTIONS + ranker._build_ranking_prompt(picks,hints)}
    # The only replacement is the native LLM transport; DSA retains parsing, scoring and ordering.
    with patch.object(ranker,'_call_llm',return_value=payload['response']):
        result=ranker.rank_candidates_with_metadata(picks,hints,'','codex',max_retries=0)
    if not result.ranked or result.errors or result.coverage < 1:
        raise ValueError('返回不完整，沿用原量化结果。')
    return {'rows':[dict(code=p.code,rank=p.rank,reason=p.ranking_reason,risks=p.risk_summary,score=p.final_score) for p in result.picks]}

"""Offline DSA adapter. No DSA database, model, provider or notification runtime."""
import json

from collections import defaultdict
from datetime import date, datetime

from statistics import mean
from types import SimpleNamespace as Row

from src.agent.protocols import AgentOpinion
from src.agent.runtime_facts import SkillOpinionFact
from src.agent.skills.aggregator import SkillAggregator
from src.agent.skills.defaults import build_skill_agent_name, extract_skill_id
from src.agent.skills.engine import StrategyEngine
from src.core.backtest_engine import BacktestEngine, EvaluationConfig
from src.core.skill_opinion_outcome_evaluator import SUPPORTED_SKILL_OUTCOME_HORIZONS
from src.repositories.skill_opinion_outcome_repo import SkillOpinionPerformanceBucket
from src.services.decision_signal_extractor import build_decision_signal_payload_from_report
from src.services.decision_signal_outcome_service import DecisionSignalOutcomeService, SUPPORTED_OUTCOME_HORIZONS
from src.services.decision_signal_reassess_service import DecisionSignalReassessService
from src.services.decision_signal_service import DecisionSignalService
from src.services.research_artifact_service import build_research_artifact
from src.services.skill_opinion_sample_service import SkillOpinionSampleService
from src.services.skill_opinion_outcome_service import SkillOpinionOutcomeService
from src.services.skill_opinion_performance_service import SkillOpinionPerformanceService
from src.services.skill_opinion_weight_service import SkillOpinionWeightService


class LocalAggregator(SkillAggregator):
    @staticmethod
    def _use_outcome_autoweight():
        # Historical weights are displayed separately, never retrofitted to an opinion.
        return False


class SampleSink:
    def insert_missing(self, rows):
        self.rows = rows
        return len(rows)


def analyze(r):
    code = r['id'][2:]
    when = datetime.fromisoformat(r['at'])
    raw = dict(code=code, name=r['name'], action=r['action'], operation_advice=r['action'],
               sentiment_score=r['score'], confidence_level=r['confidence'], horizon=r['horizon'],
               analysis_summary=r['thesis'], risk_summary=r['risk'], invalidation=r['invalid'],
               watch_conditions=r['next'], report_language='zh', current_price=r['close'])
    context = {'data_quality': {'level': r['quality']}}
    payload = build_decision_signal_payload_from_report(
        Row(**raw), context_snapshot=context, trace_id=r['key'], query_source='web',
        report_type='stock', profile_source='legacy_unknown', market_override='cn')
    if not payload:
        raise ValueError('无法从报告中提取决策动作')
    history = Row(code=code, report_type='stock', raw_result=json.dumps(raw), context_snapshot=json.dumps(context),
                  stop_loss=r['stop'], take_profit=r['target'])
    db = Row(get_analysis_history_by_id=lambda _: history)
    service = DecisionSignalService(db_manager=db)
    reassess = DecisionSignalReassessService(db=db, signal_service=service)
    profiles = []
    for profile in ('conservative', 'balanced', 'aggressive'):
        preview = reassess.reassess(source_report_id=1, decision_profile=profile)['preview']
        meta = preview['metadata']
        profiles.append(dict(profile=profile, action=preview['action'], score=preview['score'],
                             quality=meta['data_quality_level'], version=meta['profile_policy_version'],
                             **meta['guardrail_result']))
    expires = service._expires_at_from_base(horizon=r['horizon'], market='cn', metadata={}, base=when)
    fields, _ = service._normalize_payload(dict(payload, horizon=r['horizon'], stop_loss=r['stop'],
        target_price=r['target'], invalidation=r['invalid'], watch_conditions=r['next'], risk_summary=r['risk']))
    evidence = [dict(id=k, source_type='report', title=label, summary=r[k], quality_level=r['quality'],
                     as_of=r['asOf'], freshness='unknown', source=r['source'])
                for k, label in [('support','支持证据'),('against','反向证据'),('risk','主要风险'),('catalyst','催化因素')] if r[k]]
    artifact = build_research_artifact(dict(
        meta=dict(query_id=r['key'], stock_code=code, stock_name=r['name'], market='cn', created_at=r['at']),
        summary=raw, strategy=dict(stop_loss=r['stop'], take_profit=r['target']),
        details=dict(analysis_context_pack_overview=context)), evidence_items=evidence,
        invalidation_conditions=[dict(id='report', category='manual', description=r['invalid'])] if r['invalid'] else [])
    opinions = [AgentOpinion(agent_name=build_skill_agent_name(o['skill']), signal=o['signal'],
                              reasoning=o['reason'], confidence=o['confidence']) for o in r['opinions']]
    consensus = StrategyEngine(aggregator=LocalAggregator()).process(opinions)
    facts = [SkillOpinionFact(skill_id=extract_skill_id(o.agent_name), signal=o.signal, confidence=o.confidence,
                              horizon=r['horizon'], skill_version=r['strategy']) for o in consensus.valid_skill_opinions]
    sink = SampleSink()
    SkillOpinionSampleService(repo=sink).persist(analysis_history_id=1, stock_code=code,
                                                opinions=facts, data_quality_level=r['quality'])
    samples = [{k: v for k, v in row.items() if k not in ('analysis_history_id','opinion_created_at')}
               for row in getattr(sink, 'rows', [])]
    return dict(profiles=profiles, normalized=fields['action'], planQuality=fields['plan_quality'],
                expires=expires.isoformat() if expires else None, artifact=artifact,
                synthesis=consensus.synthesis_dict, samples=samples)


class Window:
    def __init__(self, bars):
        self.bars = [Row(date=date.fromisoformat(d), close=c, high=h, low=l) for d, c, h, l in bars]

    def get_daily_on_date(self, *, code, target_date):
        if self.bars and self.bars[0].date == target_date:
            return self.bars[0]

    def get_forward_bars(self, *, code, analysis_date, eval_window_days):
        return self.bars[1:eval_window_days+1]


def outcome(service, record, days, r):
    horizon = f'{days}d'
    if days > r['elapsed']:
        return {'outcome': 'pending'}
    bars = service.stock_repo.bars[:days+1]
    if len(bars) <= days:
        return {'outcome': 'missing'}
    if horizon in SUPPORTED_OUTCOME_HORIZONS:
        row = service._evaluate_signal_horizon(record, horizon)
    else:
        direction = service._direction_for_action(record.action)
        row = BacktestEngine.evaluate_decision_signal(direction_expected=direction,
            anchor_date=bars[0].date, start_price=bars[0].close, forward_bars=bars[1:],
            config=EvaluationConfig(eval_window_days=days, neutral_band_pct=2.0,
                                    engine_version='zhishi-decision-20d')) if direction else {}
    result = row.get('outcome') or ('observe' if not service._direction_for_action(record.action) else 'missing')
    net = row.get('stock_return_pct')
    if net is None:
        net = (bars[-1].close / bars[0].close - 1) * 100
    benchmark = r['benchmark'].get(horizon)
    def touch(field, test):
        if not r[field] or not r['comparable']:
            return None
        return next((b.date.isoformat() for b in bars[1:] if test(b, r[field])), False)
    return dict(outcome=result, net=net, excess=net-benchmark if benchmark is not None else None,
                end=bars[-1].date.isoformat(), target=touch('target', lambda b, p: b.high >= p),
                stop=touch('stop', lambda b, p: b.low <= p))


class Performance:
    def __init__(self):
        self.groups = defaultdict(list)

    def list_performance_buckets(self, *, engine_version, skill_ids, **filters):
        buckets = []
        for (skill, horizon), group in self.groups.items():
            if skill_ids and skill not in skill_ids:
                continue
            statuses = [x.eval_status for x in group]
            returns = [x.directional_return_pct for x in group if x.eval_status == 'evaluated']
            buckets.append(SkillOpinionPerformanceBucket(skill_id=skill, horizon=horizon, engine_version=engine_version,
                total=len(group), **{k: statuses.count(k) for k in ('evaluated','observational','pending','unable')},
                hit=sum(x.outcome=='hit' for x in group), miss=sum(x.outcome=='miss' for x in group),
                avg_directional_return_pct=mean(returns) if returns else None))
        return buckets


def evaluate(rows):
    performance = Performance()
    windows = []
    for ix, r in enumerate(rows):
        window = Window(r['bars'])
        service = DecisionSignalOutcomeService(repo=window, signal_repo=window, stock_repo=window)
        record = Row(id=ix+1, action=r['action'], stock_code=r['id'][2:], market='cn', market_phase='unknown',
                     source_type='manual', source_agent=None, plan_quality=r['planQuality'],
                     data_quality_summary_json=None, metadata_json=None, created_at=r['anchor'])
        variants = {'original': r['action'], **{p['profile']:p['action'] for p in r['profiles'] if p['passed']}}
        for n in (1,3,5,10,20):
            outcomes = {}
            for profile, action in variants.items():
                record.action = action
                outcomes[profile] = outcome(service, record, n, r)
            windows.append(dict(key=r['key'], days=n, anchor=r['anchor'], **outcomes['original'],
                                profiles={k:v['outcome'] for k,v in outcomes.items() if k!='original'}))
        skills = SkillOpinionOutcomeService(repo=window, stock_repo=window)
        for sample in r['samples']:
            for horizon, n in SUPPORTED_SKILL_OUTCOME_HORIZONS.items():
                if n > r['elapsed'] or not r['anchor']:
                    result = Row(eval_status='pending', outcome=None)
                elif len(window.bars) <= n:
                    result = Row(eval_status='unable', outcome=None)
                else:
                    context = {'market_phase_summary':dict(market='cn', phase='postmarket', session_date=r['anchor'])}
                    history = Row(context_snapshot=json.dumps(context), created_at=datetime.fromisoformat(r['anchor']))
                    result = skills._evaluate_candidate(Row(history=history, sample=Row(**sample), horizon=horizon))
                performance.groups[sample['skill_id'], horizon].append(result)
    stats = SkillOpinionPerformanceService(repo=performance)
    weights = SkillOpinionWeightService(performance_service=stats).compute_weights(list(dict.fromkeys(k for k,_ in performance.groups)))
    return dict(windows=windows, stats=stats.get_stats(), weights=weights)


def run(op, payload):
    if op == 'analyze':
        return analyze(payload)
    if op == 'evaluate':
        return evaluate(payload['rows'])
    raise ValueError('不支持此决策操作')

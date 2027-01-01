from pathlib import Path
from types import SimpleNamespace
import json
import socket
import smtplib
import sys

import pytest

root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root/'integrations/dsa'), str(root/'research/dsa-upstream')]
import channels
from src.notification_sender import email_sender, TelegramSender, DiscordSender, SlackSender, WechatSender, FeishuSender


QUOTE = dict(code='600000', name='公开样本', date='2026-12-31', close=11.25, pct=-1.23)


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    # Count attempts even if the upstream catches exceptions.
    attempts = []

    def deny(*args, **kwargs):
        attempts.append(True)
        raise AssertionError('not a read-only conversion')

    import requests
    import src.config
    for obj, attr in [(socket.socket, 'connect'), (socket, 'getaddrinfo'), (requests.Session, 'request'),
                      (smtplib, 'SMTP'), (smtplib, 'SMTP_SSL'), (src.config, 'get_config'),
                      (email_sender.EmailSender, 'send_to_email'), (TelegramSender, 'send_to_telegram'),
                      (DiscordSender, 'send_to_discord'), (SlackSender, 'send_to_slack'),
                      (WechatSender, 'send_to_wechat'), (FeishuSender, 'send_to_feishu')]:
        monkeypatch.setattr(obj, attr, deny)
    for cls in (channels.AnalyzeCommand, channels.BatchCommand, channels.HistoryCommand,
                channels.ResearchCommand, channels.MarketCommand, channels.HelpCommand, channels.StatusCommand):
        monkeypatch.setattr(cls, 'execute', deny)
    yield
    assert not attempts


def test_original_sender_bodies_without_destinations():
    data = channels.run('preview', QUOTE)
    body = data['body']
    assert not data['sent'] and '11.25 元' in body and '-1.23%' in body
    raw = {r['channel']: r['payload'] for r in data['rows']}
    blank = SimpleNamespace(wechat_webhook_url=None)
    assert raw == {
        'feishu': FeishuSender(blank)._build_webhook_text_payload(body, {}),
        'wechat': WechatSender(blank)._gen_wechat_payload(body),
        'telegram': {'text': TelegramSender(blank)._convert_to_telegram_markdown(body), 'parse_mode': 'Markdown'},
        'discord': DiscordSender(blank)._split_discord_content(body),
        'slack': {'blocks': SlackSender(blank)._build_blocks(body)},
        'email': {'subject': data['title'], 'text': body, 'html': email_sender.markdown_to_html_document(body)},
    }
    assert '<html' in raw['email']['html'] and '600000' in raw['email']['html']
    for row in data['rows']:
        assert not row['sent'] and not row['enabled']
        assert row['bytes'] == len(json.dumps(row['payload'], ensure_ascii=False, separators=(',', ':')).encode())


def test_no_freeform_or_config():
    for patch in (dict(name='https://bad.invalid'), dict(name='<img>'), dict(date='2026-02-30'),
                  dict(close=0), dict(pct=None), dict(close=float('nan')), dict(code='sh600000'),
                  dict(receivers=['x']), dict(title='另写消息')):
        with pytest.raises(ValueError):
            channels.run('preview', dict(QUOTE, **patch))
    for op in ('configure', 'enable', 'send', 'execute', 'command'):
        with pytest.raises(ValueError):
            channels.run(op, {'text': '/status', 'token': 'no'})


@pytest.mark.parametrize('text,command,codes', [
    ('分析600000', 'analyze', ['600000']), ('/a 000001 full', 'analyze', ['000001']),
    ('/deepsearch 920001', 'research', ['920001']), ('深研 300750', 'research', ['300750']),
    ('/历史 600000', 'history', ['600000']), ('/m', 'market', None), ('大盘', 'market', None),
    ('/info', 'status', None), ('状态', 'status', None),
    ('批量 000001，600000 000001', 'batch', ['000001', '600000'])])
def test_original_commands_and_aliases(text, command, codes):
    result = channels.run('command', dict(text=text))
    assert result['command'] == command and result.get('codes') == codes
    assert bool(result.get('full')) == text.endswith('full')


def test_help_is_restricted_to_local_actions():
    result = channels.run('command', {'text': '/? a'})
    assert '/analyze 六位代码' in result['reply'] and '/a' in result['reply']
    reply = channels.run('command', {'text': '帮助'})['reply']
    assert '/batch 代码' in reply and '/ask' not in reply and '/watchlist' not in reply


def test_no_chat_mutations_or_arbitrary_args():
    for text in ('/history clear', '/历史 清除', '/history', '/watchlist add 600000', '/ask 股票',
                 '/chat 问题', '/batch', '/batch 2', '/batch' + ' 600000'*11, '/analyze', '/a 公司',
                 '/a 600000 now', '/research 600000 余额', '/status key', '/help chat', '/market\n/status',
                 '/batch http://bad', '/order 600000', '/config', '/账号', '/status'+' '*120, 1):
        with pytest.raises(ValueError):
            channels.run('command', dict(text=text))

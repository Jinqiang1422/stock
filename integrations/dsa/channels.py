"""Local projections of the pinned DSA notification and bot APIs. No transports."""
import json
import math
import re
from datetime import date
from types import SimpleNamespace

from bot.commands import (AnalyzeCommand, BatchCommand, HelpCommand, HistoryCommand,
                          MarketCommand, ResearchCommand, StatusCommand)
from bot.commands.research import _resolve_research_stock_code
from bot.dispatcher import CommandDispatcher
from bot.models import BotMessage, ChatType
from src.notification_sender import (DiscordSender, FeishuSender, SlackSender, TelegramSender,
                                     WechatSender, discord_sender, email_sender)

_CODE = re.compile(r'[034689][0-9]{5}')
_USAGE = {
    'analyze': ('六位代码 [full]', '个股收盘行情，full 展开研究指标'),
    'research': ('六位代码', '公开快照与日线研究'),
    'market': ('', '市场涨跌与行业复盘'),
    'history': ('六位代码', '最近五条公开研究归档，不查会话'),
    'batch': ('代码 代码 …', '批量研究一至十只股票，不读取自选'),
    'status': ('', '本机研究进程与队列'),
    'help': ('[命令名]', '本机命令帮助'),
}


def _preview(p):
    if (set(p) != {'code', 'name', 'date', 'close', 'pct'}
            or not isinstance(p['code'], str) or not _CODE.fullmatch(p['code'])
            or not isinstance(p['name'], str) or not re.fullmatch(r'[\u3400-\u9fffA-Za-z0-9*Ａ-Ｚａ-ｚ ·（）()\-]{1,30}', p['name'])
            or not isinstance(p['date'], str) or not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', p['date'])
            or not all(type(p[k]) in (float, int) and math.isfinite(p[k]) for k in ('close', 'pct'))
            or p['close'] <= 0):
        raise ValueError('请核对公开行情字段。')
    try:
        date.fromisoformat(p['date'])
    except ValueError:
        raise ValueError('收盘日期无效。') from None
    title = f"知势 · {p['date']} 收盘快照"
    body = (f"# {title}\n\n**{p['name']}（{p['code']}）**\n"
            f"收盘 {p['close']:.2f} 元 · 涨跌幅 {p['pct']:+.2f}%\n\n仅供本机模拟，非实时行情。")
    # Only construct payloads. The email sender combines MIME/addressing and SMTP
    # in one method, so stop at its two pure body renderers, before addressing.
    empty = SimpleNamespace(wechat_webhook_url=None)
    plain = email_sender.strip_hidden_markdown_metadata(body).strip()
    discord = discord_sender.markdown_tables_to_key_value_rows(plain, bullet='•')
    payloads = [
        ('feishu', '飞书', '文本', FeishuSender(empty)._build_webhook_text_payload(plain, {})),
        ('wechat', '企业微信', 'Markdown', WechatSender(empty)._gen_wechat_payload(plain)),
        ('telegram', 'Telegram', 'Markdown', {'text': TelegramSender(empty)._convert_to_telegram_markdown(plain),
                                              'parse_mode': 'Markdown'}),
        ('discord', 'Discord', 'Markdown 分片', DiscordSender(empty)._split_discord_content(discord)),
        ('slack', 'Slack', 'Block Kit', {'blocks': SlackSender(empty)._build_blocks(plain)}),
        ('email', '邮件', '纯文本 + HTML', {'subject': title, 'text': plain,
                                           'html': email_sender.markdown_to_html_document(plain)}),
    ]
    rows = []
    for key, label, fmt, payload in payloads:
        size = len(json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
        rows.append(dict(channel=key, label=label, format=fmt, payload=payload, bytes=size,
                         enabled=False, sent=False))
    return dict(title=title, body=plain, rows=rows, sent=False)


def _help(helper, dispatcher, args):
    commands = [dispatcher.get_command(args[0].lstrip('/'))] if args else dispatcher.list_commands()
    if len(args) > 1 or not all(commands):
        raise ValueError('请输入本机支持的命令名。')
    texts = []
    for cmd in commands:
        params, description = _USAGE[cmd.name]
        usage = f'/{cmd.name} {params}'.strip()
        if args:
            local = SimpleNamespace(name=cmd.name, aliases=cmd.aliases, usage=usage,
                                    description=description, admin_only=cmd.admin_only)
            texts.append(helper._format_command_help(local, '/').replace('**', '').replace('`', '').strip())
        else:
            texts.append(f'{usage}  ·  {description}')
    return '\n'.join(texts)


def _command(text):
    if not isinstance(text, str) or not re.fullmatch(r'[a-zA-Z0-9\u4e00-\u9fff/? ,，]{1,120}', text):
        raise ValueError('请仅输入一行本机命令和股票代码。')
    dispatcher = CommandDispatcher()
    for cls in (AnalyzeCommand, ResearchCommand, MarketCommand, HistoryCommand,
                BatchCommand, StatusCommand, HelpCommand):
        dispatcher.register_class(cls)
    message = BotMessage('local', 'preview', 'local', '本机', 'local', ChatType.PRIVATE, text)
    name, args = message.get_command_and_args(dispatcher.command_prefix)
    if not name and not text.strip().startswith('/'):
        # Other Chinese aliases such as 深研 and 历史 are slash aliases upstream.
        message.content = '/' + text.strip()
        name, args = message.get_command_and_args(dispatcher.command_prefix)
    cmd = dispatcher.get_command(name or '')
    if not cmd:
        raise ValueError('不支持此命令，请输入帮助查看本机只读命令。')
    if cmd.validate_args(args):
        raise ValueError('请提供六位股票代码。')
    # Never dispatch execute(): it can start a task, load settings or delete a session.
    result = {'command': cmd.name}
    if isinstance(cmd, HelpCommand):
        return dict(result, reply=_help(cmd, dispatcher, args))
    if isinstance(cmd, (MarketCommand, StatusCommand)):
        if args:
            raise ValueError('此命令不接受参数。')
        return result
    if isinstance(cmd, BatchCommand):
        args = re.split(r' *[,，] *| +', ' '.join(args))
        if not 1 <= len(args) <= 10:
            raise ValueError('请显式提供一至十只股票代码。')
    elif isinstance(cmd, AnalyzeCommand) and len(args) == 2 and args[1].lower() in ('full', '详细', '完整'):
        result['full'] = True
        args = args[:1]
    elif len(args) != 1:
        raise ValueError('请仅提供一只股票的六位代码。')
    analyzer = dispatcher.get_command('analyze')
    codes = list(dict.fromkeys(args))
    for token in codes:
        if not _CODE.fullmatch(token):
            raise ValueError('本机仅支持六位股票代码，不提供账户或会话操作。')
        if isinstance(cmd, ResearchCommand):
            code = _resolve_research_stock_code(token)
        else:
            code, _ = analyzer._resolve_analysis_input(token)
        if code != token:
            raise ValueError('无法核对股票代码。')
    return dict(result, codes=codes)


def run(op, payload):
    if isinstance(payload, dict):
        if op == 'preview':
            return _preview(payload)
        if op == 'command' and set(payload) == {'text'}:
            return _command(payload['text'])
    raise ValueError('仅支持公开行情模拟和本机只读命令。')

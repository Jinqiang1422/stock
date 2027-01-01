# 通知与命令（DSA 31、32）

本机看板入口 `#desk-channels`，可加股票后缀，如 `#desk-channels-sh600000`。只提供主动操作，不注册定时器，不接受发送、配置或开启渠道的请求。独立离线 HTML 不运行 Python。本组不改变现有飞书推送。

## 31 · 公开行情消息模拟

`POST /api/dsa` 使用公共版本字段和 `group: "channels"`。`op: "preview"` 只接受额外字段 `id`（如 `sh600000`）。`src/dsa/channels.mjs` 从当前版本的股票表取值，不接受自填正文、目的地址、密钥或报价。校验本机交易日历、北京时间已到收盘核验点、成交状态、正收盘价与昨收参考价、涨跌幅一致性（误差不超过 0.0001 个百分点）。只转交日期、代码、名称、收盘价和涨跌幅。历史快照明确标注日期和非实时，不能用来确认盘中触发。

`integrations/dsa/channels.py` 在项目禁网工作进程中组装固定模板。以下路径相对于 `research/dsa-upstream`，版本 `beab92d382ed545e04ca67110c50dc8254154546`。

| 渠道 | 上游 `src/notification_sender/` 复用点 | 模拟内容 |
| --- | --- | --- |
| 飞书 | `feishu_sender.py` · `FeishuSender._build_webhook_text_payload` | 无签名文本 |
| 企业微信 | `wechat_sender.py` · `WechatSender._gen_wechat_payload` | Markdown 内容 |
| Telegram | `telegram_sender.py` · `TelegramSender._convert_to_telegram_markdown` | 转义后文本和解析模式 |
| Discord | `discord_sender.py` · `markdown_tables_to_key_value_rows`、`DiscordSender._split_discord_content` | 分片列表 |
| Slack | `slack_sender.py` · `SlackSender._build_blocks` | Block Kit 区块 |
| 邮件 | `email_sender.py` 引用的 `strip_hidden_markdown_metadata`、`markdown_to_html_document` | 主题、纯文本及 HTML 源码。原 `EmailSender.send_to_email` 把收件人、MIME 和 SMTP 放在一起，因此只复用其正文渲染函数。 |

返回 `{title, body, rows, sent:false}`。每行包含 `channel、label、format、payload、bytes、enabled:false、sent:false`，字节数仅代表紧凑 UTF-8 JSON 模拟内容，不是网络报文长度或送达结果。浏览器将消息及 HTML 作为转义文本展示，不渲染邮件。未调用任何 `send_to_*`，没有目标、真实凭据或发送路径。

## 32 · 本机只读对话

`op: "command"` 只接受额外字段 `text`，限一行 120 字符。响应为 `{command,reply}`。上游 `bot/models.py` 的 `BotMessage.get_command_and_args` 解析消息；`bot/dispatcher.py` 的独立 `CommandDispatcher.register_class/get_command` 只注册下表中的 `bot/commands/` 原始类，保留其名称、别名和参数校验。不会调用全局分发器或可能开启线程、提交任务、查询配置、推送、读取或删除会话的 `execute()`。示例按钮填入命令后仍需点「查询」。

| 命令示例 | 上游文件与类 | 本机执行口径 |
| --- | --- | --- |
| `/analyze 600000`、`分析600000` | `analyze.py` · `AnalyzeCommand.validate_args`、`_resolve_analysis_input` | 六位沪深京代码，收盘价、涨跌幅及成交额；加 `full`、`详细` 或 `完整` 展开研究。 |
| `/research 600000` | `research.py` · `ResearchCommand`、`_resolve_research_stock_code` | 行业相对涨跌、换手率、PE、PB；快照日线匹配收盘日及价格时用 `src/model.mjs` 的 `adjusted` 和 `src/lens.mjs` 的 `indicators` 算前复权 5/20 日涨跌及 MA20。缺日线不联网补取，不生成模型结论。 |
| `/market`、`大盘` | `market.py` · `MarketCommand` | 有效成交样本涨平跌、覆盖、个股成交额合计（不叠加指数）、同日收盘指数和 `sectorStats` 行业均涨幅前三，行业至少 5 只。 |
| `/history 600000` | `history.py` · `HistoryCommand` | 只读 `src/research-history.mjs` 形成的 `data/research-signals.json` 最近五条匹配的公开研究样本；剔除未来和同日已撤销或决策版本不匹配的记录。无记录不补造。预览服务不读取正式归档。不是个人保存的报告或会话，不支持 `clear`。 |
| `/batch 600000 000001` | `batch.py` · `BatchCommand` | 必须显式提供 1–10 个代码，支持空格及中英文逗号，去重后逐只研究，不采用上游默认读取私人自选的语义。 |
| `/status` | `status.py` · `StatusCommand` | 查询前本机研究进程和在途任务数（包括排队），不返回配置或其他任务内容。 |
| `/help`、`/help a` | `help.py` · `HelpCommand._format_command_help` | 帮助列表与本机限定用法，单项帮助复用上游格式。 |

不提供公网机器人、自由聊天、账户、交易、模型、外部行情请求或任意命令执行。页面最多保留最近 10 条，清空只改本页显示，不在服务端保存对话。诊断页入口和正式服务重启由集成方负责。

## 独立验证

只用合成快照和内存归档，不操作正式账户、配置或通知。

- `node --test tests/dsa-channels.test.mjs`：6 项通过，含项目 `createBridge` 实际工作进程、原始命令、行情核验、归档隔离、拒绝额外字段与危险命令。
- `data/dsa/venv/Scripts/python.exe -B -X utf8 -m pytest -p no:cacheprovider -q tests/dsa/test_channels.py`：14 项通过，逐渠道对照原始输出；拦截网络、SMTP、真实发送、配置读取及原命令执行入口。第三方 `exchange_calendars` 有一条 NumPy 弃用警告。
- `node tests/ui/dsa-channels.cjs`（已提供 Playwright 与 Edge 的环境）：390px 独立页面通过，六种载荷、邮件源码、错误提示、七个命令示例、拒绝清除会话、清空本页与横向溢出检查；测试页面通过内存绑定调用真实 Node/Python 链路，浏览器未请求网络。

未测试真实投递、外部平台接入、模型调用或正式账本；这些操作不属于本组实现范围。

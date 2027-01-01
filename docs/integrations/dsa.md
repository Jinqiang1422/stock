# 知势 × Daily Stock Analysis：36 项验收与维护

验收日 2027-01-01（北京时间，休市）；行情截至 2026-12-31 收盘，下一交易日按项目日历为 2027-01-04。以下验证的是软件和数据链路，不是投资收益。入口仍为 [本机知势](http://127.0.0.1:5188/)，无需第二个看板。

**可直接开始的流程**：选股 → 条件选股 → [多策略选股](http://127.0.0.1:5188/#desk-screen) → 运行筛选 → 展开逐股因子、风险和淘汰过程 → 前 N 名批量研究 → 本机摘要 → 主动保存。保存后可对照同股报告、导出或带入决策草稿。该草稿未保存前不产生信号；没有评分的摘要须自行核验，不能当成模型结论。

## 逐项验收

“原始状态”指本次接入前的知势。✅ 表示表内所述范围已验证，不意味着已接通每个上游提供商。🟡 表示分项仍有缺口或需授权。路径相对固定版 DSA 根目录，`S/` = `src/services/`，`Q/` = `src/services/screening/`，`P/` = `data_provider/`。下方入口名与看板一致。

|编号|功能名称|原始状态|完成状态|上游源码位置与调用|知势使用入口|验证结果|剩余限制|
|---|---|---|---|---|---|---|---|
|01|多策略量化选股|已有不同口径的精选、AI、技术与成长|✅ 已直接复用|`Q/pipeline.py:screen`、`filter.py`、`scorer.py`、`risk.py`|选股 → 多策略选股|10 个 A 股模板与原函数对照；实测 5,587 只|收盘口径，需日线的模板只复核原上限内候选；不替代精选|
|02|策略模板|无 DSA 模板|✅ 已直接复用|`Q/strategies/*.yaml`、`strategy.py:load_all_strategies`|多策略选股 → 原始 YAML / 编辑|读到 12 份；改参、版本冲突、恢复通过|编辑限现有数值项；2 个美股模板只读|
|03|AI 重排|无独立重排|🟡 等待用户确认|`Q/ranker.py:rank_candidates_with_metadata`|多策略选股 → 调用模型重排|固定响应下分数一致，缺项拒绝并保留原排名|仅当前批次前 10 名内；未实际调用付费或额度服务|
|04|单股核验|已有个股投研|✅ 已直接复用|`Q/filter.py:check_hard_filters`、`daily.py:compute_daily_features`、`risk.py:apply_risk_overlay`|多策略选股 → 单股条件核验；同股快捷入口|公开样本 000001 成功核验 10 策略，包含日线|通过硬条件不意味横截面入选|
|05|筛选历史|仅原策略归档|✅ 已适配集成|`Q/factor_mapping.py:screen_result_to_pool_run`、`filter.py:hard_filter_waterfall`|多策略选股 → 筛选历史与对比|历史查看、双记录差集、并发与删除保护|本机最多 100 次，满后需主动清理；不回填旧日期|
|06|批量分析|单股为主|✅ 已适配集成|`Q/pipeline.py` 候选，知势 `src/dsa/deep.mjs:processJob`|筛选结果 → 前 N 名；自选 → 深度与历史|实际前 2 名摘要、保存、导出通过|一次最多 10 只，串行，可取消、重试；未保存任务重启丢失|
|07|ETF 轮动|仅动量观察|✅ 已直接复用|`S/etf_rotation_service.py:RotationParams/load_closes/run_backtest/factor_snapshot/parameter_sweep/compare_strategies`|选股 → 策略复盘 → ETF 轮动|4 组参数及净值、权重、交易日期对照通过，真实两只 ETF 各 727 根|仅可确认前复权的境内 ETF，缺源时可能缩短区间；非真实成交|
|08|多 Agent 投研|已有六维复核和问答|🟡 部分完成|`src/agent/protocols.py:AgentOpinion`、`disagreement.py:build_agent_disagreement_summary`|深度与历史 → Codex 多角色深度|测试替身验证 5 次独立请求、1 次综合和分歧；原函数对照一致|未跑真实模型；非上游全工具自治编排，角色只读同一份公开证据|
|09|策略观点共识|原有规则对照|✅ 已适配集成|`src/agent/skills/engine.py:StrategyEngine.process`、`aggregator.py:SkillAggregator`|选股 → 决策跟踪 → 独立观点|登记后可见收敛结果与理由；不以命中数表示概率|仅分析录入的观点，不自动推演独立意见|
|10|历史权重|已有信号统计|🟡 部分完成|`S/skill_opinion_{sample,outcome,performance,weight}_service.py`，`persist`、`_evaluate_candidate`、`get_stats`、`compute_weights`|决策跟踪 → 核验当前股|上游权重测试与未成熟样本检查通过|只按同股已记录样本计算，无足量实盘样本或跨股统计，不回写历史权重|
|11|三种风格|无同源重评|✅ 已直接复用|`S/decision_signal_reassess_service.py:reassess`、`decision_profile_policy.py`|决策跟踪 → 预览风格|原报告并排重评，保留高分“观察”原意|风格是对照，不修改偏好|
|12|决策信号中心|仅原有信号归档|✅ 已适配集成|`S/decision_signal_extractor.py:build_decision_signal_payload_from_report`、`decision_signal_service.py`|决策跟踪；深度与历史 → 转入决策草稿|八种动作、状态和反馈入口；预览登记、草稿版本拒绝通过|按保存时间起算，最多 500 条；不下单，不自动写入模型建议|
|13|决策后验|已有正式策略表现|🟡 部分完成|`S/decision_signal_outcome_service.py:_evaluate_signal_horizon`、`src/core/backtest_engine.py:evaluate_decision_signal`|决策跟踪 → 历史与复盘|1/3/5/10 日原服务，20 日用同一上游引擎；缺日、未成熟、沪深 300、触价保护通过|当前股逐条展示市场环境，不是跨市场分组研究；复权不可比时不判触价|
|14|投资逻辑与失效|已有持仓理由|🟡 部分完成|`S/research_artifact_service.py:build_research_artifact`|决策跟踪 → 观点分歧、共识及结构化逻辑|支持、反证、风险、催化和失效字段进入结构化对象|证据由用户核验，不自动关联或重写原买入理由|
|15|历史报告和会话|原会话为临时记录|✅ 已适配集成|`S/report_renderer.py`、本机 `deep.mjs`、`src/feishu.mjs:encryptedStore`|自选 → 深度与历史|同股双报告对照、保存、查询、回填草稿实测；聊天恢复仅载入文本|最多 200 份；原模型上下文不会跨配置自动外发；未实测联网续问|
|16|筹码分析|强势启动标为未核验|🟡 部分完成|`P/chip_estimate.py:estimate_chips`、`baostock_fetcher.py:get_chip_distribution`、`chip_history.py`|自选 → 筹码与资金 → 筹码估算|备用源 969 个交易日，末日与收盘价匹配；展示 70%/90% 区间、集中度、获利比例|仅估算区间，无真实密度图；北交所不支持。原策略的百分比宽度分母未明确，不能直接判定通过|
|17|历史与行业资金|已有盘中采样|🟡 部分完成|`P/fundamental_adapter.py:AkshareFundamentalAdapter.get_capital_flow`|筹码与资金 → 历史资金 / 按行业汇总全市场|60 条历史；5,580 只同日匹配，128 个行业|缺历史买入总额及板块变化；按知势行业汇总与上游板块口径不同，不补造盘中记录|
|18|龙虎榜|无独立查询|🟡 部分完成|`P/fundamental_adapter.py:get_dragon_tiger_flag`，东财公开明细|筹码与资金 → 龙虎榜|样本返回 29 条历史记录，展示日期、原因及买卖净额|不是最近 20 日上榜 29 次；无完整席位或机构身份验证|
|19|资讯聚合|原有个股新闻与公告|✅ 已适配集成|`S/intelligence_service.py:IntelligenceService`、`src/repositories/intelligence_repo.py:upsert_items`|今日 → 财经资讯|RSS 解析、重复和危险 XML 拒绝通过|手动采集，最多保留 300 条；非全部外源联网验证|
|20|来源配置|固定来源|🟡 部分完成|同上，`_parse_feed`、`_parse_newsnow_payload`|财经资讯 → 来源|有启停、测试、来源模板及手动导入，拒绝任意网址|最多 20 个；未开放任意 URL、自动抓取|
|21|宏观|已有部分全球观察|🟡 部分完成|`src/agent/tools/fxmacrodata_tools.py:build_fxmacrodata_tools`|财经资讯 → 宏观|美元通胀实取 1 条历史、12 条日历|美元通胀、就业、GDP 部分字段；未实现完整宏观数据库|
|22|海外舆情|已有独立 X 观察|🟡 外部依赖未配置|`S/social_sentiment_service.py:get_social_context`|财经资讯 → 授权数据导入|仅允许美股代码、授权确认和有时间戳的导出|无实际授权源或联网验证，不能用于 A 股推荐|
|23|多账户|原有单一持仓账本|✅ 已适配集成|`S/portfolio_service.py:PortfolioService._replay_account`|持仓 → 资金账户|合成账户分账、合并、未初始化验证通过|独立人民币 A 股账，不迁移原持仓|
|24|资金流水|无完整现金余额|✅ 已适配集成|同上，现金、费用及净资产回放|资金账户 → 期初与资金|缺现金保持未知，入金不算收益|须确认期初，不推算冻结和交收|
|25|公司行为|无独立处理|✅ 已适配集成|`S/portfolio_service.py:_replay_position_quantities/_replay_account`|资金账户 → 公司行为|分红、送转、拆股与同日顺序验证|人工核对税费和到账日，不支持零碎股|
|26|券商 CSV|原有通用导入|✅ 已直接复用|`S/portfolio_import_service.py:DEFAULT_PARSER_SPECS/parse_trade_csv`|资金账户 → 券商导入|华泰、中信、招商合成 GBK 样本及冲突、重复、确认令牌测试通过|未导入私人真实文件；单批至多千行，确认后暂无撤销|
|27|成本方法|原账本原口径|✅ 已直接复用|`S/portfolio_service.py:_replay_account` 的 `avg/fifo`|资金账户 → 成本对照|加权与 FIFO 回放通过|不切换正式账本成本|
|28|组合风险|原有持仓风险|🟡 部分完成|`S/portfolio_risk_service.py:PortfolioRiskService`、`portfolio_alerts.py:evaluate_portfolio_risk_alert`|资金账户 → 风险、净值|集中度、浮亏、回撤及缺价场景通过|仅确认时记录净值，相关性与回撤依赖积累，不补造历史|
|29|动态预警|原有盯盘和卖出提醒|🟡 部分完成|`S/portfolio_alerts.py:expand_symbol_targets`、`alert_service.py:AlertService`|自选 → 盯盘预警 → 批量预警|动态名单、时段边界、冷却和过期报价用合成时钟验证|新建暂停；自选需页面打开，5 分钟仅原持仓已确认信号。休市未验实时触发|
|30|模拟预警|原有部分检查|✅ 已适配集成|`S/alert_service.py:_evaluate_price/_evaluate_price_change`|批量预警 → 模拟|边界及不保存、不消耗冷却测试通过|非真实推送，缺观测则跳过|
|31|多渠道|已有飞书|🟡 部分完成|`src/notification_sender/*_sender.py`，详见渠道说明|今日 → 通知与命令 → 消息模拟|飞书、企业微信、Telegram、Discord、Slack、邮件六种格式测试|仅模拟，未接入新渠道发送、目标、密钥或回执|
|32|双向机器人|无公网机器人|🟡 部分完成|`bot/dispatcher.py:CommandDispatcher`、`bot/commands/`|通知与命令 → 只读命令|命令解析、私有信息隔离及无发送测试通过|本机交互，无公网回调和外部机器人|
|33|数据诊断|已有采样及归档检查|🟡 部分完成|`S/data_capability_service.py:DataCapabilityService.get_overview`、`src/notification_capabilities.py`|今日 → 数据检查|依赖、来源目录、本机收盘、采样和归档入口可用|不是全源连通性检测；模块成功失败时间仅当前进程|
|34|模型用量|已有 Codex 接口|🟡 部分完成|保留 `src/codex.mjs:createCodex`，不接管上游模型配置|数据检查 → Codex 用量|测试事件验证实际返回的 Token、耗时和隐私；未调用真实模型|本进程最近 200 次，未返回的费用不可核算；模型在 Codex 侧选择|
|35|导出分享|已有离线看板|✅ 已适配集成|`S/report_renderer.py:render('brief',…)`、本机浏览器绘图|深度与历史 → Markdown、PNG、复制|公开样本下载两种文件成功，保留离线导出|PNG 为知势摘要图；上游动作冲突时不用该简报；不导出会话|
|36|多市场兼容|A 股及部分海外观察|🟡 部分完成|`S/market_symbol_utils.py`、`stock_code_utils.py`、`P/base.py:DataFetcherManager`、`src/core/trading_calendar.py`|ETF 轮动 → 多市场代码核验|内地、港、美、日、韩、台、澳证券代码和日历测试|境外仅核对代码、日历和候选提供商，未开放完整海外投研|
## 源码复用与差异

- 固定 [ZhuLinsen/daily_stock_analysis](https://github.com/ZhuLinsen/daily_stock_analysis/tree/beab92d382ed545e04ca67110c50dc8254154546) 的 `beab92d382ed545e04ca67110c50dc8254154546`。源码归档 SHA-256 `04941a7005c905aef9a88a78e57f5426d908f9bba95cace4b7bbd4026aa10186`。原始源码放在本机 `research/dsa-upstream/`，没有修改原算法或原 YAML，也没有启动 DSA 的 Web、数据库、机器人或自动任务。保留 [MIT](../../integrations/dsa/LICENSE)、[第三方声明](../../integrations/dsa/THIRD_PARTY_NOTICES.md)、[AlphaSift Apache 2.0](../../integrations/dsa/AlphaSift-LICENSE)。本地安装目录、依赖环境和运行资料不进入版本库。
- 模板：`balanced_alpha`、`blue_chip_income`、`capital_heat`、`dual_low`、`low_volatility_quality`、`momentum_quality`、`oversold_reversal`、`quality_value`、`shrink_pullback`、`volume_breakout` 可用于 A 股；`us_liquid_momentum`、`us_momentum_quality` 保留原文，未接美股筛选。参数单独版本化，不覆盖原件。
- 对应表中功能，十个分组 `screen / deep / rotation / decisions / chips / feeds / accounts / alarms / channels / health` 分别由 `src/dsa/<组>.mjs` 处理输入及本机存储，`integrations/dsa/<组>.py` 注入上游所需数据，`public/dsa/<组>.js` 按需显示。统一入口 [api.mjs](../../src/dsa/api.mjs) 校验分组、快照和重复任务；沿用本机同源检查。前端使用现有导航和股票选择器，无 iframe。
- [bridge.mjs](../../src/dsa/bridge.mjs) 只启动固定的 [worker.py](../../integrations/dsa/worker.py)，串行 JSONL，最多 8 个在途任务，单次计算超时和空闲退出均为 90 秒。脚本启动核对源码指纹，Python 审计钩子限制联网、外部命令和 `.env` 读取；这不是操作系统级沙箱。例外是 [bao.py](../../integrations/dsa/bao.py) 一次性公开行情查询，只接收证券代码和日期，不接收账户资料。该适配器在本次调用内观察末日原价核对收盘价，不改估算公式。
- 原 `pipeline.screen` 没有传入本机快照和个人模板的接口；在串行任务作用域内临时注入快照和模板、观察过滤过程，结束时还原。原始策略的过滤顺序、因子、风险扣分保留。与相同输入直接调用上游相比，测试样本的入选数组、过滤数量相同；因数据源、时间、缺失字段可能不同，不能推论独立运行两套系统必然同股同分。单股核验不伪造横截面排名。
- ETF 的信号日、成交日、权重和净值曲线在相同测试输入下与原版一致；未使用未复权报价填空。原 DSA 决策后验只列 1、3、5、10 日，第 20 日仅用同一 `BacktestEngine` 扩展窗口。买入/加仓评上涨，持有评未跌，降仓/卖出/回避评未涨，观察/预警不算方向命中。绝对触价要求记录时收盘与同口径序列相符；日线同时触及两条线不能判定先后。未到期、缺交易日、缺基准分别处理；没有拿未来信息模拟过去的观点。
- 上游评分提取有时与原动作不同，故重评并列展示，后验保留原始动作；简报渲染不一致时保留研究原文。未引入第二套模型配置和工具权限：重排仅替换模型传输，原排序解析、评分和覆盖检查保留。多角色研究由知势串行调用，复用分歧汇总。上游持久化、机器人执行和通知发送与现有安全边界不相容，替换为本机加密文件、只读命令及模拟。资讯去重复用上游仓储和内存 SQLite；网络入口为指定来源，不接受用户任意 URL。账户、预警、通知的详细对应关系见 [账户](accounts.md)、[预警](alarms.md)、[渠道](channels.md)。

## 使用与数据边界

1. **选股与回测**：[多策略选股](http://127.0.0.1:5188/#desk-screen) 展开 YAML 查看条件；选股历史选择两次运行查看差集；单股核验适合查失败和缺失条件。[ETF 轮动](http://127.0.0.1:5188/#desk-rotation) 输入逗号分隔的代码、观察天数、成本和调仓周期，先看覆盖和警告再看曲线。策略测试不控制真实资金。
2. **研究及跟踪**：[深度与历史](http://127.0.0.1:5188/#desk-deep) 默认本机摘要，每股按需查询公开资料。主动选单次 / 多角色后每股分别最多调用 1 / 6 次，重排另用一次，连接测试也会消耗额度。只使用现有 Codex 模型，不需要 Ollama 或新增模型密钥。费用未知，不显示为 0。会话须主动保存，恢复会话本身不发送。分享不导出聊天或私人交易数据。[决策跟踪](http://127.0.0.1:5188/#desk-decisions) 可登记原观点、附依据、选择周期、对照风格、记录反馈并复核。例：2027-01-01 登记按项目日历以 1 月 4 日首个收盘锚定，1 日结果最早 1 月 5 日收盘后再看。
3. **数据与资讯**：[筹码与资金](http://127.0.0.1:5188/#desk-chips) 四个按钮分别查询。上游集中度为（上沿－下沿）/（上沿＋下沿），页面另列 90% 区间价差（元），不是“真实筹码集中在该区的比例”。强势启动中的 20% / 15% 口径未证明一致，维持“未核验”。资金净流入不等于买入额，也不能确认机构身份。[财经资讯](http://127.0.0.1:5188/#desk-feeds) 先测试来源，启用后手动采集。新请求可能访问腾讯、东财、证券宝、NewsNow、预设 RSS 或 FXMacroData；不向这些来源提交账本、余额或会话。社交数据仅接受自行授权的美股导出，未购买服务。
4. **账户与预警**：[资金账户](http://127.0.0.1:5188/#desk-accounts) 仅在需要独立核算时建立，须确认现金；提交前先预览，确认令牌有效 5 分钟。未验证私人实单，不建议直接整本导入。[批量预警](http://127.0.0.1:5188/#desk-alarms) 先模拟再启用，启用后才记录；15 秒检查不是 15 秒刷新行情。浏览器自选只在此页打开时参与。没有开启新增外部通知、真实交易、机器人回调或资讯自动采集。
5. **诊断**：[数据检查](http://127.0.0.1:5188/#desk-health) 展示收盘、归档、采样、回测和当前进程记录。点击“检查上游依赖与可选来源”可检查 Python；目录中有提供商不表示已连接。[通知与命令](http://127.0.0.1:5188/#desk-channels) 仅作本机预演。离线页对这些功能给出启动本机看板提示。

正式选股、仓位档位、提醒阈值、原账本成本法和交易路径未接入 DSA 输出。验收前后既有加密文件哈希一致，未创建新的正式账本或研究记录。新增持久化调用现有 Windows 当前用户 DPAPI，预览环境仅在内存试算。生成文件、上游源码、测试日志与数据均未放入 Git 软件清单。

## 测试、性能和运行情况

|检查|结果|
|---|---|
|开发前与最终 Node|277 通过 → 302 通过；最终 0 失败、0 跳过|
|新增 Python 适配|59 通过，0 失败；44 条第三方日期/时间类型弃用警告|
|固定上游原用例|94 + 182 = 276 通过，0 失败，6 条警告；是下列选取套件，不是上游全部测试|
|浏览器|18 组隔离验证通过；正式模式另测 10 页，390 和 1280 像素，首页无 DSA 请求。隔离环境额外跑过真实候选、两份本机摘要、保存、同股报告比较、草稿带入、Markdown/PNG 下载、筹码及资金 4 种查询|
|真实公开数据|000001 单股 10 模板约 3.34 秒含冷启动。`balanced_alpha` 5,587 只 → 5 个研究候选，量比缺 10 只；首次 1.31 秒、重复 0.26 秒。510300 / 510500 三年请求各 727 根前复权日线、19 次模拟调仓，约 5.41 秒。不是荐股或收益验证|
|来源异常|东财原始日线和板块请求本次未成功。证券宝备用估算、按全市场快照匹配后汇总知势行业分别验证；后者须手动点“按行业汇总全市场”。缺口未当作 0|
|构建及正式服务|`node server.mjs --build` 成功。离线文件 1,326,757 字节，检查快照及回测 JSON 无账户、会话、配置密钥等私有字段，另有敏感哨兵回归。核验旧进程后以绝对路径正式重启；首页及 `/api/status` 均 200，`exportPending=false`，归档状态正常，启动错误日志为空|
|正式辅助模块|Python 3.12.16，按需启动；首次来源目录 3,496 ms、14 项，模板目录 196 ms、12 项，510300 识别 316 ms。一次启动复用三个请求。实际加载新增页面后 Windows Python 转发器和子进程工作集分别约 3.4、182.6 MiB，累计 CPU 约 0.02、4.95 秒；工作集可能含共享页，非独占内存|

同机相同预览脚本：探测 TCP 后先读一次，再取 10 次热读中位；单轮小样本，不代表交易时段稳定分位或加速承诺。以下是 **未加载 Python** 的 Node 基线，非上表按需运行峰值。

|测量|接入前|接入后|
|---|---:|---:|
|启动至 TCP 可用|627 ms|616 ms|
|首页冷读|166.80 ms|190.98 ms|
|首页热读中位|0.925 ms|0.813 ms|
|首页字节数|232,255|233,985|
|状态接口热读中位|0.289 ms|0.219 ms|
|资金接口热读中位|0.400 ms|0.239 ms|
|进程累计 CPU|0.609 s|0.531 s|
|Node 工作集|93,372,416 B|89,153,536 B|

首次首页读取多约 24 ms，首页增加 1,730 字节。不能据热读改善断言整体性能提升。原资金、持仓、早报、检查点、归档、策略扫描等调度仍保留；休市不能验证下一交易日连续采样、真实预警或真实发送。未做真实模型请求、付费授权接入或真实账本写入。

## 安装、验证、升级和回退

本次环境 Windows、Node 24.24.0、Python 3.12.16。独立环境锁见 [requirements.lock](../../integrations/dsa/requirements.lock)。新机器以 Python 3.12 运行第一行；现有机器通常从第二行开始。`pip check` 检查已装包兼容性，不是全模块运行证明，因此还要跑适配和原算法对照。

```powershell
py -3.12 scripts/setup-dsa.py --install
$py = (Resolve-Path 'data/dsa/venv/Scripts/python.exe').Path
& $py scripts/setup-dsa.py
node --test tests/*.test.mjs
& $py -B -X utf8 -m pytest -q -p no:cacheprovider tests/dsa
Push-Location research/dsa-upstream
try {
  & $py -B -X utf8 -m pytest -q -p no:cacheprovider tests/test_data_capability_service.py tests/test_screening_ranker.py tests/test_report_renderer.py
  & $py -B -X utf8 -m pytest -q -p no:cacheprovider tests/test_chip_estimate.py tests/test_decision_signal_extractor.py tests/test_decision_signal_outcome_service.py tests/test_etf_rotation_quant.py tests/test_intelligence_service.py tests/test_skill_opinion_weights.py tests/test_portfolio_alerts.py
} finally { Pop-Location }
node server.mjs --build
```

- 浏览器验证需本机 Playwright 和 Edge。另开终端，`$env:PORT='5219'; node server.mjs --preview`；测试终端设置同一 `PORT` 并确保可解析 Playwright，执行 `node tests/ui/dsa.cjs`。公开联网专项需明确设置 `$env:DSA_PUBLIC_TEST='1'` 再运行 `node tests/dsa-public.cjs`，限预览、当期至少两只候选且来源可用；不能对正式服务执行写入测试。
- [维护脚本](../../scripts/setup-dsa.py) 不跟踪 main，不自动升级。`& $py scripts/setup-dsa.py --compare <已解压候选根目录>` 只读列出受检源码/模板差异，不导入候选；当前目录自比 0 差异。候选版本须在无私人数据的独立副本核实许可、归档 SHA-256、受检源码指纹和依赖，审查改动后再更新脚本常量与锁文件；运行上述测试、样本对照、离线和浏览器检查，确认兼容后再换正式版本。不要只改指纹绕过失败。
- 应急关闭：启动前设置 `ZHISHI_DISABLE_DSA=all` 或逗号分隔分组名并按项目规则重启。恢复时解除变量并重启。版本回退须一起恢复先前验证的适配代码、固定脚本、源码目录和依赖锁；若环境需重建，先保留原环境及所有 `*.local`，在空安装路径按原固定版本执行安装。不要覆盖账本、清空 `data` 或直接替换未验证的个人数据格式。仍使用原双击脚本打开已运行的看板，重启按项目 `AGENTS.md` 进行。

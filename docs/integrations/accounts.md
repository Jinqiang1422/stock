# 独立账户与核对（DSA 23–28）

独立账户页面已隐藏，保留后台接口和已有数据。以下说明原有操作及校验规则。先新增账户，再明确确认首笔交易前的期初现金。只记人民币普通 A 股成交，单位为元、股。未初始化不估算现金。原持仓、手记、导入、策略和提醒均不读写。数据与历史点只在用户确认后通过 `storage('dsa-accounts')` 整体保存。预览服务仅使用内存。

## 上游映射

固定源 `beab92d382ed545e04ca67110c50dc8254154546`。相对路径均从上游根开始。`integrations/dsa/accounts.py` 直接导入原模块，不启动 `api/v1/endpoints/portfolio.py` 或上游数据库。

| 项 | 上游调用 | 本机处理 |
| --- | --- | --- |
| 23 多账户 | `src/services/portfolio_service.py` 的 `PortfolioService._replay_account` | `Ledger` 只投影所选账户的已确认流水。合并按人民币相加。任一账户现金未知则合计现金、资产待核验。 |
| 24 资金 | 同一回放的 `total_cash`、`total_equity`、费用和税 | 每笔展示现金变动和余额。净损益为资产减期初及外部净流入。现金更正视作外部流量。额度沿用知势持仓页算法，不扣未记录的委托冻结。 |
| 25 公司行为 | `PortfolioService._replay_position_quantities` 和 `_replay_account` 的 `cash_dividend`、`split_adjustment` | 生效日先现金、再分红、再送转拆股、最后成交。每股实收金额按生效前股数计算，送转用总倍数。同日同股同类拒绝重复，不处理零碎股。 |
| 26 对账 | `src/services/portfolio_import_service.py` 的 `DEFAULT_PARSER_SPECS`、`_read_csv`、`parse_trade_csv` | 华泰、中信、招商三套。按表头匹配，平分须手选。补名称、成交额核验。同日同编号相同成交跳过，冲突或缺号疑似重复拒绝。避免调用写入 SQL 的 `commit_trade_records`。整批核验失败不保存。 |
| 27 成本 | `PortfolioService._replay_account(cost_method='avg' / 'fifo')` | 两次独立回放，默认加权。买入含费税，卖出扣费税。分红单列现金，不改成交损益。 |
| 28 风险 | `src/services/portfolio_risk_service.py` 的 `_build_concentration`、`_build_sector_concentration`、`_build_drawdown`、`_build_stop_loss` 和 `src/services/portfolio_alerts.py` 的 `evaluate_portfolio_risk_alert` | 注入本机行业、净值及默认加权成本的预计算报告，禁联网上游估值和补历史。单股、回撤、亏损线取上游默认 35%、15%、10%。股票仓位 80% 为本页模拟值，不是开仓线。仅在确认时记录模拟触发，不发送通知。 |

## 数据和限制

- 使用快照日未复权收盘价，停牌或缺价不按零元计，相关仓位、损益及集中度待核验。市场只统计沪深京合计，币种仅人民币。`src/lens.mjs` 的 `correlation` 使用已记录持股涨跌幅，前 60 只持股最近 20 个共同记录日，至少 15 个有效样本。
- 确认记账或主动记录快照时按日保存，未确认仅试算。合并视图仅用共同有效观测日。首个正资产点归一，之后净值乘以本期资产除以上期资产与区间外部净流入之和，按区间初出入金近似，不是精确时加权收益。分母非正则重新起算。180 日内不足两点不报回撤。补录影响的旧快照标失效，不用当日行情补历史。
- 不自动获取除权公告。需自行核对权益登记、到账日、分红税和券商成交顺序。对账单按日期及文件内顺序回放，不验证券商可卖量、交收及冻结。无费税列时上游先按零试算，页面须额外勾选已核实缺项为零，服务端复核后才可写入。每批最多 1,000 行，单账户最多 10,000 条流水。暂无撤销入口。
- `src/dsa/accounts.mjs` 的 `overview` 只读。`preview` 返回待核验结果和五分钟一次性令牌。`confirm` 只接收令牌和明确确认标记，复核快照版本和账户摘要，单进程串行保存，不信任客户端回传的余额。未启动自动任务。

## 验证

从项目根目录运行 `data/dsa/venv/Scripts/python.exe -B -m pytest tests/dsa/test_accounts.py -q -p no:cacheprovider`，6 项通过。覆盖三套 GBK 模板、重复和坏行、两种成本、合并、出入金、回撤、分红送转同日顺序、超卖和缺价。`node --test tests/dsa-accounts.test.mjs` 3 项通过，覆盖真实 Python 导入、未初始化、并发确认和过期预览。`node tests/ui/dsa-accounts.cjs` 通过。使用 Playwright、无头 Edge 及实际 Python 适配器，在 390 像素宽独立页面验证预览取消、开户、初始化、CSV 导入、转义及风险、净值、流水切换。全部使用合成数据和内存存储。未接触正式账户或正式服务。公共路由、导航、离线构建和启动由主集成方验证。

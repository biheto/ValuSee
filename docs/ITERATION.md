# 可信决策与价格事件可靠性迭代 — 2026-11-12

## 已实现

1. 同款身份规则独立到 `identity.py`：品牌不再单独构成身份；SKU 限定平台；规格冲突优先；缺失关键证据返回 `uncertain`。
2. `reporting.py` 校验精确 JSON 结构、候选编号及证据 ID。模型选择证据，程序渲染价格、同款、风险等事实；不可信自由文本不进入最终购买报告。
3. `price_policy.py` 统一历史价格、商品详情及监控证据筛选：用户、SKU、版本、地区、会员资格、确认状态、异常状态和有效期。历史缺失确认状态的旧快照不会自动获得信任；需要重新确认。监控默认只使用 72 小时内的有效快照。
4. `price_events.py` 负责事务 Outbox、按快照 ID 定向消费、数据库幂等收据、按事件补偿、通知投递租约。快照和 Outbox 同事务；检查结果、提醒、业务统计事件同事务。乱序事件不能覆盖较新的当前价格；中间低价事件不会因后续涨价而被全量“取最新”扫描覆盖。
5. 重试／死信转发启用 Publisher Confirm 和 mandatory；确认转发前不 ACK 原消息。进程崩溃导致未 ACK 消息可以重投，重复投递不重复产生站内提醒。
6. 外部通知失败不被站内成功掩盖，投递队列保留补偿机会。Webhook/SMTP 的“发送成功后、记录成功前崩溃”仍可能重投；外部接收方应使用 notification_id 幂等，不能宣称任意外部系统 exactly-once。
7. 新增独立测试运行器、真实 PostgreSQL／RabbitMQ 集成验收与 CI；补齐报告注入、错误同款、跨用户价格、异常价、并发去重等回归。

## 本地验收

```powershell
python -m pip install -c security-constraints.txt -e ".[dev]"
python scripts/verify_iteration.py -q
npm --prefix web ci
npm --prefix web run build
```

测试运行器使用临时工作目录、独立数据库和不存在的 `APP_ENV_FILE`，无需读取开发者模型配置。Windows 可使用项目已安装依赖的 `.venv313/Scripts/python.exe`。

真实依赖测试仅针对一次性容器（不要指向生产服务）：

```powershell
docker run --detach --rm --name valuesee-iteration-pg --publish 127.0.0.1:15438:5432 --env POSTGRES_DB=iteration_test --env POSTGRES_USER=iteration --env POSTGRES_PASSWORD=iteration-test-only pgvector/pgvector:pg17
docker run --detach --rm --name valuesee-iteration-mq --publish 127.0.0.1:15678:5672 rabbitmq:4.1-management-alpine
$env:ITERATION_PG_URL='postgresql://iteration:iteration-test-only@127.0.0.1:15438/iteration_test'
$env:ITERATION_MQ_URL='amqp://guest:guest@127.0.0.1:15678/%2F'
python scripts/verify_iteration.py -q
docker stop valuesee-iteration-pg valuesee-iteration-mq
```

测试主动限制 RabbitMQ 主机和端口，仅清理上述测试 Broker 的队列。PostgreSQL 用例使用唯一业务 ID，并验证事务回滚与四线程重复消费。

浏览器测试支持 `E2E_API_PORT`、`E2E_WEB_PORT`、`PYTHON_BIN`、`VALUSee_DATA_DIR`、`VALUSee_SQLITE_PATH`，可避开已有本地服务。通过 `APP_ENV_FILE` 禁用本机模型配置；CI 使用独立环境。

## 验收记录与边界

- 最终完整后端验收：205 项通过，包含真实 PostgreSQL／RabbitMQ、外部通知失败补偿和并发乱序价格事件用例。
- 浏览器回归：34 项通过、14 项按原有桌面／移动端分工条件跳过。
- TypeScript/Vite 生产构建通过；现有主包大小警告不影响构建。
- 正确性 lint 通过；依赖安全更新后 npm audit、pip-audit 均未发现已知漏洞，`pip check` 无依赖冲突。
- GitHub Actions 已加入隔离的真实数据库、消息队列和验收命令。
- 浏览器 CI 固定 Ubuntu 24.04，避免 `ubuntu-latest` 升级至当前 Playwright 未支持的系统版本。

Outbox 等表为增量创建，旧监控目标进行回填，不删除历史业务数据。上线仍应先备份数据库、在预发布环境验证，并观察未处理事件和通知投递积压。默认不跨用户共享私有优惠；本轮没有开放匿名价格发布或新增自动下单能力。真实模型效果和真实电商页面采集覆盖率不由这些离线测试代替。

---

# GEO（生成式引擎优化）全链路迭代 — 2026-12-17

## 已实现

1. **站点侧 GEO 基础设施（`app/geo/site.py`、`app/main.py`、`web/public/`、`web/vercel.json`）**：
   - `/robots.txt` 区分实时 AI 检索爬虫（`OAI-SearchBot`、`ChatGPT-User`、`PerplexityBot`、`Claude-SearchBot`、`Bytespider`、`Baiduspider` 等）与训练爬虫（`GPTBot`、`ClaudeBot`、`Google-Extended`、`CCBot`，默认禁止并由 `VALUSee_GEO_ALLOW_TRAINING_BOTS` 控制），隔离 `/admin`、`/api/`、`/login`、`/register`、`/metrics`、`/share/`。
   - 动态 `/llms.txt` 与 `/llms-full.txt`（遵循 `llmstxt.org` 规范，自动聚合核心事实、已发布选购指南、标准商品/SKU 目录与内置购物知识包，草稿严格隔离）。
   - 动态 `/sitemap.xml`（仅收录公开页与已发布 `/content/{id}`）及可选 IndexNow 校验（`/{key}.txt`）与管理员实时推送接口。
   - **Markdown for Agents**：`/`、`/content/{id}`、`/share/{token}` 支持 `Accept: text/markdown` 质量权重协商与 `/content/{id}.md`、`/share/{token}.md` 镜像直出，返回 `Vary: Accept`、`X-Content-Format` 与 `X-Markdown-Tokens`。
   - **服务端 SSR 语义快照 + XSS 安全 JSON-LD 图谱**：首屏输出 `Organization`、`WebSite`、`WebApplication`、`FAQPage`、`Article`、`BreadcrumbList`、`ItemList`/`Product`/`Offer`/`MerchantReturnPolicy` 与语义 HTML；公开分享页强制输出 `noindex, nofollow` 防隐私泄漏。
2. **AI 爬虫与搜索引流遥测（`app/core/infrastructure.py`）**：新增无 PII Prometheus 指标 `valuesee_ai_crawler_requests_total` 与 `valuesee_ai_referral_requests_total`，支持在管理端查看 AI 爬虫与 ChatGPT/Perplexity/豆包/DeepSeek/Kimi 引流统计。
3. **Princeton GEO 6 维可引用度审计器（`app/geo/auditor.py`）**：针对站内内容（草稿与已发布均支持）及公网 HTTPS 页面（SSRF 严格校验），按首段结论、量化统计密度、权威引用归因、结构化可提取性、实体/SKU 精度与去营销化、时效性与爬虫可达性 6 个维度打分，检测营销夸大/关键词堆砌/缺来源/薄内容/空壳 CSR 反模式并输出优先修复建议。
4. **多引擎 GEO 可见度与信源缺口监测（`app/geo/store.py`、`app/geo/visibility.py`）**：持久化 `geo_prompt_target`、`geo_probe_run`、`geo_content_audit`（兼容 SQLite/PostgreSQL），计算位置加权词数占比（**PAWC**）、提及率、引用占比、情感、竞品声量（**SOV**）与第三方信源缺口（**Source Gaps**）；未配置外部搜索/模型密钥时显式标记 `not_configured`，绝不伪造探测结果。
5. **导购引用诊断与管理端 GEO 控制台（`app/shopping/copilot.py`、`web/src/AdminGeoPanel.tsx`、`web/src/AdminConsole.tsx`）**：导购接口返回 `citation_metrics`，管理端新增独立「GEO 优化」标签页。
6. **测试隔离修复**：`app/shopping/web_search.py` 与 `scripts/verify_iteration.py` 统一尊重 `APP_ENV_FILE`，避免离线验收读取开发者本机搜索密钥。

## 验收记录（2026-12-17）

- 完整后端验收（`scripts/verify_iteration.py -q`）：**228 项通过、3 项条件跳过**（含新增 `tests/test_geo_optimization.py` 8 组全链路用例）。
- 代码正确性检查（`ruff check app tests --select E9,F63,F7,F82`）：通过。
- 前端生产构建（`tsc -b && vite build`）：通过。
- Playwright 浏览器端到端验证（`e2e/geo-console.spec.ts`、`e2e/admin-login.spec.ts` 及消费者回归）：通过。
- 详细市场调研与架构见 `docs/GEO_MARKET_RESEARCH_AND_ARCHITECTURE.md`。

# ValuSee GEO（生成式引擎优化）市场方案调研与架构落地方案

> 迭代日期：2026-12-17  
> 目标：系统调研 2025–2026 年海内外主流 GEO（Generative Engine Optimization / AEO）学术方法、技术标准、商业平台与开源实现，并在坚守 ValuSee 真实数据边界（绝不伪造搜索/模型/商品结果）的前提下，完成站点侧 GEO 基础设施、内容可引用度审计与多引擎可见度监测全链路落地。

---

## 1. 市场主流 GEO 方案全景调研

当前 GEO 生态已分化为五大板块，ValuSee 结合自身“AI 购物决策与省钱助手”定位，吸收了各板块最具工程价值的核心能力：

### 1.1 学术与算法基线（Princeton / Georgia Tech / AI2 / IIT Delhi，ACM SIGKDD）
- **核心指标**：**PAWC（Position-Adjusted Word Count，位置加权词数占比）**、相对可见度提升（Visibility Score）、引文精度与覆盖率。
- **验证有效的优化因子**（GEO-bench 10,000 查询验证可提升 30%–40% 可见度）：
  1. **Cite Sources（显式权威引用）**：在正文与结构化数据中附带可溯源外链与来源依据。
  2. **Statistics Addition（量化统计数据）**：补充具体价格区间、功率/尺寸/质保期限、日期等硬指标。
  3. **Quotation Addition（权威引述）**：引用官方条款、标准原文或实测结论。
  4. **Fluency & Technical Precision（领域术语精度与可读性）**：使用明确型号、SKU、接口规格词替代模糊泛词。
- **验证无效甚至降权的反模式**：关键词堆砌（Keyword Stuffing）、注水凑字数（Content Padding）、纯营销夸大话术（Promotional Fluff）。

### 1.2 技术基础设施与协议标准（2025–2026 工业共识）
| 标准/协议 | 行业代表实践 | 核心作用 | ValuSee 落地状态 |
| --- | --- | --- | --- |
| **AI 爬虫分级治理 (`robots.txt`)** | OpenAI (`OAI-SearchBot` vs `GPTBot`)、Anthropic (`Claude-SearchBot` vs `ClaudeBot`)、Perplexity、字节 `Bytespider` | 放行实时检索爬虫保证搜索可见度，独立管控模型训练爬虫，隔离私密路由 | **已落地**（`GET /robots.txt` + `web/public/robots.txt`，支持 `VALUSee_GEO_ALLOW_TRAINING_BOTS` 开关） |
| **`/llms.txt` 与 `/llms-full.txt`** | `llmstxt.org` 规范（Answer.AI 提出，开发平台/SaaS/Agent 广泛采用） | 提供机器与大模型可直接消费的 Markdown 站点导航与全量知识摘要 | **已落地**（动态聚合核心事实、已发布指南、标准商品/SKU 目录与内置购物知识包） |
| **Markdown for Agents** | Cloudflare / Webflow 等边缘与服务端内容协商实践 | 支持 `Accept: text/markdown` 与 `.md` 镜像直出，削减 80%–99% HTML 噪音 Token | **已落地**（`/`、`/content/{id}`、`/share/{token}` 内容协商 + `.md` 路由 + `X-Markdown-Tokens`） |
| **服务端 SSR + 嵌套 JSON-LD 图谱** | Schema.org (`Organization` / `WebSite` / `WebApplication` / `Article` / `FAQPage` / `BreadcrumbList` / `Product` + `Offer` + `MerchantReturnPolicy`) | 解决非 JS 执行型 AI 爬虫抓不到 SPA 正文和商品/价格/退货实体的问题 | **已落地**（服务端首屏语义 HTML 注入 + XSS 安全序列化 JSON-LD 图谱） |
| **动态 `sitemap.xml` 与 IndexNow** | Bing / Yandex / IndexNow 协议 | 实时同步公开内容更新，过滤草稿与私密分享 | **已落地**（动态 `sitemap.xml` + `/{key}.txt` 验证 + 管理员 IndexNow 推送接口） |
| **AI 爬虫与搜索引流遥测** | Profound / Scrunch Bot Analytics | 观测不同 AI 爬虫抓取频次与 ChatGPT/Perplexity/豆包/DeepSeek/Kimi 引流来源 | **已落地**（无 PII Prometheus 指标 + Admin GEO 面板实时统计） |

### 1.3 海外商业 GEO 平台对标
- **企业级全栈套件**：**Profound**（跨引擎每日监测、ChatGPT Shopping 专项、Bot 流量归因）、**Scrunch**（多引擎监测 + 幻觉/错误信息检测 + 技术审计）、**AthenaHQ**（自动化 Schema 与实体标记 Action Center）。
- **中小团队 / 电商垂直监测**：**Peec AI**（Prompt 排名、情感与竞品 SOV 报表）、**Otterly.AI**（轻量多引擎品牌提及与引用 URL 追踪）、**Goodie**（AI 排名监测 + 内容优化工作台）。
- **传统 SEO 巨头扩展**：**Semrush AI Visibility Toolkit**、**Ahrefs Brand Radar**（大规模 Prompt 库 + 经典 SEO 与 AI 搜索联合监测）。

### 1.4 国内电商 GEO 生态实践（豆包 / DeepSeek / Kimi / 通义 / 元宝）
- **决策前置**：消费者在打开电商 App 前，已在豆包/DeepSeek/Kimi 完成产品参数对比与拔草。
- **平台偏好差异**：
  - **DeepSeek**：偏好逻辑严密、有硬数据/对比表支撑的深度评测与垂直社区内容，严厉过滤营销软文。
  - **豆包**：重视真实口碑、高频问答与场景化种草协同。
  - **Kimi**：长文本能力强，适合高客单 3C/家电的详尽说明书、规则清单与结构化对比表。
- **行业痛点与避坑**：警惕传统黑帽站群“SEO 换皮”，坚持“可验证信源溯源（Source Traceability）+ 事实知识图谱 + 结构化商详/指南”。

### 1.5 开源 GEO 工具生态参考
- **`AI2HU/gego`**：多 LLM 提供商 Prompt 调度、引文域名抽取、品牌别名管理与历史趋势面板。
- **`elmohq/elmo`**：自托管多引擎品牌提及与引用 URL 追踪。
- **`Auriti-Labs/geo-optimizer-skill`**：面向 AI 搜索引擎的站点就绪度打分（`robots.txt`、`llms.txt`、JSON-LD、正文分块）。

---

## 2. ValuSee GEO 系统架构落地

ValuSee 新增独立模块化包 [`app/geo/`](../app/geo/__init__.py)，贯穿站点侧、审计侧、监测侧、导购侧与运营控制台：

```text
AI 爬虫 / AI 搜索引擎 / Agent
   │
   ├── GET /robots.txt                (搜索爬虫放行 · 训练爬虫独立管控 · 私密路由隔离)
   ├── GET /llms.txt & /llms-full.txt (动态聚合已发布指南 + 标准 SKU 目录 + 购物知识包)
   ├── GET /sitemap.xml               (仅收录已发布公开页，草稿/私密分享严格过滤)
   ├── GET / | /content/{id} | /share/{token}
   │     ├── Accept: text/markdown 或 .md 镜像 ──► Markdown for Agents + X-Markdown-Tokens
   │     └── 默认 HTML ──► 服务端语义 SSR 快照 + XSS 安全 Schema.org JSON-LD 图谱
   └── HTTP 中间件遥测 ──► Prometheus (valuesee_ai_crawler_requests_total / valuesee_ai_referral_requests_total)

运营治理控制台 (/admin → GEO 优化)
   ├── 站点 GEO 就绪度检查 + IndexNow 实时推送
   ├── Princeton GEO 6 维可引用度审计器 (站内内容单篇/批量体检 + 外部公网 HTTPS 网页 SSRF 安全审计)
   └── 多引擎可见度监测 (Prompt 目标管理 · PAWC · 提及率 · 引用占比 · 竞品 SOV · 第三方信源缺口 Source Gaps)
```

### 2.1 核心模块清单
1. **[`app/geo/site.py`](../app/geo/site.py)**：站点 GEO 基建渲染器、`Accept: text/markdown` 质量权重协商、XSS 安全 JSON-LD 序列化、AI 爬虫/引流分类器、IndexNow 安全推送与站点就绪度检查。
2. **[`app/geo/auditor.py`](../app/geo/auditor.py)**：基于 Princeton GEO 实证因子的 6 维确定性可引用度评分器（首段结论与分块清晰度 18%、可核验数据与统计密度 20%、权威引用与来源归因 20%、结构化与 Schema 可提取性 18%、实体/SKU 精度与去营销化 14%、时效性与 AI 爬虫可达性 10%），检测营销夸大话术/关键词堆砌/薄内容/缺来源/空壳 CSR 等反模式，并输出优化建议与 JSON-LD/FAQ/Markdown 资产预览。
3. **[`app/geo/store.py`](../app/geo/store.py)**：兼容 SQLite 与 PostgreSQL 的持久化存储（`geo_prompt_target`、`geo_probe_run`、`geo_content_audit`）。
4. **[`app/geo/visibility.py`](../app/geo/visibility.py)**：实现 PAWC 位置加权曝光算法、品牌提及与情感判定、竞品声量对比（SOV）、引用域名分布与信源缺口发现（Source Gaps），支持 `valuesee_site`、`web_search`（Tavily / 博查 / Serper）与 `llm_answer`（OpenAI 兼容模型）三类探测引擎。
5. **[`app/shopping/copilot.py`](../app/shopping/copilot.py)**：导购回答新增 `citation_metrics`（有效引用利用率、引用域名多样性、带发布日期的时效信源数与 Top 域名分布）。
6. **[`web/src/AdminGeoPanel.tsx`](../web/src/AdminGeoPanel.tsx)**：管理端独立「GEO 优化」标签页，集中提供站点就绪检查、爬虫遥测、内容与外链 GEO 体检、Prompt 目标治理与多引擎探测大盘。

---

## 3. 真实数据边界与安全约束

- **零伪造原则**：当未配置 `TAVILY_API_KEY` / `BOCHA_API_KEY` / `SERPER_API_KEY` 或 `OPENAI_API_KEY` 时，可见度探测引擎显式记录 `status: "not_configured"`，绝不伪造任何第三方搜索引擎或大模型回答。
- **发布态与隐私隔离**：草稿、审核中、已下线指南在 `/sitemap.xml`、`/llms.txt`、`/llms-full.txt`、`/content/{id}` 与 `/content/{id}.md` 全部严格隔离（返回 404）；公开分享页强制输出 `noindex, nofollow`（HTML meta + `X-Robots-Tag`），避免私密对比快照被搜索引擎公开收录。
- **XSS 与 SSRF 防护**：JSON-LD 统一转义 `<`/`>`/`&`/`\u2028`/`\u2029`，SSR HTML 全部 `html.escape`；外部网页 GEO 审计与 IndexNow 推送复用 `validate_public_https_url` 阻止私网/回环/非 HTTPS 地址。
- **权限控制**：全部 `/api/v1/admin/geo/*` 治理接口受 `_require_admin` 保护并写入管理员审计日志。

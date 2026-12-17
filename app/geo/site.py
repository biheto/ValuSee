from __future__ import annotations

import html
import json
import math
import os
import re
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen
from xml.sax.saxutils import escape as xml_escape

from app.core.url_security import validate_public_https_url
from app.harness.events import utc_now_iso

DEFAULT_PUBLIC_BASE_URL = "https://valusee.com"
KNOWLEDGE_PACK_DIR = Path(__file__).resolve().parents[2] / "data" / "knowledge" / "valuesee-shopping"

# Granular AI crawler governance: separate live retrieval/search bots from training scrapers.
AI_SEARCH_BOTS: tuple[str, ...] = (
    "OAI-SearchBot",
    "ChatGPT-User",
    "PerplexityBot",
    "Perplexity-User",
    "Claude-SearchBot",
    "Claude-User",
    "Googlebot",
    "Bingbot",
    "Applebot",
    "Bytespider",
    "Baiduspider",
    "YisouSpider",
)

AI_TRAINING_BOTS: tuple[str, ...] = (
    "GPTBot",
    "ClaudeBot",
    "Google-Extended",
    "CCBot",
    "Meta-ExternalAgent",
)

PRIVATE_DISALLOW_PATHS: tuple[str, ...] = (
    "/admin",
    "/api/",
    "/login",
    "/register",
    "/metrics",
    "/share/",
)

CORE_FAQ_ITEMS: tuple[dict[str, str], ...] = (
    {
        "question": "ValuSee 见值如何判断不同电商平台的商品是不是真同款？",
        "answer": "ValuSee 不依赖标题相似度排序，而是核对品牌、标准型号、代次、容量/尺寸、接口、销售地区版本、套装清单、成色（全新/拆封/官翻/二手）与保修方式，区分完全同款、不同配置、不同代次、不同套装、不同地区版本和证据不足待确认项。",
    },
    {
        "question": "ValuSee 的预计真实到手价是怎么算的？",
        "answer": "ValuSee 使用确定性价格计算器保留完整算式：页面价 - 店铺优惠券 - 平台满减 - 会员优惠 - 消费补贴 - 支付优惠 - 换新补贴 + 运费 - 可量化赠品价值 = 预计真实到手价，并记录来源链接、采集时间、地区与会员条件。",
    },
    {
        "question": "ValuSee 的价格与商品数据来源是什么？会伪造商品或评论吗？",
        "answer": "ValuSee 坚持真实数据边界，不虚构商品、价格、评论或优惠资格。无正式平台授权时仅解析用户主动提交的公开商品链接、浏览器扩展采集的当前可见页面、截图 OCR/视觉识别结果或用户手动确认字段；所有结论可回溯来源。",
    },
    {
        "question": "ValuSee 如何面向 AI 搜索引擎与智能体提供结构化信息？",
        "answer": "ValuSee 公开提供 /robots.txt（区分检索爬虫与训练爬虫）、/llms.txt 与 /llms-full.txt 索引、/sitemap.xml、服务端 JSON-LD 结构化图谱（Organization/WebApplication/Article/FAQPage/Product）以及支持 Accept: text/markdown 的干净 Markdown 镜像。",
    },
)

_CRAWLER_SIGNATURES: tuple[tuple[str, str, str], ...] = (
    ("oai-searchbot", "OAI-SearchBot", "search"),
    ("chatgpt-user", "ChatGPT-User", "search"),
    ("gptbot", "GPTBot", "training"),
    ("perplexitybot", "PerplexityBot", "search"),
    ("perplexity-user", "Perplexity-User", "search"),
    ("claude-searchbot", "Claude-SearchBot", "search"),
    ("claude-user", "Claude-User", "search"),
    ("claudebot", "ClaudeBot", "training"),
    ("google-extended", "Google-Extended", "training"),
    ("bytespider", "Bytespider", "search"),
    ("baiduspider", "Baiduspider", "search"),
    ("yisouspider", "YisouSpider", "search"),
    ("applebot", "Applebot", "search"),
    ("bingbot", "Bingbot", "classic"),
    ("googlebot", "Googlebot", "classic"),
    ("ccbot", "CCBot", "training"),
    ("meta-externalagent", "Meta-ExternalAgent", "training"),
)

_AI_REFERRAL_DOMAINS: tuple[tuple[str, str], ...] = (
    ("chatgpt.com", "chatgpt"),
    ("chat.openai.com", "chatgpt"),
    ("perplexity.ai", "perplexity"),
    ("claude.ai", "claude"),
    ("doubao.com", "doubao"),
    ("kimi.moonshot.cn", "kimi"),
    ("kimi.com", "kimi"),
    ("chat.deepseek.com", "deepseek"),
    ("deepseek.com", "deepseek"),
    ("yuanbao.tencent.com", "yuanbao"),
    ("tongyi.aliyun.com", "tongyi"),
    ("qianwen.aliyun.com", "tongyi"),
    ("gemini.google.com", "gemini"),
    ("copilot.microsoft.com", "copilot"),
    ("metaso.cn", "metaso"),
)


def public_base_url(override: str | None = None) -> str:
    raw = (override or os.getenv("VALUSee_PUBLIC_BASE_URL", "")).strip()
    if raw:
        parsed = urlparse(raw)
        if parsed.scheme in {"http", "https"} and parsed.hostname:
            return raw.rstrip("/")
    return DEFAULT_PUBLIC_BASE_URL


def allow_training_bots_enabled(override: bool | None = None) -> bool:
    if override is not None:
        return bool(override)
    raw = os.getenv("VALUSee_GEO_ALLOW_TRAINING_BOTS", "false").strip().lower()
    return raw in {"1", "true", "yes", "on"}


def indexnow_key(override: str | None = None) -> str:
    raw = (override if override is not None else os.getenv("VALUSee_INDEXNOW_KEY", "")).strip()
    if re.fullmatch(r"[A-Za-z0-9-]{8,128}", raw):
        return raw
    return ""


def prefers_markdown(accept_header: str | None) -> bool:
    if not accept_header:
        return False
    markdown_q = -1.0
    html_q = -1.0
    for part in accept_header.split(","):
        segments = [seg.strip() for seg in part.split(";") if seg.strip()]
        if not segments:
            continue
        media_type = segments[0].lower()
        q = 1.0
        for param in segments[1:]:
            if param.lower().startswith("q="):
                try:
                    q = max(0.0, min(1.0, float(param.split("=", 1)[1])))
                except ValueError:
                    q = 0.0
        if media_type in {"text/markdown", "text/x-markdown"}:
            markdown_q = max(markdown_q, q)
        elif media_type in {"text/html", "application/xhtml+xml"}:
            html_q = max(html_q, q)
    return markdown_q > 0 and markdown_q >= html_q


def estimate_markdown_tokens(text: str) -> int:
    if not text:
        return 0
    cjk_chars = len(re.findall(r"[\u4e00-\u9fff]", text))
    non_cjk_words = len(re.findall(r"[A-Za-z0-9_]+", text))
    punctuation = max(0, len(text) - cjk_chars - non_cjk_words * 4)
    return max(1, int(math.ceil(cjk_chars * 1.4 + non_cjk_words * 1.25 + punctuation * 0.25)))


def safe_json_ld(data: Any) -> str:
    encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return (
        encoded.replace("&", "\\u0026")
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def classify_ai_crawler(user_agent: str | None) -> tuple[str, str] | None:
    ua = (user_agent or "").lower()
    if not ua:
        return None
    for needle, label, category in _CRAWLER_SIGNATURES:
        if needle in ua:
            return label, category
    return None


def classify_ai_referral(referer: str | None) -> str | None:
    if not referer:
        return None
    host = (urlparse(referer).hostname or "").lower().rstrip(".")
    if not host:
        return None
    for domain, engine in _AI_REFERRAL_DOMAINS:
        if host == domain or host.endswith(f".{domain}"):
            return engine
    return None


def _knowledge_pack_docs() -> list[dict[str, str]]:
    if not KNOWLEDGE_PACK_DIR.is_dir():
        return []
    docs: list[dict[str, str]] = []
    for path in sorted(KNOWLEDGE_PACK_DIR.glob("*.md")):
        if path.name.lower() == "readme.md":
            continue
        text = path.read_text(encoding="utf-8", errors="ignore").strip()
        if not text:
            continue
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        heading = lines[0].lstrip("#").strip() if lines else path.stem
        summary = next((line for line in lines[1:] if not line.startswith("#")), heading)[:220]
        docs.append({
            "slug": path.stem,
            "filename": path.name,
            "title": heading,
            "summary": summary,
            "body": text,
        })
    return docs


def render_robots_txt(
    base_url: str | None = None,
    *,
    allow_training_bots: bool | None = None,
) -> str:
    origin = public_base_url(base_url)
    allow_training = allow_training_bots_enabled(allow_training_bots)
    lines = [
        "# ValuSee GEO Crawler Governance Policy",
        "# Live AI search and retrieval agents are welcomed on public shopping guides and metadata.",
        f"# Structured AI index: {origin}/llms.txt",
        f"# Full AI digest: {origin}/llms-full.txt",
        "",
        "User-agent: *",
        "Allow: /",
        *[f"Disallow: {path}" for path in PRIVATE_DISALLOW_PATHS],
        "",
    ]
    for bot in AI_SEARCH_BOTS:
        lines.extend([
            f"User-agent: {bot}",
            "Allow: /",
            "Allow: /llms.txt",
            "Allow: /llms-full.txt",
            "Allow: /content/",
            *[f"Disallow: {path}" for path in PRIVATE_DISALLOW_PATHS],
            "",
        ])
    for bot in AI_TRAINING_BOTS:
        lines.append(f"User-agent: {bot}")
        if allow_training:
            lines.append("Allow: /")
            lines.extend(f"Disallow: {path}" for path in PRIVATE_DISALLOW_PATHS)
        else:
            lines.append("Disallow: /")
        lines.append("")
    lines.append(f"Sitemap: {origin}/sitemap.xml")
    return "\n".join(lines).strip() + "\n"


def render_sitemap_xml(
    published_content: list[dict[str, Any]],
    base_url: str | None = None,
) -> str:
    origin = public_base_url(base_url)
    today = utc_now_iso()[:10]
    entries: list[tuple[str, str, str, str]] = [
        (f"{origin}/", today, "daily", "1.0"),
        (f"{origin}/llms.txt", today, "daily", "0.8"),
    ]
    for item in published_content:
        if str(item.get("status") or "") != "published":
            continue
        content_id = str(item.get("content_id") or "").strip()
        if not content_id:
            continue
        lastmod = str(item.get("updated_at") or item.get("published_at") or today)[:10]
        encoded_id = quote(content_id, safe="-_.")
        entries.append((f"{origin}/content/{encoded_id}", lastmod, "weekly", "0.8"))
    url_blocks = [
        (
            "  <url>\n"
            f"    <loc>{xml_escape(loc)}</loc>\n"
            f"    <lastmod>{xml_escape(lastmod)}</lastmod>\n"
            f"    <changefreq>{changefreq}</changefreq>\n"
            f"    <priority>{priority}</priority>\n"
            "  </url>"
        )
        for loc, lastmod, changefreq, priority in entries
    ]
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join(url_blocks)
        + "\n</urlset>\n"
    )


def render_llms_txt(
    published_content: list[dict[str, Any]],
    catalog_products: list[dict[str, Any]],
    base_url: str | None = None,
) -> str:
    origin = public_base_url(base_url)
    published = [item for item in published_content if str(item.get("status") or "") == "published"]
    active_products = [item for item in catalog_products if str(item.get("status") or "active") == "active"]
    knowledge_docs = _knowledge_pack_docs()

    lines = [
        "# ValuSee 见值",
        "",
        "> 开源 AI 购物决策与省钱助手（买之前，先看清价值）：区分真假同款 SKU、算清可解释真实到手价、聚合有来源评论与售后风险，并持续管理降价与保价期限。",
        "",
        "## Core Facts & Data Integrity",
        "",
        "- **Product Focus**: 手机、笔记本、显示器、耳机、键盘、路由器、扫地机器人、咖啡机等高决策成本数码产品与小家电。",
        "- **Landed Price Formula**: `页面价 - 店铺券 - 平台满减 - 会员优惠 - 消费补贴 - 支付优惠 - 换新补贴 + 运费 - 可量化赠品价值 = 预计真实到手价`。",
        "- **SKU Verification**: 显式核对品牌、标准型号、代次、容量/尺寸、接口、地区版本、套装清单、成色与保修方式；证据不足标记为待确认。",
        "- **Zero-Fabrication Rule**: 不虚构商品、价格、评论或优惠资格；所有价格快照与引用结论必须保留来源链接、采集时间与确认状态。",
        "- **Markdown for Agents**: 发送 `Accept: text/markdown` 请求首页、指南页或公开分享页，或直接访问 `.md` 镜像链接，可获取低 Token 开销的干净 Markdown。",
        "",
        "## Primary Entry Points",
        "",
        f"- [ValuSee 首页]({origin}/): 购物发现、场景选购、AI 导购与智能对比入口（支持 `Accept: text/markdown`）。",
        f"- [完整知识摘要 (llms-full.txt)]({origin}/llms-full.txt): 包含核心规则、购物决策知识包、已发布指南全文与标准商品目录。",
        f"- [站点地图 (sitemap.xml)]({origin}/sitemap.xml): 所有可公开索引的指南与页面列表。",
        f"- [AI 爬虫策略 (robots.txt)]({origin}/robots.txt): 区分实时检索爬虫与训练爬虫的抓取规则。",
        f"- [隐私政策]({origin}/privacy) / [用户服务协议]({origin}/terms): 数据边界、合规与退出机制说明。",
        "",
    ]

    if published:
        lines.extend(["## Published Buying Guides & Topics", ""])
        for item in published[:50]:
            cid = quote(str(item["content_id"]), safe="-_.")
            title = str(item.get("title") or "").strip()
            summary = str(item.get("summary") or "").strip().replace("\n", " ")[:180]
            category = str(item.get("category") or "综合").strip()
            lines.append(f"- [{title}]({origin}/content/{cid}) ([Markdown]({origin}/content/{cid}.md)): [{category}] {summary}")
        lines.append("")

    if active_products:
        lines.extend(["## Canonical Product & SKU Catalog", ""])
        for prod in active_products[:40]:
            skus = prod.get("skus") if isinstance(prod.get("skus"), list) else []
            sku_summary = f"（{len(skus)} 个标准 SKU）" if skus else ""
            lines.append(
                f"- **{prod.get('brand', '')} {prod.get('model', '')} — {prod.get('title', '')}**{sku_summary}: 类目 `{prod.get('category', 'other')}`"
            )
        lines.append("")

    if knowledge_docs:
        lines.extend(["## Built-in Shopping Decision Knowledge Pack", ""])
        for doc in knowledge_docs:
            lines.append(f"- **{doc['title']}** (`{doc['filename']}`): {doc['summary']}")
        lines.append("")

    lines.extend(["## Frequently Asked Questions", ""])
    for faq in CORE_FAQ_ITEMS:
        lines.append(f"- **Q: {faq['question']}** A: {faq['answer']}")
    lines.append("")
    return "\n".join(lines).strip() + "\n"


def render_llms_full_txt(
    published_content: list[dict[str, Any]],
    catalog_products: list[dict[str, Any]],
    base_url: str | None = None,
) -> str:
    origin = public_base_url(base_url)
    published = [item for item in published_content if str(item.get("status") or "") == "published"]
    active_products = [item for item in catalog_products if str(item.get("status") or "active") == "active"]
    knowledge_docs = _knowledge_pack_docs()

    sections = [
        render_llms_txt(published, active_products, base_url=origin).strip(),
        "---",
        "# Detailed Reference Corpus",
        "",
    ]
    if published:
        sections.append("## Full Published Guides")
        sections.append("")
        for item in published[:30]:
            cid = quote(str(item["content_id"]), safe="-_.")
            sections.append(f"### {item.get('title', '')}")
            sections.append(f"- URL: {origin}/content/{cid}")
            sections.append(f"- Category: {item.get('category', '综合')} | Type: {item.get('content_type', 'guide')}")
            sections.append(f"- Updated: {item.get('updated_at') or item.get('published_at') or ''}")
            if item.get("source_url"):
                sections.append(f"- Source: {item['source_url']}")
            sections.append("")
            sections.append(str(item.get("summary") or "").strip())
            body = str(item.get("body") or "").strip()
            if body and body != str(item.get("summary") or "").strip():
                sections.append("")
                sections.append(body)
            sections.append("")

    if active_products:
        sections.append("## Canonical Products & SKU Specifications")
        sections.append("")
        for prod in active_products[:40]:
            sections.append(f"### {prod.get('brand', '')} {prod.get('model', '')} ({prod.get('title', '')})")
            sections.append(f"- Category: {prod.get('category', 'other')}")
            specs = prod.get("specs") if isinstance(prod.get("specs"), dict) else {}
            if specs:
                sections.append("- Specs: " + " | ".join(f"{k}: {v}" for k, v in list(specs.items())[:12]))
            skus = prod.get("skus") if isinstance(prod.get("skus"), list) else []
            for sku in skus[:10]:
                variant = str(sku.get("variant") or "标准版")
                src = f" ({sku['source_url']})" if sku.get("source_url") else ""
                sections.append(f"  - SKU `{sku.get('sku', '')}` · {variant}{src}")
            sections.append("")

    if knowledge_docs:
        sections.append("## ValuSee Shopping Decision Knowledge Pack")
        sections.append("")
        for doc in knowledge_docs:
            sections.append(doc["body"])
            sections.append("")

    return "\n".join(sections).strip() + "\n"


def render_home_markdown(
    published_content: list[dict[str, Any]],
    catalog_products: list[dict[str, Any]],
    base_url: str | None = None,
) -> str:
    return render_llms_txt(published_content, catalog_products, base_url=base_url)


def render_content_markdown(
    item: dict[str, Any],
    related: list[dict[str, Any]] | None = None,
    base_url: str | None = None,
) -> str:
    origin = public_base_url(base_url)
    cid = quote(str(item.get("content_id") or ""), safe="-_.")
    canonical = f"{origin}/content/{cid}"
    title = str(item.get("title") or "").strip()
    summary = str(item.get("summary") or "").strip()
    body = str(item.get("body") or summary).strip()
    category = str(item.get("category") or "综合").strip()
    content_type = str(item.get("content_type") or "guide").strip()
    published_at = str(item.get("published_at") or item.get("created_at") or "")
    updated_at = str(item.get("updated_at") or published_at)
    source_url = str(item.get("source_url") or "").strip()

    lines = [
        "---",
        f"title: {json.dumps(title, ensure_ascii=False)}",
        f"canonical_url: {canonical}",
        f"category: {category}",
        f"content_type: {content_type}",
        f"published_at: {published_at}",
        f"updated_at: {updated_at}",
        *([] if not source_url else [f"source_url: {source_url}"]),
        "---",
        "",
        f"# {title}",
        "",
        f"> **核心摘要**：{summary}",
        "",
    ]
    if body and body != summary:
        lines.extend([body, ""])
    lines.extend([
        "## 事实核验与引用说明",
        "",
        f"- **发布平台**：ValuSee 见值（{origin}）",
        f"- **分类与类型**：{category} / {content_type}",
        f"- **最近更新**：{updated_at or '未标注'}",
        f"- **参考来源**：{source_url or '站内整理，下单前请回到原电商平台核验实时 SKU 与结算价'}",
        "",
    ])
    if related:
        lines.extend(["## 相关选购指南", ""])
        for rel in related[:6]:
            rel_id = quote(str(rel.get("content_id") or ""), safe="-_.")
            lines.append(f"- [{rel.get('title', '')}]({origin}/content/{rel_id}) — {str(rel.get('summary') or '')[:120]}")
        lines.append("")
    return "\n".join(lines).strip() + "\n"


def _share_products(share: dict[str, Any]) -> list[dict[str, Any]]:
    payload = share.get("payload")
    if not isinstance(payload, dict):
        return []
    for key in ("products", "candidates", "comparison_rows", "items"):
        value = payload.get(key)
        if isinstance(value, list):
            return [item for item in value if isinstance(item, dict)][:20]
    product = payload.get("product")
    if isinstance(product, dict):
        return [product]
    return []


def render_share_markdown(share: dict[str, Any], base_url: str | None = None) -> str:
    origin = public_base_url(base_url)
    title = str(share.get("title") or "ValuSee 购物决策分享").strip()
    payload = share.get("payload") if isinstance(share.get("payload"), dict) else {}
    summary = str(payload.get("summary") or payload.get("recommendation") or "ValuSee 公开只读购物决策快照。").strip()
    products = _share_products(share)
    lines = [
        f"# {title}",
        "",
        f"> {summary}",
        "",
        f"- **类型**：{share.get('share_type', 'comparison')}",
        f"- **生成时间**：{share.get('created_at', '')}",
        f"- **有效期至**：{share.get('expires_at', '')}",
        f"- **来源声明**：由 ValuSee 见值（{origin}）生成的公开只读决策快照；价格、库存与优惠请在下单前回到原平台核验。",
        "",
    ]
    if products:
        lines.extend([
            "## 候选商品对比快照",
            "",
            "| 候选商品 | 平台 | 型号/SKU | 价格 (CNY) | 风险/备注 |",
            "| --- | --- | --- | --- | --- |",
        ])
        for prod in products:
            p_title = str(prod.get("title") or prod.get("name") or "未命名商品").replace("|", " ").strip()[:80]
            p_platform = str(prod.get("platform") or "-").replace("|", " ")
            p_model = str(prod.get("model") or prod.get("sku") or "-").replace("|", " ")
            p_price = prod.get("final_price", prod.get("price", ""))
            price_text = f"¥{float(p_price):.2f}" if isinstance(p_price, (int, float)) else (str(p_price) or "-")
            risk = str(prod.get("risk_level") or prod.get("same_item_relation") or "-").replace("|", " ")
            lines.append(f"| {p_title} | {p_platform} | {p_model} | {price_text} | {risk} |")
        lines.append("")
    report_md = str(payload.get("report_markdown") or payload.get("final_report") or "").strip()
    if report_md:
        lines.extend(["## 决策摘要", "", report_md[:4000], ""])
    return "\n".join(lines).strip() + "\n"


def _extract_faq_pairs_from_text(body: str) -> list[dict[str, str]]:
    pairs: list[dict[str, str]] = []
    lines = [line.strip() for line in body.splitlines()]
    index = 0
    while index < len(lines) and len(pairs) < 8:
        line = lines[index]
        q_match = re.match(r"^(?:#{2,4}\s*|(?:Q|问)[:：]\s*)(.+[？?])\s*$", line, re.IGNORECASE)
        if q_match:
            question = q_match.group(1).strip()
            answer_lines: list[str] = []
            cursor = index + 1
            while cursor < len(lines) and not lines[cursor].startswith("#") and not re.match(r"^(?:Q|问)[:：]", lines[cursor], re.IGNORECASE):
                cleaned = re.sub(r"^(?:A|答)[:：]\s*", "", lines[cursor], flags=re.IGNORECASE).strip()
                if cleaned:
                    answer_lines.append(cleaned)
                if len(" ".join(answer_lines)) >= 320:
                    break
                cursor += 1
            if answer_lines:
                pairs.append({"question": question, "answer": " ".join(answer_lines)[:400]})
            index = cursor
            continue
        index += 1
    return pairs


def _replace_or_inject_head_tag(document: str, pattern: str, replacement: str) -> str:
    if re.search(pattern, document, flags=re.IGNORECASE):
        return re.sub(pattern, lambda _m: replacement, document, count=1, flags=re.IGNORECASE)
    if "</head>" in document:
        return document.replace("</head>", f"    {replacement}\n  </head>", 1)
    return document


def _inject_root_semantic_html(document: str, semantic_html: str) -> str:
    if not semantic_html:
        return document
    if '<div id="root"></div>' in document:
        return document.replace('<div id="root"></div>', f'<div id="root">{semantic_html}</div>', 1)
    if '<main id="root">ValuSee</main>' in document:
        return document.replace('<main id="root">ValuSee</main>', f'<main id="root">{semantic_html}</main>', 1)
    return document


def _replace_json_ld_block(document: str, schema_data: dict[str, Any]) -> str:
    script = f'<script type="application/ld+json">{safe_json_ld(schema_data)}</script>'
    return _replace_or_inject_head_tag(
        document,
        r'<script\s+type="application/ld\+json">.*?</script>',
        script,
    )


def render_home_html(
    document: str,
    published_content: list[dict[str, Any]],
    catalog_products: list[dict[str, Any]],
    base_url: str | None = None,
) -> str:
    origin = public_base_url(base_url)
    published = [item for item in published_content if str(item.get("status") or "") == "published"]
    active_products = [item for item in catalog_products if str(item.get("status") or "active") == "active"]
    canonical = f"{origin}/"

    graph: list[dict[str, Any]] = [
        {
            "@type": "Organization",
            "@id": f"{origin}/#organization",
            "name": "ValuSee 见值",
            "alternateName": ["ValuSee", "见值"],
            "url": canonical,
            "logo": f"{origin}/brand/icon-512.png",
            "description": "开源 AI 购物决策与省钱助手，提供真假同款 SKU 识别、可解释真实到手价计算、评论风险分析与降价售后管理。",
        },
        {
            "@type": "WebSite",
            "@id": f"{origin}/#website",
            "url": canonical,
            "name": "ValuSee 见值",
            "inLanguage": "zh-CN",
            "publisher": {"@id": f"{origin}/#organization"},
            "potentialAction": {
                "@type": "SearchAction",
                "target": f"{origin}/?q={{search_term_string}}",
                "query-input": "required name=search_term_string",
            },
        },
        {
            "@type": "WebApplication",
            "@id": f"{origin}/#webapp",
            "name": "ValuSee 见值",
            "url": canonical,
            "applicationCategory": "ShoppingApplication",
            "operatingSystem": "Web",
            "inLanguage": "zh-CN",
            "description": "把商品链接、截图或购买需求交给 AI，分清是不是同款，算清真实到手价，判断适不适合你，并持续跟进降价、保价和售后期限。",
            "featureList": [
                "多平台 SKU 与规格同款核验",
                "可解释真实到手价确定性计算",
                "有来源评论与售后风险分析",
                "目标价持续监控与买后保价提醒",
                "浏览器扩展与截图 OCR 采集",
            ],
            "publisher": {"@id": f"{origin}/#organization"},
        },
        {
            "@type": "FAQPage",
            "@id": f"{origin}/#faq",
            "mainEntity": [
                {
                    "@type": "Question",
                    "name": item["question"],
                    "acceptedAnswer": {"@type": "Answer", "text": item["answer"]},
                }
                for item in CORE_FAQ_ITEMS
            ],
        },
    ]

    result = _replace_or_inject_head_tag(document, r'<link\s+rel="canonical"[^>]*>', f'<link rel="canonical" href="{html.escape(canonical, quote=True)}" />')
    result = _replace_or_inject_head_tag(result, r'<meta\s+property="og:url"[^>]*>', f'<meta property="og:url" content="{html.escape(canonical, quote=True)}" />')
    result = _replace_or_inject_head_tag(
        result,
        r'<link\s+rel="alternate"\s+type="text/markdown"[^>]*>',
        f'<link rel="alternate" type="text/markdown" href="{html.escape(f"{origin}/llms.txt", quote=True)}" title="ValuSee Markdown Index for AI Agents" />',
    )
    result = _replace_json_ld_block(result, {"@context": "https://schema.org", "@graph": graph})

    guide_links = "".join(
        f'<li><a href="/content/{quote(str(item["content_id"]), safe="-_.")}">{html.escape(str(item["title"]))}</a> — {html.escape(str(item.get("summary") or "")[:140])}</li>'
        for item in published[:10]
    )
    catalog_items = "".join(
        f"<li>{html.escape(str(p.get('brand', '')))} {html.escape(str(p.get('model', '')))} — {html.escape(str(p.get('title', '')))}</li>"
        for p in active_products[:10]
    )
    faq_html = "".join(
        f"<dt>{html.escape(faq['question'])}</dt><dd>{html.escape(faq['answer'])}</dd>"
        for faq in CORE_FAQ_ITEMS
    )
    semantic_snapshot = (
        '<article data-geo-ssr="home">'
        "<h1>ValuSee 见值 — 买之前，先看清价值</h1>"
        "<p>ValuSee 是一款开源 AI 购物决策与省钱助手：识别真假同款 SKU、算清包含券/满减/补贴/运费的真实到手价、分析有来源评论与售后风险，并持续管理目标价监控、保价、退货和保修期限。</p>"
        f'<p>AI 索引：<a href="/llms.txt">llms.txt</a> · <a href="/llms-full.txt">llms-full.txt</a> · <a href="/sitemap.xml">sitemap.xml</a></p>'
        + (f"<section><h2>最新选购指南</h2><ul>{guide_links}</ul></section>" if guide_links else "")
        + (f"<section><h2>标准商品参考库</h2><ul>{catalog_items}</ul></section>" if catalog_items else "")
        + f"<section><h2>常见问题</h2><dl>{faq_html}</dl></section>"
        + "</article>"
    )
    return _inject_root_semantic_html(result, semantic_snapshot)


def render_content_html(
    document: str,
    item: dict[str, Any],
    related: list[dict[str, Any]] | None = None,
    base_url: str | None = None,
) -> str:
    origin = public_base_url(base_url)
    cid = quote(str(item.get("content_id") or ""), safe="-_.")
    canonical = f"{origin}/content/{cid}"
    md_url = f"{origin}/content/{cid}.md"

    raw_title = str(item.get("title") or "ValuSee 选购指南").strip()
    raw_summary = str(item.get("summary") or "").strip()
    raw_body = str(item.get("body") or raw_summary).strip()
    raw_category = str(item.get("category") or "综合").strip()
    source_url = str(item.get("source_url") or "").strip()
    published_at = str(item.get("published_at") or item.get("created_at") or utc_now_iso())
    updated_at = str(item.get("updated_at") or published_at)

    escaped_title = html.escape(raw_title, quote=True)
    escaped_summary = html.escape(raw_summary, quote=True)
    escaped_canonical = html.escape(canonical, quote=True)
    escaped_md = html.escape(md_url, quote=True)

    article_node: dict[str, Any] = {
        "@type": "Article",
        "@id": f"{canonical}#article",
        "headline": raw_title[:160],
        "description": raw_summary[:300],
        "articleSection": raw_category,
        "inLanguage": "zh-CN",
        "url": canonical,
        "mainEntityOfPage": canonical,
        "datePublished": published_at,
        "dateModified": updated_at,
        "author": {"@type": "Organization", "name": "ValuSee 见值", "url": f"{origin}/"},
        "publisher": {
            "@type": "Organization",
            "name": "ValuSee 见值",
            "url": f"{origin}/",
            "logo": {"@type": "ImageObject", "url": f"{origin}/brand/icon-512.png"},
        },
    }
    if source_url.startswith(("http://", "https://")):
        article_node["citation"] = source_url
        article_node["isBasedOn"] = source_url

    breadcrumb_node = {
        "@type": "BreadcrumbList",
        "@id": f"{canonical}#breadcrumb",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "ValuSee 首页", "item": f"{origin}/"},
            {"@type": "ListItem", "position": 2, "name": raw_category, "item": f"{origin}/?category={quote(raw_category)}"},
            {"@type": "ListItem", "position": 3, "name": raw_title, "item": canonical},
        ],
    }

    graph: list[dict[str, Any]] = [article_node, breadcrumb_node]
    faqs = _extract_faq_pairs_from_text(raw_body)
    if faqs:
        graph.append({
            "@type": "FAQPage",
            "@id": f"{canonical}#faq",
            "mainEntity": [
                {
                    "@type": "Question",
                    "name": pair["question"],
                    "acceptedAnswer": {"@type": "Answer", "text": pair["answer"]},
                }
                for pair in faqs
            ],
        })

    result = _replace_or_inject_head_tag(document, r"<title>.*?</title>", f"<title>{escaped_title} - ValuSee</title>")
    result = _replace_or_inject_head_tag(result, r'<meta\s+name="description"[^>]*>', f'<meta name="description" content="{escaped_summary}" />')
    result = _replace_or_inject_head_tag(result, r'<meta\s+property="og:type"[^>]*>', '<meta property="og:type" content="article" />')
    result = _replace_or_inject_head_tag(result, r'<meta\s+property="og:title"[^>]*>', f'<meta property="og:title" content="{escaped_title}" />')
    result = _replace_or_inject_head_tag(result, r'<meta\s+property="og:description"[^>]*>', f'<meta property="og:description" content="{escaped_summary}" />')
    result = _replace_or_inject_head_tag(result, r'<meta\s+property="og:url"[^>]*>', f'<meta property="og:url" content="{escaped_canonical}" />')
    result = _replace_or_inject_head_tag(result, r'<link\s+rel="canonical"[^>]*>', f'<link rel="canonical" href="{escaped_canonical}" />')
    result = _replace_or_inject_head_tag(
        result,
        r'<link\s+rel="alternate"\s+type="text/markdown"[^>]*>',
        f'<link rel="alternate" type="text/markdown" href="{escaped_md}" title="{escaped_title} (Markdown)" />',
    )
    result = _replace_json_ld_block(result, {"@context": "https://schema.org", "@graph": graph})

    paragraphs = "".join(
        f"<p>{html.escape(line.strip())}</p>"
        for line in raw_body.splitlines()
        if line.strip()
    )
    source_block = (
        f'<p>来源链接：<a href="{html.escape(source_url, quote=True)}" rel="noopener noreferrer">{html.escape(source_url)}</a></p>'
        if source_url.startswith(("http://", "https://"))
        else ""
    )
    related_block = ""
    if related:
        rel_items = "".join(
            f'<li><a href="/content/{quote(str(rel["content_id"]), safe="-_.")}">{html.escape(str(rel["title"]))}</a></li>'
            for rel in related[:6]
        )
        related_block = f"<section><h2>相关选购指南</h2><ul>{rel_items}</ul></section>"

    semantic_snapshot = (
        '<article data-geo-ssr="content">'
        f"<h1>{escaped_title}</h1>"
        f"<p><strong>核心摘要：</strong>{escaped_summary}</p>"
        f"<p>分类：{html.escape(raw_category)} · 更新时间：{html.escape(updated_at)}</p>"
        f"{paragraphs}"
        f"{source_block}"
        f'<p><a href="/content/{cid}.md">查看本文 Markdown 版本（适合 AI Agent 阅读）</a></p>'
        f"{related_block}"
        "</article>"
    )
    return _inject_root_semantic_html(result, semantic_snapshot)


def render_share_html(
    document: str,
    share: dict[str, Any],
    share_token: str = "",
    base_url: str | None = None,
) -> str:
    origin = public_base_url(base_url)
    raw_title = str(share.get("title") or "ValuSee 购物决策分享").strip()
    raw_description = "ValuSee 公开只读购物决策快照，价格与优惠请在下单前回到原平台核验。"
    escaped_title = html.escape(raw_title, quote=True)
    escaped_description = html.escape(raw_description, quote=True)

    products = _share_products(share)
    item_list_elements: list[dict[str, Any]] = []
    for idx, prod in enumerate(products[:12], start=1):
        p_name = str(prod.get("title") or prod.get("name") or f"候选商品 {idx}").strip()[:140]
        product_schema: dict[str, Any] = {"@type": "Product", "name": p_name}
        if prod.get("brand"):
            product_schema["brand"] = {"@type": "Brand", "name": str(prod["brand"])[:80]}
        if prod.get("model"):
            product_schema["model"] = str(prod["model"])[:100]
        if prod.get("sku"):
            product_schema["sku"] = str(prod["sku"])[:100]
        raw_price = prod.get("final_price", prod.get("price"))
        if isinstance(raw_price, (int, float)) and raw_price >= 0:
            offer: dict[str, Any] = {
                "@type": "Offer",
                "priceCurrency": "CNY",
                "price": f"{float(raw_price):.2f}",
            }
            if str(prod.get("url") or "").startswith(("http://", "https://")):
                offer["url"] = str(prod["url"])
            if isinstance(prod.get("return_days"), int) and prod["return_days"] > 0:
                offer["hasMerchantReturnPolicy"] = {
                    "@type": "MerchantReturnPolicy",
                    "applicableCountry": "CN",
                    "returnPolicyCategory": "https://schema.org/MerchantReturnFiniteReturnWindow",
                    "merchantReturnDays": int(prod["return_days"]),
                }
            product_schema["offers"] = offer
        item_list_elements.append({"@type": "ListItem", "position": idx, "item": product_schema})

    schema_doc: dict[str, Any] = {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "name": raw_title,
        "description": raw_description,
        "inLanguage": "zh-CN",
    }
    if item_list_elements:
        schema_doc["mainEntity"] = {
            "@type": "ItemList",
            "name": raw_title,
            "numberOfItems": len(item_list_elements),
            "itemListElement": item_list_elements,
        }

    result = _replace_or_inject_head_tag(document, r"<title>.*?</title>", f"<title>{escaped_title} - ValuSee</title>")
    result = _replace_or_inject_head_tag(result, r'<meta\s+name="robots"[^>]*>', '<meta name="robots" content="noindex,nofollow" />')
    result = _replace_or_inject_head_tag(result, r'<meta\s+name="description"[^>]*>', f'<meta name="description" content="{escaped_description}" />')
    result = _replace_or_inject_head_tag(result, r'<meta\s+property="og:title"[^>]*>', f'<meta property="og:title" content="{escaped_title}" />')
    result = _replace_or_inject_head_tag(result, r'<meta\s+property="og:description"[^>]*>', f'<meta property="og:description" content="{escaped_description}" />')
    if share_token:
        md_href = html.escape(f"{origin}/share/{quote(share_token, safe='-_.')}.md", quote=True)
        result = _replace_or_inject_head_tag(
            result,
            r'<link\s+rel="alternate"\s+type="text/markdown"[^>]*>',
            f'<link rel="alternate" type="text/markdown" href="{md_href}" title="{escaped_title} (Markdown)" />',
        )
    result = _replace_json_ld_block(result, schema_doc)

    rows_html = "".join(
        f"<li>{html.escape(str(p.get('title') or p.get('name') or '候选商品'))}"
        + (f" · ¥{float(p.get('final_price', p.get('price'))):.2f}" if isinstance(p.get("final_price", p.get("price")), (int, float)) else "")
        + "</li>"
        for p in products[:12]
    )
    semantic_snapshot = (
        '<article data-geo-ssr="share">'
        f"<h1>{escaped_title}</h1>"
        f"<p>{escaped_description}</p>"
        + (f"<ul>{rows_html}</ul>" if rows_html else "")
        + "</article>"
    )
    return _inject_root_semantic_html(result, semantic_snapshot)


def submit_indexnow_urls(
    urls: list[str],
    *,
    base_url: str | None = None,
    key: str | None = None,
) -> dict[str, Any]:
    resolved_key = indexnow_key(key)
    origin = public_base_url(base_url)
    parsed_origin = urlparse(origin)
    if not resolved_key:
        return {
            "status": "not_configured",
            "submitted": 0,
            "message": "未配置 VALUSee_INDEXNOW_KEY，无法向 IndexNow 推送实时索引通知。",
        }
    if parsed_origin.scheme != "https" or not parsed_origin.hostname:
        return {
            "status": "not_configured",
            "submitted": 0,
            "message": "IndexNow 推送要求公网 HTTPS 的 VALUSee_PUBLIC_BASE_URL。",
        }
    host = parsed_origin.hostname.lower()
    cleaned_urls: list[str] = []
    for raw in urls[:100]:
        candidate = str(raw or "").strip()
        if candidate.startswith("/"):
            candidate = f"{origin}{candidate}"
        parsed = urlparse(candidate)
        if parsed.scheme == "https" and (parsed.hostname or "").lower() == host and candidate not in cleaned_urls:
            cleaned_urls.append(candidate)
    if not cleaned_urls:
        return {
            "status": "empty",
            "submitted": 0,
            "message": "没有匹配当前公网域名的可推送 HTTPS 链接。",
        }
    endpoint = validate_public_https_url("https://api.indexnow.org/indexnow", allowed_hosts={"api.indexnow.org"})
    payload = {
        "host": host,
        "key": resolved_key,
        "keyLocation": f"{origin}/{resolved_key}.txt",
        "urlList": cleaned_urls,
    }
    request = Request(
        endpoint,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json; charset=utf-8", "User-Agent": "ValuSee-GEO/1.0"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=10) as response:
            code = int(getattr(response, "status", 200))
        return {
            "status": "ok" if code in {200, 202} else "error",
            "http_status": code,
            "submitted": len(cleaned_urls),
            "urls": cleaned_urls,
            "message": f"IndexNow 已受理 {len(cleaned_urls)} 个链接（HTTP {code}）。",
        }
    except (HTTPError, URLError, TimeoutError, OSError) as exc:
        return {
            "status": "error",
            "submitted": 0,
            "urls": cleaned_urls,
            "error": type(exc).__name__,
            "message": f"IndexNow 推送失败：{type(exc).__name__}",
        }


def site_geo_readiness(
    published_content: list[dict[str, Any]],
    catalog_products: list[dict[str, Any]],
    telemetry: dict[str, Any],
    base_url: str | None = None,
) -> dict[str, Any]:
    origin = public_base_url(base_url)
    published = [item for item in published_content if str(item.get("status") or "") == "published"]
    active_products = [item for item in catalog_products if str(item.get("status") or "active") == "active"]
    knowledge_docs = _knowledge_pack_docs()
    has_indexnow = bool(indexnow_key())
    checks = [
        {
            "key": "robots_ai_policy",
            "label": "AI 爬虫分级策略 (/robots.txt)",
            "status": "ready",
            "path": "/robots.txt",
            "detail": f"放行 {len(AI_SEARCH_BOTS)} 类实时检索爬虫；训练爬虫默认{'允许' if allow_training_bots_enabled() else '拒绝'}，私密路径已隔离。",
        },
        {
            "key": "llms_txt",
            "label": "AI 站点导航索引 (/llms.txt)",
            "status": "ready",
            "path": "/llms.txt",
            "detail": f"包含核心事实、{len(published)} 篇已发布指南、{len(active_products)} 个标准商品与 {len(knowledge_docs)} 篇知识包。",
        },
        {
            "key": "llms_full_txt",
            "label": "AI 完整语料摘要 (/llms-full.txt)",
            "status": "ready",
            "path": "/llms-full.txt",
            "detail": "单文件汇总公开决策规则、指南正文与商品规格，供长上下文模型与 Agent 一次读取。",
        },
        {
            "key": "sitemap_xml",
            "label": "动态站点地图 (/sitemap.xml)",
            "status": "ready",
            "path": "/sitemap.xml",
            "detail": f"动态收录首页、llms.txt 及 {len(published)} 个已发布内容页，草稿与私密分享自动过滤。",
        },
        {
            "key": "markdown_for_agents",
            "label": "Markdown for Agents (Accept 协商 + .md 镜像)",
            "status": "ready",
            "path": "/llms.txt",
            "detail": "支持 Accept: text/markdown 内容协商以及 /content/{id}.md、/share/{token}.md 净文本输出。",
        },
        {
            "key": "ssr_schema_graph",
            "label": "服务端语义 SSR + Schema.org JSON-LD 图谱",
            "status": "ready",
            "path": "/",
            "detail": "服务端首屏注入 Organization/WebSite/WebApplication/FAQPage/Article/BreadcrumbList/ItemList JSON-LD 与语义 HTML。",
        },
        {
            "key": "indexnow",
            "label": "IndexNow 实时索引推送",
            "status": "ready" if has_indexnow else "optional",
            "path": f"/{indexnow_key()}.txt" if has_indexnow else "",
            "detail": "已配置 VALUSee_INDEXNOW_KEY，可向 Bing / IndexNow 实时推送内容更新。" if has_indexnow else "可选能力：配置 VALUSee_INDEXNOW_KEY 与 HTTPS 域名后可即时推送新指南。",
        },
    ]
    ready_count = sum(1 for item in checks if item["status"] == "ready")
    readiness_score = round((ready_count / len(checks)) * 100)
    return {
        "public_base_url": origin,
        "readiness_score": readiness_score,
        "ready_checks": ready_count,
        "total_checks": len(checks),
        "published_content_count": len(published),
        "canonical_product_count": len(active_products),
        "knowledge_doc_count": len(knowledge_docs),
        "allow_training_bots": allow_training_bots_enabled(),
        "indexnow_configured": has_indexnow,
        "checks": checks,
        "telemetry": telemetry,
    }

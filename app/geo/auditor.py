from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from html.parser import HTMLParser
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

from app.core.url_security import validate_public_https_url
from app.geo.site import (
    _extract_faq_pairs_from_text,
    public_base_url,
    render_content_markdown,
    safe_json_ld,
)
from app.harness.events import utc_now_iso

MAX_AUDIT_BYTES = 1_500_000

_STATISTIC_PATTERNS = (
    r"(?:¥|￥|\$|RMB|CNY)\s*\d+(?:\.\d+)?",
    r"\d+(?:\.\d+)?\s*(?:元|块|%|％|Hz|kHz|W|mW|GB|TB|MB|mAh|Wh|英寸|寸|mm|cm|kg|g|dB|nit|nits|小时|天|个月|年|倍)",
    r"20\d{2}[-年/.]\d{1,2}",
)

_HYPE_PHRASES = (
    "全网最低",
    "史上最强",
    "闭眼冲",
    "绝对第一",
    "必买神器",
    "震撼来袭",
    "碾压一切",
    "无脑入手",
    "全网爆款",
    "best ever",
    "guaranteed lowest",
    "unbeatable deal",
)

_ATTRIBUTION_MARKERS = (
    "来源",
    "依据",
    "官方",
    "核验",
    "数据",
    "参数",
    "条款",
    "根据",
    "引用",
    "评测",
    "实测",
    "according to",
    "source:",
    "official",
)

_ENTITY_TOKEN_RE = re.compile(r"\b[A-Za-z]{2,}[A-Za-z0-9\-/+]*\d+[A-Za-z0-9\-/+]*\b|\b(?:USB-C|Type-C|HDMI|DP|Wi-Fi|WiFi|OLED|IPS|MiniLED|ANC|LDAC|SKU|MPN|GTIN|4K|2K|144Hz|240Hz)\b", re.IGNORECASE)


class _GeoHtmlInspector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.meta: dict[str, str] = {}
        self.canonical = ""
        self.markdown_alternate = ""
        self.json_ld_raw: list[str] = []
        self.headings: list[tuple[str, str]] = []
        self.links: list[str] = []
        self.paragraphs: list[str] = []
        self.table_count = 0
        self.list_item_count = 0
        self._in_title = False
        self._in_json_ld = False
        self._in_ignored = 0
        self._current_heading = ""
        self._heading_buf: list[str] = []
        self._in_paragraph = False
        self._para_buf: list[str] = []
        self._json_buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = {k.lower(): (v or "") for k, v in attrs}
        if tag in {"script", "style", "noscript"}:
            if tag == "script" and "ld+json" in values.get("type", "").lower():
                self._in_json_ld = True
                self._json_buf = []
            else:
                self._in_ignored += 1
            return
        if tag == "title":
            self._in_title = True
        elif tag == "meta":
            key = (values.get("property") or values.get("name") or "").lower()
            if key and values.get("content"):
                self.meta[key] = values["content"].strip()
        elif tag == "link":
            rel = values.get("rel", "").lower().split()
            href = values.get("href", "").strip()
            if "canonical" in rel and href:
                self.canonical = href
            if "alternate" in rel and "markdown" in values.get("type", "").lower() and href:
                self.markdown_alternate = href
        elif tag in {"h1", "h2", "h3"}:
            self._current_heading = tag
            self._heading_buf = []
        elif tag == "p":
            self._in_paragraph = True
            self._para_buf = []
        elif tag == "a" and values.get("href"):
            self.links.append(values["href"].strip())
        elif tag == "table":
            self.table_count += 1
        elif tag == "li":
            self.list_item_count += 1

    def handle_endtag(self, tag: str) -> None:
        if tag == "script" and self._in_json_ld:
            self._in_json_ld = False
            self.json_ld_raw.append("".join(self._json_buf))
            self._json_buf = []
            return
        if tag in {"script", "style", "noscript"} and self._in_ignored > 0:
            self._in_ignored -= 1
            return
        if tag == "title":
            self._in_title = False
        elif tag == self._current_heading and tag in {"h1", "h2", "h3"}:
            text = " ".join("".join(self._heading_buf).split()).strip()
            if text:
                self.headings.append((tag, text))
            self._current_heading = ""
            self._heading_buf = []
        elif tag == "p" and self._in_paragraph:
            text = " ".join("".join(self._para_buf).split()).strip()
            if text:
                self.paragraphs.append(text)
            self._in_paragraph = False
            self._para_buf = []

    def handle_data(self, data: str) -> None:
        if self._in_json_ld:
            self._json_buf.append(data)
            return
        if self._in_ignored > 0:
            return
        if self._in_title:
            self.title += data
        if self._current_heading:
            self._heading_buf.append(data)
        if self._in_paragraph:
            self._para_buf.append(data)


class _SafeHttpsRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[no-untyped-def]
        target = urljoin(req.full_url, newurl)
        validate_public_https_url(target)
        return super().redirect_request(req, fp, code, msg, headers, target)


def _grade(score: int) -> str:
    if score >= 85:
        return "A"
    if score >= 70:
        return "B"
    if score >= 55:
        return "C"
    return "D"


def _days_since(iso_timestamp: str | None) -> int | None:
    if not iso_timestamp:
        return None
    try:
        parsed = datetime.fromisoformat(str(iso_timestamp).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return max(0, (datetime.now(timezone.utc) - parsed).days)
    except ValueError:
        return None


def _count_statistics(text: str) -> int:
    matches = 0
    for pattern in _STATISTIC_PATTERNS:
        matches += len(re.findall(pattern, text, flags=re.IGNORECASE))
    return matches


def _detect_hype_phrases(text: str) -> list[str]:
    lowered = text.lower()
    return [phrase for phrase in _HYPE_PHRASES if phrase.lower() in lowered]


def _detect_keyword_stuffing(text: str) -> str | None:
    tokens = [tok.lower() for tok in re.findall(r"[A-Za-z0-9]{3,}|[\u4e00-\u9fff]{2,4}", text)]
    if len(tokens) < 25:
        return None
    counts: dict[str, int] = {}
    for tok in tokens:
        counts[tok] = counts.get(tok, 0) + 1
    top_token, top_count = max(counts.items(), key=lambda pair: pair[1])
    if top_count >= 10 and (top_count / len(tokens)) >= 0.14:
        return f"词语“{top_token}”出现 {top_count} 次（占比 {round(top_count / len(tokens) * 100, 1)}%），可能触发生成式引擎反堆砌降权"
    return None


def _extract_json_ld_types(raw_blocks: list[str]) -> list[str]:
    found: list[str] = []

    def visit(node: Any) -> None:
        if isinstance(node, list):
            for item in node:
                visit(item)
            return
        if not isinstance(node, dict):
            return
        kind = node.get("@type")
        if isinstance(kind, str) and kind not in found:
            found.append(kind)
        elif isinstance(kind, list):
            for item in kind:
                if isinstance(item, str) and item not in found:
                    found.append(item)
        if "@graph" in node:
            visit(node["@graph"])
        for key in ("mainEntity", "offers", "hasMerchantReturnPolicy", "shippingDetails"):
            if key in node:
                visit(node[key])

    for raw in raw_blocks:
        try:
            visit(json.loads(raw))
        except (json.JSONDecodeError, TypeError):
            continue
    return found


def _build_weighted_result(
    *,
    target_type: str,
    target_id: str,
    title: str,
    dimensions: list[dict[str, Any]],
    anti_patterns: list[dict[str, str]],
    recommendations: list[dict[str, str]],
    generated_assets: dict[str, Any],
    metadata: dict[str, Any],
) -> dict[str, Any]:
    total_weight = sum(float(dim["weight"]) for dim in dimensions) or 1.0
    weighted = sum(float(dim["score"]) * float(dim["weight"]) for dim in dimensions) / total_weight
    penalty = min(15, len(anti_patterns) * 5)
    overall_score = max(0, min(100, round(weighted - penalty)))
    return {
        "target_type": target_type,
        "target_id": target_id,
        "title": title,
        "overall_score": overall_score,
        "grade": _grade(overall_score),
        "dimensions": dimensions,
        "anti_patterns": anti_patterns,
        "recommendations": recommendations,
        "generated_assets": generated_assets,
        "metadata": metadata,
        "audited_at": utc_now_iso(),
    }


def audit_content_item(item: dict[str, Any], *, base_url: str | None = None) -> dict[str, Any]:
    origin = public_base_url(base_url)
    cid = str(item.get("content_id") or "draft")
    title = str(item.get("title") or "").strip()
    summary = str(item.get("summary") or "").strip()
    body = str(item.get("body") or summary).strip()
    category = str(item.get("category") or "综合").strip()
    source_url = str(item.get("source_url") or "").strip()
    status = str(item.get("status") or "draft")
    updated_at = str(item.get("updated_at") or item.get("published_at") or item.get("created_at") or "")
    combined = f"{title}\n{summary}\n{body}"

    anti_patterns: list[dict[str, str]] = []
    recommendations: list[dict[str, str]] = []

    # 1. Direct Answer & BLUF structure (Princeton GEO + RAG chunk clarity)
    direct_score = 30
    direct_evidence: list[str] = []
    if 30 <= len(summary) <= 240:
        direct_score += 35
        direct_evidence.append(f"核心摘要长度 {len(summary)} 字，适合 AI 首段摘录")
    elif summary:
        direct_score += 15
        direct_evidence.append(f"摘要长度 {len(summary)} 字，建议控制在 40–180 字结论先行")
        recommendations.append({
            "priority": "high",
            "dimension": "direct_answer",
            "action": "将核心摘要改写为 40–180 字结论先行（BLUF）摘要，直接回答选购结论与预算区间。",
            "example": f"{title}的核心选择标准：先核对型号/SKU 与接口规格，再按预算区间对比真实到手价与售后条款。",
        })
    headings = re.findall(r"^#{1,4}\s+.+$", body, flags=re.MULTILINE)
    paragraphs = [p for p in body.splitlines() if p.strip()]
    if headings:
        direct_score += 20
        direct_evidence.append(f"包含 {len(headings)} 个 Markdown 分节标题")
    elif len(paragraphs) >= 3:
        direct_score += 10
        direct_evidence.append(f"包含 {len(paragraphs)} 个分段，建议补充 ## 分节标题提升 RAG 切分质量")
        recommendations.append({
            "priority": "medium",
            "dimension": "direct_answer",
            "action": "在正文增加 2–4 个语义清晰的二级标题（如“## 参数对比”“## 避坑与售后”），便于 AI 分块检索。",
            "example": "## 核心参数对比\n## 真实到手价与避坑要点",
        })
    else:
        recommendations.append({
            "priority": "high",
            "dimension": "direct_answer",
            "action": "当前正文较短，建议扩展为“首段结论 + 分点参数 + 适用人群 + 风险边界”的完整结构。",
            "example": "先给出明确推荐条件，再拆解核心参数、价格区间与不适用场景。",
        })
    if len(body) >= 220:
        direct_score += 15
        direct_evidence.append(f"正文长度 {len(body)} 字，信息密度达标")
    else:
        anti_patterns.append({"code": "thin_content", "label": "正文偏薄", "detail": f"正文仅 {len(body)} 字，难以在生成式引擎中形成有效引用权重（PAWC）。"})
    direct_score = min(100, direct_score)

    # 2. Verifiable statistics & quantitative facts (Princeton GEO top factor)
    stat_count = _count_statistics(combined)
    stat_score = min(100, 20 + stat_count * 16)
    if stat_count >= 4:
        stat_evidence = f"检测到 {stat_count} 处量化指标/价格/规格数据，符合高引文统计密度要求。"
    elif stat_count >= 1:
        stat_evidence = f"仅检测到 {stat_count} 处量化数据，建议补充价格区间、功率/尺寸/质保天数等硬参数。"
        recommendations.append({
            "priority": "high",
            "dimension": "statistics_density",
            "action": "补充可核验量化数据（预算区间、规格参数、质保月数、退货天数或实测指标），这是 Princeton GEO 提升引用率的核心因子。",
            "example": "例如明确写出：预算 1500–2200 元、Type-C 65W 反向供电、4K 60Hz、7 天无理由与 3 年质保。",
        })
    else:
        stat_evidence = "未检测到明确数字/参数/价格区间，AI 回答难以抽取事实依据。"
        recommendations.append({
            "priority": "high",
            "dimension": "statistics_density",
            "action": "加入至少 3–5 项硬数据（价格区间、核心硬件规格、质保期限或日期），避免纯主观形容词。",
            "example": "列出具体型号参数、官方指导价区间与售后天数。",
        })

    # 3. Citations, quotations & verifiable attribution
    inline_urls = re.findall(r"https?://[^\s)\"'>]+", combined)
    attribution_hits = sum(1 for marker in _ATTRIBUTION_MARKERS if marker.lower() in combined.lower())
    has_quotes = bool(re.search(r"「[^」]{4,}」|“[^”]{4,}”|\"[^\"]{6,}\"|^>\s+.+", body, flags=re.MULTILINE))
    cite_score = 15
    cite_notes: list[str] = []
    if source_url.startswith(("http://", "https://")):
        cite_score += 45
        cite_notes.append(f"已绑定权威来源链接：{source_url}")
    else:
        anti_patterns.append({"code": "missing_source_url", "label": "缺少来源链接", "detail": "未设置可回溯的 source_url，AI 搜索引擎无法建立引用链（citation/isBasedOn）。"})
        recommendations.append({
            "priority": "high",
            "dimension": "citation_grounding",
            "action": "为内容补充权威参考 source_url（如品牌官方规格页、法规条款或权威评测链接），使 JSON-LD 自动输出 citation 字段。",
            "example": "https://www.example-brand.com/specs",
        })
    if inline_urls:
        cite_score += min(20, len(inline_urls) * 10)
        cite_notes.append(f"正文包含 {len(inline_urls)} 条参考链接")
    if attribution_hits >= 2:
        cite_score += 15
        cite_notes.append(f"命中 {attribution_hits} 处事实归因/核验表述")
    if has_quotes:
        cite_score += 10
        cite_notes.append("包含直接引用或要点摘录块")
    else:
        recommendations.append({
            "priority": "low",
            "dimension": "citation_grounding",
            "action": "增加 1–2 处官方条款/标准原文引述（> 引用块或「」引号），提升权威信号。",
            "example": "> 依据官方保修政策：主要部件整机质保 3 年，下单前请以店铺最新页面为准。",
        })
    cite_score = min(100, cite_score)

    # 4. Structured extractability (tables, lists, FAQs, JSON-LD)
    has_list = bool(re.search(r"^\s*(?:[-*+]|\d+\.)\s+", body, flags=re.MULTILINE))
    has_table = bool(re.search(r"^\|.+\|\s*\n\|[\s:\-|]+\|", body, flags=re.MULTILINE))
    faqs = _extract_faq_pairs_from_text(body)
    struct_score = 35  # ValuSee SSR automatically outputs Article + BreadcrumbList JSON-LD & .md mirror
    struct_notes = ["ValuSee 已自动为该页注入 Article + BreadcrumbList JSON-LD 及 .md 镜像"]
    if has_list:
        struct_score += 20
        struct_notes.append("正文包含结构化列表")
    if has_table:
        struct_score += 25
        struct_notes.append("正文包含 Markdown 对比表格，极易被 AI 直接引用")
    else:
        recommendations.append({
            "priority": "medium",
            "dimension": "structured_extractability",
            "action": "增加一张 Markdown 参数/价格对比表，显著提升对比类查询被 AI 抽取的概率。",
            "example": "| 型号 | 接口/规格 | 参考价 | 适用场景 |\n| --- | --- | --- | --- |",
        })
    if faqs:
        struct_score += 20
        struct_notes.append(f"识别到 {len(faqs)} 组问答对，自动生成 FAQPage JSON-LD")
    else:
        recommendations.append({
            "priority": "medium",
            "dimension": "structured_extractability",
            "action": "在文末增加 2–3 组“Q: ... / A: ...”或“## ...？”问答段落，服务端将自动提取生成 FAQPage 结构化数据。",
            "example": "Q: 这类商品同款比价最容易踩什么坑？\nA: 容易混淆不同代次、接口版本与官翻成色，需逐项核对 SKU。",
        })
    struct_score = min(100, struct_score)

    # 5. Entity & SKU precision (plus anti-hype / anti-stuffing checks)
    entity_tokens = sorted(set(_ENTITY_TOKEN_RE.findall(combined)))
    hype_hits = _detect_hype_phrases(combined)
    stuffing_msg = _detect_keyword_stuffing(combined)
    entity_score = min(100, 45 + len(entity_tokens) * 10 + (15 if category and category != "综合" else 0))
    entity_notes = [f"识别到 {len(entity_tokens)} 个型号/技术规格实体" if entity_tokens else "缺少明确品牌/型号/技术规格词"]
    if hype_hits:
        entity_score = max(10, entity_score - len(hype_hits) * 15)
        anti_patterns.append({
            "code": "promotional_fluff",
            "label": "营销夸大话术",
            "detail": f"检测到空泛营销词：{', '.join(hype_hits)}。生成式引擎偏好客观事实文本，营销词会拉低可信度。",
        })
        recommendations.append({
            "priority": "high",
            "dimension": "entity_clarity",
            "action": f"删除夸大营销表述（{', '.join(hype_hits)}），替换为客观参数、适用边界和可核验事实。",
            "example": "将“全网最低/闭眼冲”改为“核对券后真实到手价与 7 天保价条款后评估”。",
        })
    if stuffing_msg:
        entity_score = max(10, entity_score - 20)
        anti_patterns.append({"code": "keyword_stuffing", "label": "疑似关键词堆砌", "detail": stuffing_msg})
    if not entity_tokens:
        recommendations.append({
            "priority": "medium",
            "dimension": "entity_clarity",
            "action": "明确补充涉及的品牌名、具体型号/SKU、接口或核心规格词（如 USB-C、4K、144Hz），降低实体歧义。",
            "example": "在标题与正文首段明确品类、标准型号与关键规格参数。",
        })

    # 6. Freshness & crawler readiness
    age_days = _days_since(updated_at)
    fresh_score = 40
    fresh_notes: list[str] = []
    if status == "published":
        fresh_score += 35
        fresh_notes.append("状态为 published，已纳入 /sitemap.xml、/llms.txt 与 /content/{id}.md")
    else:
        fresh_notes.append(f"当前状态为 {status}，尚未对外发布，AI 搜索引擎无法索引")
    if age_days is not None and age_days <= 90:
        fresh_score += 25
        fresh_notes.append(f"更新于 {age_days} 天前，时效性良好")
    elif age_days is not None and age_days <= 180:
        fresh_score += 15
        fresh_notes.append(f"更新于 {age_days} 天前，建议按季度复核价格与规则")
    else:
        fresh_notes.append("更新时间较久或未记录，建议核对最新价格/政策后更新时间戳")
    fresh_score = min(100, fresh_score)

    faq_candidates = faqs or [
        {"question": f"{title}的核心选购标准是什么？", "answer": summary or "请核对标准型号、关键规格、真实到手价与售后条款。"},
        {"question": f"购买{category}类商品前如何避免伪同款与隐藏成本？", "answer": "逐项比对型号代次、套装清单、地区版本、运费与优惠适用条件，并在下单前回到原平台核验实时结算价。"},
    ]
    sample_json_ld = {
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": title,
        "description": summary,
        "articleSection": category,
        "dateModified": updated_at or utc_now_iso(),
        "url": f"{origin}/content/{cid}",
        **({"citation": source_url} if source_url.startswith(("http://", "https://")) else {}),
    }

    dimensions = [
        {"key": "direct_answer", "label": "首段结论与分块清晰度", "score": direct_score, "weight": 0.18, "evidence": "；".join(direct_evidence)},
        {"key": "statistics_density", "label": "可核验数据与统计密度", "score": stat_score, "weight": 0.20, "evidence": stat_evidence},
        {"key": "citation_grounding", "label": "权威引用与来源归因", "score": cite_score, "weight": 0.20, "evidence": "；".join(cite_notes) or "缺少可核验来源与引用依据"},
        {"key": "structured_extractability", "label": "结构化与 Schema 可提取性", "score": struct_score, "weight": 0.18, "evidence": "；".join(struct_notes)},
        {"key": "entity_clarity", "label": "实体/SKU 精度与去营销化", "score": entity_score, "weight": 0.14, "evidence": "；".join(entity_notes)},
        {"key": "freshness_and_access", "label": "时效性与 AI 爬虫可达性", "score": fresh_score, "weight": 0.10, "evidence": "；".join(fresh_notes)},
    ]

    return _build_weighted_result(
        target_type="content",
        target_id=cid,
        title=title or cid,
        dimensions=dimensions,
        anti_patterns=anti_patterns,
        recommendations=recommendations,
        generated_assets={
            "json_ld": json.loads(safe_json_ld(sample_json_ld)),
            "faq_candidates": faq_candidates,
            "markdown_preview": render_content_markdown(item, [], base_url=origin)[:1600],
        },
        metadata={
            "status": status,
            "category": category,
            "word_count": len(body),
            "statistics_count": stat_count,
            "entity_tokens": entity_tokens[:12],
            "faq_count": len(faqs),
        },
    )


def audit_html_document(
    html_text: str,
    url: str,
    *,
    robots_text: str | None = None,
    llms_txt_present: bool | None = None,
) -> dict[str, Any]:
    inspector = _GeoHtmlInspector()
    inspector.feed(html_text or "")
    title = " ".join(inspector.title.split()).strip() or inspector.meta.get("og:title") or url
    description = inspector.meta.get("description") or inspector.meta.get("og:description") or ""
    body_text = "\n".join(inspector.paragraphs)
    combined = f"{title}\n{description}\n{body_text}"
    json_ld_types = _extract_json_ld_types(inspector.json_ld_raw)

    anti_patterns: list[dict[str, str]] = []
    recommendations: list[dict[str, str]] = []

    # 1. Direct answer & SSR text visibility
    ssr_chars = len(body_text)
    h1_count = sum(1 for tag, _ in inspector.headings if tag == "h1")
    direct_score = 15
    if ssr_chars >= 300:
        direct_score += 45
    elif ssr_chars >= 80:
        direct_score += 25
    else:
        anti_patterns.append({"code": "empty_ssr_shell", "label": "首屏缺少可读正文", "detail": f"静态 HTML 仅提取到 {ssr_chars} 字正文，纯 CSR 页面易被非 JS 执行型 AI 爬虫忽略。"})
        recommendations.append({
            "priority": "high",
            "dimension": "direct_answer",
            "action": "为首屏 HTML 补充服务端渲染（SSR）或预渲染语义正文与摘要，避免 AI 检索爬虫只看到空壳 div。",
            "example": "在初始 HTML 中输出 <h1>、核心摘要 <p> 与结构化参数列表。",
        })
    if h1_count == 1:
        direct_score += 20
    elif h1_count == 0:
        recommendations.append({"priority": "medium", "dimension": "direct_answer", "action": "补充唯一 <h1> 主标题以明确页面核心实体。", "example": "<h1>产品/主题名称</h1>"})
    if 30 <= len(description) <= 220:
        direct_score += 20
    direct_score = min(100, direct_score)

    # 2. Statistics density
    stat_count = _count_statistics(combined)
    stat_score = min(100, 20 + stat_count * 14)
    if stat_count < 3:
        recommendations.append({
            "priority": "medium",
            "dimension": "statistics_density",
            "action": "在首屏可见文本中增加可核验数字、价格、规格参数或日期。",
            "example": "展示明确标价、折扣、规格参数与更新时间。",
        })

    # 3. Citations & attribution
    external_links = [link for link in inspector.links if link.startswith(("http://", "https://"))]
    cite_score = min(100, 20 + min(45, len(external_links) * 12) + (20 if any(m in combined.lower() for m in _ATTRIBUTION_MARKERS) else 0) + (15 if inspector.canonical else 0))
    if not inspector.canonical:
        recommendations.append({
            "priority": "medium",
            "dimension": "citation_grounding",
            "action": "添加 <link rel=\"canonical\" href=\"...\" /> 防止多参数 URL 分散引用权重。",
            "example": f'<link rel="canonical" href="{url}" />',
        })

    # 4. Structured data & extractability
    struct_score = 10
    if json_ld_types:
        struct_score += 40
    else:
        anti_patterns.append({"code": "missing_json_ld", "label": "缺少 JSON-LD 结构化数据", "detail": "页面未嵌入 application/ld+json，AI 引擎难以稳定识别商品、价格或文章实体。"})
        recommendations.append({
            "priority": "high",
            "dimension": "structured_extractability",
            "action": "注入 Schema.org JSON-LD（如 Product+Offer+MerchantReturnPolicy、Article、FAQPage、Organization）。",
            "example": '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product",...}</script>',
        })
    if any(t in json_ld_types for t in ("Product", "Offer", "Article", "FAQPage", "WebApplication")):
        struct_score += 20
    if inspector.table_count > 0 or inspector.list_item_count >= 3:
        struct_score += 15
    if inspector.markdown_alternate:
        struct_score += 15
    else:
        recommendations.append({
            "priority": "low",
            "dimension": "structured_extractability",
            "action": "支持 Accept: text/markdown 或声明 <link rel=\"alternate\" type=\"text/markdown\">，降低 AI Agent 抓取 Token 消耗。",
            "example": '<link rel="alternate" type="text/markdown" href="/llms.txt" />',
        })
    struct_score = min(100, struct_score)

    # 5. Entity clarity
    entity_tokens = sorted(set(_ENTITY_TOKEN_RE.findall(combined)))
    hype_hits = _detect_hype_phrases(combined)
    entity_score = min(100, 40 + len(entity_tokens) * 10 + (15 if inspector.meta.get("og:title") else 0))
    if hype_hits:
        entity_score = max(10, entity_score - len(hype_hits) * 15)
        anti_patterns.append({"code": "promotional_fluff", "label": "营销夸大话术", "detail": f"检测到营销词：{', '.join(hype_hits)}"})

    # 6. Crawler readiness
    robots_meta = inspector.meta.get("robots", "").lower()
    fresh_score = 45
    crawler_notes: list[str] = []
    if "noindex" in robots_meta:
        fresh_score -= 35
        anti_patterns.append({"code": "meta_noindex", "label": "页面标记 noindex", "detail": f"meta robots={robots_meta}，将阻止搜索引擎收录。"})
    else:
        fresh_score += 20
        crawler_notes.append("meta robots 允许索引")
    if robots_text is not None:
        lowered_robots = robots_text.lower()
        if "oai-searchbot" in lowered_robots or "perplexitybot" in lowered_robots:
            fresh_score += 20
            crawler_notes.append("robots.txt 已区分 AI 检索爬虫策略")
        elif "disallow: /" in lowered_robots and "user-agent: *" in lowered_robots:
            fresh_score -= 20
            crawler_notes.append("robots.txt 可能全局阻断爬虫")
    if llms_txt_present is True:
        fresh_score += 15
        crawler_notes.append("站点已提供 /llms.txt")
    elif llms_txt_present is False:
        recommendations.append({
            "priority": "medium",
            "dimension": "freshness_and_access",
            "action": "在站点根目录部署 /llms.txt 与 /llms-full.txt，提供干净的 AI 导航索引。",
            "example": "# Brand\n> One-line value proposition\n## Docs\n- [Guide](https://...)",
        })
    fresh_score = max(0, min(100, fresh_score))

    dimensions = [
        {"key": "direct_answer", "label": "首屏 SSR 可读性与标题层次", "score": direct_score, "weight": 0.18, "evidence": f"提取正文 {ssr_chars} 字，H1 数量 {h1_count}，摘要 {len(description)} 字"},
        {"key": "statistics_density", "label": "可核验数据与统计密度", "score": stat_score, "weight": 0.20, "evidence": f"检测到 {stat_count} 处量化指标/价格/规格"},
        {"key": "citation_grounding", "label": "来源引用与规范链接", "score": cite_score, "weight": 0.20, "evidence": f"外链 {len(external_links)} 条，canonical={'有' if inspector.canonical else '无'}"},
        {"key": "structured_extractability", "label": "结构化数据与表格提取性", "score": struct_score, "weight": 0.18, "evidence": f"JSON-LD 类型：{', '.join(json_ld_types) or '无'}；表格 {inspector.table_count} / 列表项 {inspector.list_item_count}"},
        {"key": "entity_clarity", "label": "实体精度与去营销化", "score": entity_score, "weight": 0.14, "evidence": f"识别 {len(entity_tokens)} 个型号/技术实体"},
        {"key": "freshness_and_access", "label": "AI 爬虫与索引就绪度", "score": fresh_score, "weight": 0.10, "evidence": "；".join(crawler_notes) or "基础可访问"},
    ]

    return _build_weighted_result(
        target_type="url",
        target_id=url,
        title=title[:200],
        dimensions=dimensions,
        anti_patterns=anti_patterns,
        recommendations=recommendations,
        generated_assets={
            "detected_json_ld_types": json_ld_types,
            "canonical": inspector.canonical,
            "markdown_alternate": inspector.markdown_alternate,
        },
        metadata={
            "url": url,
            "ssr_chars": ssr_chars,
            "h1_count": h1_count,
            "json_ld_types": json_ld_types,
            "llms_txt_present": llms_txt_present,
        },
    )


def _fetch_text_bounded(url: str, *, timeout: int = 8) -> tuple[int, str]:
    validate_public_https_url(url)
    request = Request(
        url,
        headers={
            "Accept": "text/html,application/xhtml+xml,text/plain,text/markdown;q=0.9",
            "User-Agent": "ValuSee-GEO-Auditor/1.0 (+https://valusee.com/llms.txt)",
        },
    )
    with build_opener(_SafeHttpsRedirect()).open(request, timeout=timeout) as response:
        final_url = response.geturl()
        validate_public_https_url(final_url)
        body = response.read(MAX_AUDIT_BYTES + 1)
        if len(body) > MAX_AUDIT_BYTES:
            raise ValueError("目标页面过大，超过 GEO 审计安全读取上限")
        charset = response.headers.get_content_charset() or "utf-8"
        return int(getattr(response, "status", 200)), body.decode(charset, errors="replace")


def audit_public_url(url: str) -> dict[str, Any]:
    validated = validate_public_https_url(url.strip())
    parsed = urlparse(validated)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    try:
        _status, html_text = _fetch_text_bounded(validated, timeout=8)
    except (HTTPError, URLError, TimeoutError, OSError) as exc:
        raise ValueError(f"无法抓取目标页面：{type(exc).__name__}") from exc

    robots_text: str | None = None
    llms_present: bool | None = None
    try:
        status_r, text_r = _fetch_text_bounded(f"{origin}/robots.txt", timeout=4)
        if status_r == 200:
            robots_text = text_r[:20_000]
    except Exception:
        robots_text = None
    try:
        status_l, text_l = _fetch_text_bounded(f"{origin}/llms.txt", timeout=4)
        llms_present = status_l == 200 and len(text_l.strip()) > 20
    except Exception:
        llms_present = False

    return audit_html_document(
        html_text,
        validated,
        robots_text=robots_text,
        llms_txt_present=llms_present,
    )

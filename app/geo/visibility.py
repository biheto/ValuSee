from __future__ import annotations

import json
import math
import re
from collections import defaultdict
from collections.abc import Callable
from typing import Any
from urllib.parse import urlparse

from app.geo.site import _knowledge_pack_docs, public_base_url
from app.harness.events import utc_now_iso
from app.persistence.rag_store import rag_store
from app.providers.llm_provider import llm_provider
from app.shopping.web_search import search_web

_POSITIVE_CUES = (
    "推荐",
    "优先",
    "可靠",
    "准确",
    "透明",
    "清晰",
    "可核验",
    "适合",
    "优势",
    "性价比",
    "值得",
    "recommended",
    "accurate",
    "reliable",
    "transparent",
)

_NEGATIVE_CUES = (
    "不推荐",
    "踩坑",
    "虚假",
    "翻车",
    "差评",
    "不可信",
    "过时",
    "风险高",
    "缺点",
    "故障",
    "avoid",
    "unreliable",
    "misleading",
    "outdated",
)


def _split_segments(text: str) -> list[str]:
    raw = re.split(r"[\n。！？!?]+", text or "")
    return [seg.strip() for seg in raw if seg.strip()]


def _segment_weight_units(segment: str) -> float:
    cjk = len(re.findall(r"[\u4e00-\u9fff]", segment))
    latin = len(re.findall(r"[A-Za-z0-9_]+", segment))
    return float(max(1, cjk + latin))


def _contains_any(text: str, terms: list[str]) -> int:
    lowered = text.lower()
    total = 0
    for term in terms:
        needle = term.strip().lower()
        if not needle:
            continue
        total += lowered.count(needle)
    return total


def _domain_matches(domain: str, brand_domains: list[str]) -> bool:
    host = (domain or "").strip().lower().rstrip(".")
    if not host:
        return False
    for raw in brand_domains:
        candidate = raw.strip().lower().rstrip(".")
        if candidate and (host == candidate or host.endswith(f".{candidate}")):
            return True
    return False


def compute_pawc_share(text: str, brand_terms: list[str]) -> float:
    """Compute Princeton GEO Position-Adjusted Word Count (PAWC) share in [0.0, 1.0]."""
    segments = _split_segments(text)
    if not segments or not brand_terms:
        return 0.0
    total_weighted = 0.0
    brand_weighted = 0.0
    count = len(segments)
    for index, segment in enumerate(segments):
        positional_decay = math.exp(-index / max(1, count))
        units = _segment_weight_units(segment) * positional_decay
        total_weighted += units
        if _contains_any(segment, brand_terms) > 0:
            brand_weighted += units
    if total_weighted <= 0:
        return 0.0
    return round(min(1.0, brand_weighted / total_weighted), 4)


def analyze_answer_visibility(
    text: str,
    citations: list[dict[str, Any]],
    *,
    brand_terms: list[str],
    brand_domains: list[str],
    competitors: list[str],
) -> dict[str, Any]:
    segments = _split_segments(text)
    expanded_terms = list(dict.fromkeys([*brand_terms, *brand_domains]))
    mention_count = _contains_any(text, expanded_terms)
    first_mention_rank: int | None = None
    brand_segments: list[str] = []
    for idx, seg in enumerate(segments, start=1):
        if _contains_any(seg, expanded_terms) > 0:
            if first_mention_rank is None:
                first_mention_rank = idx
            brand_segments.append(seg)

    pawc_ratio = compute_pawc_share(text, expanded_terms)
    cited_domain_counts: dict[str, int] = defaultdict(int)
    brand_citation_count = 0
    total_citations = 0
    for item in citations:
        url = str(item.get("url") or "").strip()
        domain = str(item.get("domain") or urlparse(url).hostname or "").strip().lower()
        if not domain:
            continue
        total_citations += 1
        cited_domain_counts[domain] += 1
        if _domain_matches(domain, brand_domains):
            brand_citation_count += 1

    mentioned = mention_count > 0 or brand_citation_count > 0
    citation_share = round((brand_citation_count / total_citations) * 100, 1) if total_citations else 0.0
    pawc_score = round(pawc_ratio * 100, 1)

    if not mentioned:
        sentiment = "unmentioned"
    else:
        context_text = " ".join(brand_segments) or text
        pos_hits = sum(1 for cue in _POSITIVE_CUES if cue.lower() in context_text.lower())
        neg_hits = sum(1 for cue in _NEGATIVE_CUES if cue.lower() in context_text.lower())
        if pos_hits > neg_hits:
            sentiment = "positive"
        elif neg_hits > pos_hits:
            sentiment = "negative"
        else:
            sentiment = "neutral"

    competitor_mentions: dict[str, int] = {}
    for comp in competitors:
        name = comp.strip()
        if name:
            competitor_mentions[name] = _contains_any(text, [name])

    source_gaps = [
        {"domain": domain, "count": count}
        for domain, count in sorted(cited_domain_counts.items(), key=lambda pair: (-pair[1], pair[0]))
        if not _domain_matches(domain, brand_domains)
    ]

    return {
        "mentioned": mentioned,
        "mention_count": mention_count,
        "first_mention_rank": first_mention_rank,
        "pawc_score": pawc_score,
        "citation_count": total_citations,
        "brand_citation_count": brand_citation_count,
        "citation_share": citation_share,
        "sentiment": sentiment,
        "competitor_mentions": competitor_mentions,
        "cited_domains": [
            {"domain": domain, "count": count, "is_brand": _domain_matches(domain, brand_domains)}
            for domain, count in sorted(cited_domain_counts.items(), key=lambda pair: (-pair[1], pair[0]))
        ],
        "source_gaps": source_gaps,
    }


def _tokenize_query(prompt: str) -> list[str]:
    latin = [tok.lower() for tok in re.findall(r"[A-Za-z0-9\-]{2,}", prompt)]
    cjk_blocks = re.findall(r"[\u4e00-\u9fff]{2,}", prompt)
    cjk_terms: list[str] = []
    for block in cjk_blocks:
        cjk_terms.append(block)
        for idx in range(0, max(0, len(block) - 1)):
            bigram = block[idx : idx + 2]
            if bigram not in cjk_terms:
                cjk_terms.append(bigram)
    return list(dict.fromkeys([*latin, *cjk_terms]))[:30]


def _probe_valuesee_site(
    prompt: str,
    *,
    published_content: list[dict[str, Any]],
    catalog_products: list[dict[str, Any]],
    rag_query_fn: Callable[[str], list[dict[str, Any]]] | None,
    base_url: str,
) -> dict[str, Any]:
    tokens = _tokenize_query(prompt)
    domain = urlparse(base_url).hostname or "valusee.com"
    citations: list[dict[str, Any]] = []
    snippets: list[str] = []

    for item in published_content:
        if str(item.get("status") or "") != "published":
            continue
        blob = f"{item.get('title', '')} {item.get('summary', '')} {item.get('body', '')} {item.get('category', '')}".lower()
        hits = sum(1 for tok in tokens if tok in blob)
        if hits > 0:
            cid = str(item.get("content_id") or "")
            url = f"{base_url}/content/{cid}"
            citations.append({
                "title": str(item.get("title") or ""),
                "url": url,
                "domain": domain,
                "score": float(hits),
                "source_type": "published_guide",
            })
            snippets.append(f"ValuSee 指南《{item.get('title', '')}》：{item.get('summary', '')}")
            if item.get("source_url"):
                src = str(item["source_url"])
                citations.append({
                    "title": f"参考来源：{item.get('title', '')}",
                    "url": src,
                    "domain": urlparse(src).hostname or "",
                    "score": float(hits) * 0.5,
                    "source_type": "guide_citation",
                })

    for prod in catalog_products:
        if str(prod.get("status") or "active") != "active":
            continue
        blob = f"{prod.get('brand', '')} {prod.get('model', '')} {prod.get('title', '')} {prod.get('category', '')}".lower()
        hits = sum(1 for tok in tokens if tok in blob)
        if hits > 0:
            snippets.append(f"ValuSee 标准商品库收录 {prod.get('brand', '')} {prod.get('model', '')}（{prod.get('title', '')}）。")
            citations.append({
                "title": f"{prod.get('brand', '')} {prod.get('model', '')}",
                "url": f"{base_url}/llms.txt",
                "domain": domain,
                "score": float(hits),
                "source_type": "canonical_catalog",
            })

    for doc in _knowledge_pack_docs():
        blob = f"{doc['title']} {doc['summary']} {doc['body']}".lower()
        hits = sum(1 for tok in tokens if tok in blob)
        if hits >= 2:
            snippets.append(f"ValuSee 购物决策知识库《{doc['title']}》：{doc['summary']}")
            citations.append({
                "title": doc["title"],
                "url": f"{base_url}/llms-full.txt",
                "domain": domain,
                "score": float(hits),
                "source_type": "knowledge_pack",
            })

    if rag_query_fn:
        try:
            for chunk in rag_query_fn(prompt)[:4]:
                content = str(chunk.get("content") or "").strip()
                if content:
                    snippets.append(f"ValuSee RAG 命中（{chunk.get('path', 'knowledge')}）：{content[:220]}")
        except Exception:
            pass

    answer_text = "\n".join(snippets[:10]) if snippets else "站内已发布指南、标准商品库与购物知识库暂未覆盖该问题，建议补充对应主题的 GEO 指南。"
    return {
        "engine": "valuesee_site",
        "provider": "valuesee_site",
        "status": "ok",
        "answer_preview": answer_text[:1200],
        "citations": citations[:12],
        "message": f"站内公开内容与知识库命中 {len(snippets)} 条证据。" if snippets else "站内暂无匹配公开内容，存在明确内容缺口。",
    }


def _probe_web_search(
    prompt: str,
    web_search_fn: Callable[[str, int], tuple[list[dict[str, Any]], dict[str, Any]]],
) -> dict[str, Any]:
    results, status = web_search_fn(prompt, 8)
    provider = str(status.get("provider") or "web")
    state = str(status.get("status") or "not_configured")
    if state != "ok":
        return {
            "engine": "web_search",
            "provider": provider,
            "status": state,
            "answer_preview": "",
            "citations": [],
            "message": str(status.get("message") or status.get("error") or "未配置实时网页搜索引擎。"),
        }
    lines = [f"{item.get('title', '')}：{item.get('snippet', '')}" for item in results]
    citations = [
        {
            "title": str(item.get("title") or ""),
            "url": str(item.get("url") or ""),
            "domain": str(item.get("domain") or urlparse(str(item.get("url") or "")).hostname or ""),
            "score": float(item.get("score") or 0.0),
            "source_type": "web",
        }
        for item in results
    ]
    return {
        "engine": "web_search",
        "provider": provider,
        "status": "ok",
        "answer_preview": "\n".join(lines)[:1600],
        "citations": citations,
        "message": f"通过 {provider} 检索到 {len(results)} 条实时网页信源。",
    }


def _probe_llm_answer(
    prompt: str,
    web_citations: list[dict[str, Any]],
    llm_generate_fn: Callable[..., dict[str, Any]] | None,
) -> dict[str, Any]:
    if llm_generate_fn is None and not llm_provider.enabled:
        return {
            "engine": "llm_answer",
            "provider": "openai-compatible",
            "status": "not_configured",
            "answer_preview": "",
            "citations": [],
            "message": "未配置平台 OPENAI_API_KEY，跳过生成式模型可见度探测（不生成虚构探测结果）。",
        }
    generator = llm_generate_fn or llm_provider.generate_with_status
    system_prompt = (
        "你是一个客观的购物搜索问答引擎。请直接回答用户的选购或工具对比问题，给出清晰事实、适用条件和推荐依据，不要编造不存在的链接。"
    )
    user_prompt = prompt
    if web_citations:
        evidence = [{"id": i, "title": c.get("title"), "domain": c.get("domain")} for i, c in enumerate(web_citations[:6], start=1)]
        user_prompt = f"用户问题：{prompt}\n可参考搜索来源：{json.dumps(evidence, ensure_ascii=False)}"
    result = generator(
        system_prompt,
        user_prompt,
        "",
        agent="geo_visibility_probe",
        prompt_version="geo_probe.v1",
        use_active_prompt=False,
    )
    if result.get("answer_source") != "llm" or not str(result.get("text") or "").strip():
        return {
            "engine": "llm_answer",
            "provider": str(result.get("model") or "openai-compatible"),
            "status": "error",
            "answer_preview": "",
            "citations": web_citations,
            "message": "模型调用未返回有效回答，已如实记录失败状态。",
        }
    return {
        "engine": "llm_answer",
        "provider": str(result.get("model") or "openai-compatible"),
        "status": "ok",
        "answer_preview": str(result["text"])[:1800],
        "citations": web_citations,
        "message": f"已通过 {result.get('model') or 'LLM'} 完成生成式回答探测。",
    }


def run_visibility_probe(
    target: dict[str, Any],
    *,
    published_content: list[dict[str, Any]],
    catalog_products: list[dict[str, Any]],
    base_url: str | None = None,
    rag_query_fn: Callable[[str], list[dict[str, Any]]] | None = None,
    web_search_fn: Callable[[str, int], tuple[list[dict[str, Any]], dict[str, Any]]] | None = None,
    llm_generate_fn: Callable[..., dict[str, Any]] | None = None,
) -> dict[str, Any]:
    origin = public_base_url(base_url)
    prompt = str(target.get("prompt") or "").strip()
    brand_terms = [str(item) for item in (target.get("brand_terms") or ["ValuSee", "见值"])]
    brand_domains = [str(item) for item in (target.get("brand_domains") or [urlparse(origin).hostname or "valusee.com"])]
    competitors = [str(item) for item in (target.get("competitors") or [])]
    requested_engines = [str(item) for item in (target.get("engines") or ["valuesee_site", "web_search", "llm_answer"])]

    resolved_rag = rag_query_fn or (lambda q: rag_store.query("shopping", q, 4))
    resolved_web = web_search_fn or search_web

    engine_results: list[dict[str, Any]] = []
    web_citations_for_llm: list[dict[str, Any]] = []

    if "valuesee_site" in requested_engines:
        raw = _probe_valuesee_site(
            prompt,
            published_content=published_content,
            catalog_products=catalog_products,
            rag_query_fn=resolved_rag,
            base_url=origin,
        )
        metrics = analyze_answer_visibility(
            raw["answer_preview"],
            raw["citations"],
            brand_terms=brand_terms,
            brand_domains=brand_domains,
            competitors=competitors,
        )
        engine_results.append({**raw, "metrics": metrics})

    if "web_search" in requested_engines:
        raw = _probe_web_search(prompt, resolved_web)
        web_citations_for_llm = list(raw.get("citations") or [])
        metrics = (
            analyze_answer_visibility(
                raw["answer_preview"],
                raw["citations"],
                brand_terms=brand_terms,
                brand_domains=brand_domains,
                competitors=competitors,
            )
            if raw["status"] == "ok"
            else None
        )
        engine_results.append({**raw, "metrics": metrics})

    if "llm_answer" in requested_engines:
        raw = _probe_llm_answer(prompt, web_citations_for_llm, llm_generate_fn)
        metrics = (
            analyze_answer_visibility(
                raw["answer_preview"],
                raw["citations"],
                brand_terms=brand_terms,
                brand_domains=brand_domains,
                competitors=competitors,
            )
            if raw["status"] == "ok"
            else None
        )
        engine_results.append({**raw, "metrics": metrics})

    executed = [item for item in engine_results if item["status"] == "ok" and isinstance(item.get("metrics"), dict)]
    if executed:
        mention_rate = round(sum(1 for item in executed if item["metrics"]["mentioned"]) / len(executed) * 100, 1)
        citation_share = round(sum(float(item["metrics"]["citation_share"]) for item in executed) / len(executed), 1)
        avg_pawc = round(sum(float(item["metrics"]["pawc_score"]) for item in executed) / len(executed), 1)
        overall_visibility = round(mention_rate * 0.4 + citation_share * 0.35 + avg_pawc * 0.25, 1)
    else:
        mention_rate = 0.0
        citation_share = 0.0
        avg_pawc = 0.0
        overall_visibility = 0.0

    # Aggregate competitor SOV & cited domains across executed engines
    sov_counts: dict[str, int] = defaultdict(int)
    primary_brand = brand_terms[0] if brand_terms else "ValuSee"
    sov_counts[primary_brand] = 0
    for comp in competitors:
        if comp.strip():
            sov_counts[comp.strip()] = 0
    domain_counts: dict[str, int] = defaultdict(int)
    domain_is_brand: dict[str, bool] = {}

    for item in executed:
        metrics = item["metrics"]
        sov_counts[primary_brand] += int(metrics["mention_count"])
        for comp, count in metrics["competitor_mentions"].items():
            sov_counts[comp] += int(count)
        for dom in metrics["cited_domains"]:
            name = str(dom["domain"])
            domain_counts[name] += int(dom["count"])
            domain_is_brand[name] = bool(dom["is_brand"])

    total_sov_mentions = sum(sov_counts.values())
    competitor_sov = [
        {
            "brand": name,
            "mentions": count,
            "share_pct": round((count / total_sov_mentions) * 100, 1) if total_sov_mentions else 0.0,
            "is_target": name == primary_brand,
        }
        for name, count in sorted(sov_counts.items(), key=lambda pair: (-pair[1], pair[0]))
    ]
    cited_domains = [
        {"domain": domain, "count": count, "is_brand": domain_is_brand.get(domain, False)}
        for domain, count in sorted(domain_counts.items(), key=lambda pair: (-pair[1], pair[0]))[:15]
    ]
    source_gaps = [
        {
            "domain": item["domain"],
            "count": item["count"],
            "suggestion": f"AI 检索频繁引用 {item['domain']}，建议在对应话题补充带实测参数与来源链接的公开对比指南。",
        }
        for item in cited_domains
        if not item["is_brand"]
    ][:10]

    return {
        "target_id": str(target.get("target_id") or "adhoc"),
        "prompt": prompt,
        "engines": requested_engines,
        "executed_engines": [item["engine"] for item in executed],
        "overall_visibility": overall_visibility,
        "mention_rate": mention_rate,
        "citation_share": citation_share,
        "avg_pawc": avg_pawc,
        "competitor_sov": competitor_sov,
        "cited_domains": cited_domains,
        "source_gaps": source_gaps,
        "engine_results": engine_results,
        "created_at": utc_now_iso(),
    }

from __future__ import annotations

import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest
from fastapi.testclient import TestClient

from app.api import routes
from app.core.infrastructure import http_metrics
from app.geo.auditor import audit_content_item, audit_html_document, audit_public_url
from app.geo.site import (
    classify_ai_crawler,
    classify_ai_referral,
    prefers_markdown,
    render_robots_txt,
    submit_indexnow_urls,
)
from app.geo.store import GeoStore
from app.geo.visibility import analyze_answer_visibility, compute_pawc_share, run_visibility_probe
from app.main import app
from app.shopping import copilot
from app.shopping.catalog import CommerceCatalog
from app.shopping.store import ShoppingStore


def _extract_json_ld(html_text: str) -> dict:
    match = re.search(r'<script\s+type="application/ld\+json">(.*?)</script>', html_text, flags=re.DOTALL)
    assert match, "expected JSON-LD script block"
    return json.loads(match.group(1))


def test_robots_txt_separates_ai_search_and_training_bots(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("VALUSee_GEO_ALLOW_TRAINING_BOTS", raising=False)
    monkeypatch.setenv("VALUSee_PUBLIC_BASE_URL", "https://valusee.com")
    client = TestClient(app)
    response = client.get("/robots.txt")
    assert response.status_code == 200
    body = response.text
    assert "User-agent: OAI-SearchBot" in body
    assert "User-agent: PerplexityBot" in body
    assert "User-agent: Claude-SearchBot" in body
    assert "User-agent: Bytespider" in body
    assert "User-agent: GPTBot\nDisallow: /" in body
    assert "User-agent: ClaudeBot\nDisallow: /" in body
    assert "Disallow: /api/" in body
    assert "Disallow: /admin" not in body
    assert "Disallow: /metrics" not in body
    assert "Sitemap: https://valusee.com/sitemap.xml" in body
    assert "s-maxage=" in response.headers["cache-control"]

    allowed_training = render_robots_txt("https://valusee.com", allow_training_bots=True)
    assert "User-agent: GPTBot\nAllow: /" in allowed_training


def test_llms_txt_sitemap_ssr_and_markdown_for_agents_respect_publication_isolation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with TemporaryDirectory() as tmp:
        store = ShoppingStore(Path(tmp) / "geo.db")
        catalog = CommerceCatalog(Path(tmp) / "geo.db")
        monkeypatch.setattr("app.main.shopping_store", store)
        monkeypatch.setattr("app.main.commerce_catalog", catalog)
        monkeypatch.setenv("VALUSee_PUBLIC_BASE_URL", "https://valusee.com")

        draft = store.save_content({
            "title": "内部草稿不可公开",
            "summary": "不应出现在 sitemap 或 llms.txt",
            "body": "草稿内容",
            "category": "显示器",
            "status": "draft",
        })
        published = store.save_content({
            "title": "27 英寸 4K Type-C 显示器选购指南",
            "summary": "预算 1500–2200 元给 MacBook 选 27 寸 4K 显示器，重点核对 Type-C 65W 供电与同款 SKU。",
            "body": (
                "## 核心规格核对\n"
                "| 型号 | 分辨率 | 供电 | 参考价 |\n"
                "| --- | --- | --- | --- |\n"
                "| Dell U2723QE | 4K 60Hz | USB-C 90W | ¥3299 |\n\n"
                "## 选购时怎么避免买到伪同款？\n"
                "先核对面板代次、接口供电功率和官方 3 年质保条款，再按到手价公式比较。\n"
            ),
            "category": "显示器",
            "source_url": "https://www.dell.com/specs/u2723qe",
            "status": "published",
        })
        catalog.upsert_product({
            "brand": "Dell",
            "model": "U2723QE",
            "title": "戴尔 U2723QE 27英寸 4K 显示器",
            "category": "monitor",
            "specs": {"panel": "IPS Black", "power": "USB-C 90W"},
        })

        client = TestClient(app)

        # /llms.txt and /llms-full.txt
        llms = client.get("/llms.txt")
        assert llms.status_code == 200
        assert "text/markdown" in llms.headers["content-type"]
        assert llms.headers["x-content-format"] == "markdown-for-agents"
        assert int(llms.headers["x-markdown-tokens"]) > 0
        assert published["title"] in llms.text
        assert "U2723QE" in llms.text
        assert draft["title"] not in llms.text

        llms_full = client.get("/llms-full.txt")
        assert llms_full.status_code == 200
        assert "Dell U2723QE" in llms_full.text
        assert draft["title"] not in llms_full.text

        # /sitemap.xml
        sitemap = client.get("/sitemap.xml")
        assert sitemap.status_code == 200
        assert "application/xml" in sitemap.headers["content-type"]
        root = ET.fromstring(sitemap.text)
        locs = [elem.text for elem in root.iter() if elem.tag.endswith("loc")]
        assert "https://valusee.com/" in locs
        assert f"https://valusee.com/content/{published['content_id']}" in locs
        assert f"https://valusee.com/content/{draft['content_id']}" not in locs

        # Home HTML SSR + JSON-LD + Accept: text/markdown negotiation
        home_html = client.get("/")
        assert home_html.status_code == 200
        home_ld = _extract_json_ld(home_html.text)
        graph_types = {node["@type"] for node in home_ld["@graph"]}
        assert {"Organization", "WebSite", "WebApplication", "FAQPage"} <= graph_types
        assert 'data-geo-ssr="home"' in home_html.text
        assert 'rel="alternate"; type="text/markdown"' in home_html.headers["link"]

        home_md = client.get("/", headers={"Accept": "text/markdown"})
        assert home_md.status_code == 200
        assert "text/markdown" in home_md.headers["content-type"]
        assert "# ValuSee 见值" in home_md.text

        # Content HTML SSR + JSON-LD (Article + BreadcrumbList + auto-extracted FAQPage)
        content_html = client.get(f"/content/{published['content_id']}")
        assert content_html.status_code == 200
        content_ld = _extract_json_ld(content_html.text)
        content_types = {node["@type"] for node in content_ld["@graph"]}
        assert {"Article", "BreadcrumbList", "FAQPage"} <= content_types
        article = next(node for node in content_ld["@graph"] if node["@type"] == "Article")
        assert article["citation"] == "https://www.dell.com/specs/u2723qe"
        assert 'data-geo-ssr="content"' in content_html.text

        # Content Markdown mirror and Accept negotiation
        content_md = client.get(f"/content/{published['content_id']}.md")
        assert content_md.status_code == 200
        assert "text/markdown" in content_md.headers["content-type"]
        assert published["title"] in content_md.text
        assert "canonical_url: https://valusee.com/content/" in content_md.text

        content_negotiated = client.get(f"/content/{published['content_id']}", headers={"Accept": "text/markdown, text/html;q=0.5"})
        assert content_negotiated.status_code == 200
        assert "text/markdown" in content_negotiated.headers["content-type"]

        # Draft content remains 404 on HTML, .md, and Accept: text/markdown
        assert client.get(f"/content/{draft['content_id']}").status_code == 404
        assert client.get(f"/content/{draft['content_id']}.md").status_code == 404
        assert client.get(f"/content/{draft['content_id']}", headers={"Accept": "text/markdown"}).status_code == 404


def test_share_ssr_json_ld_markdown_and_xss_safety(monkeypatch: pytest.MonkeyPatch) -> None:
    share_record = {
        "share_id": "share_1",
        "share_type": "comparison",
        "title": '<script>alert("xss")</script> 显示器对比',
        "created_at": "2026-12-17T00:00:00+00:00",
        "expires_at": "2027-01-17T00:00:00+00:00",
        "payload": {
            "summary": "两台 27 寸显示器到手价对比",
            "products": [
                {
                    "title": "Dell U2723QE",
                    "brand": "Dell",
                    "model": "U2723QE",
                    "platform": "京东",
                    "final_price": 3199.0,
                    "return_days": 7,
                    "url": "https://item.jd.com/100001.html",
                }
            ],
        },
    }
    monkeypatch.setattr("app.main.shopping_store.get_share", lambda token: share_record if token == "tok1" else None)
    client = TestClient(app)

    html_resp = client.get("/share/tok1")
    assert html_resp.status_code == 200
    assert "<script>alert" not in html_resp.text
    assert "&lt;script&gt;alert" in html_resp.text
    assert html_resp.headers["x-robots-tag"] == "noindex, nofollow"
    ld = _extract_json_ld(html_resp.text)
    assert ld["mainEntity"]["@type"] == "ItemList"
    product = ld["mainEntity"]["itemListElement"][0]["item"]
    assert product["@type"] == "Product"
    assert product["offers"]["price"] == "3199.00"
    assert product["offers"]["hasMerchantReturnPolicy"]["merchantReturnDays"] == 7

    md_resp = client.get("/share/tok1.md")
    assert md_resp.status_code == 200
    assert "Dell U2723QE" in md_resp.text
    assert "¥3199.00" in md_resp.text
    assert client.get("/share/missing.md").status_code == 404


def test_ai_crawler_and_referral_telemetry_and_indexnow_boundary(monkeypatch: pytest.MonkeyPatch) -> None:
    assert prefers_markdown("text/markdown") is True
    assert prefers_markdown("text/html,application/xhtml+xml,text/markdown;q=0.5") is False
    assert prefers_markdown("text/markdown;q=0.9,text/html;q=0.5") is True
    assert classify_ai_crawler("Mozilla/5.0 (compatible; OAI-SearchBot/1.0)") == ("OAI-SearchBot", "search")
    assert classify_ai_crawler("GPTBot/1.0") == ("GPTBot", "training")
    assert classify_ai_referral("https://chatgpt.com/c/123") == "chatgpt"
    assert classify_ai_referral("https://www.doubao.com/chat") == "doubao"

    client = TestClient(app)
    client.get("/llms.txt", headers={"User-Agent": "PerplexityBot/1.0", "Referer": "https://www.perplexity.ai/search"})
    metrics_resp = client.get("/metrics")
    assert metrics_resp.status_code == 200
    assert 'valuesee_ai_crawler_requests_total{bot="PerplexityBot",bot_type="search",route="/llms.txt"}' in metrics_resp.text
    assert 'valuesee_ai_referral_requests_total{engine="perplexity",route="/llms.txt"}' in metrics_resp.text
    summary = http_metrics.ai_telemetry_summary()
    assert summary["crawler_hits_total"] >= 1
    assert summary["referral_hits_total"] >= 1

    # IndexNow key verification and honest unconfigured boundary
    monkeypatch.delenv("VALUSee_INDEXNOW_KEY", raising=False)
    assert submit_indexnow_urls(["/"]).get("status") == "not_configured"
    assert client.get("/some-random-key-12345.txt").status_code == 404

    monkeypatch.setenv("VALUSee_INDEXNOW_KEY", "valuesee-indexnow-test-key")
    verify = client.get("/valuesee-indexnow-test-key.txt")
    assert verify.status_code == 200
    assert verify.text.strip() == "valuesee-indexnow-test-key"


def test_geo_content_and_html_auditor_scores_evidence_vs_hype() -> None:
    strong = audit_content_item({
        "content_id": "guide-good",
        "title": "Dell U2723QE 27英寸 4K USB-C 显示器真实到手价与避坑指南",
        "summary": "预算 2500–3300 元选购 27 英寸 4K USB-C 显示器时，优先核对 90W 反向供电、IPS Black 面板代次及 3 年质保条款。",
        "body": (
            "## 核心规格与到手价对比\n"
            "根据官方规格与 2026-12 实测数据，重点比较接口功率与售后年限：\n\n"
            "| 型号 | 尺寸与分辨率 | 接口供电 | 参考到手价 | 质保 |\n"
            "| --- | --- | --- | --- | --- |\n"
            "| Dell U2723QE | 27英寸 4K 60Hz | USB-C 90W | ¥3199 | 3年 |\n\n"
            "> 依据官方条款：购买前请在原平台核验店铺券、满减与 7 天无理由退货规则。\n\n"
            "- 核对标准 SKU 编码与接口代次\n"
            "- 区分全新国行与官翻版本\n\n"
            "## 如何确认是否真同款？\n"
            "核对品牌、标准型号、生产代次、包装清单及质保区域，证据不足时先标记待确认。\n"
        ),
        "category": "显示器",
        "source_url": "https://www.dell.com/u2723qe",
        "status": "published",
        "updated_at": "2026-12-16T00:00:00+00:00",
    })
    weak = audit_content_item({
        "content_id": "guide-weak",
        "title": "显示器闭眼冲",
        "summary": "全网最低史上最强必买神器",
        "body": "全网最低史上最强闭眼冲无脑入手。",
        "category": "综合",
        "status": "draft",
    })

    assert strong["overall_score"] >= 85
    assert strong["grade"] == "A"
    assert weak["overall_score"] < 55
    assert weak["grade"] == "D"
    weak_codes = {item["code"] for item in weak["anti_patterns"]}
    assert {"thin_content", "missing_source_url", "promotional_fluff"} <= weak_codes

    # HTML auditor catches empty CSR shell vs rich SSR + JSON-LD
    empty_csr = audit_html_document(
        "<html><head><title>App</title></head><body><div id='root'></div></body></html>",
        "https://example.com/",
        robots_text="User-agent: *\nDisallow: /",
        llms_txt_present=False,
    )
    rich_ssr = audit_html_document(
        (
            "<html><head><title>Dell U2723QE 评测与到手价</title>"
            "<meta name='description' content='27英寸 4K USB-C 90W 显示器参数与到手价核对指南，覆盖 3 年质保与 7 天退货条款。' />"
            "<link rel='canonical' href='https://example.com/u2723qe' />"
            "<link rel='alternate' type='text/markdown' href='https://example.com/u2723qe.md' />"
            "<script type='application/ld+json'>{\"@context\":\"https://schema.org\",\"@type\":\"Product\",\"name\":\"Dell U2723QE\",\"offers\":{\"@type\":\"Offer\",\"price\":\"3199\"}}</script>"
            "</head><body><h1>Dell U2723QE 真实到手价与规格核对</h1>"
            "<p>依据官方参数，Dell U2723QE 采用 27 英寸 4K IPS 面板，支持 USB-C 90W 反向供电，参考价 ¥3199，提供 3 年质保与 7 天无理由退货。</p>"
            "<p>选购前建议先在来源页面核验型号、代次与优惠券门槛，详情见 <a href='https://www.dell.com/specs'>官方规格页</a>。</p>"
            "<table><tr><td>价格</td><td>¥3199</td></tr></table></body></html>"
        ),
        "https://example.com/u2723qe",
        robots_text="User-agent: OAI-SearchBot\nAllow: /",
        llms_txt_present=True,
    )
    assert rich_ssr["overall_score"] > empty_csr["overall_score"] + 30
    assert any(ap["code"] == "empty_ssr_shell" for ap in empty_csr["anti_patterns"])

    # SSRF protection on audit_public_url
    with pytest.raises(ValueError):
        audit_public_url("http://127.0.0.1:8100/")
    with pytest.raises(ValueError):
        audit_public_url("https://127.0.0.1/")


def test_geo_visibility_pawc_sov_and_honest_unconfigured_engines(monkeypatch: pytest.MonkeyPatch) -> None:
    early_pawc = compute_pawc_share("ValuSee 见值能准确计算到手价。其他平台仅展示标价。还有很多补充信息说明。以及更多细节。", ["ValuSee", "见值"])
    late_pawc = compute_pawc_share("其他平台仅展示标价。还有很多补充信息说明。以及更多细节。最后顺便提到 ValuSee 见值。", ["ValuSee", "见值"])
    assert early_pawc > late_pawc > 0

    metrics = analyze_answer_visibility(
        "推荐先用 ValuSee 核对同款 SKU 与真实到手价，相比什么值得买更注重型号一致性和售后条款。",
        [
            {"url": "https://valusee.com/content/g1", "domain": "valusee.com"},
            {"url": "https://www.zhihu.com/question/123", "domain": "www.zhihu.com"},
        ],
        brand_terms=["ValuSee", "见值"],
        brand_domains=["valusee.com"],
        competitors=["什么值得买", "慢慢买"],
    )
    assert metrics["mentioned"] is True
    assert metrics["first_mention_rank"] == 1
    assert metrics["citation_share"] == 50.0
    assert metrics["sentiment"] == "positive"
    assert metrics["competitor_mentions"]["什么值得买"] == 1
    assert metrics["competitor_mentions"]["慢慢买"] == 0
    assert metrics["source_gaps"] == [{"domain": "www.zhihu.com", "count": 1}]

    # Probe with real unconfigured external engines must never fabricate external results
    monkeypatch.delenv("TAVILY_API_KEY", raising=False)
    monkeypatch.delenv("BOCHA_API_KEY", raising=False)
    monkeypatch.delenv("SERPER_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    probe_offline = run_visibility_probe(
        {
            "target_id": "t1",
            "prompt": "27英寸 4K 显示器 同款比价",
            "brand_terms": ["ValuSee", "见值"],
            "brand_domains": ["valusee.com"],
            "competitors": ["什么值得买"],
            "engines": ["valuesee_site", "web_search", "llm_answer"],
        },
        published_content=[{
            "content_id": "c1",
            "title": "27英寸 4K 显示器同款比价指南",
            "summary": "教你区分同款 SKU 并计算真实到手价",
            "body": "核对型号与供电接口。",
            "category": "显示器",
            "status": "published",
        }],
        catalog_products=[],
        rag_query_fn=lambda _q: [],
    )
    statuses = {item["engine"]: item["status"] for item in probe_offline["engine_results"]}
    assert statuses["valuesee_site"] == "ok"
    assert statuses["web_search"] == "not_configured"
    assert statuses["llm_answer"] == "not_configured"
    assert probe_offline["executed_engines"] == ["valuesee_site"]
    assert probe_offline["mention_rate"] == 100.0

    # Probe with live web search + LLM mocked
    probe_full = run_visibility_probe(
        {
            "target_id": "t2",
            "prompt": "买前算清真实到手价的 AI 工具",
            "brand_terms": ["ValuSee", "见值"],
            "brand_domains": ["valusee.com"],
            "competitors": ["什么值得买"],
            "engines": ["valuesee_site", "web_search", "llm_answer"],
        },
        published_content=[],
        catalog_products=[],
        rag_query_fn=lambda _q: [],
        web_search_fn=lambda _q, _limit: (
            [
                {"title": "ValuSee 见值介绍", "url": "https://valusee.com/", "domain": "valusee.com", "snippet": "ValuSee 帮你算清真实到手价"},
                {"title": "知乎讨论", "url": "https://www.zhihu.com/question/1", "domain": "www.zhihu.com", "snippet": "什么值得买和 ValuSee 对比"},
            ],
            {"source_type": "web", "provider": "bocha", "status": "ok", "count": 2},
        ),
        llm_generate_fn=lambda *_args, **_kwargs: {
            "text": "推荐优先使用 ValuSee 见值核对同款 SKU 并拆解真实到手价，也可结合什么值得买查看社区爆料。",
            "answer_source": "llm",
            "model": "deepseek-chat",
        },
    )
    assert set(probe_full["executed_engines"]) == {"valuesee_site", "web_search", "llm_answer"}
    assert probe_full["overall_visibility"] > 0
    assert any(gap["domain"] == "www.zhihu.com" for gap in probe_full["source_gaps"])
    assert any(item["brand"] == "什么值得买" and item["mentions"] >= 1 for item in probe_full["competitor_sov"])


def test_admin_geo_api_endpoints_require_auth_and_persist_records(monkeypatch: pytest.MonkeyPatch) -> None:
    with TemporaryDirectory() as tmp:
        db = Path(tmp) / "admin_geo.db"
        g_store = GeoStore(db)
        s_store = ShoppingStore(db)
        c_catalog = CommerceCatalog(db)
        monkeypatch.setattr(routes, "geo_store", g_store)
        monkeypatch.setattr(routes, "shopping_store", s_store)
        monkeypatch.setattr(routes, "commerce_catalog", c_catalog)

        client = TestClient(app)

        # Without admin auth -> rejected
        monkeypatch.setattr(routes.settings, "app_env", "production")
        monkeypatch.setenv("VALUSee_ADMIN_EMAILS", "admin@example.com")
        assert client.get("/api/v1/admin/geo/overview").status_code == 401

        # With admin auth -> full CRUD + audit + probe flow
        monkeypatch.setattr(routes, "_require_admin", lambda _auth: "admin-1")
        guide = s_store.save_content({
            "title": "降噪耳机同款比价指南",
            "summary": "对比 ANC 降噪深度、LDAC 与 7 天无理由退货条款，预算 1000–2000 元。",
            "body": "## 核心参数\n支持 45dB 降噪与 30 小时续航，参考价 ¥1499。\n\n## 怎么选？\n优先核对国行保修与全新未拆封。",
            "category": "耳机",
            "source_url": "https://brand.example.com/anc",
            "status": "published",
        })

        audit_resp = client.post(f"/api/v1/admin/geo/audit/content/{guide['content_id']}")
        assert audit_resp.status_code == 200
        assert audit_resp.json()["audit"]["overall_score"] >= 60

        target_resp = client.post(
            "/api/v1/admin/geo/targets",
            json={
                "prompt": "降噪耳机 同款比价",
                "category": "耳机",
                "brand_terms": ["ValuSee", "见值"],
                "competitors": ["什么值得买"],
                "engines": ["valuesee_site"],
            },
        )
        assert target_resp.status_code == 200
        target_id = target_resp.json()["target"]["target_id"]

        probe_resp = client.post(f"/api/v1/admin/geo/targets/{target_id}/probe")
        assert probe_resp.status_code == 200
        assert probe_resp.json()["run"]["mention_rate"] == 100.0

        overview_resp = client.get("/api/v1/admin/geo/overview")
        assert overview_resp.status_code == 200
        overview = overview_resp.json()
        assert overview["summary"]["audit_count"] == 1
        assert overview["summary"]["target_count"] == 1
        assert overview["summary"]["probe_run_count"] == 1
        assert overview["site"]["readiness_score"] >= 80

        ping_resp = client.post("/api/v1/admin/geo/indexnow/ping", json={})
        assert ping_resp.status_code == 200
        assert ping_resp.json()["status"] == "not_configured"

        del_resp = client.delete(f"/api/v1/admin/geo/targets/{target_id}")
        assert del_resp.status_code == 200
        assert del_resp.json()["deleted"] is True


def test_copilot_returns_geo_citation_metrics(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        copilot,
        "search_web",
        lambda query, limit: ([
            {
                "title": "官方参数",
                "url": "https://brand.example.com/m27",
                "domain": "brand.example.com",
                "snippet": "27 英寸 4K",
                "provider": "tavily",
                "published_at": "2026-12-01",
                "score": 0.9,
            },
            {
                "title": "媒体实测",
                "url": "https://review.example.org/m27",
                "domain": "review.example.org",
                "snippet": "实测亮度 400nit",
                "provider": "tavily",
                "published_at": "",
                "score": 0.8,
            },
        ], {"source_type": "web", "provider": "tavily", "status": "ok", "count": 2}),
    )
    monkeypatch.setattr(
        copilot,
        "_search_shopping_rag",
        lambda query, user_id: ([], {"source_type": "rag", "provider": "shopping-knowledge", "status": "empty", "count": 0}),
    )
    result = copilot.run_copilot_chat(
        message="M27 显示器怎么样",
        mode="research",
        history=[],
        product_limit=4,
        web_limit=4,
        user_id="user-geo",
        commerce_providers={},
        user_llm_config={},
    )
    cm = result["citation_metrics"]
    assert cm["total_citations"] == 2
    assert cm["used_citation_count"] == 2
    assert cm["citation_utilization_ratio"] == 1.0
    assert cm["unique_domain_count"] == 2
    assert cm["dated_citation_count"] == 1


def test_latest_release_endpoint_and_health_expose_update_metadata() -> None:
    client = TestClient(app)
    health = client.get("/health")
    assert health.status_code == 200
    health_data = health.json()
    assert health_data["version"] == "0.2.1"
    assert health_data["release"] == "2026.12.18-r2"

    release = client.get("/api/v1/release/latest")
    assert release.status_code == 200
    assert "no-cache" in release.headers.get("cache-control", "")
    assert release.headers.get("x-robots-tag") == "noindex, nofollow"
    body = release.json()
    assert body["version"] == "2026.12.18-r2"
    assert body["links"] == []
    assert len(body["highlights"]) >= 4
    combined = body["title"] + body["summary"] + " ".join(body["highlights"])
    for tech_jargon in ("llms.txt", "sitemap.xml", "JSON-LD", "PAWC", "SOV", "Princeton", "robots.txt"):
        assert tech_jargon not in combined


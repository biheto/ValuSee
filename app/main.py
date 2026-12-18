import html
import json
import logging
import os
import re
import secrets
import time
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.routes import router as project_router
from app.core.config import settings, validate_production_config
from app.core.database import database_health
from app.core.infrastructure import http_metrics, infrastructure_health, infrastructure_prometheus, rate_limiter
from app.core.release import APP_VERSION, CURRENT_RELEASE
from app.geo.site import (
    classify_ai_crawler,
    classify_ai_referral,
    estimate_markdown_tokens,
    indexnow_key,
    prefers_markdown,
    public_base_url,
    render_content_html,
    render_content_markdown,
    render_home_html,
    render_home_markdown,
    render_llms_full_txt,
    render_llms_txt,
    render_robots_txt,
    render_share_html,
    render_share_markdown,
    render_sitemap_xml,
)
from app.shopping.catalog import commerce_catalog
from app.shopping.store import shopping_store

validate_production_config()
app = FastAPI(title=settings.app_name, version=APP_VERSION)
request_logger = logging.getLogger("valuesee.http")

allowed_origins = [item.strip() for item in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if item.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
allowed_hosts = [item.strip() for item in os.getenv("ALLOWED_HOSTS", "localhost,127.0.0.1,testserver").split(",") if item.strip()]
app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts)


@app.middleware("http")
async def protect_api(request: Request, call_next):
    started = time.perf_counter()
    status_code = 500
    supplied_request_id = request.headers.get("x-request-id", "")
    request_id = supplied_request_id if re.fullmatch(r"[A-Za-z0-9._-]{8,64}", supplied_request_id) else uuid4().hex
    try:
        path = request.url.path
        is_public_geo = path in {"/robots.txt", "/sitemap.xml", "/llms.txt", "/llms-full.txt"} or path.startswith(("/content/", "/share/"))
        if path.startswith("/api/") or is_public_geo:
            # Uvicorn normalizes request.client only for explicitly trusted proxies.
            client_ip = request.client.host if request.client else "unknown"
            if path.startswith("/api/v1/auth/"):
                limit = 20
            elif is_public_geo:
                limit = 60
            else:
                limit = 120
            bucket_key = f"{client_ip}:geo" if is_public_geo else f"{client_ip}:{path}"
            if not rate_limiter.allow(bucket_key, limit=limit):
                response = JSONResponse({"detail": "请求过于频繁，请稍后重试"}, status_code=429)
            else:
                response = await call_next(request)
        else:
            response = await call_next(request)
        status_code = response.status_code
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        response.headers["Content-Security-Policy"] = "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'"
        if path.startswith(("/api/", "/admin", "/login", "/register", "/metrics")):
            response.headers.setdefault("X-Robots-Tag", "noindex, nofollow")
        response.headers["X-Request-ID"] = request_id
        return response
    finally:
        route = request.scope.get("route")
        fallback = request.url.path if not request.url.path.startswith("/api/") else "/api/unmatched"
        route_path = getattr(route, "path", fallback)
        duration = time.perf_counter() - started
        http_metrics.observe(request.method, route_path, status_code, duration)
        crawler_info = classify_ai_crawler(request.headers.get("user-agent"))
        referral_engine = classify_ai_referral(request.headers.get("referer"))
        if crawler_info or referral_engine:
            http_metrics.observe_ai_traffic(crawler_info, referral_engine, route_path)
        request_logger.info(json.dumps({
            "event": "http_request", "request_id": request_id, "method": request.method,
            "route": route_path, "status": status_code, "duration_ms": round(duration * 1000, 2),
        }, separators=(",", ":")))


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "app": settings.app_name, "env": settings.app_env, "version": APP_VERSION, "release": str(CURRENT_RELEASE["version"])}


@app.get("/metrics", include_in_schema=False)
def metrics(request: Request) -> PlainTextResponse:
    expected = os.getenv("VALUSee_METRICS_TOKEN", "")
    if settings.app_env.lower() in {"prod", "production"} and (not expected or not secrets.compare_digest(request.headers.get("x-metrics-token", ""), expected)):
        return PlainTextResponse("forbidden\n", status_code=403)
    return PlainTextResponse(http_metrics.prometheus() + infrastructure_prometheus(), media_type="text/plain; version=0.0.4")


@app.get("/privacy", include_in_schema=False)
def privacy_policy() -> dict[str, object]:
    return {"title": "ValuSee 隐私政策", "version": "2026-08-09", "summary": "ValuSee 仅处理用户主动提交的商品信息、账户信息和用户创建的提醒；不以大规模后台爬虫作为数据来源。用户可通过账户接口导出或删除数据。", "contact": os.getenv("VALUSee_PRIVACY_CONTACT", "请在部署前配置客服邮箱")}


@app.get("/terms", include_in_schema=False)
def service_terms() -> dict[str, object]:
    return {"title": "ValuSee 用户服务协议", "version": "2026-08-09", "summary": "价格、优惠、风险和时机建议仅基于已获得的来源证据，不保证实时性或成交结果；下单、支付、退款和售后操作必须由用户确认并在平台完成。"}


@app.get("/ready")
def ready() -> JSONResponse:
    checks = {"database": database_health(), **infrastructure_health()}
    healthy = all(item["status"] == "ok" for item in checks.values())
    return JSONResponse({"status": "ok" if healthy else "error", "checks": checks}, status_code=200 if healthy else 503)


app.include_router(project_router)

web_dist = Path(__file__).resolve().parent.parent / "web" / "dist"


def _web_document() -> str:
    index_path = web_dist / "index.html"
    if index_path.is_file():
        return index_path.read_text(encoding="utf-8")
    return """<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>ValuSee - 买之前，先看清价值</title>
  <meta property="og:title" content="ValuSee - 买之前，先看清价值" />
  <meta property="og:description" content="识别真假同款、算清真实到手价，并持续管理降价与售后。" />
</head>
<body><main id="root">ValuSee</main></body>
</html>"""


def _markdown_response(body: str, *, canonical_path: str = "", status_code: int = 200) -> PlainTextResponse:
    headers = {
        "Vary": "Accept",
        "X-Content-Format": "markdown-for-agents",
        "X-Markdown-Tokens": str(estimate_markdown_tokens(body)),
        "Cache-Control": "public, max-age=300, s-maxage=600, stale-while-revalidate=1200",
    }
    if canonical_path:
        origin = public_base_url()
        headers["Link"] = f'<{origin}{canonical_path}>; rel="canonical"'
    return PlainTextResponse(body, status_code=status_code, media_type="text/markdown; charset=utf-8", headers=headers)


@app.get("/robots.txt", include_in_schema=False)
def robots_txt() -> PlainTextResponse:
    return PlainTextResponse(
        render_robots_txt(),
        media_type="text/plain; charset=utf-8",
        headers={"Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400"},
    )


@app.get("/sitemap.xml", include_in_schema=False)
def sitemap_xml() -> PlainTextResponse:
    published = shopping_store.list_content(status="published", limit=500)
    return PlainTextResponse(
        render_sitemap_xml(published),
        media_type="application/xml; charset=utf-8",
        headers={"Cache-Control": "public, max-age=300, s-maxage=600, stale-while-revalidate=1200"},
    )


@app.get("/llms.txt", include_in_schema=False)
def llms_txt() -> PlainTextResponse:
    published = shopping_store.list_content(status="published", limit=200)
    products = commerce_catalog.list_products(limit=200)
    return _markdown_response(render_llms_txt(published, products), canonical_path="/llms.txt")


@app.get("/llms-full.txt", include_in_schema=False)
def llms_full_txt() -> PlainTextResponse:
    published = shopping_store.list_content(status="published", limit=200)
    products = commerce_catalog.list_products(limit=200)
    return _markdown_response(render_llms_full_txt(published, products), canonical_path="/llms-full.txt")


@app.get("/", include_in_schema=False)
def web_index(request: Request):
    published = shopping_store.list_content(status="published", limit=50)
    products = commerce_catalog.list_products(limit=50)
    if prefers_markdown(request.headers.get("accept")):
        return _markdown_response(render_home_markdown(published, products), canonical_path="/")
    origin = public_base_url()
    document = render_home_html(_web_document(), published, products, base_url=origin)
    return HTMLResponse(
        document,
        headers={
            "Vary": "Accept",
            "Link": f'<{origin}/>; rel="canonical", <{origin}/llms.txt>; rel="alternate"; type="text/markdown"',
        },
    )


if web_dist.exists():
    assets_dir = web_dist / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="web-assets")

    if (web_dist / "ocr").is_dir():
        app.mount("/ocr", StaticFiles(directory=web_dist / "ocr"), name="web-ocr")

    public_dir = web_dist
    brand_dir = public_dir / "brand"
    if brand_dir.exists():
        app.mount("/brand", StaticFiles(directory=brand_dir), name="web-brand")

    @app.get("/manifest.webmanifest", include_in_schema=False)
    def web_manifest() -> FileResponse:
        return FileResponse(public_dir / "manifest.webmanifest", media_type="application/manifest+json")

    @app.get("/sw.js", include_in_schema=False)
    def web_service_worker() -> FileResponse:
        return FileResponse(public_dir / "sw.js", media_type="application/javascript")

    @app.get("/admin", include_in_schema=False)
    def admin_index() -> FileResponse:
        return FileResponse(web_dist / "index.html")

    @app.get("/login", include_in_schema=False)
    def login_index() -> FileResponse:
        return FileResponse(web_dist / "index.html")

    @app.get("/register", include_in_schema=False)
    def register_index() -> FileResponse:
        return FileResponse(web_dist / "index.html")

    @app.get("/product/{product_ref}", include_in_schema=False)
    def product_index(product_ref: str) -> FileResponse:
        del product_ref
        return FileResponse(web_dist / "index.html")


@app.get("/content/{content_id}.md", include_in_schema=False)
def content_markdown(content_id: str) -> PlainTextResponse:
    item = shopping_store.get_content(content_id)
    if not item:
        return PlainTextResponse("# 404 Not Found\n\n请求的内容不存在或未公开发布。\n", status_code=404, media_type="text/markdown; charset=utf-8")
    related = shopping_store.related_content(content_id, limit=4)
    return _markdown_response(render_content_markdown(item, related), canonical_path=f"/content/{content_id}")


@app.get("/content/{content_id}", include_in_schema=False)
def content_index(content_id: str, request: Request):
    item = shopping_store.get_content(content_id)
    document = _web_document()
    if not item:
        if prefers_markdown(request.headers.get("accept")):
            return PlainTextResponse("# 404 Not Found\n\n请求的内容不存在或未公开发布。\n", status_code=404, media_type="text/markdown; charset=utf-8")
        return HTMLResponse(document, status_code=404)
    related = shopping_store.related_content(content_id, limit=4)
    if prefers_markdown(request.headers.get("accept")):
        return _markdown_response(render_content_markdown(item, related), canonical_path=f"/content/{content_id}")
    origin = public_base_url()
    rendered = render_content_html(document, item, related, base_url=origin)
    return HTMLResponse(
        rendered,
        headers={
            "Vary": "Accept",
            "Link": f'<{origin}/content/{content_id}>; rel="canonical", <{origin}/content/{content_id}.md>; rel="alternate"; type="text/markdown"',
        },
    )


@app.get("/share/{share_token}.md", include_in_schema=False)
def shared_decision_markdown(share_token: str) -> PlainTextResponse:
    share = shopping_store.get_share(share_token)
    if not share:
        return PlainTextResponse("# 404 Not Found\n\n公开分享链接不存在、已撤销或已过期。\n", status_code=404, media_type="text/markdown; charset=utf-8")
    return _markdown_response(render_share_markdown(share), canonical_path=f"/share/{share_token}")


@app.get("/share/{share_token}", include_in_schema=False)
def shared_decision_index(share_token: str, request: Request):
    share = shopping_store.get_share(share_token)
    document = _web_document()
    if not share:
        if prefers_markdown(request.headers.get("accept")):
            return PlainTextResponse("# 404 Not Found\n\n公开分享链接不存在、已撤销或已过期。\n", status_code=404, media_type="text/markdown; charset=utf-8")
        return HTMLResponse(document, status_code=404)
    if prefers_markdown(request.headers.get("accept")):
        return _markdown_response(render_share_markdown(share), canonical_path=f"/share/{share_token}")
    origin = public_base_url()
    rendered = render_share_html(document, share, share_token=share_token, base_url=origin)
    return HTMLResponse(
        rendered,
        headers={
            "Vary": "Accept",
            "X-Robots-Tag": "noindex, nofollow",
            "Link": f'<{origin}/share/{share_token}.md>; rel="alternate"; type="text/markdown"',
        },
    )


@app.get("/{key_name}.txt", include_in_schema=False)
def indexnow_key_verification(key_name: str) -> PlainTextResponse:
    configured = indexnow_key()
    if not configured or not secrets.compare_digest(key_name, configured):
        return PlainTextResponse("not found\n", status_code=404, media_type="text/plain; charset=utf-8")
    return PlainTextResponse(f"{configured}\n", media_type="text/plain; charset=utf-8")

from __future__ import annotations

import os
from typing import Any

APP_VERSION = "0.2.0"

CURRENT_RELEASE: dict[str, Any] = {
    "version": "2026.12.18",
    "app_version": APP_VERSION,
    "released_at": "2026-12-18",
    "title": "ValuSee 见值 2026.12.18 版本已更新：GEO 生成式引擎优化上线",
    "summary": "全面升级 AI 搜索可读性与导购引文透明度，新增 llms.txt、Markdown 直读、JSON-LD 结构化图谱与管理端 GEO 监测工作台。",
    "highlights": [
        "AI 搜索与智能体直读：上线分级 /robots.txt、动态 /llms.txt、/llms-full.txt、/sitemap.xml 与 Markdown 镜像（Accept: text/markdown）。",
        "结构化图谱与语义快照：首页、选购指南与公开分享页支持服务端语义内容与 Schema.org JSON-LD（Article / FAQPage / Product / Offer）。",
        "AI 导购引文可信度增强：小值导购新增引用利用率、信源域名多样性与时效标注统计，每条结论更易核验。",
        "管理端新增「GEO 优化」工作台：支持 Princeton GEO 6 维内容与网页体检、PAWC / 竞品 SOV / 信源缺口监测及 AI 爬虫遥测。",
    ],
    "links": [
        {"label": "AI 索引 (llms.txt)", "href": "/llms.txt"},
        {"label": "站点地图 (sitemap.xml)", "href": "/sitemap.xml"},
    ],
}


def get_latest_release() -> dict[str, Any]:
    commit = (
        os.getenv("VERCEL_GIT_COMMIT_SHA")
        or os.getenv("GITHUB_SHA")
        or os.getenv("VALUSee_GIT_SHA")
        or ""
    ).strip()[:7]
    return {
        **CURRENT_RELEASE,
        "commit": commit,
    }

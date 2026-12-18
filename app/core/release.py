from __future__ import annotations

import os
from typing import Any

APP_VERSION = "0.2.1"

CURRENT_RELEASE: dict[str, Any] = {
    "version": "2026.12.18-r2",
    "app_version": APP_VERSION,
    "released_at": "2026-12-18",
    "title": "ValuSee 见值已更新：导购与分享体验升级",
    "summary": "AI 导购来源展示更清晰，公开指南与对比分享更易查看和转发。",
    "highlights": [
        "小值导购回答补充了更清晰的来源核验信息，下单前对照原平台核查更方便。",
        "公开选购指南与对比分享页的内容摘要和商品信息展示更完整，发给家人朋友一目了然。",
        "优化了公开指南在各类搜索工具中的查找体验，常见选购问题更容易直达对应页面。",
        "新增版本更新提示，后续上线新功能时会第一时间提醒并支持一键刷新。",
    ],
    "links": [],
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

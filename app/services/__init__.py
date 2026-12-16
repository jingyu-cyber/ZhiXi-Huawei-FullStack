"""
BiliMind 知识树导航系统

服务模块初始化（PEP 562 延迟导入，避免未用到重型 AI 依赖时拖慢后端启动）
"""
from __future__ import annotations

import importlib
from typing import Any

_LAZY_EXPORTS: dict[str, tuple[str, str]] = {
    "BilibiliService": ("app.services.bilibili", "BilibiliService"),
    "ContentFetcher": ("app.services.content_fetcher", "ContentFetcher"),
    "ASRService": ("app.services.asr", "ASRService"),
    "RAGService": ("app.services.rag", "RAGService"),
    "wbi_signer": ("app.services.wbi", "wbi_signer"),
}

__all__ = [
    "BilibiliService",
    "ContentFetcher",
    "ASRService",
    "RAGService",
    "wbi_signer",
]


def __getattr__(name: str) -> Any:
    target = _LAZY_EXPORTS.get(name)
    if target is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    mod_name, attr_name = target
    mod = importlib.import_module(mod_name)
    value = getattr(mod, attr_name)
    globals()[name] = value
    return value

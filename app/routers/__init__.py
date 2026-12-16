"""
BiliMind 知识树导航系统

路由模块初始化（PEP 562 延迟导入，避免单路由导入触发重型模块加载）
"""
from __future__ import annotations

import importlib
from typing import Any

__all__ = ["auth", "favorites", "knowledge", "chat", "organizer"]


def __getattr__(name: str) -> Any:
    if name in __all__:
        mod = importlib.import_module(f"app.routers.{name}")
        globals()[name] = mod
        return mod
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")

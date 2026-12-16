"""
BiliMind — 统一 LLM Provider 调度层

支持 DashScope (阿里云通义千问) 和 讯飞星火 Spark，通过 LLM_PROVIDER 环境变量切换。

使用方式:
    from app.services.llm_provider import get_llm_config, create_async_client, create_client
    api_key, base_url, model = get_llm_config()
    client = create_async_client()
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Optional

from loguru import logger
from openai import AsyncOpenAI, OpenAI

from app.config import settings


def _read_env_fallback(key: str) -> str:
    val = os.getenv(key, "").strip()
    if val:
        return val
    env_path = Path(".env")
    if env_path.is_file():
        for ln in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():
            s = ln.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            if k.strip() == key:
                return v.strip().strip("'").strip('"')
    return ""


def get_fallback_llm_config() -> Optional[tuple[str, str, str]]:
    """当主 Provider（如 ModelArts 403/未开通）不可用时，返回备用 OpenAI 兼容配置 (api_key, base_url, model)。"""
    ds_key = _read_env_fallback("DEEPSEEK_API_KEY")
    oa_key = (settings.openai_api_key or _read_env_fallback("OPENAI_API_KEY")).strip()
    ds_base = _read_env_fallback("DEEPSEEK_BASE_URL") or "https://api.deepseek.com/v1"
    if ds_base.rstrip("/") == "https://api.deepseek.com":
        ds_base = "https://api.deepseek.com/v1"
    ds_model = _read_env_fallback("DEEPSEEK_MODEL") or "deepseek-chat"

    if ds_key:
        return ds_key, ds_base.rstrip("/"), ds_model
    if oa_key:
        oa_base = (settings.openai_base_url or _read_env_fallback("OPENAI_BASE_URL") or ds_base).strip().rstrip("/")
        oa_model = (settings.llm_model or "").strip()
        if not oa_model or oa_model == "gpt-4-turbo":
            oa_model = ds_model if "deepseek" in oa_base else "gpt-4-turbo"
        return oa_key, oa_base, oa_model
    return None


def get_llm_candidates() -> list[tuple[str, str, str, dict]]:
    """返回按优先级排序的 LLM 候选列表 [(api_key, base_url, model, extra_body)]，支持自动故障切换。"""
    candidates: list[tuple[str, str, str, dict]] = []
    seen: set[tuple[str, str, str]] = set()

    primary_key, primary_base, primary_model = get_llm_config()
    if primary_key and primary_base and primary_model:
        sig = (primary_key.strip(), primary_base.strip().rstrip("/"), primary_model.strip())
        seen.add(sig)
        candidates.append((sig[0], sig[1], sig[2], get_extra_body()))

    fb = get_fallback_llm_config()
    if fb:
        fb_sig = (fb[0].strip(), fb[1].strip().rstrip("/"), fb[2].strip())
        if fb_sig[0] and fb_sig not in seen:
            seen.add(fb_sig)
            candidates.append((fb_sig[0], fb_sig[1], fb_sig[2], {}))

    return candidates


def is_huawei_provider() -> bool:
    """判断当前是否处于华为云 ModelArts MaaS / 盘古提供方。"""
    return settings.llm_provider.strip().lower() in ("huawei_maas", "huawei", "pangu", "modelarts")


def get_llm_config() -> tuple[str, str, str]:
    """
    根据 LLM_PROVIDER 返回 (api_key, base_url, model)。

    支持 huawei_maas (华为云 ModelArts MaaS / 盘古) / spark (讯飞星火) / dashscope (阿里云兼容)。
    """
    provider = settings.llm_provider.strip().lower()

    if provider in ("huawei_maas", "huawei", "pangu", "modelarts"):
        api_key = settings.huawei_maas_api_key or settings.openai_api_key
        base_url = settings.huawei_maas_base_url
        model = settings.huawei_maas_model
    elif provider == "spark":
        api_key = settings.spark_api_key or settings.openai_api_key
        base_url = settings.spark_base_url
        model = settings.spark_model
    else:
        # 默认 dashscope / openai 兼容
        api_key = settings.openai_api_key
        base_url = settings.openai_base_url
        model = settings.llm_model

    return api_key, base_url, model


def create_async_client(timeout: float = 60.0) -> AsyncOpenAI:
    """创建异步 OpenAI 兼容客户端（用于 extractor / agent / compiler / learning_path）。"""
    api_key, base_url, _model = get_llm_config()
    return AsyncOpenAI(api_key=api_key, base_url=base_url, timeout=timeout)


def create_client(timeout: float = 60.0) -> OpenAI:
    """创建同步 OpenAI 兼容客户端（用于 chat.py 非流式调用）。"""
    api_key, base_url, _model = get_llm_config()
    return OpenAI(api_key=api_key, base_url=base_url, timeout=timeout)


def get_extra_body() -> dict:
    """为华为云 ModelArts MaaS（如 openpangu-2.0-pro）关闭长思考链路，加速实时交互响应。"""
    if is_huawei_provider():
        return {"thinking": {"type": "disabled"}}
    return {}


def get_model_name() -> str:
    """获取当前 Provider 的模型名。"""
    _api_key, _base_url, model = get_llm_config()
    return model


def get_provider_name() -> str:
    """获取当前 Provider 名称（用于日志/调试）。"""
    return settings.llm_provider.lower()


def infer_provider_from_url(base_url: str) -> str:
    low = (base_url or "").lower()
    if "modelarts" in low or "huaweicloud" in low:
        return "huawei_maas"
    if "deepseek" in low:
        return "deepseek"
    return get_provider_name()


async def chat_complete_with_failover(
    messages: list[dict[str, Any]],
    *,
    temperature: float = 0.4,
    max_tokens: int = 2000,
    timeout: float = 45.0,
    response_format: dict[str, Any] | None = None,
) -> tuple[str, str, str]:
    """依次尝试主/备 LLM 候选池（如 ModelArts MaaS -> DeepSeek -> OpenAI），返回 (content, provider, model)。"""
    candidates = get_llm_candidates()
    if not candidates:
        k, u, m = get_llm_config()
        if not k:
            raise RuntimeError("未配置可用大模型 API Key")
        candidates = [(k, u, m, get_extra_body())]

    last_exc: Exception | None = None
    for api_key, base_url, model, extra in candidates:
        if not api_key:
            continue
        provider_name = infer_provider_from_url(base_url)
        kwargs: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if extra:
            kwargs["extra_body"] = extra
        if response_format is not None:
            kwargs["response_format"] = response_format
        try:
            async with AsyncOpenAI(api_key=api_key, base_url=base_url, timeout=timeout) as client:
                resp = await client.chat.completions.create(**kwargs)
                text = (resp.choices[0].message.content or "").strip()
                return text, provider_name, model
        except Exception as exc:
            last_exc = exc
            logger.warning(f"[llm] 候选 {provider_name}/{model} 调用失败，尝试备用引擎: {exc}")
            continue

    assert last_exc is not None
    raise last_exc

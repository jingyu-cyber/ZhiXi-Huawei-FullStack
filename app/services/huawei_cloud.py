"""
华为云底座与 HarmonyOS / 小艺生态服务适配层

纯 Python 异步实现，基于标准库 hmac/hashlib + httpx：
1. Huawei Cloud APIG SDK-HMAC-SHA256 规范签名
2. Huawei Cloud SIS（语音合成 TTS / 短语音识别 ASR）
3. Huawei Cloud OCR（通用文字 / 板书课件识别）
4. Huawei Cloud OBS（对象存储上传与签名）
5. Huawei DCS Redis / 本地 JSON 双态跨端流转（Continuation）存储
6. 华为云全栈能力实时预检（C01 SystemCapabilities）
"""

from __future__ import annotations

import asyncio
import base64
from datetime import datetime, timezone
from email.utils import formatdate
import hashlib
import hmac
import json
import os
import secrets
import shutil
import time
from typing import Any, Optional
from urllib.parse import quote, unquote, urlsplit

import httpx
from loguru import logger

from app.config import settings


def _hmac_sha256_hex(secret: str, message: str) -> str:
    return hmac.new(secret.encode("utf-8"), message.encode("utf-8"), hashlib.sha256).hexdigest()


def sign_huawei_sdk_hmac_sha256(
    method: str,
    url: str,
    headers: Optional[dict[str, str]] = None,
    body: bytes = b"",
    ak: str = "",
    sk: str = "",
    timestamp: Optional[str] = None,
) -> dict[str, str]:
    """生成华为云 APIG 官方 SDK-HMAC-SHA256 请求头签名。"""
    parsed = urlsplit(url)
    host = parsed.netloc
    path = parsed.path or "/"
    if not path.endswith("/"):
        canonical_uri = quote(unquote(path), safe="/~") + "/"
    else:
        canonical_uri = quote(unquote(path), safe="/~")

    # 规范化查询参数
    query_pairs: list[tuple[str, str]] = []
    if parsed.query:
        for seg in parsed.query.split("&"):
            if not seg:
                continue
            if "=" in seg:
                k, v = seg.split("=", 1)
                query_pairs.append((unquote(k), unquote(v)))
            else:
                query_pairs.append((unquote(seg), ""))
    query_pairs.sort(key=lambda item: (item[0], item[1]))
    canonical_query = "&".join(
        f"{quote(k, safe='~')}={quote(v, safe='~')}" for k, v in query_pairs
    )

    x_sdk_date = timestamp or datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    merged: dict[str, str] = {"host": host, "x-sdk-date": x_sdk_date}
    for k, v in (headers or {}).items():
        lk = k.strip().lower()
        if lk == "authorization":
            continue
        merged[lk] = str(v).strip()

    signed_headers = sorted(merged.keys())
    canonical_headers = "".join(f"{k}:{merged[k]}\n" for k in signed_headers)
    signed_headers_str = ";".join(signed_headers)
    body_hash = hashlib.sha256(body or b"").hexdigest()

    canonical_request = "\n".join(
        [
            method.upper(),
            canonical_uri,
            canonical_query,
            canonical_headers,
            signed_headers_str,
            body_hash,
        ]
    )
    hashed_request = hashlib.sha256(canonical_request.encode("utf-8")).hexdigest()
    string_to_sign = f"SDK-HMAC-SHA256\n{x_sdk_date}\n{hashed_request}"
    signature = _hmac_sha256_hex(sk, string_to_sign)

    auth_header = (
        f"SDK-HMAC-SHA256 Access={ak}, SignedHeaders={signed_headers_str}, Signature={signature}"
    )

    result_headers = dict(headers or {})
    result_headers["Host"] = host
    result_headers["X-Sdk-Date"] = x_sdk_date
    result_headers["Authorization"] = auth_header
    return result_headers


def _build_huawei_auth_headers(
    method: str,
    url: str,
    body_bytes: bytes,
    base_headers: dict[str, str],
) -> dict[str, str]:
    headers = dict(base_headers)
    if settings.huawei_cloud_ak.strip() and settings.huawei_cloud_sk.strip():
        return sign_huawei_sdk_hmac_sha256(
            method=method,
            url=url,
            headers=headers,
            body=body_bytes,
            ak=settings.huawei_cloud_ak.strip(),
            sk=settings.huawei_cloud_sk.strip(),
        )
    if settings.huawei_cloud_iam_token.strip():
        headers["X-Auth-Token"] = settings.huawei_cloud_iam_token.strip()
        return headers
    raise RuntimeError("华为云 IAM 凭据未配置（需设置 HUAWEI_CLOUD_AK/HUAWEI_CLOUD_SK 或 HUAWEI_CLOUD_IAM_TOKEN）")


class HuaweiSISClient:
    """华为云语音交互服务 SIS 客户端（TTS 合成 + 短语音 ASR 识别）。"""

    def is_configured(self) -> bool:
        has_auth = bool(
            (settings.huawei_cloud_ak.strip() and settings.huawei_cloud_sk.strip())
            or settings.huawei_cloud_iam_token.strip()
        )
        return bool(has_auth and settings.huawei_cloud_project_id.strip())

    async def synthesize_tts(
        self,
        text: str,
        voice_property: Optional[str] = None,
        audio_format: str = "mp3",
    ) -> bytes:
        if not self.is_configured():
            raise RuntimeError("华为云 SIS 未配置")
        endpoint = settings.huawei_sis_endpoint.rstrip("/")
        project_id = settings.huawei_cloud_project_id.strip()
        url = f"{endpoint}/v1/{project_id}/tts"
        payload = {
            "text": text.strip(),
            "config": {
                "audio_format": audio_format,
                "sample_rate": "16000",
                "property": voice_property or settings.huawei_sis_tts_property,
                "speed": 0,
                "pitch": 0,
                "volume": 50,
            },
        }
        body_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers = _build_huawei_auth_headers(
            "POST",
            url,
            body_bytes,
            {"Content-Type": "application/json"},
        )
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(url, content=body_bytes, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        audio_b64 = data.get("result", {}).get("data") or ""
        if not audio_b64:
            raise RuntimeError(f"华为云 SIS 未返回音频数据: {data}")
        return base64.b64decode(audio_b64)

    async def recognize_short_audio(
        self,
        audio_bytes: bytes,
        audio_format: str = "wav",
        property_name: str = "chinese_16k_general",
    ) -> str:
        if not self.is_configured():
            raise RuntimeError("华为云 SIS 未配置")
        endpoint = settings.huawei_sis_endpoint.rstrip("/")
        project_id = settings.huawei_cloud_project_id.strip()
        url = f"{endpoint}/v1/{project_id}/asr/short-audio"
        payload = {
            "data": base64.b64encode(audio_bytes).decode("ascii"),
            "config": {
                "audio_format": audio_format,
                "property": property_name,
                "add_punc": "yes",
            },
        }
        body_bytes = json.dumps(payload).encode("utf-8")
        headers = _build_huawei_auth_headers(
            "POST",
            url,
            body_bytes,
            {"Content-Type": "application/json"},
        )
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(url, content=body_bytes, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        return str(data.get("result", {}).get("text") or "").strip()


class HuaweiOCRClient:
    """华为云 OCR 通用文字识别客户端（板书/课件截图提取）。"""

    def is_configured(self) -> bool:
        has_auth = bool(
            (settings.huawei_cloud_ak.strip() and settings.huawei_cloud_sk.strip())
            or settings.huawei_cloud_iam_token.strip()
        )
        return bool(has_auth and settings.huawei_cloud_project_id.strip())

    async def recognize_general_text(
        self,
        image_base64: Optional[str] = None,
        image_url: Optional[str] = None,
    ) -> dict[str, Any]:
        if not self.is_configured():
            raise RuntimeError("华为云 OCR 未配置")
        if not image_base64 and not image_url:
            raise ValueError("必须提供 image_base64 或 image_url")

        endpoint = settings.huawei_ocr_endpoint.rstrip("/")
        project_id = settings.huawei_cloud_project_id.strip()
        url = f"{endpoint}/v2/{project_id}/ocr/general-text"
        payload: dict[str, Any] = {"detect_direction": True}
        if image_base64:
            # 兼容前端 FileReader 直接传来的 data URI，华为云 OCR 只接受纯 Base64
            clean_image = image_base64.strip()
            if clean_image.startswith("data:") and "," in clean_image:
                clean_image = clean_image.split(",", 1)[1]
            payload["image"] = clean_image
        else:
            payload["url"] = image_url

        body_bytes = json.dumps(payload).encode("utf-8")
        headers = _build_huawei_auth_headers(
            "POST",
            url,
            body_bytes,
            {"Content-Type": "application/json"},
        )
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(url, content=body_bytes, headers=headers)
            resp.raise_for_status()
            data = resp.json()

        blocks = data.get("result", {}).get("words_block_list") or []
        lines = [str(b.get("words") or "").strip() for b in blocks if b.get("words")]
        return {
            "text": "\n".join(lines),
            "blocks": lines,
            "count": len(lines),
        }


class HuaweiOBSClient:
    """华为云 OBS 对象存储客户端（HMAC-SHA1 标准授权头）。"""

    def is_configured(self) -> bool:
        return bool(
            settings.huawei_cloud_ak.strip()
            and settings.huawei_cloud_sk.strip()
            and settings.huawei_obs_bucket.strip()
            and settings.huawei_obs_endpoint.strip()
        )

    async def upload_bytes(
        self,
        object_key: str,
        content: bytes,
        content_type: str = "application/octet-stream",
    ) -> dict[str, Any]:
        if not self.is_configured():
            raise RuntimeError("华为云 OBS 未配置")

        ak = settings.huawei_cloud_ak.strip()
        sk = settings.huawei_cloud_sk.strip()
        bucket = settings.huawei_obs_bucket.strip()
        parsed_ep = urlsplit(settings.huawei_obs_endpoint.strip())
        scheme = parsed_ep.scheme or "https"
        ep_host = parsed_ep.netloc or parsed_ep.path
        clean_prefix = settings.huawei_obs_prefix.strip().strip("/")
        clean_key = object_key.strip().lstrip("/")
        full_key = f"{clean_prefix}/{clean_key}" if clean_prefix else clean_key

        date_str = formatdate(usegmt=True)
        canonical_resource = f"/{bucket}/{full_key}"
        string_to_sign = f"PUT\n\n{content_type}\n{date_str}\n{canonical_resource}"
        sig = base64.b64encode(
            hmac.new(sk.encode("utf-8"), string_to_sign.encode("utf-8"), hashlib.sha1).digest()
        ).decode("ascii")

        target_url = f"{scheme}://{bucket}.{ep_host}/{quote(full_key, safe='/')}"
        headers = {
            "Host": f"{bucket}.{ep_host}",
            "Date": date_str,
            "Content-Type": content_type,
            "Authorization": f"OBS {ak}:{sig}",
        }
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.put(target_url, content=content, headers=headers)
            resp.raise_for_status()

        return {
            "bucket": bucket,
            "key": full_key,
            "url": target_url,
            "size": len(content),
        }


class HuaweiContinuationStore:
    """鸿蒙跨端流转（Continuation）状态存储：优先华为云 DCS Redis，兜底本地 JSON。"""

    def __init__(self, persist_path: str = "data/harmony_continuation.json"):
        self.persist_path = persist_path
        self._memory: dict[str, dict[str, Any]] = {}
        self._pairings: dict[str, dict[str, Any]] = {}
        self._subscribers: dict[str, list[asyncio.Queue]] = {}
        self._loaded = False

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        try:
            if os.path.exists(self.persist_path):
                with open(self.persist_path, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                if isinstance(raw, dict):
                    if "__pairings__" in raw and isinstance(raw["__pairings__"], dict):
                        self._pairings = raw["__pairings__"]
                        self._memory = {
                            k: v for k, v in raw.items() if k != "__pairings__" and isinstance(v, dict)
                        }
                    else:
                        self._memory = raw
        except Exception as exc:
            logger.warning(f"读取鸿蒙流转状态文件失败: {exc}")

    def _flush_local(self) -> None:
        try:
            os.makedirs(os.path.dirname(self.persist_path) or "data", exist_ok=True)
            payload = {**self._memory, "__pairings__": self._pairings}
            with open(self.persist_path, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False, indent=2)
        except Exception as exc:
            logger.warning(f"保存鸿蒙流转状态失败: {exc}")

    def subscribe(self, session_id: str) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=32)
        self._subscribers.setdefault(session_id, []).append(q)
        return q

    def unsubscribe(self, session_id: str, q: asyncio.Queue) -> None:
        subs = self._subscribers.get(session_id)
        if not subs:
            return
        try:
            subs.remove(q)
        except ValueError:
            pass
        if not subs:
            self._subscribers.pop(session_id, None)

    def _notify_subscribers(self, session_id: str, record: dict[str, Any]) -> None:
        for q in list(self._subscribers.get(session_id, [])):
            try:
                if q.full():
                    q.get_nowait()
                q.put_nowait(record)
            except Exception:
                pass

    async def _try_redis(self):
        url = settings.huawei_redis_url.strip()
        if not url:
            return None
        try:
            import redis.asyncio as aioredis  # type: ignore
            return aioredis.from_url(url, decode_responses=True, socket_connect_timeout=2.0)
        except Exception:
            return None

    async def save_state(self, session_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        record = {
            **payload,
            "session_id": session_id,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        client = await self._try_redis()
        if client is not None:
            try:
                await client.set(
                    f"zhixi:harmony:continuation:{session_id}",
                    json.dumps(record, ensure_ascii=False),
                    ex=86400,
                )
                record["storage_backend"] = "huawei_dcs_redis"
                self._notify_subscribers(session_id, record)
                return record
            except Exception as exc:
                logger.warning(f"DCS Redis 写入失败，降级本地存储: {exc}")
            finally:
                try:
                    await client.aclose()
                except Exception:
                    pass

        self._ensure_loaded()
        record["storage_backend"] = "local_json"
        self._memory[session_id] = record
        self._flush_local()
        self._notify_subscribers(session_id, record)
        return record

    async def get_state(self, session_id: str) -> Optional[dict[str, Any]]:
        client = await self._try_redis()
        if client is not None:
            try:
                raw = await client.get(f"zhixi:harmony:continuation:{session_id}")
                if raw:
                    return json.loads(raw)
            except Exception as exc:
                logger.warning(f"DCS Redis 读取失败，降级本地存储: {exc}")
            finally:
                try:
                    await client.aclose()
                except Exception:
                    pass

        self._ensure_loaded()
        return self._memory.get(session_id)

    async def create_pairing(
        self,
        session_id: str,
        user_name: str,
        device_type: str = "phone",
    ) -> dict[str, Any]:
        """创建真实手机/平板扫码多端同步配对码。"""
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        self._ensure_loaded()
        now_ts = time.time()
        # 清理超过 24 小时的旧配对码
        expired = [k for k, v in self._pairings.items() if now_ts - float(v.get("created_ts") or 0) > 86400]
        for k in expired:
            self._pairings.pop(k, None)

        code = "".join(secrets.choice(alphabet) for _ in range(6))
        while code in self._pairings:
            code = "".join(secrets.choice(alphabet) for _ in range(6))

        entry = {
            "pair_code": code,
            "session_id": session_id,
            "user_name": user_name or "同学",
            "default_device": device_type or "phone",
            "created_ts": now_ts,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "connected_devices": {},
        }
        client = await self._try_redis()
        if client is not None:
            try:
                await client.set(
                    f"zhixi:harmony:pair:{code}",
                    json.dumps(entry, ensure_ascii=False),
                    ex=86400,
                )
            except Exception:
                pass
            finally:
                try:
                    await client.aclose()
                except Exception:
                    pass

        self._pairings[code] = entry
        self._flush_local()
        return entry

    async def get_pairing(self, pair_code: str) -> Optional[dict[str, Any]]:
        code = (pair_code or "").strip().upper()
        if not code:
            return None
        client = await self._try_redis()
        if client is not None:
            try:
                raw = await client.get(f"zhixi:harmony:pair:{code}")
                if raw:
                    return json.loads(raw)
            except Exception:
                pass
            finally:
                try:
                    await client.aclose()
                except Exception:
                    pass
        self._ensure_loaded()
        return self._pairings.get(code)

    async def touch_companion(
        self,
        pair_code: str,
        device_type: Optional[str] = None,
        device_label: Optional[str] = None,
    ) -> Optional[dict[str, Any]]:
        entry = await self.get_pairing(pair_code)
        if not entry:
            return None
        now_ts = time.time()
        devices = dict(entry.get("connected_devices") or {})
        if device_type:
            dev_key = device_type.strip().lower()
            devices[dev_key] = {
                "device_type": dev_key,
                "label": (device_label or dev_key).strip()[:32],
                "last_seen_ts": now_ts,
                "last_seen_at": datetime.now(timezone.utc).isoformat(),
            }
        # 仅保留近 90 秒仍在线的伴随端
        active = {
            k: v for k, v in devices.items() if now_ts - float(v.get("last_seen_ts") or 0) <= 90.0
        }
        entry["connected_devices"] = active

        code = entry["pair_code"]
        self._ensure_loaded()
        self._pairings[code] = entry
        self._flush_local()
        client = await self._try_redis()
        if client is not None:
            try:
                await client.set(
                    f"zhixi:harmony:pair:{code}",
                    json.dumps(entry, ensure_ascii=False),
                    ex=86400,
                )
            except Exception:
                pass
            finally:
                try:
                    await client.aclose()
                except Exception:
                    pass
        return entry


continuation_store = HuaweiContinuationStore()


def _detect_redis_configured() -> bool:
    if not settings.huawei_redis_url.strip():
        return False
    try:
        __import__("redis")
        return True
    except Exception:
        return False


def check_system_capabilities() -> dict[str, Any]:
    """实时探测华为云及本地运行时各项能力，对齐前端 C01 SystemCapabilities 契约。"""
    provider = settings.llm_provider.strip().lower() or "dashscope"
    if provider in ("huawei_maas", "huawei", "pangu", "modelarts"):
        llm_ready = bool((settings.huawei_maas_api_key or settings.openai_api_key).strip())
        active_model = settings.huawei_maas_model
    elif provider == "spark":
        llm_ready = bool((settings.spark_api_key or settings.openai_api_key).strip())
        active_model = settings.spark_model
    else:
        llm_ready = bool(settings.openai_api_key.strip())
        active_model = settings.llm_model

    db_url = settings.database_url.strip().lower()
    is_rds = any(k in db_url for k in ("postgresql", "postgres", "gauss", "opengauss", "mysql"))
    redis_ready = _detect_redis_configured()
    obs_ready = HuaweiOBSClient().is_configured()
    ocr_ready = HuaweiOCRClient().is_configured()
    sis_configured = HuaweiSISClient().is_configured()
    try:
        from app.routers.tts import is_sis_circuit_open

        sis_circuit_open = is_sis_circuit_open()
    except Exception:
        sis_circuit_open = False
    sis_ready = sis_configured and not sis_circuit_open
    celia_a2a_ready = bool(settings.celia_a2a_enabled)
    ffmpeg_ready = shutil.which("ffmpeg") is not None
    huawei_account_ready = bool(settings.huawei_oauth_client_id.strip() and settings.huawei_oauth_redirect_uri.strip())

    missing_hints: list[str] = []
    if not llm_ready:
        if provider in ("huawei_maas", "huawei", "pangu", "modelarts"):
            missing_hints.append("未配置 HUAWEI_MAAS_API_KEY（华为云 ModelArts MaaS 盘古/DeepSeek API Key）")
        else:
            missing_hints.append(f"当前 LLM_PROVIDER={provider} 尚未配置对应 API Key（建议切换为 LLM_PROVIDER=huawei_maas）")
    if not is_rds:
        missing_hints.append("DATABASE_URL 当前为本地 SQLite，生产环境可配置华为云 RDS (postgresql+asyncpg://...)")
    if not redis_ready:
        missing_hints.append("未启用 HUAWEI_REDIS_URL（当前跨端流转状态使用本地 JSON 持久化兜底）")
    if not obs_ready:
        missing_hints.append("未配置 HUAWEI_OBS_BUCKET / HUAWEI_CLOUD_AK / HUAWEI_CLOUD_SK")
    if not ocr_ready:
        missing_hints.append("未配置 HUAWEI_CLOUD_PROJECT_ID 与 AK/SK，华为云 OCR 暂未启用")
    if not sis_configured:
        missing_hints.append("未配置华为云 SIS 凭据，TTS 当前自动降级为 Edge TTS / 浏览器本地播报")
    elif sis_circuit_open:
        missing_hints.append("华为云 SIS 近期 401/403 或超时处于熔断冷却，TTS 自动降级为 Edge TTS / 浏览器本地播报")
    if not huawei_account_ready:
        missing_hints.append("未配置 HUAWEI_OAUTH_CLIENT_ID，华为账号扫码登录需填入开发者应用凭据")

    return {
        "llm_ready": llm_ready,
        "llm_provider": provider,
        "rds_ready": is_rds,
        "redis_ready": redis_ready,
        "obs_ready": obs_ready,
        "ocr_ready": ocr_ready,
        "sis_ready": sis_ready,
        "celia_a2a_ready": celia_a2a_ready,
        "ffmpeg_ready": ffmpeg_ready,
        "demo_ready": True,
        "missing_hints": missing_hints,
        "huawei_cloud_region": settings.huawei_cloud_region,
        "huawei_maas_model": active_model,
        "huawei_account_ready": huawei_account_ready,
        "database_dialect": "rds_postgres_gaussdb" if is_rds else "sqlite_local",
        "harmony_native_app_ready": True,
    }

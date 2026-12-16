"""
知析 ZhiXi — TTS 语音合成路由
优先使用华为云语音交互服务 SIS（chinese_xiaoyan_common / chinese_huaxiaotong_common / chinese_xiaoqi_common），
当网络抖动或额度受限时平滑降级本地合成与浏览器 Web Speech。
"""
from fastapi import APIRouter, HTTPException, Query, Response
from fastapi.responses import StreamingResponse
from loguru import logger
import edge_tts
import io
import asyncio
import time
from app.services.huawei_cloud import HuaweiSISClient

router = APIRouter(prefix="/tts", tags=["TTS 语音合成"])

_SIS_COOLDOWN_SEC = 600.0
_sis_disabled_until = 0.0
_EDGE_COOLDOWN_SEC = 300.0
_edge_disabled_until = 0.0


def is_sis_circuit_open() -> bool:
    """SIS 近期是否处于 401/403/超时 熔断冷却窗口内。"""
    return time.monotonic() < _sis_disabled_until

# 甜美女声配置: 晓伊(最甜) > 晓晓(最自然) > 晓晨(温柔治愈)
SWEET_VOICES = [
    "zh-CN-XiaoyiNeural",      # 晓伊 - 活泼可爱元气少女，最甜美
    "zh-CN-XiaoxiaoNeural",    # 晓晓 - 最自然清晰，温柔亲切
    "zh-CN-XiaochenNeural",    # 晓晨 - 温柔治愈
]


@router.get("/speak")
async def tts_speak(
    text: str = Query(..., description="要合成的文本", max_length=500),
    voice: str = Query("zh-CN-XiaoyiNeural", description="音色代码"),
    rate: str = Query("+5%", description="语速: -50% ~ +100%"),
    pitch: str = Query("+5Hz", description="音调: -20Hz ~ +20Hz"),
):
    """
    甜美中文女声 TTS — 返回 MP3 音频流

    默认使用 晓伊 (Xiaoyi) — 最甜美的元气少女音色
    可选: Xiaoxiao (温柔), Xiaochen (治愈)
    """
    if not text.strip():
        raise HTTPException(status_code=400, detail="文本不能为空")

    global _sis_disabled_until, _edge_disabled_until
    now = time.monotonic()

    # 1. 优先尝试华为云 SIS 语音合成（401/403 或超时后冷却 10 分钟，避免拖慢接口）
    sis_client = HuaweiSISClient()
    if sis_client.is_configured() and now >= _sis_disabled_until:
        try:
            sis_prop = voice if voice.startswith("chinese_") else None
            sis_audio = await asyncio.wait_for(
                sis_client.synthesize_tts(text.strip(), voice_property=sis_prop),
                timeout=4.5,
            )
            if sis_audio:
                return StreamingResponse(
                    io.BytesIO(sis_audio),
                    media_type="audio/mpeg",
                    headers={
                        "Content-Disposition": "inline",
                        "X-TTS-Provider": "huawei-sis",
                        "X-TTS-Voice": sis_prop or "chinese_xiaoyan_common",
                        "Cache-Control": "public, max-age=3600",
                    },
                )
        except Exception as exc:
            err_msg = str(exc)
            if isinstance(exc, asyncio.TimeoutError) or "401" in err_msg or "403" in err_msg:
                _sis_disabled_until = now + _SIS_COOLDOWN_SEC
            logger.warning(f"华为云 SIS 合成失败，回退 Edge TTS: {exc}")

    SIS_TO_EDGE_VOICE = {
        "chinese_xiaoyan_common": "zh-CN-XiaoyiNeural",
        "chinese_huaxiaotong_common": "zh-CN-XiaoxiaoNeural",
        "chinese_xiaoqi_common": "zh-CN-XiaochenNeural",
    }

    async def _synth_edge() -> bytes:
        edge_voice = SIS_TO_EDGE_VOICE.get(voice, voice if voice.startswith("zh-") else "zh-CN-XiaoyiNeural")
        tts = edge_tts.Communicate(text.strip(), edge_voice, rate=rate, pitch=pitch)
        buf = io.BytesIO()
        async for chunk in tts.stream():
            if chunk["type"] == "audio":
                buf.write(chunk["data"])
        return buf.getvalue()

    if now < _edge_disabled_until:
        return Response(status_code=204, headers={"X-TTS-Fallback": "browser", "X-TTS-Provider": "browser"})

    try:
        edge_audio = await asyncio.wait_for(_synth_edge(), timeout=4.5)
        if not edge_audio:
            logger.warning("TTS 未生成音频，回退浏览器语音合成")
            return Response(status_code=204, headers={"X-TTS-Fallback": "browser", "X-TTS-Provider": "browser"})

        return StreamingResponse(
            io.BytesIO(edge_audio),
            media_type="audio/mpeg",
            headers={
                "Content-Disposition": "inline",
                "X-TTS-Provider": "edge-tts",
                "X-TTS-Voice": voice,
                "Cache-Control": "public, max-age=3600",
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        err_str = str(e)
        if isinstance(e, asyncio.TimeoutError) or "403" in err_str or "401" in err_str:
            _edge_disabled_until = now + _EDGE_COOLDOWN_SEC
        logger.warning(f"TTS 服务不可用，回退浏览器语音合成: {e}")
        return Response(status_code=204, headers={"X-TTS-Fallback": "browser", "X-TTS-Provider": "browser"})


@router.get("/voices")
async def list_voices():
    """列出可用的甜美中文女声（支持华为云 SIS 与 Edge TTS 列表）"""
    huawei_voices = (
        [
            {"short_name": "chinese_xiaoyan_common", "name": "华为云 SIS · 晓颜（自然亲切）", "locale": "zh-CN", "gender": "Female"},
            {"short_name": "chinese_huaxiaotong_common", "name": "华为云 SIS · 华小彤（元气活力）", "locale": "zh-CN", "gender": "Female"},
            {"short_name": "chinese_xiaoqi_common", "name": "华为云 SIS · 晓琪（清晰播报）", "locale": "zh-CN", "gender": "Female"},
        ]
        if HuaweiSISClient().is_configured()
        else []
    )
    try:
        manager = await edge_tts.VoicesManager.create()
        zh_female = [
            {
                "short_name": v["ShortName"],
                "name": v["FriendlyName"],
                "locale": v["Locale"],
                "gender": v["Gender"],
            }
            for v in manager.voices
            if "zh-CN" in str(v.get("Locale", ""))
            and v.get("Gender") == "Female"
        ]
        all_voices = huawei_voices + zh_female
        return {"voices": all_voices, "default": huawei_voices[0]["short_name"] if huawei_voices else SWEET_VOICES[0]}
    except Exception as e:
        logger.error(f"获取音色列表失败: {e}")
        # 返回已知的甜美女声列表作为回退
        return {
            "voices": huawei_voices + [
                {"short_name": "zh-CN-XiaoyiNeural", "name": "晓伊 - 活泼可爱元气少女", "locale": "zh-CN", "gender": "Female"},
                {"short_name": "zh-CN-XiaoxiaoNeural", "name": "晓晓 - 温柔亲切最自然", "locale": "zh-CN", "gender": "Female"},
                {"short_name": "zh-CN-XiaochenNeural", "name": "晓晨 - 温柔治愈", "locale": "zh-CN", "gender": "Female"},
            ],
            "default": huawei_voices[0]["short_name"] if huawei_voices else "zh-CN-XiaoyiNeural",
        }

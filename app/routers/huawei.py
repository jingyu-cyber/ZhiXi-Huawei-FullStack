"""
知析 ZhiXi — 华为云底座能力预检、Celia 小艺 A2A 开放协议与 HarmonyOS 跨端流转路由
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import hmac
import io
import json
import re
from typing import Any, Optional
from fastapi import APIRouter, Header, HTTPException, Query
from fastapi.responses import StreamingResponse
from loguru import logger
from pydantic import BaseModel, Field
import qrcode
from sqlalchemy import select

from app.config import settings
from app.database import get_db_context
from app.models import VideoCache
from app.routers.auth import get_session
from app.services.graph_store import GraphStore
from app.services.srs import get_due_reviews
from app.utils import resolve_owner_mid
from app.services.huawei_cloud import (
    HuaweiOBSClient,
    HuaweiOCRClient,
    HuaweiSISClient,
    check_system_capabilities,
    continuation_store,
)
from app.services.llm_provider import chat_complete_with_failover, get_provider_name

router = APIRouter(tags=["华为生态与鸿蒙协同"])


class CeliaA2ARequest(BaseModel):
    query: str = Field(..., description="小艺自然语言指令或问题")
    intent: Optional[str] = Field(default=None, description="可选意图: knowledge_qa | srs_due_review | daily_decision | harmony_handoff")
    session_id: str = Field(default="demo_session", description="知析用户会话 ID")
    device_type: str = Field(default="phone", description="目标设备: phone | tablet | watch | headphone | screen")


class ContinuationSaveRequest(BaseModel):
    session_id: str = Field(default="demo_session")
    source_device: str = Field(default="web")
    target_device: str = Field(default="phone")
    route: str = Field(default="/plan")
    active_topic: Optional[str] = Field(default=None)
    due_count: int = Field(default=0)
    summary: str = Field(default="")


class HarmonyPairCreateRequest(BaseModel):
    session_id: str = Field(default="demo_session")
    device_type: str = Field(default="phone")
    origin: Optional[str] = Field(default=None, description="前端当前访问 Origin，用于生成扫码直连 URL")


class HuaweiOCRRequest(BaseModel):
    image_base64: Optional[str] = Field(default=None)
    image_url: Optional[str] = Field(default=None)


class HuaweiOBSUploadRequest(BaseModel):
    object_key: str = Field(..., description="OBS 对象键名，如 covers/demo.txt")
    content_base64: str = Field(..., description="Base64 编码的文件内容")
    content_type: str = Field(default="application/octet-stream")


class HuaweiSISASRRequest(BaseModel):
    audio_base64: str = Field(..., description="WAV/PCM 音频 Base64 内容（可带 data:audio/...;base64, 前缀）")
    audio_format: str = Field(default="wav", description="音频格式: wav | pcm16k16bit | amr")
    property_name: str = Field(default="chinese_16k_general", description="华为云 SIS 语音模型")


def _build_agent_card() -> dict[str, Any]:
    base = settings.celia_agent_base_url.rstrip("/")
    return {
        "name": "知析 ZhiXi · 鸿蒙个人视频知识智能体",
        "description": "面向 HarmonyOS NEXT 与小艺（Celia）开放平台的视频知识树问答、间隔复习调度与跨端流转智能体",
        "url": f"{base}/celia/a2a/invoke",
        "version": "1.0.0",
        "provider": {
            "organization": "知析 ZhiXi Team",
            "cloud_stack": "Huawei Cloud ModelArts MaaS + OBS + SIS + OCR + HarmonyOS NEXT",
        },
        "capabilities": {
            "streaming": False,
            "pushNotifications": True,
            "stateTransitionHistory": True,
            "distributedContinuation": True,
        },
        "skills": [
            {
                "id": "knowledge_qa",
                "name": "视频知识证据问答",
                "description": "检索共享知识图谱并给出绑定原视频时间窗的精准答疑",
                "examples": ["帮我解释一下二部图匹配", "凯撒密码的核心原理是什么"],
            },
            {
                "id": "srs_due_review",
                "name": "今日遗忘曲线复习调度",
                "description": "查询到期知识点并推送手表/耳机 1 分钟闪卡或语音播报",
                "examples": ["今天有哪些到期复习内容", "给我生成耳机听学复习串讲"],
            },
            {
                "id": "daily_decision",
                "name": "主动学习决策规划",
                "description": "综合知识库掌握度与当前节奏给出下一步学习与创作建议",
                "examples": ["接下来 30 分钟优先学什么", "帮我规划答辩汇报路线"],
            },
            {
                "id": "harmony_handoff",
                "name": "鸿蒙全场景跨端流转",
                "description": "将当前学习进度同步至手机、平板、手表、耳机或智慧屏",
                "examples": ["把当前知识点流转到平板精读", "推送到手表开启腕上闪卡"],
            },
        ],
    }


def _detect_celia_skill(query: str, explicit_intent: Optional[str]) -> str:
    if explicit_intent in ("knowledge_qa", "srs_due_review", "daily_decision", "harmony_handoff"):
        return explicit_intent
    q = query.lower()
    if any(k in q for k in ("复习", "记忆", "遗忘", "闪卡", "耳机", "手表")):
        return "srs_due_review"
    if any(k in q for k in ("流转", "投屏", "平板", "智慧屏", "手机", "协同")):
        return "harmony_handoff"
    if any(k in q for k in ("计划", "安排", "决策", "穿衣", "天气", "ppt")):
        return "daily_decision"
    return "knowledge_qa"


@router.get("/system/capabilities")
async def get_system_capabilities():
    """C01: 返回华为云底座与本地能力实时探测结果。"""
    return check_system_capabilities()


@router.get("/.well-known/agent.json")
@router.get("/celia/agent-card")
async def get_celia_agent_card():
    """返回符合 A2A / 小艺开放平台规范的 AgentCard 元数据。"""
    return _build_agent_card()


MAX_OCR_BASE64_BYTES = 10 * 1024 * 1024
MAX_OBS_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_SIS_ASR_BYTES = 4 * 1024 * 1024
_DATA_URI_RE = re.compile(r"^data:(?:image|audio)/[a-zA-Z0-9.+-]+;base64,", re.IGNORECASE)
_OBS_BAD_KEY_RE = re.compile(r"(\.\.|\\|[\x00-\x1f\x7f])")


async def _execute_celia_a2a(req: CeliaA2ARequest) -> dict[str, Any]:
    """小艺 A2A 对话与跨端卡片核心执行逻辑（直接查询当前账号的真实知识图谱与待复习队列）。"""
    skill = _detect_celia_skill(req.query, req.intent)

    total_nodes = 0
    matched_nodes: list[dict[str, str]] = []
    sample_names: list[str] = []
    due_items: list[dict[str, Any]] = []
    recent_videos: list[str] = []

    try:
        async with get_db_context() as db:
            owner_mid = await resolve_owner_mid(db, req.session_id)
            gs = GraphStore()
            await gs.load_from_db(db, session_id=req.session_id, owner_mid=owner_mid)
            total_nodes = gs.graph.number_of_nodes()

            q_tokens = [
                w.lower()
                for w in re.findall(r"[A-Za-z0-9\u4e00-\u9fff]{2,}", req.query or "")
                if len(w) >= 2
            ][:8]
            for _, attrs in gs.graph.nodes(data=True):
                name = str(attrs.get("name") or "").strip()
                definition = str(attrs.get("definition") or "").strip()
                if not name:
                    continue
                if len(sample_names) < 6 and attrs.get("node_type") != "topic":
                    sample_names.append(name)
                haystack = f"{name} {definition}".lower()
                if q_tokens and any(tok in haystack for tok in q_tokens):
                    matched_nodes.append({
                        "name": name,
                        "definition": definition[:120],
                    })
                    if len(matched_nodes) >= 6:
                        break

            due_items = await get_due_reviews(db, req.session_id)

            vq = select(VideoCache.title).order_by(VideoCache.id.desc()).limit(3)
            if owner_mid is not None:
                vq = vq.where(VideoCache.data_owner_mid == owner_mid)
            else:
                vq = vq.where(VideoCache.session_id == req.session_id)
            recent_videos = [str(r[0]) for r in (await db.execute(vq)).all() if r[0]]
    except Exception as exc:
        logger.warning(f"Celia A2A 加载真实知识库失败: {exc}")

    due_names = [str(d.get("name") or "") for d in due_items[:5] if d.get("name")]
    matched_names = [m["name"] for m in matched_nodes[:5]]
    context_lines = [
        f"当前用户知识节点总数：{total_nodes}",
        f"今日待复习（<=now）数量：{len(due_items)}，重点待复习：{('、'.join(due_names) if due_names else '暂无到期项')}",
        f"最近学习课程：{('、'.join(recent_videos) if recent_videos else '暂无')}",
    ]
    if matched_nodes:
        context_lines.append(
            "与提问高度相关的知识点：\n"
            + "\n".join(f"- {m['name']}：{m['definition'] or '已入库核心概念'}" for m in matched_nodes[:5])
        )
    elif sample_names:
        context_lines.append(f"知识图谱核心概念示例：{'、'.join(sample_names[:5])}")
    grounded_context = "\n".join(context_lines)

    answer = ""
    used_provider = None
    used_model = None
    caps = check_system_capabilities()
    if caps.get("llm_ready"):
        try:
            answer, used_provider, used_model = await chat_complete_with_failover(
                [
                    {
                        "role": "system",
                        "content": (
                            f"你是接入小艺（Celia）生态的「知析 ZhiXi」学习伴侣，由华为云 ModelArts MaaS 盘古大模型驱动。\n"
                            f"用户目标终端：{req.device_type}；识别技能：{skill}。\n"
                            f"必须严格基于以下真实用户知识库数据回答，禁止编造未提及的课程或数字：\n{grounded_context}\n"
                            f"请输出简明、可直接面向「{req.device_type}」展示与语音播报的建议（不超过 180 字）。"
                        ),
                    },
                    {"role": "user", "content": req.query},
                ],
                temperature=0.4,
                max_tokens=360,
                timeout=22.0,
            )
        except Exception as exc:
            logger.warning(f"Celia A2A 调用 {get_provider_name()} 及备用引擎失败，使用本地知识库结构化响应: {exc}")

    if not answer:
        if matched_names:
            focus = "、".join(matched_names[:3])
        elif due_names:
            focus = "、".join(due_names[:3])
        elif sample_names:
            focus = "、".join(sample_names[:3])
        else:
            focus = "暂无入库知识点（可先编译或导入学习资料）"
        answer = (
            f"【小艺·知析协同 ({req.device_type})】已连接当前账号知识库（共 {total_nodes} 个节点，今日待复习 {len(due_items)} 项）。"
            f"聚焦内容：{focus}。点击下方流转卡片即可在「{req.device_type}」继续学习。"
        )

    route_map = {
        "knowledge_qa": "/qa",
        "srs_due_review": "/plan",
        "daily_decision": "/decision",
        "harmony_handoff": "/harmony",
    }
    deep_route = route_map.get(skill, "/dashboard")
    tts_text = answer.replace("*", "").replace("#", "").replace("`", "")[:160]

    return {
        "status": "completed",
        "skill": skill,
        "device_type": req.device_type,
        "provider": used_provider or caps.get("llm_provider"),
        "model": used_model or caps.get("huawei_maas_model"),
        "answer": answer,
        "tts_text": tts_text,
        "grounded_stats": {
            "total_nodes": total_nodes,
            "due_count": len(due_items),
            "matched_nodes": matched_names,
            "due_items": due_names,
        },
        "card": {
            "title": "知析 · 小艺跨端伴学卡",
            "subtitle": f"目标终端：{req.device_type} · {total_nodes} 节点 / {len(due_items)} 待复习",
            "deep_link": f"zhixi://open{deep_route}",
            "web_route": deep_route,
        },
    }


@router.post("/celia/a2a/invoke")
async def invoke_celia_a2a(
    req: CeliaA2ARequest,
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
):
    """小艺开放平台 Webhook 对话与跨端卡片生成接口（严格 Bearer Token 鉴权）。"""
    expected_token = settings.celia_api_token.strip()
    if expected_token:
        provided = (authorization or "").strip()
        prefix = "Bearer "
        token_part = provided[len(prefix) :].strip() if provided.startswith(prefix) else ""
        if not token_part or not hmac.compare_digest(token_part, expected_token):
            raise HTTPException(status_code=401, detail="Celia A2A 鉴权失败：缺少或无效的 Bearer Token")

    return await _execute_celia_a2a(req)


@router.post("/huawei/celia/invoke")
async def invoke_celia_from_web(req: CeliaA2ARequest):
    """站内控制台与 Agent 管线专用的小艺 A2A 调度接口（校验证书已登录知析会话）。"""
    if not req.session_id or not await get_session(req.session_id):
        raise HTTPException(status_code=401, detail="当前知析会话无效或已过期，请重新登录")
    return await _execute_celia_a2a(req)


@router.post("/harmony/continuation/state")
async def save_harmony_continuation_state(req: ContinuationSaveRequest):
    """保存跨端流转（Continuation）接续状态至华为云 DCS Redis / 本地持久层。"""
    record = await continuation_store.save_state(
        req.session_id,
        {
            "source_device": req.source_device,
            "target_device": req.target_device,
            "route": req.route,
            "active_topic": req.active_topic,
            "due_count": req.due_count,
            "summary": req.summary,
        },
    )
    return {"ok": True, "state": record}


@router.get("/harmony/continuation/state/{session_id}")
async def get_harmony_continuation_state(session_id: str):
    """读取用户最近一次鸿蒙分布式流转接续状态。"""
    state = await continuation_store.get_state(session_id)
    return {"found": state is not None, "state": state}


@router.get("/harmony/continuation/stream/{session_id}")
async def stream_harmony_continuation(session_id: str):
    """SSE 实时推送当前会话的跨端流转变更，供真机伴随端毫秒级同步。"""
    async def _gen():
        q = continuation_store.subscribe(session_id)
        try:
            current = await continuation_store.get_state(session_id)
            if current is not None:
                yield f"data: {json.dumps(current, ensure_ascii=False)}\n\n"
            while True:
                try:
                    record = await asyncio.wait_for(q.get(), timeout=15.0)
                    yield f"data: {json.dumps(record, ensure_ascii=False)}\n\n"
                except asyncio.TimeoutError:
                    yield ": heartbeat\n\n"
        finally:
            continuation_store.unsubscribe(session_id, q)

    return StreamingResponse(
        _gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/harmony/pair/create")
async def create_harmony_pairing(req: HarmonyPairCreateRequest):
    """生成真实手机 / 平板扫码多端同步配对码与二维码。"""
    sess = await get_session(req.session_id)
    if not sess and not req.session_id.startswith("demo"):
        raise HTTPException(status_code=401, detail="当前会话无效，请重新登录知析")

    user_name = ((sess or {}).get("user_info") or {}).get("uname") or "同学"
    entry = await continuation_store.create_pairing(
        session_id=req.session_id,
        user_name=str(user_name),
        device_type=req.device_type or "phone",
    )
    pair_code = entry["pair_code"]
    companion_path = f"/companion?pair={pair_code}&device={req.device_type or 'phone'}"
    origin = (req.origin or "").strip().rstrip("/")
    companion_url = f"{origin}{companion_path}" if origin else companion_path

    img = qrcode.make(companion_url)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    qr_b64 = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

    return {
        "ok": True,
        "pair_code": pair_code,
        "companion_path": companion_path,
        "companion_url": companion_url,
        "qrcode_image_base64": qr_b64,
        "expires_in": 86400,
    }


@router.get("/harmony/pair/{pair_code}")
async def get_harmony_pairing_status(
    pair_code: str,
    device: Optional[str] = Query(default=None),
    label: Optional[str] = Query(default=None),
):
    """真机伴随端与主控制台共用的配对状态及实时待复习卡片快照接口。"""
    entry = await continuation_store.touch_companion(pair_code, device_type=device, device_label=label)
    if not entry:
        raise HTTPException(status_code=404, detail="配对码无效或已过期")

    sid = entry["session_id"]
    state = await continuation_store.get_state(sid)

    due_preview: list[dict[str, Any]] = []
    try:
        async with get_db_context() as db:
            dues = await get_due_reviews(db, sid)
            for item in dues[:8]:
                due_preview.append({
                    "node_id": item.get("node_id"),
                    "name": item.get("name"),
                    "definition": item.get("definition") or "",
                    "node_type": item.get("node_type") or "concept",
                })
    except Exception as exc:
        logger.warning(f"伴随端加载待复习预览失败: {exc}")

    return {
        "valid": True,
        "pair_code": entry["pair_code"],
        "session_id": sid,
        "user_name": entry.get("user_name") or "同学",
        "state": state,
        "online_devices": list((entry.get("connected_devices") or {}).values()),
        "due_items_preview": due_preview,
    }


@router.post("/huawei/ocr/extract")
async def huawei_ocr_extract(req: HuaweiOCRRequest):
    """调用华为云 OCR 提取板书 / PPT / 题目图像文字。"""
    clean_b64 = _DATA_URI_RE.sub("", req.image_base64.strip()) if req.image_base64 else None
    clean_url = req.image_url.strip() if req.image_url else None
    if not clean_b64 and not clean_url:
        raise HTTPException(status_code=400, detail="必须提供 image_base64 或 image_url")
    if clean_b64 and len(clean_b64.encode("utf-8")) > MAX_OCR_BASE64_BYTES:
        raise HTTPException(status_code=413, detail="OCR 图像 Base64 体积超过 10MB 上限")

    client = HuaweiOCRClient()
    if not client.is_configured():
        raise HTTPException(status_code=501, detail="华为云 OCR 暂未配置（需设置 HUAWEI_CLOUD_AK/SK 及 HUAWEI_CLOUD_PROJECT_ID）")
    try:
        return await client.recognize_general_text(image_base64=clean_b64, image_url=clean_url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"华为云 OCR 调用失败: {exc}")


@router.post("/huawei/obs/upload")
async def huawei_obs_upload(req: HuaweiOBSUploadRequest):
    """上传多媒体封面 / 导出文件至华为云 OBS 对象存储。"""
    object_key = req.object_key.strip()
    if not object_key or _OBS_BAD_KEY_RE.search(object_key):
        raise HTTPException(status_code=400, detail="无效的 OBS object_key（禁止空路径、..、反斜杠或控制字符）")

    try:
        raw_bytes = base64.b64decode(req.content_base64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="content_base64 不是有效的 Base64 编码")

    if len(raw_bytes) > MAX_OBS_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="上传文件体积超过 20MB 上限")

    client = HuaweiOBSClient()
    if not client.is_configured():
        raise HTTPException(status_code=501, detail="华为云 OBS 暂未配置（需设置 HUAWEI_OBS_BUCKET 与 HUAWEI_CLOUD_AK/SK）")
    try:
        return await client.upload_bytes(object_key, raw_bytes, req.content_type)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"华为云 OBS 上传失败: {exc}")


@router.post("/huawei/sis/asr")
async def huawei_sis_asr(req: HuaweiSISASRRequest):
    """调用华为云 SIS 短语音识别（ASR），将麦克风录制的 16kHz WAV 转为文本。"""
    clean_b64 = _DATA_URI_RE.sub("", req.audio_base64.strip())
    if not clean_b64:
        raise HTTPException(status_code=400, detail="audio_base64 不能为空")
    try:
        audio_bytes = base64.b64decode(clean_b64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="audio_base64 不是有效的 Base64 编码")

    if len(audio_bytes) > MAX_SIS_ASR_BYTES:
        raise HTTPException(status_code=413, detail="短语音音频体积超过 4MB 上限")

    client = HuaweiSISClient()
    if not client.is_configured():
        return {
            "ok": False,
            "degraded": True,
            "text": "",
            "provider": "huawei-sis-degraded",
            "property_name": req.property_name,
            "message": "华为云 SIS 暂未配置（可直接使用浏览器语音或文字提问）",
        }

    try:
        text = await client.recognize_short_audio(
            audio_bytes=audio_bytes,
            audio_format=(req.audio_format or "wav").strip() or "wav",
            property_name=(req.property_name or "chinese_16k_general").strip() or "chinese_16k_general",
        )
        return {
            "ok": True,
            "degraded": False,
            "text": text,
            "provider": "huawei-sis",
            "property_name": req.property_name,
        }
    except Exception as exc:
        logger.warning(f"华为云 SIS ASR 识别降级: {exc}")
        return {
            "ok": False,
            "degraded": True,
            "text": "",
            "provider": "huawei-sis-degraded",
            "property_name": req.property_name,
            "message": "华为云 SIS 语音鉴权或上游服务暂不可用，已切换为文字/浏览器输入",
        }

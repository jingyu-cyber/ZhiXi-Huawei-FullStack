"""
知映 ZhiYing — 证据级问答路由

POST /evidence/ask       — 非流式，返回 JSON
POST /evidence/ask/stream — SSE 流式，text chunks + [[EVIDENCE_JSON]]
"""
import json
from typing import Optional

from fastapi import APIRouter, HTTPException, Depends
from fastapi.responses import StreamingResponse
from loguru import logger
from pydantic import BaseModel
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import ChatMessage, Conversation, _utc_now
from app.services.evidence_qa import ask_with_evidence, ask_with_evidence_stream
from app.utils import resolve_owner_mid

router = APIRouter(prefix="/evidence", tags=["证据级问答"])


# ── 请求 / 响应模型 ──────────────────────────────────────────

class EvidenceAskRequest(BaseModel):
    question: str
    session_id: Optional[str] = None
    bvid: Optional[str] = None
    conversation_id: Optional[int] = None
    save_history: bool = True


class EvidenceItem(BaseModel):
    ref: int
    video_title: str = ""
    bvid: str = ""
    time: str = ""
    start_time: Optional[int] = None
    end_time: Optional[int] = None
    text: str = ""
    concept: str = ""
    claim: str = ""


class EvidenceAskResponse(BaseModel):
    answer: str
    evidence: list[EvidenceItem] = []
    concept_count: int = 0
    grounding_status: str = "insufficient"
    supplement_note: Optional[str] = None
    conversation_id: Optional[int] = None


async def _load_conversation_history(
    db: AsyncSession,
    request: EvidenceAskRequest,
) -> list[dict[str, str]]:
    """读取同一会话的多轮历史消息（校验归属权限）。"""
    if not request.conversation_id or not request.session_id:
        return []
    owner_mid = await resolve_owner_mid(db, request.session_id)
    conv = await db.get(Conversation, request.conversation_id)
    if conv is None:
        return []
    owned = (
        (owner_mid is not None and conv.owner_mid == owner_mid)
        or conv.session_id == request.session_id
    )
    if not owned:
        raise HTTPException(status_code=404, detail="对话不存在或无权访问")
    rows = (
        await db.execute(
            select(ChatMessage)
            .where(ChatMessage.conversation_id == conv.id)
            .order_by(desc(ChatMessage.id))
            .limit(6)
        )
    ).scalars().all()
    return [
        {"role": m.role, "content": m.content}
        for m in reversed(rows)
        if m.role in ("user", "assistant") and m.content
    ]


async def _persist_evidence_qa(
    db: AsyncSession,
    request: EvidenceAskRequest,
    answer: str,
    evidence: list,
) -> Optional[int]:
    """T29.1：将证据级问答统一落库到 conversations / chat_messages（严格校验归属）。"""
    if not request.save_history or not request.session_id:
        return request.conversation_id
    try:
        owner_mid = await resolve_owner_mid(db, request.session_id)
        conv = None
        if request.conversation_id:
            candidate = await db.get(Conversation, request.conversation_id)
            if candidate is None:
                raise HTTPException(status_code=404, detail="对话不存在或无权访问")
            owned = (
                (owner_mid is not None and candidate.owner_mid == owner_mid)
                or candidate.session_id == request.session_id
            )
            if not owned:
                raise HTTPException(status_code=404, detail="对话不存在或无权访问")
            conv = candidate
        if conv is None:
            conv = Conversation(
                session_id=request.session_id,
                owner_mid=owner_mid,
                title=request.question.strip()[:100] or "证据级问答",
            )
            db.add(conv)
            await db.flush()

        now = _utc_now()
        db.add(
            ChatMessage(
                conversation_id=conv.id,
                session_id=request.session_id,
                owner_mid=owner_mid,
                role="user",
                content=request.question.strip(),
                created_at=now,
            )
        )
        db.add(
            ChatMessage(
                conversation_id=conv.id,
                session_id=request.session_id,
                owner_mid=owner_mid,
                role="assistant",
                content=answer,
                sources_json=evidence,
                created_at=now,
            )
        )
        conv.updated_at = now
        await db.commit()
        return conv.id
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning(f"[EvidenceQA] 持久化对话历史失败（不影响问答返回）: {exc}")
        await db.rollback()
        return request.conversation_id


# ── 路由 ──────────────────────────────────────────────────────

@router.post("/ask", response_model=EvidenceAskResponse)
async def evidence_ask(request: EvidenceAskRequest, db: AsyncSession = Depends(get_db)):
    """证据级问答（非流式，默认落库到统一对话历史）"""
    if not request.question or not request.question.strip():
        raise HTTPException(status_code=400, detail="问题不能为空")
    try:
        history = await _load_conversation_history(db, request)
        result = await ask_with_evidence(
            db,
            request.question.strip(),
            request.session_id,
            bvid=request.bvid,
            history=history,
        )
        conv_id = await _persist_evidence_qa(
            db,
            request,
            result.get("answer", ""),
            result.get("evidence", []),
        )
        return EvidenceAskResponse(**result, conversation_id=conv_id)
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        logger.error(f"[EvidenceQA] 问答失败: {e}\n{traceback.format_exc()}")
        raise HTTPException(status_code=500, detail=f"证据级问答失败: {str(e)}")


@router.post("/ask/stream")
async def evidence_ask_stream(request: EvidenceAskRequest, db: AsyncSession = Depends(get_db)):
    """证据级问答（SSE 流式）"""
    if not request.question or not request.question.strip():
        raise HTTPException(status_code=400, detail="问题不能为空")
    try:
        history = await _load_conversation_history(db, request)
        generator = await ask_with_evidence_stream(
            db,
            request.question.strip(),
            request.session_id,
            bvid=request.bvid,
            history=history,
        )
        return StreamingResponse(generator, media_type="text/plain; charset=utf-8")
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[EvidenceQA] 流式问答失败: {e}")
        raise HTTPException(status_code=500, detail=f"证据级流式问答失败: {str(e)}")

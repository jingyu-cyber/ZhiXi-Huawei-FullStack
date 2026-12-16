"""
BiliMind 知识树学习导航系统

统一搜索路由 — 关键词 + 语义 + 图谱三路混合
"""
import asyncio
from typing import Optional
from fastapi import APIRouter, Query, Depends
from loguru import logger
from sqlalchemy import select, or_, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import KnowledgeNode, Segment, VideoCache, NodeSegmentLink
from app.services.rag import get_shared_rag_service
from app.utils import owner_scope_clause, resolve_owner_mid as _resolve_owner_mid

router = APIRouter(prefix="/search", tags=["搜索"])
@router.get("")
async def unified_search(
    q: str = Query(..., min_length=1, description="搜索关键词"),
    type: str = Query("all", description="all / nodes / videos / segments"),
    limit: int = Query(20, le=50),
    session_id: Optional[str] = Query(None, description="会话ID，用于数据隔离"),
    db: AsyncSession = Depends(get_db),
):
    """
    统一搜索：关键词 + 语义 + 图谱混合

    type=all: 合并所有结果
    type=nodes: 只搜知识节点
    type=videos: 只搜视频
    type=segments: 只搜片段（语义检索）
    """
    results = {
        "query": q,
        "type": type,
        "nodes": [],
        "videos": [],
        "segments": [],
    }

    if type in ("all", "nodes"):
        results["nodes"] = await _search_nodes(q, limit, db, session_id=session_id)

    if type in ("all", "videos"):
        results["videos"] = await _search_videos(q, limit, db, session_id=session_id)

    if type in ("all", "segments"):
        results["segments"] = await _search_segments(q, min(limit, 10), db, session_id=session_id)

    return results


@router.get("/nodes")
async def search_nodes(
    q: str = Query(..., min_length=1),
    limit: int = Query(20, le=50),
    session_id: Optional[str] = Query(None, description="会话ID，用于数据隔离"),
    db: AsyncSession = Depends(get_db),
):
    """搜索知识节点"""
    return await _search_nodes(q, limit, db, session_id=session_id)


@router.get("/videos")
async def search_videos(
    q: str = Query(..., min_length=1),
    limit: int = Query(20, le=50),
    session_id: Optional[str] = Query(None, description="会话ID，用于数据隔离"),
    db: AsyncSession = Depends(get_db),
):
    """搜索视频"""
    return await _search_videos(q, limit, db, session_id=session_id)


@router.get("/segments")
async def search_segments(
    q: str = Query(..., min_length=1),
    limit: int = Query(10, le=20),
    session_id: Optional[str] = Query(None, description="会话ID，用于数据隔离"),
    db: AsyncSession = Depends(get_db),
):
    """搜索片段（语义检索）"""
    return await _search_segments(q, limit, db, session_id=session_id)


# ==================== 搜索实现 ====================

def _is_shared_session(session_id: Optional[str]) -> bool:
    """演示用户或未登录用户共享全部数据"""
    if not session_id:
        return True
    if session_id.startswith("demo_"):
        return True
    return False


async def _search_nodes(q: str, limit: int, db: AsyncSession, session_id: Optional[str] = None) -> list[dict]:
    """关键词搜索知识节点 + 图谱名称匹配（结果按 normalized_name 去重）"""
    # SQLite LIKE 搜索
    pattern = f"%{q}%"
    query = (
        select(KnowledgeNode)
        .where(
            KnowledgeNode.review_status != "rejected",
            or_(
                KnowledgeNode.name.ilike(pattern),
                KnowledgeNode.normalized_name.ilike(pattern),
                KnowledgeNode.definition.ilike(pattern),
            )
        )
        .order_by(KnowledgeNode.source_count.desc())
        .limit(limit * 3)  # 扩大初始抓取量，去重后再截断
    )
    # 演示/未登录用户查看全部共享数据，已登录真实用户按 owner_mid + 同会话 NULL 隔离
    owner_mid = await _resolve_owner_mid(db, session_id)
    kn_scope = owner_scope_clause(KnowledgeNode, owner_mid, session_id)
    if owner_mid is not None and kn_scope is not None:
        query = query.where(kn_scope)
    result = await db.execute(query)
    nodes = result.scalars().all()

    # 按 normalized_name 去重：同名节点保留 source_count 最高的
    seen_names: dict[str, KnowledgeNode] = {}
    for n in nodes:
        key = (n.normalized_name or n.name).strip().lower()
        if key not in seen_names or n.source_count > (seen_names[key].source_count or 0):
            seen_names[key] = n

    # 按 source_count 排序，截断到 limit
    deduped = sorted(seen_names.values(), key=lambda n: n.source_count or 0, reverse=True)[:limit]

    ns_scope = owner_scope_clause(NodeSegmentLink, owner_mid, session_id) if owner_mid is not None else None
    items = []
    for n in deduped:
        count_query = select(func.count(func.distinct(NodeSegmentLink.video_bvid))).where(
            NodeSegmentLink.node_id == n.id
        )
        if ns_scope is not None:
            count_query = count_query.where(ns_scope)
        vid_count = await db.scalar(count_query)
        items.append({
            "id": n.id,
            "name": n.name,
            "node_type": n.node_type,
            "difficulty": n.difficulty,
            "definition": n.definition,
            "confidence": n.confidence,
            "source_count": n.source_count,
            "video_count": vid_count or 0,
        })

    return items


async def _search_videos(q: str, limit: int, db: AsyncSession, session_id: Optional[str] = None) -> list[dict]:
    """关键词搜索视频/多平台笔记正文"""
    pattern = f"%{q}%"
    query = (
        select(VideoCache)
        .where(
            or_(
                VideoCache.title.ilike(pattern),
                VideoCache.description.ilike(pattern),
                VideoCache.content.ilike(pattern),
                VideoCache.owner_name.ilike(pattern),
            )
        )
    )
    owner_mid_v = await _resolve_owner_mid(db, session_id)
    if owner_mid_v is not None:
        v_scope = owner_scope_clause(VideoCache, owner_mid_v, session_id, mid_col="data_owner_mid")
        seg_sub_scope = owner_scope_clause(Segment, owner_mid_v, session_id)
        if v_scope is not None and seg_sub_scope is not None:
            query = query.where(
                or_(
                    v_scope,
                    VideoCache.bvid.in_(
                        select(Segment.video_bvid).where(seg_sub_scope)
                    ),
                )
            )
        elif v_scope is not None:
            query = query.where(v_scope)
    query = query.limit(limit)
    result = await db.execute(query)
    videos = result.scalars().all()

    ns_scope_v = owner_scope_clause(NodeSegmentLink, owner_mid_v, session_id) if owner_mid_v is not None else None
    items = []
    for v in videos:
        count_query = select(func.count(func.distinct(NodeSegmentLink.node_id))).where(
            NodeSegmentLink.video_bvid == v.bvid
        )
        if ns_scope_v is not None:
            count_query = count_query.where(ns_scope_v)
        kn_count = await db.scalar(count_query)
        source_type = (v.source_type or "bilibili").lower()
        default_url = f"https://www.bilibili.com/video/{v.bvid}" if source_type == "bilibili" else ""
        items.append({
            "bvid": v.bvid,
            "title": v.title,
            "description": (v.description or v.content or "")[:200],
            "owner_name": v.owner_name,
            "duration": v.duration,
            "pic_url": v.pic_url,
            "source_type": source_type,
            "source_url": v.source_url or default_url,
            "knowledge_node_count": kn_count or 0,
            "url": v.source_url or default_url,
        })

    return items


def _rag_search_sync(q: str, limit: int, session_id: Optional[str]):
    rag = get_shared_rag_service()
    return rag.search(q, limit, None, True, session_id)


async def _search_segments(q: str, limit: int, db: AsyncSession, session_id: Optional[str] = None) -> list[dict]:
    """语义 + 数据库正文混合检索片段（连同 RAG 单例初始化一起放入线程池，防止阻塞事件循环）"""
    items: list[dict] = []
    seen_keys: set[tuple[str, str]] = set()

    # 1) 数据库关键词直检（保障小红书/知乎/抖音/MOOC/剪藏入库内容立即可搜）
    owner_mid = await _resolve_owner_mid(db, session_id) if session_id else None
    pattern = f"%{q}%"
    seg_query = (
        select(Segment, VideoCache.title, VideoCache.source_url, VideoCache.source_type)
        .outerjoin(VideoCache, VideoCache.bvid == Segment.video_bvid)
        .where(Segment.raw_text.ilike(pattern))
    )
    if owner_mid is not None or (session_id and not session_id.startswith("demo_")):
        seg_scope = owner_scope_clause(Segment, owner_mid, session_id)
        if seg_scope is not None:
            seg_query = seg_query.where(seg_scope)
    seg_query = seg_query.order_by(Segment.id.desc()).limit(limit)

    try:
        rows = (await db.execute(seg_query)).all()
        for seg, v_title, v_url, v_src in rows:
            preview = (seg.raw_text or "")[:300]
            key = (seg.video_bvid or "", preview[:80])
            if key in seen_keys:
                continue
            seen_keys.add(key)
            src_type = (v_src or "bilibili").lower()
            default_url = f"https://www.bilibili.com/video/{seg.video_bvid}" if src_type == "bilibili" else ""
            items.append({
                "bvid": seg.video_bvid,
                "title": v_title or seg.video_bvid,
                "content_preview": preview,
                "chunk_index": seg.segment_index,
                "source_type": src_type,
                "url": v_url or default_url,
            })
    except Exception as e:
        logger.warning(f"Keyword segment search failed: {e}")

    # 2) RAG 语义向量检索补充
    try:
        docs = await asyncio.to_thread(_rag_search_sync, q, limit, session_id)
    except Exception as e:
        logger.warning(f"Semantic search failed: {e}")
        docs = []

    def _infer_src_type(bvid_val: str, raw: Optional[str]) -> str:
        if raw and raw.lower() != "bilibili":
            return raw.lower()
        low = (bvid_val or "").lower()
        if low.startswith(("xhs_", "clip_xiao")):
            return "xiaohongshu"
        if low.startswith(("zh_", "clip_zhih")):
            return "zhihu"
        if low.startswith(("dy_", "clip_douy")):
            return "douyin"
        if low.startswith(("mooc_", "clip_mooc")):
            return "mooc"
        return (raw or "bilibili").lower()

    rag_bvids = list({(doc.metadata or {}).get("bvid", "") for doc in docs if (doc.metadata or {}).get("bvid")})
    video_meta_map: dict[str, tuple[Optional[str], Optional[str], Optional[str]]] = {}
    if rag_bvids:
        v_rows = (
            await db.execute(
                select(VideoCache.bvid, VideoCache.title, VideoCache.source_type, VideoCache.source_url).where(
                    VideoCache.bvid.in_(rag_bvids)
                )
            )
        ).all()
        for vbvid, vtitle, vsrc, vurl in v_rows:
            video_meta_map[vbvid] = (vtitle, vsrc, vurl)

    for doc in docs:
        meta = doc.metadata or {}
        bvid = meta.get("bvid", "")
        preview = (doc.page_content or "")[:300]
        key = (bvid, preview[:80])
        if key in seen_keys:
            continue
        seen_keys.add(key)
        vtitle, vsrc, vurl = video_meta_map.get(bvid, (None, None, None))
        src_type = _infer_src_type(bvid, vsrc or meta.get("source_type"))
        default_url = f"https://www.bilibili.com/video/{bvid}" if src_type == "bilibili" else ""
        items.append({
            "bvid": bvid,
            "title": vtitle or meta.get("title", ""),
            "content_preview": preview,
            "chunk_index": meta.get("chunk_index"),
            "source_type": src_type,
            "url": vurl or meta.get("url") or default_url,
        })

    return items[:limit]

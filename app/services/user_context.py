"""
全库用户上下文聚合器（供小析智能助手 & 桌宠对话实时感知）

汇总：
1. 客户端上下文：本地时间/时段、缓存城市天气、当前所在页面、美美/偏好档案等
2. 个人数据库状态：已编译视频库、知识树节点与高频主题、待复习 SRS 卡片与到期数量、
   艾宾浩斯记忆库、文献精读文档、自测闯关战绩
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import and_, desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    GameScore,
    KnowledgeNode,
    LiteratureDocument,
    MemoryNode,
    SRSRecord,
    VideoCache,
)
from app.utils import owner_scope_clause, resolve_owner_mid

_owner_or_session_clause = owner_scope_clause


def _now_naive_utc() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


async def build_user_context_snapshot(
    db: AsyncSession,
    session_id: Optional[str],
    client_context: Optional[dict[str, Any]] = None,
) -> tuple[str, dict[str, Any]]:
    """构建用户实时学习档案 + 环境上下文快照文本与结构化字典。"""
    now = _now_naive_utc()
    owner_mid = await resolve_owner_mid(db, session_id) if session_id else None

    snapshot: dict[str, Any] = {
        "owner_mid": owner_mid,
        "session_id": session_id,
        "videos": {"total": 0, "done": 0, "recent_titles": []},
        "knowledge": {"total": 0, "top_topics": []},
        "srs": {"total": 0, "due_count": 0, "mastered_count": 0, "due_topics": []},
        "memory": {"total": 0, "long_term_count": 0, "top_names": []},
        "literature": {"total": 0, "recent_titles": []},
        "quiz": None,
        "client": client_context or {},
    }

    # 1. 视频知识库（VideoCache，排除全零占位种子）
    v_clause = _owner_or_session_clause(VideoCache, owner_mid, session_id, mid_col="data_owner_mid")
    if v_clause is not None:
        real_v = and_(
            v_clause,
            or_(VideoCache.session_id.is_(None), VideoCache.session_id != "00000000-0000-0000-0000-000000000000"),
        )
        v_total = await db.scalar(select(func.count(VideoCache.id)).where(real_v))
        v_done = await db.scalar(
            select(func.count(VideoCache.id)).where(
                real_v, VideoCache.extraction_status == "done"
            )
        )
        v_rows = (
            await db.execute(
                select(VideoCache.bvid, VideoCache.title, VideoCache.extraction_status)
                .where(real_v)
                .order_by(desc(VideoCache.updated_at), desc(VideoCache.id))
                .limit(6)
            )
        ).all()
        snapshot["videos"] = {
            "total": int(v_total or 0),
            "done": int(v_done or 0),
            "recent_titles": [
                {"bvid": r[0], "title": r[1], "status": r[2]} for r in v_rows if r[1]
            ],
        }

    # 2. 知识图谱节点（KnowledgeNode）
    k_clause = _owner_or_session_clause(KnowledgeNode, owner_mid, session_id)
    if k_clause is not None:
        k_total = await db.scalar(select(func.count(KnowledgeNode.id)).where(k_clause))
        k_rows = (
            await db.execute(
                select(KnowledgeNode.name, KnowledgeNode.node_type, KnowledgeNode.source_count)
                .where(k_clause)
                .order_by(desc(KnowledgeNode.source_count), desc(KnowledgeNode.id))
                .limit(8)
            )
        ).all()
        snapshot["knowledge"] = {
            "total": int(k_total or 0),
            "top_topics": [r[0] for r in k_rows if r[0]],
        }

    # 3. 间隔重复复习（SRSRecord，按 owner_mid 跨会话共享）
    srs_clause = _owner_or_session_clause(SRSRecord, owner_mid, session_id)
    if srs_clause is not None:
        srs_total = await db.scalar(
            select(func.count(SRSRecord.id)).where(srs_clause)
        )
        srs_due = await db.scalar(
            select(func.count(SRSRecord.id)).where(
                srs_clause,
                or_(SRSRecord.next_review_date.is_(None), SRSRecord.next_review_date <= now),
            )
        )
        srs_mastered = await db.scalar(
            select(func.count(SRSRecord.id)).where(
                srs_clause,
                SRSRecord.repetitions >= 3,
            )
        )
        due_rows = (
            await db.execute(
                select(KnowledgeNode.name)
                .select_from(SRSRecord)
                .join(KnowledgeNode, SRSRecord.node_id == KnowledgeNode.id)
                .where(
                    srs_clause,
                    or_(SRSRecord.next_review_date.is_(None), SRSRecord.next_review_date <= now),
                )
                .order_by(SRSRecord.next_review_date.asc())
                .limit(6)
            )
        ).all()
        snapshot["srs"] = {
            "total": int(srs_total or 0),
            "due_count": int(srs_due or 0),
            "mastered_count": int(srs_mastered or 0),
            "due_topics": [r[0] for r in due_rows if r[0]],
        }

    # 6. 自测闯关战绩（GameScore，按 owner_mid 跨会话共享）
    gs_clause = _owner_or_session_clause(GameScore, owner_mid, session_id)
    if gs_clause is not None:
        score_row = (
            await db.execute(
                select(
                    GameScore.score,
                    GameScore.total_challenges,
                    GameScore.correct_count,
                    GameScore.best_streak,
                )
                .where(gs_clause)
                .order_by(desc(GameScore.updated_at))
                .limit(1)
            )
        ).first()
        if score_row:
            snapshot["quiz"] = {
                "score": int(score_row[0] or 0),
                "total": int(score_row[1] or 0),
                "correct": int(score_row[2] or 0),
                "best_streak": int(score_row[3] or 0),
            }

    # 4. 艾宾浩斯记忆库（MemoryNode）
    m_clause = _owner_or_session_clause(MemoryNode, owner_mid, session_id)
    if m_clause is not None:
        m_total = await db.scalar(select(func.count(MemoryNode.id)).where(m_clause))
        m_long = await db.scalar(
            select(func.count(MemoryNode.id)).where(
                m_clause,
                or_(MemoryNode.memory_layer == "long_term", MemoryNode.recall_count >= 3),
            )
        )
        m_rows = (
            await db.execute(
                select(MemoryNode.name)
                .where(m_clause)
                .order_by(desc(MemoryNode.base_strength), desc(MemoryNode.id))
                .limit(5)
            )
        ).all()
        snapshot["memory"] = {
            "total": int(m_total or 0),
            "long_term_count": int(m_long or 0),
            "top_names": [r[0] for r in m_rows if r[0]],
        }

    # 5. 文献精读（LiteratureDocument）
    l_clause = _owner_or_session_clause(LiteratureDocument, owner_mid, session_id)
    if l_clause is not None:
        l_total = await db.scalar(select(func.count(LiteratureDocument.id)).where(l_clause))
        l_rows = (
            await db.execute(
                select(LiteratureDocument.title)
                .where(l_clause)
                .order_by(desc(LiteratureDocument.updated_at), desc(LiteratureDocument.id))
                .limit(4)
            )
        ).all()
        snapshot["literature"] = {
            "total": int(l_total or 0),
            "recent_titles": [r[0] for r in l_rows if r[0]],
        }

    lines = ["【用户实时学习与环境上下文快照（真实数据，可直接引用回答）】"]

    ctx = client_context or {}
    env_parts: list[str] = []
    if ctx.get("local_time"):
        period = f"（{ctx['period']}）" if ctx.get("period") else ""
        env_parts.append(f"当前本地时间：{ctx['local_time']}{period}")
    if ctx.get("current_path"):
        route_name = ctx.get("route_label") or ctx["current_path"]
        env_parts.append(f"当前页面：{route_name}（{ctx['current_path']}）")
    weather = ctx.get("weather")
    if isinstance(weather, dict) and weather:
        city = weather.get("city") or ctx.get("city") or "当前城市"
        temp = weather.get("temp")
        cond = weather.get("condition") or ""
        humidity = weather.get("humidity")
        wind = weather.get("wind")
        w_desc = f"{city}天气：{cond}"
        if temp is not None:
            w_desc += f" {temp}°C"
        if humidity is not None:
            w_desc += f"，湿度 {humidity}%"
        if wind:
            w_desc += f"，风况 {wind}"
        if weather.get("tips"):
            w_desc += f"（建议：{weather['tips']}）"
        env_parts.append(w_desc)
    elif ctx.get("city"):
        env_parts.append(f"关注城市：{ctx['city']}（暂未有实时天气缓存，可引导或打开 /weather 学习气象站）")

    beauty = ctx.get("beauty_profile")
    if isinstance(beauty, dict) and beauty:
        b_items = [f"{k}:{v}" for k, v in beauty.items() if v]
        if b_items:
            env_parts.append("美美空间档案：" + "，".join(b_items[:5]))

    if env_parts:
        lines.append("- 环境与页面：" + " | ".join(env_parts))

    v = snapshot["videos"]
    recent_v = "、".join(
        f"《{item['title']}》[{item['bvid']}:{item['status']}]"
        for item in v["recent_titles"]
    ) or "暂无"
    lines.append(f"- 视频知识库：共 {v['total']} 条，已编译完成 {v['done']} 条；最近视频：{recent_v}")

    k = snapshot["knowledge"]
    top_k = "、".join(k["top_topics"]) or "暂无"
    lines.append(f"- 知识图谱节点：共 {k['total']} 个核心概念；高频主题：{top_k}")

    s = snapshot["srs"]
    due_list = "、".join(s["due_topics"]) or "暂无待复习卡片"
    lines.append(
        f"- 间隔重复复习：总计 {s['total']} 张，今日到期 {s['due_count']} 张，已熟练 {s['mastered_count']} 张；"
        f"优先复习：{due_list}"
    )

    m = snapshot["memory"]
    m_names = "、".join(m["top_names"]) or "暂无"
    lines.append(
        f"- 艾宾浩斯记忆库：共 {m['total']} 个记忆节点（长期记忆 {m['long_term_count']} 个）；代表记忆：{m_names}"
    )

    lit = snapshot["literature"]
    lit_titles = "、".join(f"《{t}》" for t in lit["recent_titles"]) or "暂无"
    lines.append(f"- 文献精读档案：共 {lit['total']} 篇；最近文献：{lit_titles}")

    if snapshot["quiz"]:
        q = snapshot["quiz"]
        lines.append(
            f"- 知识自测战绩：累计 {q['score']} 分（作答 {q['total']} 题，答对 {q['correct']} 题，最高连对 {q['best_streak']}）"
        )

    return "\n".join(lines), snapshot

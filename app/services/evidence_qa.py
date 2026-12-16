"""
知映 ZhiYing — 证据级问答服务

AI 回答时必须引用具体的 Claim + 视频时间戳。
不是泛泛总结，而是精确到"答案在视频A的4:32-5:18"。
"""
import asyncio
import re
import json
from typing import List, Optional, Dict, Any

from loguru import logger
from sqlalchemy import select, func, or_
from sqlalchemy.ext.asyncio import AsyncSession
from openai import OpenAI, AsyncOpenAI

from app.config import settings
from app.services.content_guard import filter_response
from app.services.llm_provider import get_extra_body, get_llm_candidates, get_model_name
from app.services.user_context import build_user_context_snapshot
from app.models import (
    Concept,
    Claim,
    KnowledgeEdge,
    KnowledgeNode,
    LiteratureDocument,
    NodeSegmentLink,
    Segment,
    VideoCache,
    _fmt_time,
)
from app.services.rag import get_shared_rag_service
from app.utils import owner_scope_clause, resolve_owner_mid as _resolve_owner_mid


# ── 中文停用词（用于概念提取过滤） ──────────────────────────────
_STOPWORDS = {
    "什么", "怎么", "如何", "是否", "可以", "哪个", "哪些", "请问", "一下",
    "为什么", "有没有", "能不能", "能否", "是不是", "是什么", "多少", "哪里",
    "讲讲", "介绍", "总结", "概括", "分析", "解释", "说明", "评价", "区别",
    "内容", "视频", "知道", "告诉", "关于", "以及", "还有", "这个", "那个",
    "就是", "其实", "但是", "而且", "然后", "或者", "因为", "所以", "如果",
    "虽然", "不过", "这些", "那些", "他们", "我们", "你们", "自己", "什么样",
    "怎样", "一些", "许多", "非常", "比较", "特别", "应该", "需要", "必须",
}

_GENERIC_SUBTERMS = {
    "算法", "原理", "核心", "核心原理", "方法", "模型", "系统", "基础", "应用",
    "机制", "结构", "技术", "问题", "概念", "理论", "分析", "设计", "实现",
    "过程", "步骤", "关系", "特点", "作用", "区别", "联系", "学习", "知识",
    "内容", "教程", "笔记", "复习", "重点", "总结", "工作", "使用", "技巧",
    "实战", "入门", "精通", "理解", "概念与", "定义",
}

# ── 证据级 System Prompt ────────────────────────────────────
_EVIDENCE_SYSTEM_PROMPT = """你是「小析」，知析（ZhiXi）鸿蒙全场景个人知识导航系统的教学级证据知识助手（由华为云 ModelArts MaaS 盘古大模型驱动）。

你将同时参考用户的【个人知识库实时档案】与【本轮检索证据】来回答问题：
{user_context}

本轮检索证据：
{evidence_context}

作答与引用要求：
{grounding_mode_instruction}

用户问题：{question}"""

_PARTIAL_OR_BRIEF_THRESHOLD = 45

_REFUSAL_PATTERNS = [
    re.compile(r"无法基于证据回答"),
    re.compile(r"无法回答.{0,24}问题"),
    re.compile(r"没有找到.{0,30}因此无法"),
    re.compile(r"暂无法回答"),
    re.compile(r"当前视频证据中没有找到.{0,30}(?:无法|提供相关片段)"),
    re.compile(r"需要的话告诉我"),
]


def _is_refusal_answer(text: str) -> bool:
    """检测大模型是否消极拒答，便于触发教学直答二次救援。"""
    clean = (text or "").strip()
    if not clean:
        return False
    has_heading = "##" in clean
    for pat in _REFUSAL_PATTERNS:
        m = pat.search(clean)
        if not m:
            continue
        if len(clean) < 420 or (m.start() < 220 and not has_heading):
            return True
    return False


def _build_rescue_messages(
    question: str,
    evidence_items: List[Dict[str, Any]],
    user_context: str,
) -> List[Dict[str, str]]:
    """构造防拒答教学直答救援 Prompt，强制模型给出完整原理讲解。"""
    top_title = ""
    if evidence_items:
        top_title = (
            evidence_items[0].get("video_title")
            or evidence_items[0].get("concept")
            or ""
        ).strip()
    kb_hint = (
        f"用户个人知识库中已关联《{top_title}》等 {len(evidence_items)} 条记录（可自然提及已定位该条目，不要编造不存在的细节或引用角标）。"
        if top_title
        else "当前个人知识库暂未收录该主题的详细原片正文，无需强行引用视频片段。"
    )
    sys_prompt = (
        "你是「小析」，知析（ZhiXi）个人知识导航系统的教学级智能导师（华为云 ModelArts MaaS 盘古大模型驱动）。\n"
        f"{kb_hint}\n"
        f"【个人知识库实时档案】\n{user_context or '(暂无个人学习档案摘要)'}\n\n"
        "【硬性输出要求】\n"
        "1. 严禁回复「抱歉」「无法回答」「无法基于证据回答」「资料不足」或让用户回复「需要的话告诉我」。\n"
        "2. 立即直接给出清晰、专业、可理解的完整教学回答，按以下结构组织：\n"
        "   - ## 一句话核心直觉\n"
        "   - ## 原理解析（关键公式/机制分步讲透）\n"
        "   - ## 直观类比与示例\n"
        "   - ## 延伸与复习建议"
    )
    return [
        {"role": "system", "content": sys_prompt},
        {"role": "user", "content": question},
    ]


def _is_substantial_evidence(item: Dict[str, Any]) -> bool:
    """判断单条证据是否包含足够丰富的实质内容（而非仅标题复述）。"""
    text = (item.get("text") or "").strip()
    claim = (item.get("claim") or "").strip()
    title = (item.get("video_title") or "").strip()
    if item.get("claim_id") and (len(text) >= 25 or len(claim) >= 20):
        return True
    if text and text != title and len(text) >= _PARTIAL_OR_BRIEF_THRESHOLD:
        return True
    return len(claim) >= _PARTIAL_OR_BRIEF_THRESHOLD


def _evaluate_grounding(
    evidence_items: List[Dict[str, Any]],
) -> tuple[str, Optional[str], str]:
    """根据实际命中的证据条数与实质密度计算可信度、补充说明及大模型作答指令。"""
    count = len(evidence_items)
    substantial = sum(1 for it in evidence_items if _is_substantial_evidence(it))

    if count >= 2 and substantial >= 2:
        return (
            "grounded",
            None,
            "1. 尽量依据上方检索证据回答，关键论点末尾用 [1][2] 标注对应出处。\n"
            "2. 严格忠实于证据中出现的事实与时间戳，不要编造不存在的编号或原片片段。\n"
            "3. 回答要结构清晰（可用分点、小标题与通俗直觉解释），兼具可读性与可溯源性。\n"
            "4. 若命中的原片片段仅提及概念或未展开完整原理，先用 [1][2] 如实标注原片出处，再直接用专业知识补全完整原理与直觉讲解，绝对不要回复「无法回答」「无法基于证据回答」或「需要的话告诉我」。",
        )

    if count >= 1:
        top_title = (
            evidence_items[0].get("video_title")
            or evidence_items[0].get("concept")
            or "知识库条目"
        )
        note = (
            f"已关联你知识库中的《{top_title}》等 {count} 条记录；因原片/笔记正文字数有限，"
            "小析已结合盘古大模型专业知识为你补充完整原理讲解。"
        )
        instr = (
            "1. 回答开头先明确指出已在用户个人知识库中定位到相关条目，并用 [1]（如另有条目可标 [2]）如实标注，绝对不要声称「未找到相关内容」或拒绝作答。\n"
            "2. 对证据中未展开的深层原理，不要编造额外视频引用编号，请在「### 原理精讲」或清晰分节中直接给出专业、直观、通俗易懂的完整解释（涵盖核心直觉、关键机制/步骤、生活或工程类比与学习建议）。\n"
            "3. 如果问题是在询问你已编译/收藏了哪些课程与知识点，直接准确汇总【个人知识库实时档案】中的真实条目。"
        )
        return "partial_supplement", note, instr

    note = (
        "你的个人知识库中暂未收录该主题的直接原片或笔记，以下由小析直接为你提供系统讲解"
        "（欢迎在「多平台采集」或「视频编译」导入相关课程后沉淀到知识图谱）。"
    )
    instr = (
        "1. 个人知识库尚未直接命中该主题原片，请**不要**编造 [1][2] 引用角标。\n"
        "2. **绝对不要拒绝回答、不要只回复“资料不足/需要的话告诉我”**。请仅用 1 句简洁说明当前个人知识库暂未收录该主题课程（若【个人知识库实时档案】存在相关学科可顺带提及 1 个学习衔接方向），然后**立刻给出高质量、结构化的完整教学解答**：\n"
        "   - 核心直觉（一句话秒懂它在解决什么问题）\n"
        "   - 原理解析（分步骤或核心公式/机制讲透）\n"
        "   - 直观类比（贴近生活或工程的例子）\n"
        "   - 延伸与复习建议\n"
        "3. 如果用户询问的是个人知识库整体情况/待复习清单/已编译课程，请直接如实汇总【个人知识库实时档案】中的真实数据。"
    )
    return "insufficient", note, instr


# =====================================================================
# 辅助函数
# =====================================================================

_ZH_SPLIT_RE = re.compile(
    r"(?:请问|帮我|给我|我想知道|介绍一下|讲一讲|讲讲|解释一下|解释|总结一下|总结|分析一下|分析|什么叫|什么是|是什么|为什么|为啥|有哪些|如何理解|怎么理解|怎么解释|如何解释|如何|怎么|吗|呢|啊|吧|的|和|与|及|在|对|把)"
)
_FROM_TO_RE = re.compile(r"从([\u4e00-\u9fffA-Za-z0-9]{2,8})到([\u4e00-\u9fffA-Za-z0-9]{2,8})")


def _extract_question_concepts(question: str) -> List[str]:
    """从问题中提取可能的概念名称（先按中文疑问词/助词切分再提取实词）。"""
    concepts: List[str] = []
    q = question or ""
    # 0) 提取 "从A到B" 对比概念（如 "从时域到频域" -> ["时域", "频域"]）
    for a, b in _FROM_TO_RE.findall(q):
        for part in (a, b):
            if part not in _STOPWORDS and part not in concepts:
                concepts.append(part)
    # 1) 切分中文疑问短语与虚词，使 "什么是凯撒密码？" -> ["凯撒密码"]
    cleaned = _ZH_SPLIT_RE.sub(" ", q)
    for w in re.findall(r"[\u4e00-\u9fff]{2,}", cleaned):
        if w not in _STOPWORDS and w not in _GENERIC_SUBTERMS and w not in concepts:
            concepts.append(w)
    # 2) 若整句仍是长中文词，提取核心实词兜底
    if not concepts:
        for w in re.findall(r"[\u4e00-\u9fff]{2,}", q):
            if w not in _STOPWORDS and w not in _GENERIC_SUBTERMS and w not in concepts:
                concepts.append(w)
    # 3) 英文/数字词
    for w in re.findall(r"[A-Za-z0-9]{2,}", q):
        if w.lower() not in [c.lower() for c in concepts]:
            concepts.append(w)
    return concepts


def _build_evidence_context(
    claims: List[Dict[str, Any]],
    rag_docs: List[Any],
) -> tuple[str, List[Dict[str, Any]]]:
    """合并 Claim 证据 + 向量检索结果，生成带编号的上下文。

    Returns:
        (evidence_context_string, evidence_items_list)
    """
    lines: List[str] = []
    evidence_items: List[Dict[str, Any]] = []
    ref = 1

    # ── Claims 优先 ──────────────────────────────────────────
    for c in claims:
        time_label = ""
        start_time = c.get("start_time")
        end_time = c.get("end_time")
        if start_time is not None and end_time is not None:
            time_label = f"{_fmt_time(start_time)}-{_fmt_time(end_time)}"
        elif start_time is not None:
            time_label = _fmt_time(start_time)

        video_title = c.get("video_title", "")
        header = f"[{video_title}"
        if time_label:
            header += f" \u00b7 {time_label}"
        header += "]"

        raw_text = (c.get("raw_text") or c.get("statement") or "").strip()
        line = f"[{ref}] {header} \"{raw_text}\""
        lines.append(line)

        evidence_items.append({
            "ref": ref,
            "video_title": video_title,
            "bvid": c.get("bvid", ""),
            "time": time_label,
            "start_time": int(start_time) if start_time is not None else None,
            "end_time": int(end_time) if end_time is not None else None,
            "text": raw_text,
            "concept": c.get("concept_name", ""),
            "claim": c.get("statement", ""),
        })
        ref += 1

    # ── RAG 补充（去重已有 bvid+时间段） ───────────────────────
    existing_keys = set()
    for ei in evidence_items:
        existing_keys.add((ei["bvid"], ei.get("start_time")))

    for doc in rag_docs:
        meta = doc.metadata or {}
        bvid = meta.get("bvid", "")
        title = meta.get("title", "")
        content = (doc.page_content or "").strip()
        if not content:
            continue
        # 简单去重
        if (bvid, None) in existing_keys:
            continue

        line = f"[{ref}] [{title}] \"{content[:300]}\""
        lines.append(line)

        evidence_items.append({
            "ref": ref,
            "video_title": title,
            "bvid": bvid,
            "time": "",
            "start_time": None,
            "end_time": None,
            "text": content[:300],
            "concept": "",
            "claim": "",
        })
        ref += 1

    context = "\n\n".join(lines) if lines else "(未找到相关证据)"
    return context, evidence_items


# =====================================================================
# 数据库检索
# =====================================================================

async def _match_concepts(
    db: AsyncSession,
    keywords: List[str],
    session_id: Optional[str] = None,
) -> List[Concept]:
    """根据关键词模糊匹配 Concept 表（按 owner_mid 隔离，兼容同会话 NULL）。"""
    if not keywords:
        return []

    owner_mid = await _resolve_owner_mid(db, session_id) if session_id else None
    scope = owner_scope_clause(Concept, owner_mid, session_id)
    if scope is None:
        return []

    like_conds = []
    for kw in keywords:
        pattern = f"%{kw}%"
        like_conds.append(Concept.normalized_name.ilike(pattern))
        like_conds.append(Concept.name.ilike(pattern))

    stmt = select(Concept).where(or_(*like_conds), scope).limit(20)
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def _get_claims_for_concepts(
    db: AsyncSession,
    concept_ids: List[int],
    session_id: Optional[str] = None,
    bvid: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """获取概念关联的所有 Claim，附带视频标题。"""
    if not concept_ids:
        return []

    owner_mid = await _resolve_owner_mid(db, session_id) if session_id else None
    scope = owner_scope_clause(Claim, owner_mid, session_id)
    if scope is None:
        return []

    stmt = (
        select(
            Claim,
            Concept.name.label("concept_name"),
            VideoCache.title.label("video_title"),
        )
        .join(Concept, Concept.id == Claim.concept_id)
        .outerjoin(VideoCache, VideoCache.bvid == Claim.video_bvid)
        .where(Claim.concept_id.in_(concept_ids), scope)
    )
    if bvid:
        stmt = stmt.where(Claim.video_bvid == bvid)
    stmt = stmt.order_by(Claim.confidence.desc()).limit(30)

    result = await db.execute(stmt)
    rows = result.fetchall()

    claims = []
    for claim, concept_name, video_title in rows:
        claims.append({
            "claim_id": claim.id,
            "concept_name": concept_name or "",
            "statement": claim.statement or "",
            "claim_type": claim.claim_type or "explanation",
            "confidence": claim.confidence,
            "bvid": claim.video_bvid or "",
            "video_title": video_title or "",
            "start_time": claim.start_time,
            "end_time": claim.end_time,
            "raw_text": claim.raw_text or "",
        })
    return claims


# =====================================================================
# 主入口
# =====================================================================

def _get_llm_client() -> OpenAI:
    from app.services.llm_provider import get_llm_config
    api_key, base_url, _model = get_llm_config()
    return OpenAI(
        api_key=api_key,
        base_url=base_url,
        timeout=25.0,
    )


def _get_async_llm_client() -> AsyncOpenAI:
    from app.services.llm_provider import get_llm_config
    api_key, base_url, _model = get_llm_config()
    return AsyncOpenAI(
        api_key=api_key,
        base_url=base_url,
        timeout=25.0,
    )


def _rag_search_sync(question: str, bvids: Optional[List[str]], session_id: Optional[str]):
    rag = get_shared_rag_service()
    return rag.search(question, 3, bvids, True, session_id)


async def _retrieve_evidence(
    db: AsyncSession,
    question: str,
    session_id: Optional[str] = None,
    bvid: Optional[str] = None,
) -> tuple[str, List[Dict[str, Any]], int]:
    """全库 6 层检索证据：Concept/Claim + Segment + VideoCache + 知识图谱节点/边 + 文献精读 + RAG 向量。

    Returns:
        (evidence_context, evidence_items, concept_count)
    """
    keywords = _extract_question_concepts(question)
    logger.info(f"[EvidenceQA] 提取关键词: {keywords}")

    owner_mid = await _resolve_owner_mid(db, session_id) if session_id else None

    # 层 1: Concept + Claim
    concepts = await _match_concepts(db, keywords, session_id)
    concept_ids = [c.id for c in concepts]

    # If bvid provided, also match concepts linked to this video (strictly scoped)
    if bvid:
        from sqlalchemy import distinct as _distinct
        claim_scope_bvid = owner_scope_clause(Claim, owner_mid, session_id)
        concept_scope_bvid = owner_scope_clause(Concept, owner_mid, session_id)
        bvid_cids: list[int] = []
        if claim_scope_bvid is not None:
            bvid_cids_result = await db.execute(
                select(_distinct(Claim.concept_id)).where(Claim.video_bvid == bvid, claim_scope_bvid)
            )
            bvid_cids = [row[0] for row in bvid_cids_result.all() if row[0]]
        if bvid_cids and concept_scope_bvid is not None:
            bvid_concepts_result = await db.execute(
                select(Concept).where(Concept.id.in_(bvid_cids), concept_scope_bvid)
            )
            bvid_concepts = bvid_concepts_result.scalars().all()
            existing_ids = set(concept_ids)
            for c in bvid_concepts:
                if c.id not in existing_ids:
                    concepts.append(c)
                    concept_ids.append(c.id)
                    existing_ids.add(c.id)

    concept_count = len(concepts)
    logger.info(f"[EvidenceQA] 匹配概念: {[c.name for c in concepts]}")

    claims = await _get_claims_for_concepts(db, concept_ids, session_id, bvid=bvid)
    logger.info(f"[EvidenceQA] 获取 Claims: {len(claims)} 条")

    # 扩展二字核心词以提升中文复合短语召回（如 "时域"/"频域" 或 4 字以上概念切片，过滤 "算法"/"原理" 等泛化词防止误命中）
    search_terms = list(keywords)
    for kw in keywords:
        if len(kw) >= 4:
            for part in (kw[:2], kw[2:4], kw[-2:]):
                if part not in _STOPWORDS and part not in _GENERIC_SUBTERMS and part not in search_terms:
                    search_terms.append(part)

    # 层 2: Segment + VideoCache 关联片段直检（兼容 owner_mid IS NULL 的历史/多平台条目）
    seg_rows: list[Any] = []
    if keywords and len(claims) < 5:
        seg_scope = owner_scope_clause(Segment, owner_mid, session_id)
        if seg_scope is not None:
            seg_conds = []
            for kw in keywords:
                seg_conds.append(Segment.raw_text.ilike(f"%{kw}%"))
                seg_conds.append(VideoCache.title.ilike(f"%{kw}%"))
            seg_stmt = (
                select(Segment, VideoCache.title)
                .outerjoin(VideoCache, VideoCache.bvid == Segment.video_bvid)
                .where(or_(*seg_conds), seg_scope)
            )
            if bvid:
                seg_stmt = seg_stmt.where(Segment.video_bvid == bvid)
            seg_rows = (await db.execute(seg_stmt.limit(4))).all()
            if not seg_rows and len(search_terms) > len(keywords):
                sub_terms = search_terms[len(keywords):][:4]
                sub_conds = [Segment.raw_text.ilike(f"%{st}%") for st in sub_terms]
                sub_conds.extend(VideoCache.title.ilike(f"%{st}%") for st in sub_terms)
                seg_stmt2 = (
                    select(Segment, VideoCache.title)
                    .outerjoin(VideoCache, VideoCache.bvid == Segment.video_bvid)
                    .where(or_(*sub_conds), seg_scope)
                )
                if bvid:
                    seg_stmt2 = seg_stmt2.where(Segment.video_bvid == bvid)
                seg_rows = (await db.execute(seg_stmt2.limit(4))).all()

            existing_seg_keys = {(c.get("bvid"), c.get("start_time")) for c in claims}
            for seg, v_title in seg_rows:
                s_key = (seg.video_bvid or "", seg.start_time)
                if s_key in existing_seg_keys:
                    continue
                existing_seg_keys.add(s_key)
                claims.append({
                    "claim_id": None,
                    "concept_name": keywords[0],
                    "statement": (seg.cleaned_text or seg.raw_text or "")[:240],
                    "claim_type": "segment_match",
                    "confidence": 0.85,
                    "bvid": seg.video_bvid or "",
                    "video_title": v_title or seg.video_bvid or "",
                    "start_time": seg.start_time,
                    "end_time": seg.end_time,
                    "raw_text": (seg.raw_text or "")[:360],
                })

    # 层 3: VideoCache 直接检索（标题/简介/正文，保障多平台剪藏/笔记即使无 Claim 也能共享检索）
    vc_hits = 0
    if keywords and len(claims) < 6:
        vc_scope = owner_scope_clause(VideoCache, owner_mid, session_id, mid_col="data_owner_mid")
        if vc_scope is not None:
            vc_conds = []
            for kw in keywords[:5]:
                vc_conds.append(VideoCache.title.ilike(f"%{kw}%"))
                vc_conds.append(VideoCache.description.ilike(f"%{kw}%"))
                vc_conds.append(VideoCache.content.ilike(f"%{kw}%"))
            vc_stmt = select(VideoCache).where(or_(*vc_conds), vc_scope)
            if bvid:
                vc_stmt = vc_stmt.where(VideoCache.bvid == bvid)
            vc_rows = (await db.execute(vc_stmt.limit(4))).scalars().all()
            existing_bvids = {c.get("bvid") for c in claims if c.get("bvid")}
            for vc in vc_rows:
                if vc.bvid in existing_bvids:
                    continue
                existing_bvids.add(vc.bvid)
                vc_hits += 1
                body = (vc.content or vc.description or vc.title or "").strip()[:360]
                claims.append({
                    "claim_id": None,
                    "concept_name": keywords[0],
                    "statement": body[:240],
                    "claim_type": "video_cache",
                    "confidence": 0.8,
                    "bvid": vc.bvid,
                    "video_title": vc.title or vc.bvid,
                    "start_time": 0,
                    "end_time": None,
                    "raw_text": body,
                })

    # 层 4: KnowledgeNode + NodeSegmentLink + KnowledgeEdge（关联原片时间戳与前置/相关节点）
    kn_rows: list[KnowledgeNode] = []
    if keywords and not bvid:
        kn_scope = owner_scope_clause(KnowledgeNode, owner_mid, session_id)
        if kn_scope is not None:
            kn_conds = []
            for kw in keywords[:5]:
                kn_conds.append(KnowledgeNode.name.ilike(f"%{kw}%"))
                kn_conds.append(KnowledgeNode.normalized_name.ilike(f"%{kw}%"))
                kn_conds.append(KnowledgeNode.definition.ilike(f"%{kw}%"))
            kn_rows = (
                await db.execute(select(KnowledgeNode).where(or_(*kn_conds), kn_scope).limit(4))
            ).scalars().all()
            existing_bvids = {c.get("bvid") for c in claims if c.get("bvid")}
            ns_scope = owner_scope_clause(NodeSegmentLink, owner_mid, session_id)
            edge_scope = owner_scope_clause(KnowledgeEdge, owner_mid, session_id)
            for kn in kn_rows:
                linked_bvid = ""
                linked_title = f"知识图谱节点 · {kn.name}"
                linked_start = None
                linked_end = None
                if ns_scope is not None:
                    link_row = (
                        await db.execute(
                            select(NodeSegmentLink, Segment, VideoCache.title)
                            .outerjoin(Segment, Segment.id == NodeSegmentLink.segment_id)
                            .outerjoin(VideoCache, VideoCache.bvid == NodeSegmentLink.video_bvid)
                            .where(NodeSegmentLink.node_id == kn.id, ns_scope)
                            .limit(1)
                        )
                    ).first()
                    if link_row:
                        nsl, l_seg, l_vtitle = link_row
                        linked_bvid = nsl.video_bvid or ""
                        if l_vtitle:
                            linked_title = l_vtitle
                        if l_seg is not None:
                            linked_start = l_seg.start_time
                            linked_end = l_seg.end_time
                # 若节点仅简单复述“来自视频《xxx》的主题”且对应视频已被层2/层3命中，则跳过避免冗余重复卡
                defn = (kn.definition or "").strip()
                if defn.startswith("来自视频《") and (
                    (linked_bvid and linked_bvid in existing_bvids)
                    or any(c.get("video_title") and c["video_title"] in defn for c in claims)
                ):
                    continue
                if any(kn.name == (c.get("concept_name") or "") and c.get("claim_type") == "node_def" for c in claims):
                    continue

                rel_names: list[str] = []
                if edge_scope is not None:
                    e_rows = (
                        await db.execute(
                            select(KnowledgeEdge)
                            .where(
                                or_(
                                    KnowledgeEdge.source_node_id == kn.id,
                                    KnowledgeEdge.target_node_id == kn.id,
                                ),
                                edge_scope,
                            )
                            .limit(4)
                        )
                    ).scalars().all()
                    nbr_ids = [
                        (e.target_node_id if e.source_node_id == kn.id else e.source_node_id)
                        for e in e_rows
                    ]
                    if nbr_ids:
                        nbr_rows = (
                            await db.execute(
                                select(KnowledgeNode.name).where(KnowledgeNode.id.in_(nbr_ids))
                            )
                        ).all()
                        rel_names = [r[0] for r in nbr_rows if r[0] and r[0] != kn.name][:4]

                text_parts = [f"{kn.name}：{defn}" if defn else kn.name]
                if rel_names:
                    text_parts.append(f"关联知识节点：{'、'.join(rel_names)}")
                combined_text = "；".join(text_parts)
                if not defn and not rel_names:
                    continue
                claims.append({
                    "claim_id": None,
                    "concept_name": kn.name,
                    "statement": combined_text[:240],
                    "claim_type": "node_def",
                    "confidence": kn.confidence or 0.75,
                    "bvid": linked_bvid,
                    "video_title": linked_title,
                    "start_time": linked_start,
                    "end_time": linked_end,
                    "raw_text": combined_text[:360],
                })

    # 层 5: LiteratureDocument 文献精读库检索
    lit_hits = 0
    if keywords and not bvid:
        lit_scope = owner_scope_clause(LiteratureDocument, owner_mid, session_id)
        if lit_scope is not None:
            lit_conds = []
            for kw in keywords[:4]:
                lit_conds.append(LiteratureDocument.title.ilike(f"%{kw}%"))
                lit_conds.append(LiteratureDocument.summary.ilike(f"%{kw}%"))
                lit_conds.append(LiteratureDocument.content.ilike(f"%{kw}%"))
            lit_rows = (
                await db.execute(select(LiteratureDocument).where(or_(*lit_conds), lit_scope).limit(2))
            ).scalars().all()
            for doc in lit_rows:
                lit_hits += 1
                raw_doc = (doc.summary or doc.content or "").strip()
                claims.append({
                    "claim_id": None,
                    "concept_name": doc.title,
                    "statement": raw_doc[:240],
                    "claim_type": "literature",
                    "confidence": 0.82,
                    "bvid": "",
                    "video_title": f"文献精读 · {doc.title}",
                    "start_time": None,
                    "end_time": None,
                    "raw_text": raw_doc[:360],
                })

    if concept_count == 0 and (seg_rows or kn_rows or vc_hits or lit_hits):
        concept_count = len(kn_rows) + len(seg_rows) + vc_hits + lit_hits

    # 层 6: RAG 向量检索补充（按 session_id；若未命中且用户有已编译 bvid，则再按用户 bvid 集合检索）
    rag_docs = []
    try:
        rag_docs = await asyncio.to_thread(
            _rag_search_sync,
            question,
            [bvid] if bvid else None,
            session_id,
        )
        if not rag_docs and not bvid and session_id:
            vc_scope_all = owner_scope_clause(VideoCache, owner_mid, session_id, mid_col="data_owner_mid")
            if vc_scope_all is not None:
                bvid_rows = (
                    await db.execute(select(VideoCache.bvid).where(vc_scope_all).limit(30))
                ).all()
                user_bvids = [r[0] for r in bvid_rows if r[0]]
                if user_bvids:
                    rag_docs = await asyncio.to_thread(
                        _rag_search_sync,
                        question,
                        user_bvids,
                        None,
                    )
        logger.info(f"[EvidenceQA] RAG 原始召回: {len(rag_docs)} 条")
        if rag_docs and keywords:
            distinctive_terms = [
                t.lower()
                for t in search_terms
                if len(t) >= 2 and t not in _STOPWORDS and t not in _GENERIC_SUBTERMS
            ]
            if distinctive_terms:
                rag_docs = [
                    d
                    for d in rag_docs
                    if any(
                        tok in f"{(d.metadata or {}).get('title', '')} {d.page_content or ''}".lower()
                        for tok in distinctive_terms
                    )
                ]
            logger.info(f"[EvidenceQA] RAG 词面相关过滤后: {len(rag_docs)} 条")
    except Exception as e:
        logger.warning(f"[EvidenceQA] RAG 检索失败: {e}")

    # 合并构建证据上下文
    evidence_context, evidence_items = _build_evidence_context(claims, rag_docs)

    return evidence_context, evidence_items, concept_count


def _build_grounded_fallback_answer(question: str, evidence_items: List[Dict[str, Any]]) -> str:
    """当上游大模型暂未开通或不可用时，基于真实检索证据生成严谨回答，避免返回 500。"""
    if not evidence_items:
        return f"围绕「{question}」，当前知识库暂未检索到直接匹配的证据片段，建议先导入或编译相关课程后再提问。"
    lines = [f"围绕「{question}」，已在你的知识库中定位到以下核心证据："]
    for item in evidence_items[:4]:
        ref = item.get("ref", "")
        title = item.get("video_title") or item.get("bvid") or "知识库条目"
        t_label = f" ({item['time']})" if item.get("time") else ""
        snippet = (item.get("claim") or item.get("text") or item.get("concept") or "").strip()[:180]
        if snippet:
            lines.append(f"- [{ref}] 《{title}》{t_label}：{snippet}")
    return "\n".join(lines)


def _has_secondary_openai_fallback(primary_base_url: str) -> bool:
    from app.config import settings
    sec_key = (settings.openai_api_key or "").strip()
    sec_url = (settings.openai_base_url or "").strip().rstrip("/")
    return bool(sec_key) and sec_url != (primary_base_url or "").strip().rstrip("/")


async def ask_with_evidence(
    db: AsyncSession,
    question: str,
    session_id: Optional[str] = None,
    bvid: Optional[str] = None,
    history: Optional[List[Dict[str, str]]] = None,
) -> Dict[str, Any]:
    """证据级问答 — 非流式版本（融合全库 6 层检索、个人上下文档案、多轮记忆与教学级作答）。

    Returns:
        {"answer", "evidence", "concept_count", "grounding_status", "supplement_note"}
    """
    evidence_context, evidence_items, concept_count = await _retrieve_evidence(
        db, question, session_id, bvid=bvid
    )
    user_context = ""
    if session_id:
        try:
            user_context, _snap = await build_user_context_snapshot(db, session_id)
        except Exception as ctx_err:
            logger.warning(f"[EvidenceQA] 构建用户上下文失败（不影响问答）: {ctx_err}")

    grounding_status, supplement_note, grounding_instr = _evaluate_grounding(evidence_items)
    system_content = _EVIDENCE_SYSTEM_PROMPT.format(
        user_context=user_context or "(暂无个人学习档案摘要)",
        evidence_context=evidence_context,
        grounding_mode_instruction=grounding_instr,
        question=question,
    )
    messages: List[Dict[str, str]] = [{"role": "system", "content": system_content}]
    if history:
        for turn in history[-6:]:
            role = turn.get("role")
            content = (turn.get("content") or "").strip()
            if role in ("user", "assistant") and content:
                messages.append({"role": role, "content": content})
    messages.append({"role": "user", "content": question})

    answer = ""
    candidates = get_llm_candidates()
    if not candidates:
        pk, pu, pm = (lambda: (__import__("app.services.llm_provider", fromlist=["get_llm_config"]).get_llm_config()))()
        if pk and pu and pm:
            candidates = [(pk, pu, pm, get_extra_body())]

    for api_key, base_url, model, extra in candidates:
        try:
            async with AsyncOpenAI(api_key=api_key, base_url=base_url, timeout=30.0) as client:
                req_kw = {"extra_body": extra} if extra else {}
                try:
                    response = await client.chat.completions.create(
                        model=model,
                        messages=messages,
                        temperature=0.4,
                        **req_kw,
                    )
                except Exception:
                    if not req_kw:
                        raise
                    response = await client.chat.completions.create(
                        model=model,
                        messages=messages,
                        temperature=0.4,
                    )
                candidate_text = (response.choices[0].message.content or "").strip()
                if candidate_text:
                    answer = filter_response(candidate_text)
                    break
        except Exception as llm_err:
            logger.warning(f"[EvidenceQA] 模型 [{model}] 调用异常，尝试下一候选: {llm_err}")

    if _is_refusal_answer(answer):
        logger.warning(f"[EvidenceQA] 检测到消极拒答，触发教学直答救援: question={question[:60]}")
        rescue_messages = _build_rescue_messages(question, evidence_items, user_context)
        for api_key, base_url, model, extra in candidates:
            try:
                async with AsyncOpenAI(api_key=api_key, base_url=base_url, timeout=30.0) as client:
                    req_kw = {"extra_body": extra} if extra else {}
                    try:
                        rescue_resp = await client.chat.completions.create(
                            model=model,
                            messages=rescue_messages,
                            temperature=0.4,
                            **req_kw,
                        )
                    except Exception:
                        if not req_kw:
                            raise
                        rescue_resp = await client.chat.completions.create(
                            model=model,
                            messages=rescue_messages,
                            temperature=0.4,
                        )
                    rescued_text = (rescue_resp.choices[0].message.content or "").strip()
                    if rescued_text and not _is_refusal_answer(rescued_text):
                        answer = filter_response(rescued_text)
                        break
            except Exception as rescue_err:
                logger.warning(f"[EvidenceQA] 教学救援 [{model}] 调用异常: {rescue_err}")

    if not answer:
        answer = _build_grounded_fallback_answer(question, evidence_items)

    return {
        "answer": answer,
        "evidence": evidence_items,
        "concept_count": concept_count,
        "grounding_status": grounding_status,
        "supplement_note": supplement_note,
    }


async def ask_with_evidence_stream(
    db: AsyncSession,
    question: str,
    session_id: Optional[str] = None,
    bvid: Optional[str] = None,
    history: Optional[List[Dict[str, str]]] = None,
):
    """证据级问答 — SSE 流式版本。

    Yields:
        文本 chunk，最后附加 [[EVIDENCE_JSON]]<json>
    """
    from app.services.llm_provider import get_llm_config

    evidence_context, evidence_items, concept_count = await _retrieve_evidence(
        db, question, session_id, bvid=bvid
    )
    user_context = ""
    if session_id:
        try:
            user_context, _snap = await build_user_context_snapshot(db, session_id)
        except Exception as ctx_err:
            logger.warning(f"[EvidenceQA] 流式构建用户上下文失败: {ctx_err}")

    grounding_status, supplement_note, grounding_instr = _evaluate_grounding(evidence_items)
    system_content = _EVIDENCE_SYSTEM_PROMPT.format(
        user_context=user_context or "(暂无个人学习档案摘要)",
        evidence_context=evidence_context,
        grounding_mode_instruction=grounding_instr,
        question=question,
    )
    messages: List[Dict[str, str]] = [{"role": "system", "content": system_content}]
    if history:
        for turn in history[-6:]:
            role = turn.get("role")
            content = (turn.get("content") or "").strip()
            if role in ("user", "assistant") and content:
                messages.append({"role": role, "content": content})
    messages.append({"role": "user", "content": question})

    _pk, primary_url, primary_model = get_llm_config()
    client = _get_llm_client()

    def generate():
        emitted = False
        try:
            extra = get_extra_body()
            req_kw = {"extra_body": extra} if extra else {}
            stream = client.chat.completions.create(
                model=primary_model,
                messages=messages,
                temperature=0.4,
                stream=True,
                **req_kw,
            )
            for chunk in stream:
                delta = chunk.choices[0].delta
                if delta and delta.content:
                    emitted = True
                    yield delta.content
        except Exception as primary_err:
            logger.warning(f"[EvidenceQA] 流式主模型 [{primary_model}] 异常: {primary_err}")
            if not emitted and _has_secondary_openai_fallback(primary_url):
                try:
                    sec_client = OpenAI(
                        api_key=settings.openai_api_key.strip(),
                        base_url=settings.openai_base_url.strip(),
                        timeout=20.0,
                    )
                    sec_stream = sec_client.chat.completions.create(
                        model=settings.llm_model,
                        messages=messages,
                        temperature=0.4,
                        stream=True,
                    )
                    for chunk in sec_stream:
                        delta = chunk.choices[0].delta
                        if delta and delta.content:
                            emitted = True
                            yield delta.content
                except Exception as sec_err:
                    logger.warning(f"[EvidenceQA] 流式备用模型失败: {sec_err}")
            if not emitted:
                yield _build_grounded_fallback_answer(question, evidence_items)

        evidence_payload = {
            "evidence": evidence_items,
            "concept_count": concept_count,
            "grounding_status": grounding_status,
            "supplement_note": supplement_note,
        }
        yield f"\n[[EVIDENCE_JSON]]{json.dumps(evidence_payload, ensure_ascii=False)}"

    return generate()

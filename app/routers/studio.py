"""
知析 ZhiXi — 智创工坊路由 (/studio) V2

面向华为云全栈底座的内容创作工作台：
1. POST /studio/ppt & /studio/ppt/export-pptx — 结构化 16:9 PPT（含流程图/双栏/指标/时间轴版式、配图 SVG 与真 .pptx 导出）
2. POST /studio/literature/upload & /literature & /literature/chat — 支持 PDF/Word/TXT/MD 上传、AI 精读与持久化多轮引导答疑
3. POST /studio/polish-prompt & /studio/poster — 双引擎 AI 绘图（文生图扩散模型 + 盘古提示词直驱自由矢量艺术）
"""

from __future__ import annotations

import asyncio
import base64
from datetime import datetime, timezone
import html
import io
import ipaddress
import json
import os
import random
import re
from typing import Any, Literal, Optional
from urllib.parse import quote, urlparse

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from loguru import logger
from openai import AsyncOpenAI
try:
    from PIL import Image as PILImage
except ImportError:  # pragma: no cover
    PILImage = None
from pydantic import BaseModel, Field
from sqlalchemy import delete, desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models import (
    KnowledgeNode,
    LiteratureChatMessage,
    LiteratureDocument,
    VideoCache,
)
from app.services.llm_provider import (
    get_extra_body,
    get_llm_candidates,
    get_llm_config,
    get_provider_name,
    is_huawei_provider,
)
from app.utils import resolve_owner_mid

router = APIRouter(prefix="/studio", tags=["智创工坊"])

RATIO_DIMS: dict[str, tuple[int, int]] = {
    "16:9": (960, 540),
    "1:1": (720, 720),
    "3:4": (600, 800),
}

STYLE_DIRECTIVES: dict[str, str] = {
    "写实摄影": "photorealistic DSLR photography, 35mm lens, shallow depth of field, natural lighting, high detail",
    "插画风格": "warm storybook digital illustration, delicate brushwork, cozy ambient lighting beams, rich detail",
    "二次元": "Studio Ghibli and anime key visual illustration, luminous rim lights, expressive charming style",
    "油画质感": "classic oil painting on canvas, warm golden chiaroscuro lighting, rich visible brushstrokes",
    "水墨画": "traditional Chinese ink-wash sumi-e minimalism, delicate brushwork, mist layering, rice paper texture",
    "3D渲染": "cozy Pixar-style 3D CGI render, soft global illumination, tactile materials, volumetric lighting",
}

STYLE_DEFAULT_PALETTES: dict[str, list[str]] = {
    "写实摄影": ["#0b1324", "#172a4a", "#38bdf8", "#fbbf24"],
    "插画风格": ["#0d152a", "#1e293b", "#22d3ee", "#a78bfa"],
    "二次元": ["#1a1033", "#4c1d95", "#f472b6", "#38bdf8"],
    "油画质感": ["#23120b", "#6b2d12", "#f59e0b", "#fde68a"],
    "水墨画": ["#f4efe6", "#e5dfd3", "#2b4c4e", "#b91c1c"],
    "3D渲染": ["#071c22", "#0f4c5c", "#2dd4bf", "#7dd3fc"],
}

SCENE_TYPES = (
    "cyber_arena",
    "harmony_devices",
    "ai_neural",
    "science_lab",
    "campus_study",
    "nature_ink",
    "editorial",
)

PPT_LAYOUTS = ("cover", "flow", "columns", "metrics", "timeline", "summary")
MAX_LITERATURE_UPLOAD_BYTES = 15 * 1024 * 1024
MAX_LITERATURE_CHARS = 40000


class StudioPptRequest(BaseModel):
    topic: str = Field(..., min_length=1, max_length=160, description="演示主题")
    slide_count: Literal[6, 8, 10] = Field(default=8, description="幻灯片页数")
    style: Literal["课程复盘", "学术答辩", "技术分享"] = Field(default="课程复盘", description="讲演风格")
    session_id: Optional[str] = Field(default=None, description="当前会话 ID")
    use_kb: bool = Field(default=False, description="是否结合当前用户个人知识库匹配内容")
    with_visuals: bool = Field(default=True, description="是否为每页生成结构化逻辑配图")


class ExportPptxSlide(BaseModel):
    title: str
    layout: str = "columns"
    subtitle: str = ""
    bullets: list[str] = Field(default_factory=list)
    diagram_nodes: list[dict[str, str]] = Field(default_factory=list)
    speaker_notes: str = ""


class ExportPptxRequest(BaseModel):
    title: str = Field(default="知析演示文稿", max_length=160)
    subtitle: str = Field(default="", max_length=240)
    theme: Literal["forest", "cosmos", "amber"] = Field(default="forest")
    slides: list[ExportPptxSlide] = Field(default_factory=list)


class StudioLiteratureRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=MAX_LITERATURE_CHARS, description="文献或讲义正文")
    mode: str = Field(default="核心摘要与论点", max_length=60, description="精读模式")
    session_id: Optional[str] = Field(default=None, description="当前会话 ID")
    doc_id: Optional[int] = Field(default=None, description="已保存的文献 ID")
    title: Optional[str] = Field(default=None, max_length=240, description="文献标题")
    use_kb: bool = Field(default=False, description="是否检索关联知识库")


class StudioLiteratureChatRequest(BaseModel):
    doc_id: Optional[int] = Field(default=None, description="文献 ID")
    title: Optional[str] = Field(default=None, max_length=240, description="文献标题")
    text: Optional[str] = Field(default=None, max_length=MAX_LITERATURE_CHARS, description="未保存文献正文")
    message: str = Field(..., min_length=1, max_length=2000, description="用户提问")
    tutor_mode: Literal["qa", "socratic", "simplify", "quiz"] = Field(default="qa")
    session_id: Optional[str] = Field(default=None, description="当前会话 ID")


class StudioPolishPromptRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=800, description="原始画面描述")
    style: str = Field(default="插画风格", max_length=40, description="目标艺术风格")


class StudioPosterRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=120, description="海报主标题")
    prompt: str = Field(..., min_length=1, max_length=800, description="画面场景创意描述")
    style: str = Field(default="插画风格", max_length=40, description="艺术风格")
    ratio: Literal["16:9", "1:1", "3:4"] = Field(default="16:9", description="画幅比例")
    session_id: Optional[str] = Field(default=None, description="可选会话 ID")
    show_text_overlay: bool = Field(default=True, description="是否在画面底部叠加海报标题栏")
    engine_mode: Literal["auto", "diffusion", "svg"] = Field(default="auto", description="绘图模式：auto/diffusion/svg")
    custom_image_api_key: Optional[str] = Field(default=None, max_length=256, description="可选用户自带文生图 Key")
    custom_image_base_url: Optional[str] = Field(default=None, max_length=256, description="可选用户自带文生图 Base URL")
    custom_image_model: Optional[str] = Field(default=None, max_length=120, description="可选文生图模型名")


def resolve_ratio_dims(ratio: str) -> tuple[int, int]:
    return RATIO_DIMS.get(ratio, (960, 540))


def sanitize_svg(raw: str) -> str:
    """提取并安全清洗 SVG，移除脚本、外部引用与危险事件属性。"""
    text = (raw or "").strip()
    fence = re.search(r"```(?:svg|xml|html)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()

    svg_match = re.search(r"<svg\b[\s\S]*?</svg>", text, re.IGNORECASE)
    if not svg_match:
        raise ValueError("模型未返回完整有效的 <svg>...</svg> 结构")

    svg = svg_match.group(0)
    svg = re.sub(r"<\s*script\b[\s\S]*?<\s*/\s*script\s*>", "", svg, flags=re.IGNORECASE)
    svg = re.sub(r"<\s*foreignObject\b[\s\S]*?<\s*/\s*foreignObject\s*>", "", svg, flags=re.IGNORECASE)
    svg = re.sub(r"\s+on[a-z]+\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+)", "", svg, flags=re.IGNORECASE)
    svg = re.sub(r"(?i)javascript\s*:", "blocked:", svg)
    svg = re.sub(
        r"""\s+(?:href|xlink:href|src)\s*=\s*(["'])\s*https?://[^"']*\1""",
        "",
        svg,
        flags=re.IGNORECASE,
    )
    if not re.search(r'xmlns\s*=\s*["\']http://www\.w3\.org/2000/svg["\']', svg, re.IGNORECASE):
        svg = re.sub(r"<svg\b", '<svg xmlns="http://www.w3.org/2000/svg"', svg, count=1, flags=re.IGNORECASE)
    return svg


async def _fetch_knowledge_grounding(
    db: AsyncSession,
    session_id: Optional[str],
    topic: str = "",
    use_kb: bool = True,
) -> tuple[list[dict[str, str]], list[str]]:
    """从当前用户知识图谱与视频缓存提取严格匹配的知识点（use_kb=False 时不注入任何无关记录）。"""
    if not use_kb or not session_id:
        return [], []
    owner_mid = await resolve_owner_mid(db, session_id)

    node_q = select(KnowledgeNode.name, KnowledgeNode.definition, KnowledgeNode.source_count).order_by(
        desc(KnowledgeNode.source_count), desc(KnowledgeNode.id)
    )
    video_q = select(VideoCache.title).order_by(desc(VideoCache.id))
    if session_id == "demo_session":
        node_q = node_q.where((KnowledgeNode.session_id == session_id) | (KnowledgeNode.owner_mid == 0) | (KnowledgeNode.session_id.is_(None)))
        video_q = video_q.where((VideoCache.session_id == session_id) | (VideoCache.session_id.is_(None)))
    elif owner_mid is not None:
        node_q = node_q.where((KnowledgeNode.session_id == session_id) | (KnowledgeNode.owner_mid == owner_mid))
        video_q = video_q.where((VideoCache.session_id == session_id) | (VideoCache.data_owner_mid == owner_mid))
    else:
        node_q = node_q.where(KnowledgeNode.session_id == session_id)
        video_q = video_q.where(VideoCache.session_id == session_id)

    keywords = [w for w in re.findall(r"[A-Za-z0-9\u4e00-\u9fff]{2,}", topic or "")[:6]]
    if keywords:
        n_conds = [KnowledgeNode.name.ilike(f"%{kw}%") for kw in keywords]
        n_conds.extend(KnowledgeNode.definition.ilike(f"%{kw}%") for kw in keywords)
        matched_rows = (await db.execute(node_q.where(or_(*n_conds)).limit(10))).all()

        v_conds = [VideoCache.title.ilike(f"%{kw}%") for kw in keywords]
        video_titles = [str(v[0]) for v in (await db.execute(video_q.where(or_(*v_conds)).limit(4))).all() if v[0]]
    else:
        matched_rows = (await db.execute(node_q.limit(8))).all()
        video_titles = [str(v[0]) for v in (await db.execute(video_q.limit(4))).all() if v[0]]

    nodes = [
        {"name": str(r[0]), "definition": str(r[1] or "")[:120]}
        for r in matched_rows
        if r[0]
    ]
    return nodes, video_titles


def _infer_llm_provider(base_url: str) -> str:
    low = (base_url or "").lower()
    if "modelarts" in low or "huaweicloud" in low:
        return "huawei_maas"
    if "deepseek" in low:
        return "deepseek"
    return get_provider_name()


async def _chat_complete(
    system_prompt: str,
    user_prompt: str,
    *,
    temperature: float = 0.4,
    max_tokens: int = 2200,
    timeout: float = 48.0,
    history_messages: Optional[list[dict[str, str]]] = None,
) -> tuple[str, str, str]:
    candidates = get_llm_candidates()
    if not candidates:
        api_key, base_url, model = get_llm_config()
        if not api_key:
            raise HTTPException(status_code=503, detail="未配置可用大模型 API Key")
        candidates = [(api_key, base_url, model, get_extra_body())]

    messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
    if history_messages:
        messages.extend(history_messages)
    messages.append({"role": "user", "content": user_prompt})

    last_exc: Exception | None = None
    for api_key, base_url, model, extra in candidates:
        if not api_key:
            continue
        provider_name = _infer_llm_provider(base_url)
        kwargs: dict[str, Any] = {
            "model": model,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "messages": messages,
        }
        if extra:
            kwargs["extra_body"] = extra
        try:
            async with AsyncOpenAI(api_key=api_key, base_url=base_url, timeout=timeout) as client:
                resp = await client.chat.completions.create(**kwargs)
                text = (resp.choices[0].message.content or "").strip()
                return text, provider_name, model
        except Exception as exc:
            last_exc = exc
            logger.warning(f"[studio] LLM 候选 {provider_name}/{model} 调用失败，尝试备用引擎: {exc}")
            continue

    assert last_exc is not None
    raise last_exc


def _compact_excerpt(text: str, limit: int = 13500) -> str:
    clean = (text or "").strip()
    if len(clean) <= limit:
        return clean
    head = clean[:6000]
    mid_start = max(6000, len(clean) // 2 - 1700)
    middle = clean[mid_start : mid_start + 3500]
    tail = clean[-3800:]
    return f"{head}\n\n[... 中段核心摘录 ...]\n{middle}\n\n[... 后段结论摘录 ...]\n{tail}"


def _build_slide_visual_svg(slide: dict[str, Any], idx: int, total: int) -> str:
    """为单页幻灯片生成与版式及节点对应的结构化逻辑示意图 SVG。"""
    layout = str(slide.get("layout") or "columns")
    nodes = slide.get("diagram_nodes") or []
    bullets = slide.get("bullets") or []
    clean_nodes: list[tuple[str, str]] = []
    for n in nodes[:4]:
        if isinstance(n, dict):
            lbl = str(n.get("label") or "").strip()[:14]
            dsc = str(n.get("desc") or "").strip()[:22]
            if lbl:
                clean_nodes.append((lbl, dsc))
    while len(clean_nodes) < 3 and len(clean_nodes) < len(bullets):
        b = re.sub(r"[*`#>-]", "", str(bullets[len(clean_nodes)])).strip()
        if b:
            clean_nodes.append((b[:12], b[12:30]))
    if not clean_nodes:
        clean_nodes = [("核心输入", "问题拆解"), ("机制核心", "关键推演"), ("成效输出", "归纳沉淀")]

    esc = html.escape
    w, h = 420, 260
    acc = "#34d399"
    pri = "#38bdf8"
    warm = "#fbbf24"

    if layout == "cover":
        body = f"""
        <circle cx="210" cy="130" r="88" fill="{pri}" opacity="0.12"/>
        <circle cx="210" cy="130" r="58" fill="{acc}" opacity="0.16" stroke="{acc}" stroke-width="2"/>
        <text x="210" y="124" text-anchor="middle" font-size="14" font-weight="700" fill="#ecfdf5">{esc(clean_nodes[0][0])}</text>
        <text x="210" y="146" text-anchor="middle" font-size="11" fill="#a7f3d0">P{idx+1} / {total}</text>
        """
    elif layout == "flow":
        items = clean_nodes[:3]
        parts = []
        for i, (lbl, dsc) in enumerate(items):
            x = 24 + i * 134
            parts.append(
                f'<rect x="{x}" y="82" width="106" height="92" rx="12" fill="rgba(15,23,42,0.85)" stroke="{acc if i==1 else pri}" stroke-width="2"/>'
                f'<text x="{x+53}" y="116" text-anchor="middle" font-size="12" font-weight="700" fill="#f8fafc">{esc(lbl[:9])}</text>'
                f'<text x="{x+53}" y="142" text-anchor="middle" font-size="10" fill="#cbd5e1">{esc(dsc[:11] or f"Step {i+1}")}</text>'
            )
            if i < len(items) - 1:
                ax = x + 108
                parts.append(f'<path d="M{ax} 128 L{ax+22} 128 M{ax+16} 122 L{ax+22} 128 L{ax+16} 134" stroke="{warm}" stroke-width="2.2" fill="none"/>')
        body = "\n".join(parts)
    elif layout == "timeline":
        items = clean_nodes[:4]
        n = len(items)
        parts = [f'<line x1="42" y1="130" x2="{w-42}" y2="130" stroke="{pri}" stroke-width="2.4" stroke-dasharray="5 4"/>']
        for i, (lbl, dsc) in enumerate(items):
            cx = 56 + int(i * (w - 112) / max(1, n - 1))
            y_lbl = 76 if i % 2 == 0 else 178
            parts.append(
                f'<circle cx="{cx}" cy="130" r="10" fill="{acc}" stroke="#0f172a" stroke-width="2.5"/>'
                f'<text x="{cx}" y="{y_lbl}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#f8fafc">{esc(lbl[:10])}</text>'
                f'<text x="{cx}" y="{y_lbl+16}" text-anchor="middle" font-size="9.5" fill="#94a3b8">{esc(dsc[:12])}</text>'
            )
        body = "\n".join(parts)
    elif layout == "metrics":
        items = clean_nodes[:3]
        parts = []
        heights = [110, 148, 92]
        cols = [pri, acc, warm]
        for i, (lbl, dsc) in enumerate(items):
            bx = 58 + i * 116
            bh = heights[i % 3]
            by = 208 - bh
            parts.append(
                f'<rect x="{bx}" y="{by}" width="64" height="{bh}" rx="10" fill="{cols[i%3]}" opacity="0.82"/>'
                f'<text x="{bx+32}" y="{by-10}" text-anchor="middle" font-size="11" font-weight="700" fill="#f8fafc">{esc(dsc[:9] or "Core")}</text>'
                f'<text x="{bx+32}" y="232" text-anchor="middle" font-size="11" fill="#cbd5e1">{esc(lbl[:9])}</text>'
            )
        body = "\n".join(parts)
    else:  # columns / summary
        left = clean_nodes[0]
        right = clean_nodes[1] if len(clean_nodes) > 1 else ("关键结论", "实践映射")
        body = f"""
        <rect x="24" y="48" width="174" height="164" rx="14" fill="rgba(16,185,129,0.12)" stroke="{acc}" stroke-width="1.8"/>
        <text x="111" y="96" text-anchor="middle" font-size="13" font-weight="700" fill="#a7f3d0">{esc(left[0][:11])}</text>
        <text x="111" y="130" text-anchor="middle" font-size="11" fill="#e2e8f0">{esc(left[1][:14] or "维度对比 A")}</text>
        <rect x="222" y="48" width="174" height="164" rx="14" fill="rgba(56,189,248,0.12)" stroke="{pri}" stroke-width="1.8"/>
        <text x="309" y="96" text-anchor="middle" font-size="13" font-weight="700" fill="#bae6fd">{esc(right[0][:11])}</text>
        <text x="309" y="130" text-anchor="middle" font-size="11" fill="#e2e8f0">{esc(right[1][:14] or "维度对比 B")}</text>
        <circle cx="210" cy="130" r="14" fill="#0f172a" stroke="{warm}" stroke-width="2"/>
        <text x="210" y="134" text-anchor="middle" font-size="10" font-weight="700" fill="{warm}">VS</text>
        """

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">'
        f'<rect width="{w}" height="{h}" rx="14" fill="rgba(15,23,42,0.48)" stroke="rgba(255,255,255,0.14)"/>'
        f'{body}</svg>'
    )


def _slides_to_markdown(slides: list[dict[str, Any]]) -> str:
    blocks = []
    for i, s in enumerate(slides):
        title = str(s.get("title") or f"第{i+1}页").strip()
        bullets = [str(b).strip() for b in (s.get("bullets") or []) if str(b).strip()]
        lines = [f"## 第{i+1}页：{re.sub(r'^第\\d+页[:：]?\\s*', '', title)}"]
        for b in bullets:
            lines.append(b if b.startswith(("-", "*", "1.", "2.", "3.")) else f"- {b}")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)


def _parse_ppt_structured(raw: str, topic: str, slide_count: int, with_visuals: bool) -> dict[str, Any]:
    text = (raw or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    candidate = fence.group(1).strip() if fence else text
    m = re.search(r"\{[\s\S]*\}", candidate)
    parsed: dict[str, Any] = {}
    if m:
        try:
            obj = json.loads(m.group(0))
            if isinstance(obj, dict) and isinstance(obj.get("slides"), list):
                parsed = obj
        except json.JSONDecodeError:
            parsed = {}

    raw_slides = parsed.get("slides") or []
    slides: list[dict[str, Any]] = []
    if raw_slides:
        for i, item in enumerate(raw_slides[:slide_count]):
            if not isinstance(item, dict):
                continue
            layout = str(item.get("layout") or ("cover" if i == 0 else "columns")).strip().lower()
            if layout not in PPT_LAYOUTS:
                layout = "cover" if i == 0 else PPT_LAYOUTS[1 + (i % (len(PPT_LAYOUTS) - 1))]
            bullets = [str(b).strip() for b in (item.get("bullets") or []) if str(b).strip()][:5]
            d_nodes = item.get("diagram_nodes") if isinstance(item.get("diagram_nodes"), list) else []
            slide_obj: dict[str, Any] = {
                "title": str(item.get("title") or f"第{i+1}页：{topic}").strip(),
                "layout": layout,
                "subtitle": str(item.get("subtitle") or "").strip(),
                "bullets": bullets or ["核心原理与关键结论"],
                "diagram_nodes": d_nodes[:4],
                "visual_prompt": str(item.get("visual_prompt") or "").strip(),
                "speaker_notes": str(item.get("speaker_notes") or "").strip(),
            }
            if with_visuals:
                slide_obj["visual_svg"] = _build_slide_visual_svg(slide_obj, i, max(len(raw_slides), 1))
            slides.append(slide_obj)
    else:
        # Markdown 降级拆解
        chunks = re.split(r"(?=^#{1,3}\s+)", text, flags=re.MULTILINE)
        for i, ch in enumerate(c.strip() for c in chunks if c.strip()):
            lns = ch.splitlines()
            hd = re.sub(r"^#+\s*", "", lns[0]).strip()
            bs = [re.sub(r"^[-*]\s+", "", x.strip()) for x in lns[1:] if x.strip()][:5]
            layout = "cover" if i == 0 else ("flow" if i % 3 == 1 else ("metrics" if i % 3 == 2 else "columns"))
            slide_obj = {
                "title": hd or f"第{i+1}页：{topic}",
                "layout": layout,
                "subtitle": "",
                "bullets": bs or ["本页核心要点"],
                "diagram_nodes": [],
                "visual_prompt": "",
                "speaker_notes": "",
            }
            if with_visuals:
                slide_obj["visual_svg"] = _build_slide_visual_svg(slide_obj, i, slide_count)
            slides.append(slide_obj)

    if not slides:
        slides = [{
            "title": topic,
            "layout": "cover",
            "subtitle": "知析 ZhiXi 演示文稿",
            "bullets": ["核心内容整理完毕"],
            "diagram_nodes": [],
            "visual_prompt": "",
            "speaker_notes": "",
            "visual_svg": _build_slide_visual_svg({"layout": "cover"}, 0, 1) if with_visuals else "",
        }]

    return {
        "title": str(parsed.get("title") or topic).strip(),
        "subtitle": str(parsed.get("subtitle") or "知析 ZhiXi · 智创工坊").strip(),
        "slides": slides,
        "markdown": _slides_to_markdown(slides),
    }


@router.post("/ppt")
async def generate_studio_ppt(req: StudioPptRequest, db: AsyncSession = Depends(get_db)):
    """「智创工坊 · PPT 工坊」输出含版式结构（封面/流程图/双栏/指标/时间轴/总结）+ 逻辑配图的结构化演示稿。"""
    nodes, videos = await _fetch_knowledge_grounding(db, req.session_id, req.topic, use_kb=req.use_kb)
    kb_lines = [f"- {n['name']}" + (f"：{n['definition']}" if n["definition"] else "") for n in nodes]
    kb_block = "\n".join(kb_lines) if kb_lines else "（本次未注入无关知识库词条，请严格围绕主题本身构建专业结构）"
    video_block = "、".join(videos) if videos else "（仅围绕演示主题）"

    style_guidance = {
        "课程复盘": "适合课堂梳理与考前巩固：含概念界定、推导链路、典型例题与错题复盘。",
        "学术答辩": "适合课题/论文/竞赛汇报：含研究动机、核心框架、关键方法、实验指标与消融/展望。",
        "技术分享": "适合工程沙龙：含业务痛点、系统架构流程图、核心技术对比、压测指标与落地实践。",
    }[req.style]

    system_prompt = (
        "你是「知析 ZhiXi」首席演示架构师（由华为云 ModelArts MaaS 盘古大模型驱动）。\n"
        "严格输出一个 JSON 对象（禁止输出 Markdown 代码块外任何说明文字），结构如下：\n"
        '{\n'
        '  "title": "演示主标题",\n'
        '  "subtitle": "副标题/汇报场景",\n'
        '  "slides": [\n'
        '    {\n'
        '      "title": "本页标题",\n'
        '      "layout": "cover | flow | columns | metrics | timeline | summary",\n'
        '      "subtitle": "一句话本页导语",\n'
        '      "bullets": ["核心要点1（精炼<=32字）", "核心要点2", "核心要点3"],\n'
        '      "diagram_nodes": [{"label": "节点1", "desc": "短说明"}, {"label": "节点2", "desc": "短说明"}, {"label": "节点3", "desc": "短说明"}],\n'
        '      "visual_prompt": "本页配图或流程图建议",\n'
        '      "speaker_notes": "演讲者口播提示词"\n'
        '    }\n'
        '  ]\n'
        '}\n'
        f"要求：1) 严格生成 {req.slide_count} 页 slides；2) 第1页 layout 用 cover，末页用 summary，中间页丰富使用 flow / columns / metrics / timeline；3) 严禁编造或混入与演示主题无关的课程。"
    )
    user_prompt = (
        f"演示主题：{req.topic.strip()}\n"
        f"幻灯片页数：{req.slide_count} 页\n"
        f"讲演风格：{req.style}（{style_guidance}）\n"
        f"参考课程：{video_block}\n"
        f"匹配知识点：\n{kb_block}"
    )

    try:
        raw, provider, model = await _chat_complete(
            system_prompt, user_prompt, temperature=0.35, max_tokens=2800, timeout=55.0
        )
        structured = _parse_ppt_structured(raw, req.topic.strip(), req.slide_count, req.with_visuals)
        return {
            "ok": True,
            "title": structured["title"],
            "subtitle": structured["subtitle"],
            "slides": structured["slides"],
            "markdown": structured["markdown"],
            "slides_count": len(structured["slides"]),
            "matched_nodes": len(nodes),
            "provider": provider,
            "model": model,
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"[studio/ppt] PPT 大纲生成失败: {exc}")
        raise HTTPException(status_code=502, detail=f"PPT 生成失败: {exc}")


@router.post("/ppt/export-pptx")
async def export_studio_pptx(req: ExportPptxRequest):
    """使用 python-pptx 将结构化 PPT 导出为真正可编辑的 16:9 .pptx 文件。"""
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.util import Inches, Pt

    palette_map = {
        "forest": (RGBColor(13, 31, 23), RGBColor(16, 185, 129), RGBColor(236, 253, 245), RGBColor(167, 243, 208)),
        "cosmos": (RGBColor(11, 19, 36), RGBColor(56, 189, 248), RGBColor(248, 250, 252), RGBColor(186, 230, 253)),
        "amber": (RGBColor(35, 22, 12), RGBColor(245, 158, 11), RGBColor(255, 251, 235), RGBColor(253, 230, 138)),
    }
    bg_col, acc_col, fg_col, sub_col = palette_map.get(req.theme, palette_map["forest"])

    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank_layout = prs.slide_layouts[6]

    slides_data = req.slides or [ExportPptxSlide(title=req.title, layout="cover", subtitle=req.subtitle)]
    for idx, s in enumerate(slides_data):
        slide = prs.slides.add_slide(blank_layout)
        bg = slide.background.fill
        bg.solid()
        bg.fore_color.rgb = bg_col

        # Top accent stripe
        bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0), Inches(0), Inches(13.333), Inches(0.1))
        bar.fill.solid()
        bar.fill.fore_color.rgb = acc_col
        bar.line.fill.background()

        # Page header & badge
        badge = slide.shapes.add_textbox(Inches(0.7), Inches(0.35), Inches(4.5), Inches(0.4))
        btf = badge.text_frame
        btf.text = f"Slide {idx + 1} / {len(slides_data)} · {(s.layout or 'slide').upper()}"
        btf.paragraphs[0].font.size = Pt(12)
        btf.paragraphs[0].font.color.rgb = acc_col

        # Title
        title_box = slide.shapes.add_textbox(Inches(0.7), Inches(0.82), Inches(11.9), Inches(0.95))
        ttf = title_box.text_frame
        ttf.word_wrap = True
        ttf.text = s.title
        ttf.paragraphs[0].font.size = Pt(34 if idx == 0 else 28)
        ttf.paragraphs[0].font.bold = True
        ttf.paragraphs[0].font.color.rgb = fg_col

        if s.subtitle:
            sub_box = slide.shapes.add_textbox(Inches(0.7), Inches(1.68), Inches(11.9), Inches(0.5))
            stf = sub_box.text_frame
            stf.word_wrap = True
            stf.text = s.subtitle
            stf.paragraphs[0].font.size = Pt(15)
            stf.paragraphs[0].font.color.rgb = sub_col

        # Structured diagram nodes (if flow/columns/metrics/timeline)
        nodes = [n for n in (s.diagram_nodes or []) if isinstance(n, dict) and n.get("label")][:4]
        if nodes and idx > 0:
            card_w = (11.9 - 0.3 * (len(nodes) - 1)) / len(nodes)
            for ni, n in enumerate(nodes):
                cx = 0.7 + ni * (card_w + 0.3)
                rect = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(cx), Inches(2.28), Inches(card_w), Inches(1.45))
                rect.fill.solid()
                rect.fill.fore_color.rgb = RGBColor(26, 46, 40) if req.theme == "forest" else RGBColor(23, 37, 64)
                rect.line.color.rgb = acc_col
                rtf = rect.text_frame
                rtf.word_wrap = True
                rtf.text = str(n.get("label") or "")
                rtf.paragraphs[0].font.size = Pt(16)
                rtf.paragraphs[0].font.bold = True
                rtf.paragraphs[0].font.color.rgb = acc_col
                if n.get("desc"):
                    p2 = rtf.add_paragraph()
                    p2.text = str(n.get("desc"))
                    p2.font.size = Pt(12)
                    p2.font.color.rgb = fg_col

        # Bullets body
        body_top = Inches(3.98 if (nodes and idx > 0) else 2.45)
        body_box = slide.shapes.add_textbox(Inches(0.75), body_top, Inches(11.8), Inches(3.1))
        tf = body_box.text_frame
        tf.word_wrap = True
        for bi, b in enumerate(s.bullets or []):
            p = tf.paragraphs[0] if bi == 0 else tf.add_paragraph()
            p.text = f"• {re.sub(r'^[-*]\\s*', '', b)}"
            p.font.size = Pt(18)
            p.font.color.rgb = fg_col
            p.space_after = Pt(10)

        if s.speaker_notes:
            slide.notes_slide.notes_text_frame.text = s.speaker_notes

    buf = io.BytesIO()
    prs.save(buf)
    safe_base = re.sub(r'[\\/:*?"<>|]+', "_", (req.title or "zhixi-slides").strip())[:48] or "zhixi-slides"
    encoded_name = quote(f"{safe_base}.pptx")
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        headers={
            "Content-Disposition": f"attachment; filename=\"zhixi-slides.pptx\"; filename*=UTF-8''{encoded_name}"
        },
    )


def _extract_upload_text(filename: str, raw_bytes: bytes) -> tuple[str, str, int]:
    """解析上传的 PDF / Word (.docx) / TXT / MD 文件为纯文本与页数。"""
    ext = os.path.splitext(filename or "")[1].lower()
    if ext == ".pdf":
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(raw_bytes))
        pages_text: list[str] = []
        for idx, page in enumerate(reader.pages):
            txt = (page.extract_text() or "").strip()
            if txt:
                pages_text.append(f"--- 第 {idx + 1} 页 ---\n{txt}")
        merged = "\n\n".join(pages_text).strip()
        if not merged:
            raise HTTPException(status_code=400, detail="未能从 PDF 提取文字（可能是纯扫描图片型 PDF，请使用华为云 OCR 识别）")
        return merged[:MAX_LITERATURE_CHARS], "pdf", len(reader.pages)

    if ext == ".docx":
        from docx import Document

        doc = Document(io.BytesIO(raw_bytes))
        parts = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
        for table in doc.tables:
            for row in table.rows:
                cells = [c.text.strip() for c in row.cells if c.text.strip()]
                if cells:
                    parts.append(" | ".join(cells))
        merged = "\n".join(parts).strip()
        if not merged:
            raise HTTPException(status_code=400, detail="上传的 Word (.docx) 文档内容为空")
        return merged[:MAX_LITERATURE_CHARS], "docx", max(1, len(parts) // 25)

    if ext in (".txt", ".md", ".markdown", ".csv"):
        for enc in ("utf-8", "gb18030", "utf-16", "latin-1"):
            try:
                text = raw_bytes.decode(enc).strip()
                if text:
                    return text[:MAX_LITERATURE_CHARS], ext.lstrip("."), 1
            except UnicodeDecodeError:
                continue
        raise HTTPException(status_code=400, detail="文本文件编码无法识别，请转为 UTF-8 后重试")

    raise HTTPException(status_code=400, detail=f"暂不支持的文件格式：{ext or '未知'}（请上传 .pdf / .docx / .txt / .md）")


async def _get_owned_doc(
    db: AsyncSession, doc_id: int, session_id: Optional[str], owner_mid: Optional[int]
) -> LiteratureDocument:
    res = await db.execute(select(LiteratureDocument).where(LiteratureDocument.id == doc_id))
    doc = res.scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="文献记录不存在")
    if owner_mid is not None:
        if doc.owner_mid != owner_mid and doc.session_id != session_id:
            raise HTTPException(status_code=403, detail="无权访问其他账号的文献记录")
    elif session_id:
        if doc.session_id != session_id:
            raise HTTPException(status_code=403, detail="无权访问其他会话的文献记录")
    else:
        raise HTTPException(status_code=401, detail="缺少会话标识，请先登录")
    return doc


@router.post("/literature/upload")
async def upload_studio_literature(
    file: UploadFile = File(...),
    session_id: Optional[str] = Form(default=None),
    db: AsyncSession = Depends(get_db),
):
    """「智创工坊 · 文献精读」支持上传 PDF / Word(.docx) / TXT / MD 并持久化入库。"""
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="上传文件为空")
    if len(raw_bytes) > MAX_LITERATURE_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="文件大小超过 15MB 上限")

    filename = (file.filename or "未命名文献.txt").strip()
    try:
        extracted, file_type, page_count = await asyncio.to_thread(_extract_upload_text, filename, raw_bytes)
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning(f"[studio/literature/upload] 文献解析失败 ({filename}): {exc}")
        raise HTTPException(status_code=400, detail=f"文献解析失败，请确认文件未损坏或加密：{exc}") from exc
    owner_mid = await resolve_owner_mid(db, session_id) if session_id else None
    title = os.path.splitext(filename)[0][:200] or "上传文献"

    doc = LiteratureDocument(
        session_id=session_id,
        owner_mid=owner_mid,
        title=title,
        filename=filename[:240],
        file_type=file_type,
        content=extracted,
    )
    db.add(doc)
    await db.commit()
    await db.refresh(doc)

    return {
        "ok": True,
        "doc_id": doc.id,
        "title": doc.title,
        "filename": doc.filename,
        "file_type": doc.file_type,
        "char_count": len(extracted),
        "page_count": page_count,
        "text": extracted,
    }


@router.get("/literature/docs")
async def list_literature_docs(
    session_id: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
):
    """列出当前用户已保存的精读文献与对话数统计。"""
    owner_mid = await resolve_owner_mid(db, session_id) if session_id else None
    q = select(LiteratureDocument).order_by(desc(LiteratureDocument.updated_at), desc(LiteratureDocument.id))
    if owner_mid is not None:
        q = q.where((LiteratureDocument.owner_mid == owner_mid) | (LiteratureDocument.session_id == session_id))
    elif session_id:
        q = q.where(LiteratureDocument.session_id == session_id)
    else:
        return {"ok": True, "docs": []}

    docs = (await db.execute(q.limit(40))).scalars().all()
    deduped_docs: list[LiteratureDocument] = []
    seen_keys: set[tuple[str, int]] = set()
    for d in docs:
        key = ((d.title or "").strip(), len((d.content or "").strip()))
        if key in seen_keys:
            continue
        seen_keys.add(key)
        deduped_docs.append(d)
        if len(deduped_docs) >= 20:
            break
    docs = deduped_docs
    doc_ids = [d.id for d in docs]
    msg_counts: dict[int, int] = {}
    if doc_ids:
        cnt_rows = (
            await db.execute(
                select(LiteratureChatMessage.doc_id, func.count(LiteratureChatMessage.id))
                .where(LiteratureChatMessage.doc_id.in_(doc_ids))
                .group_by(LiteratureChatMessage.doc_id)
            )
        ).all()
        msg_counts = {int(did): int(cnt) for did, cnt in cnt_rows}

    return {
        "ok": True,
        "docs": [
            {
                "id": d.id,
                "title": d.title,
                "filename": d.filename,
                "file_type": d.file_type,
                "char_count": len(d.content or ""),
                "has_summary": bool((d.summary or "").strip()),
                "message_count": msg_counts.get(d.id, 0),
                "updated_at": d.updated_at.isoformat() if d.updated_at else "",
            }
            for d in docs
        ],
    }


@router.get("/literature/docs/{doc_id}/messages")
async def get_literature_doc_messages(
    doc_id: int,
    session_id: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
):
    """读取单篇文献的正文、摘要与历史 AI 引导答疑对话记录。"""
    owner_mid = await resolve_owner_mid(db, session_id) if session_id else None
    doc = await _get_owned_doc(db, doc_id, session_id, owner_mid)

    msgs = (
        await db.execute(
            select(LiteratureChatMessage)
            .where(LiteratureChatMessage.doc_id == doc.id)
            .order_by(LiteratureChatMessage.id.asc())
        )
    ).scalars().all()

    return {
        "ok": True,
        "doc": {
            "id": doc.id,
            "title": doc.title,
            "filename": doc.filename,
            "file_type": doc.file_type,
            "content": doc.content,
            "summary": doc.summary or "",
        },
        "messages": [
            {
                "id": m.id,
                "role": m.role,
                "content": m.content,
                "mode": m.mode,
                "created_at": m.created_at.isoformat() if m.created_at else "",
            }
            for m in msgs
        ],
    }


@router.delete("/literature/docs/{doc_id}")
async def delete_literature_doc(
    doc_id: int,
    session_id: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
):
    """删除文献记录及对应 AI 对话历史。"""
    owner_mid = await resolve_owner_mid(db, session_id) if session_id else None
    doc = await _get_owned_doc(db, doc_id, session_id, owner_mid)
    await db.execute(delete(LiteratureChatMessage).where(LiteratureChatMessage.doc_id == doc.id))
    await db.delete(doc)
    await db.commit()
    return {"ok": True}


@router.post("/literature")
async def analyze_studio_literature(req: StudioLiteratureRequest, db: AsyncSession = Depends(get_db)):
    """「智创工坊 · 文献精读」支持长文本分段窗口精读并保存至文献记录。"""
    owner_mid = await resolve_owner_mid(db, req.session_id) if req.session_id else None
    nodes, _videos = await _fetch_knowledge_grounding(
        db, req.session_id, req.text[:100], use_kb=req.use_kb or ("知识库" in req.mode)
    )
    concept_hint = "、".join(n["name"] for n in nodes[:8]) or "（独立精读模式）"

    system_prompt = (
        "你是「知析 ZhiXi」学术精读与课程辅导专家（由华为云 ModelArts MaaS 盘古大模型驱动）。"
        "请用清晰的 Markdown 小标题与要点列表，紧扣用户给定文献输出客观、准确、结构化的精读报告。"
    )
    excerpt = _compact_excerpt(req.text, 14000)
    user_prompt = (
        f"精读模式：{req.mode}\n"
        f"关联知识库核心概念：{concept_hint}\n\n"
        f"待精读文本：\n{excerpt}"
    )

    try:
        analysis, provider, model = await _chat_complete(
            system_prompt, user_prompt, temperature=0.35, max_tokens=2000, timeout=55.0
        )

        doc: Optional[LiteratureDocument] = None
        if req.doc_id:
            try:
                doc = await _get_owned_doc(db, req.doc_id, req.session_id, owner_mid)
                doc.content = req.text.strip()[:MAX_LITERATURE_CHARS]
                if req.title:
                    doc.title = req.title.strip()[:240]
                doc.summary = analysis
                doc.updated_at = datetime.now(timezone.utc).replace(tzinfo=None)
            except HTTPException:
                doc = None

        if doc is None:
            first_line = next((ln.strip() for ln in req.text.splitlines() if ln.strip()), "未命名文献")
            auto_title = (req.title or re.sub(r"^(?:标题[:：]?\s*|#+\s*)", "", first_line))[:120] or "精读文献"
            norm_content = req.text.strip()[:MAX_LITERATURE_CHARS]
            existing_q = select(LiteratureDocument).where(
                LiteratureDocument.title == auto_title,
                LiteratureDocument.content == norm_content,
            ).order_by(desc(LiteratureDocument.updated_at), desc(LiteratureDocument.id))
            if owner_mid is not None:
                existing_q = existing_q.where((LiteratureDocument.owner_mid == owner_mid) | (LiteratureDocument.session_id == req.session_id))
            else:
                existing_q = existing_q.where(LiteratureDocument.session_id == req.session_id)
            doc = (await db.execute(existing_q)).scalars().first()
            if doc is not None:
                doc.summary = analysis
                doc.updated_at = datetime.now(timezone.utc).replace(tzinfo=None)
            else:
                doc = LiteratureDocument(
                    session_id=req.session_id,
                    owner_mid=owner_mid,
                    title=auto_title,
                    file_type="text",
                    content=norm_content,
                    summary=analysis,
                )
                db.add(doc)

        await db.commit()
        await db.refresh(doc)
        return {
            "ok": True,
            "doc_id": doc.id,
            "title": doc.title,
            "analysis": analysis,
            "provider": provider,
            "model": model,
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"[studio/literature] 文献精读失败: {exc}")
        raise HTTPException(status_code=502, detail=f"文献精读失败: {exc}")


@router.post("/literature/chat")
async def chat_studio_literature(req: StudioLiteratureChatRequest, db: AsyncSession = Depends(get_db)):
    """「智创工坊 · 文献精读」专属 AI 引导学习与多轮答疑对话接口（全量持久化）。"""
    owner_mid = await resolve_owner_mid(db, req.session_id) if req.session_id else None
    doc: Optional[LiteratureDocument] = None

    if req.doc_id:
        doc = await _get_owned_doc(db, req.doc_id, req.session_id, owner_mid)
        if req.text and req.text.strip() and len(req.text.strip()) > len(doc.content or ""):
            doc.content = req.text.strip()[:MAX_LITERATURE_CHARS]
    else:
        raw_text = (req.text or "").strip()
        if not raw_text:
            raise HTTPException(status_code=400, detail="请先上传或贴入文献内容再发起对话")
        first_line = next((ln.strip() for ln in raw_text.splitlines() if ln.strip()), "未命名文献")
        auto_title = (req.title or re.sub(r"^(?:标题[:：]?\s*|#+\s*)", "", first_line))[:120] or "精读文献"
        norm_content = raw_text[:MAX_LITERATURE_CHARS]
        existing_q = select(LiteratureDocument).where(
            LiteratureDocument.title == auto_title,
            LiteratureDocument.content == norm_content,
        ).order_by(desc(LiteratureDocument.updated_at), desc(LiteratureDocument.id))
        if owner_mid is not None:
            existing_q = existing_q.where((LiteratureDocument.owner_mid == owner_mid) | (LiteratureDocument.session_id == req.session_id))
        else:
            existing_q = existing_q.where(LiteratureDocument.session_id == req.session_id)
        doc = (await db.execute(existing_q)).scalars().first()
        if doc is None:
            doc = LiteratureDocument(
                session_id=req.session_id,
                owner_mid=owner_mid,
                title=auto_title,
                file_type="text",
                content=norm_content,
            )
            db.add(doc)
            await db.flush()

    prev_rows = (
        await db.execute(
            select(LiteratureChatMessage)
            .where(LiteratureChatMessage.doc_id == doc.id)
            .order_by(desc(LiteratureChatMessage.id))
            .limit(12)
        )
    ).scalars().all()
    history_msgs = [
        {"role": m.role, "content": m.content}
        for m in reversed(prev_rows)
        if m.role in ("user", "assistant")
    ]

    mode_directives = {
        "qa": "请直接结合当前文献原句、定义或实验结论给出清晰准确的回答，并标明依据出自文献哪个部分。",
        "socratic": "请采用苏格拉底引导式教学：先用 2~3 句话点破关键思路或前提，再给出 1~2 个启发性追问引导学习者自己推导出答案。",
        "simplify": "请把这段学术/专业表述用生活化类比、清晰步骤拆解讲透，零门槛看懂核心直觉，再对应回原文术语。",
        "quiz": "请根据当前文献与对话上下文出 2 道紧扣核心难点的理解自测题（含简明思路提示），帮助巩固掌握。",
    }

    system_prompt = (
        "你是「知析 ZhiXi」文献专属 AI 导师（由华为云 ModelArts MaaS 盘古大模型驱动）。\n"
        f"当前教学模式：{req.tutor_mode} — {mode_directives.get(req.tutor_mode, mode_directives['qa'])}\n"
        f"当前文献标题：《{doc.title}》\n"
        f"文献正文摘录：\n{_compact_excerpt(doc.content, 10500)}"
    )

    try:
        reply, provider, model = await _chat_complete(
            system_prompt,
            req.message.strip(),
            temperature=0.45,
            max_tokens=1500,
            timeout=50.0,
            history_messages=history_msgs,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"[studio/literature/chat] 文献对话失败: {exc}")
        raise HTTPException(status_code=502, detail=f"文献 AI 答疑失败: {exc}")

    user_msg = LiteratureChatMessage(
        doc_id=doc.id,
        session_id=req.session_id,
        owner_mid=owner_mid,
        role="user",
        content=req.message.strip(),
        mode=req.tutor_mode,
    )
    ai_msg = LiteratureChatMessage(
        doc_id=doc.id,
        session_id=req.session_id,
        owner_mid=owner_mid,
        role="assistant",
        content=reply,
        mode=req.tutor_mode,
    )
    doc.updated_at = datetime.now(timezone.utc).replace(tzinfo=None)
    db.add(user_msg)
    db.add(ai_msg)
    await db.commit()

    all_msgs = (
        await db.execute(
            select(LiteratureChatMessage)
            .where(LiteratureChatMessage.doc_id == doc.id)
            .order_by(LiteratureChatMessage.id.asc())
        )
    ).scalars().all()

    return {
        "ok": True,
        "doc_id": doc.id,
        "title": doc.title,
        "reply": reply,
        "mode": req.tutor_mode,
        "provider": provider,
        "model": model,
        "messages": [
            {
                "id": m.id,
                "role": m.role,
                "content": m.content,
                "mode": m.mode,
                "created_at": m.created_at.isoformat() if m.created_at else "",
            }
            for m in all_msgs
        ],
    }


@router.post("/polish-prompt")
async def polish_studio_prompt(req: StudioPolishPromptRequest):
    """「智创工坊 · 配图工坊」视觉创意描述润色。"""
    try:
        text, provider, model = await _chat_complete(
            "你是资深视觉导演与海报策划。把用户描述润色成一句更有画面感、光线感与主体层次的中文描述（不超过55字，只输出润色后的描述本身）。",
            f"艺术风格：{req.style}\n原描述：{req.prompt.strip()}",
            temperature=0.55,
            max_tokens=160,
            timeout=25.0,
        )
        cleaned = re.sub(r"[\r\n#*`\"]+", "", text).strip()[:90] or req.prompt.strip()
        return {"ok": True, "polished": cleaned, "provider": provider, "model": model}
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning(f"[studio/polish-prompt] 润色失败: {exc}")
        raise HTTPException(status_code=502, detail=f"描述润色失败: {exc}")


def _infer_scene_type(title: str, prompt: str, style: str) -> str:
    combined = f"{title} {prompt}".lower()
    if any(k in combined for k in ("攻防", "信息安全", "网络安全", "ctf", "密码", "黑客", "安全实验室", "防御", "屏幕", "键盘")):
        return "cyber_arena"
    if any(k in combined for k in ("鸿蒙", "harmony", "手表", "耳机", "多端", "平板", "智慧屏", "华为", "小艺")):
        return "harmony_devices"
    if any(k in combined for k in ("神经网络", "深度学习", "大模型", "ai", "机器学习", "算法", "图谱", "离散数学", "数据", "星海")):
        return "ai_neural"
    if any(k in combined for k in ("实验", "物理", "化学", "生物", "电路", "医学", "量子", "芯片")):
        return "science_lab"
    if style == "水墨画" or any(k in combined for k in ("山水", "水墨", "樱花", "月亮", "山川", "自然", "海", "林")):
        return "nature_ink"
    if any(k in combined for k in ("学习", "笔记", "阅读", "复习", "教室", "图书馆", "橘猫", "咖啡")):
        return "campus_study"
    return "editorial"


def _parse_json_blueprint(raw: str, title: str, prompt: str, style: str) -> dict[str, Any]:
    text = (raw or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()
    m = re.search(r"\{[\s\S]*\}", text)
    parsed: dict[str, Any] = {}
    if m:
        try:
            obj = json.loads(m.group(0))
            if isinstance(obj, dict):
                parsed = obj
        except json.JSONDecodeError:
            parsed = {}

    inferred = _infer_scene_type(title, prompt, style)
    scene_type = str(parsed.get("scene_type") or "").strip()
    if inferred in ("cyber_arena", "harmony_devices") or style == "水墨画" or scene_type not in SCENE_TYPES:
        scene_type = inferred

    default_pal = STYLE_DEFAULT_PALETTES.get(style, STYLE_DEFAULT_PALETTES["插画风格"])
    raw_pal = parsed.get("palette")
    hex_re = re.compile(r"^#[0-9a-fA-F]{6}$")
    if style == "水墨画":
        palette = default_pal
    elif isinstance(raw_pal, list) and len(raw_pal) >= 4 and all(isinstance(c, str) and hex_re.match(c.strip()) for c in raw_pal[:4]):
        palette = [c.strip() for c in raw_pal[:4]]
    else:
        palette = default_pal

    raw_labels = parsed.get("screen_labels")
    labels = [str(x).strip()[:14] for x in (raw_labels if isinstance(raw_labels, list) else []) if str(x).strip()][:4]
    if not labels:
        labels = ["TRACE-01", "NET-DEF", "KEY-SYNC", "LIVE-OPS"]

    subtitle = str(parsed.get("subtitle") or "").strip()[:48]
    if not subtitle:
        subtitle = re.sub(r"\s+", " ", prompt.strip())[:44] + ("…" if len(prompt.strip()) > 44 else "")

    tagline = str(parsed.get("tagline") or "").strip()[:24] or f"{style} · 知析盘古"

    raw_custom = parsed.get("custom_elements")
    custom_elements = []
    if isinstance(raw_custom, list):
        for elem in raw_custom[:12]:
            s = str(elem or "").strip()
            if (
                s.startswith("<")
                and "<script" not in s.lower()
                and "foreignobject" not in s.lower()
                and not re.search(r"\bon[a-z]+\s*=", s, re.IGNORECASE)
            ):
                custom_elements.append(s)

    return {
        "scene_type": scene_type,
        "palette": palette,
        "subtitle": subtitle,
        "tagline": tagline,
        "screen_labels": labels,
        "custom_elements": custom_elements,
    }


def compose_pangu_scene_svg(
    title: str,
    prompt: str,
    style: str,
    width: int,
    height: int,
    blueprint: Optional[dict[str, Any]] = None,
    show_text_overlay: bool = True,
) -> str:
    """根据盘古大模型规划的场景蓝图，合成四层高精具象 SVG 场景海报。"""
    bp = blueprint or _parse_json_blueprint("{}", title, prompt, style)
    scene_type = bp.get("scene_type", "editorial")
    pal = bp.get("palette") or STYLE_DEFAULT_PALETTES.get(style, STYLE_DEFAULT_PALETTES["插画风格"])
    bg1, bg2, pri, acc = pal[0], pal[1], pal[2], pal[3]
    labels: list[str] = bp.get("screen_labels") or ["CORE-01", "GRAPH", "SYNC"]
    esc = html.escape
    safe_title = esc(title.strip()[:34])
    safe_sub = esc(str(bp.get("subtitle") or prompt.strip()[:44]))
    safe_tag = esc(str(bp.get("tagline") or f"{style} · 华为云盘古"))

    sx = width / 960.0
    footer_y = height - 124
    scene_sx = sx
    scene_sy = max(0.65, (footer_y - 14) / 416.0) if show_text_overlay else max(0.75, (height - 16) / 416.0)
    lbl0 = esc(labels[0] if len(labels) > 0 else "NODE-A")
    lbl1 = esc(labels[1] if len(labels) > 1 else "ATTACK/DEFENSE")
    lbl2 = esc(labels[2] if len(labels) > 2 else "TELEMETRY")

    if scene_type == "cyber_arena":
        midground = f"""
        <g transform="scale({scene_sx:.3f} {scene_sy:.3f})">
          <polygon points="180,0 380,410 80,410" fill="{pri}" opacity="0.09"/>
          <polygon points="480,0 640,410 320,410" fill="{acc}" opacity="0.10"/>
          <polygon points="780,0 880,410 580,410" fill="{pri}" opacity="0.08"/>
          <g transform="translate(480,68)">
            <polygon points="0,-32 28,-16 28,14 0,34 -28,14 -28,-16" fill="{bg2}" stroke="{pri}" stroke-width="2.2" opacity="0.95"/>
            <path d="M-9 2 L-2 9 L11 -6" fill="none" stroke="{acc}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
          </g>
          <rect x="88" y="138" width="218" height="142" rx="10" fill="#07101f" stroke="{pri}" stroke-width="2" filter="url(#glow)"/>
          <text x="108" y="163" font-size="11" font-family="monospace" fill="{acc}">{lbl0}</text>
          <polyline points="106,245 138,208 168,232 204,186 242,224 282,192" fill="none" stroke="{pri}" stroke-width="2.5"/>
          <rect x="342" y="114" width="276" height="172" rx="12" fill="#07101f" stroke="{acc}" stroke-width="2.5" filter="url(#glow)"/>
          <text x="366" y="143" font-size="12" font-family="monospace" fill="{acc}">{lbl1}</text>
          <rect x="654" y="138" width="218" height="142" rx="10" fill="#07101f" stroke="{pri}" stroke-width="2" filter="url(#glow)"/>
          <text x="674" y="163" font-size="11" font-family="monospace" fill="{acc}">{lbl2}</text>
          <polyline points="674,242 710,218 742,246 778,194 812,226 850,188" fill="none" stroke="{acc}" stroke-width="2.5"/>
        </g>"""
    elif scene_type == "harmony_devices":
        midground = f"""
        <g transform="scale({scene_sx:.3f} {scene_sy:.3f})">
          <ellipse cx="480" cy="215" rx="340" ry="125" fill="none" stroke="{pri}" stroke-width="1.6" stroke-dasharray="8 6" opacity="0.48"/>
          <rect x="330" y="96" width="300" height="196" rx="16" fill="#0a1628" stroke="{pri}" stroke-width="2.6" filter="url(#glow)"/>
          <text x="480" y="182" text-anchor="middle" font-size="14" font-weight="700" fill="{acc}">{lbl1}</text>
          <rect x="130" y="146" width="112" height="188" rx="18" fill="#091322" stroke="{acc}" stroke-width="2"/>
          <text x="186" y="206" text-anchor="middle" font-size="12" fill="{acc}">{lbl0}</text>
          <circle cx="764" cy="212" r="56" fill="#091322" stroke="{acc}" stroke-width="2.4" filter="url(#glow)"/>
          <text x="764" y="216" text-anchor="middle" font-size="11" font-weight="700" fill="{acc}">{lbl2}</text>
        </g>"""
    elif scene_type == "nature_ink":
        ink_peak1 = "#94a39e" if style == "水墨画" else bg2
        ink_peak2 = "#475569" if style == "水墨画" else "#0b1518"
        ink_title = "#1f2937" if style == "水墨画" else acc
        ink_sub = "#475569" if style == "水墨画" else pri
        stamp_layer = (
            '<g transform="translate(828,88)">'
            '<rect x="0" y="0" width="38" height="38" rx="4" fill="#b91c1c" opacity="0.88"/>'
            '<text x="19" y="25" text-anchor="middle" font-size="14" font-weight="800" fill="#fff7ed">知析</text></g>'
            if style == "水墨画"
            else ""
        )
        midground = f"""
        <g transform="scale({scene_sx:.3f} {scene_sy:.3f})">
          <circle cx="670" cy="126" r="56" fill="{acc}" opacity="{0.22 if style == '水墨画' else 0.72}" filter="url(#glow)"/>
          <path d="M0 325 Q 160 190 340 280 T 680 235 T 960 295 L 960 416 L 0 416 Z" fill="{ink_peak1}" opacity="0.58"/>
          <path d="M0 360 Q 220 245 450 320 T 960 285 L 960 416 L 0 416 Z" fill="{ink_peak2}" opacity="0.72"/>
          {stamp_layer}
          <text x="110" y="138" font-size="15" font-weight="700" fill="{ink_title}" opacity="0.9">{lbl0}</text>
          <text x="110" y="166" font-size="13" fill="{ink_sub}" opacity="0.8">{lbl1}</text>
        </g>"""
    else:
        midground = f"""
        <g transform="scale({scene_sx:.3f} {scene_sy:.3f})">
          <path d="M120 290 C280 120, 480 340, 840 130" fill="none" stroke="{pri}" stroke-width="3" opacity="0.68" filter="url(#glow)"/>
          <rect x="172" y="176" width="156" height="68" rx="12" fill="#091527" stroke="{pri}" stroke-width="2"/>
          <text x="250" y="215" text-anchor="middle" font-size="13" font-weight="700" fill="{acc}">{lbl0}</text>
          <rect x="394" y="114" width="172" height="78" rx="14" fill="#0b1a30" stroke="{acc}" stroke-width="2.4" filter="url(#glow)"/>
          <text x="480" y="158" text-anchor="middle" font-size="14" font-weight="700" fill="{acc}">{lbl1}</text>
          <rect x="632" y="170" width="156" height="68" rx="12" fill="#091527" stroke="{pri}" stroke-width="2"/>
          <text x="710" y="209" text-anchor="middle" font-size="13" font-weight="700" fill="{acc}">{lbl2}</text>
        </g>"""

    custom_layer = "\n".join(bp.get("custom_elements") or [])
    if style == "水墨画":
        foot_bg, foot_title, foot_sub, foot_tag_bg, foot_tag_fg = (
            "#f8f5ee", "#1f2937", "#475569", "rgba(185,28,28,0.1)", "#991b1b"
        )
        grid_rect = ""
    else:
        foot_bg, foot_title, foot_sub, foot_tag_bg, foot_tag_fg = (
            "#050a14", "#f8fafc", "#cbd5e1", pri, acc
        )
        grid_rect = f'<rect width="{width}" height="{height}" fill="url(#gridPat)"/>'

    svg_doc = f"""<svg viewBox="0 0 {width} {height}" width="{width}" height="{height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="{bg1}"/><stop offset="58%" stop-color="{bg2}"/><stop offset="100%" stop-color="{bg1}"/>
    </linearGradient>
    <pattern id="gridPat" width="32" height="32" patternUnits="userSpaceOnUse">
      <path d="M 32 0 L 0 0 0 32" fill="none" stroke="{pri}" stroke-opacity="0.09" stroke-width="1"/>
    </pattern>
    <filter id="glow" x="-15%" y="-15%" width="130%" height="130%">
      <feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <rect width="{width}" height="{height}" fill="url(#bgGrad)"/>
  {grid_rect}
  {midground}
  {custom_layer}
  {"" if not show_text_overlay else f'''<rect x="0" y="{footer_y}" width="{width}" height="124" fill="{foot_bg}" fill-opacity="0.88"/>
  <rect x="34" y="{footer_y + 18}" width="170" height="22" rx="11" fill="{foot_tag_bg}" fill-opacity="{"1" if style == "水墨画" else "0.2"}" stroke="{pri}" stroke-opacity="0.5"/>
  <text x="119" y="{footer_y + 33}" text-anchor="middle" font-size="11" font-weight="600" font-family="'PingFang SC','Microsoft YaHei',sans-serif" fill="{foot_tag_fg}">{safe_tag}</text>
  <text x="34" y="{footer_y + 72}" font-size="25" font-weight="800" font-family="'PingFang SC','Microsoft YaHei',sans-serif" fill="{foot_title}">{safe_title}</text>
  <text x="34" y="{footer_y + 100}" font-size="13" font-family="'PingFang SC','Microsoft YaHei',sans-serif" fill="{foot_sub}">{safe_sub}</text>'''}
</svg>"""
    return sanitize_svg(svg_doc)


async def _expand_image_prompt(title: str, prompt: str, style: str) -> str:
    style_hint = STYLE_DIRECTIVES.get(style, "warm digital illustration, detailed lighting")
    try:
        expanded, _p, _m = await _chat_complete(
            (
                "You translate Chinese scene descriptions into a crisp, faithful English prompt for SDXL text-to-image generation.\n"
                "Rules:\n"
                "1. Preserve the EXACT subject, species, pose, props, setting, lighting and mood.\n"
                "2. If an animal (e.g. cat, dog, dragon, rabbit) is requested, explicitly write 'a real cute fluffy animal' "
                "(e.g. 'a cute chubby orange tabby cat kitten, non-anthropomorphic animal') so it NEVER becomes a human.\n"
                "3. Integrate the requested art style naturally.\n"
                "4. Output ONLY the single-line English prompt under 85 words, ending with ', high detail, no text, no watermark'."
            ),
            f"Theme: {title}\nScene: {prompt}\nArt Style: {style} ({style_hint})",
            temperature=0.45,
            max_tokens=180,
            timeout=20.0,
        )
        clean = (expanded or "").strip().strip('"').strip("'")
        if clean:
            return clean if "no text" in clean.lower() else f"{clean}, no text, no watermark"
    except Exception:
        pass
    return f"{prompt}, {style_hint}, cozy detailed composition, no text, no watermark"


def _validate_safe_external_url(raw_url: str) -> str:
    """校验外部文生图 API URL，阻止内网/环回/元数据地址（SSRF 防护）。"""
    clean = (raw_url or "").strip().rstrip("/")
    parsed = urlparse(clean)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="自定义绘图 API 地址仅支持 http/https 且需包含有效主机名")
    host = parsed.hostname.lower().strip("[]")
    if host in ("localhost", "localhost.localdomain") or host.endswith((".local", ".internal", ".localhost")):
        raise HTTPException(status_code=400, detail="自定义绘图 API 地址不安全，禁止访问本地或内网地址")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise HTTPException(status_code=400, detail="自定义绘图 API 地址不安全，禁止访问本地或内网 IP")
    except ValueError:
        pass
    return clean


async def _generate_diffusion_poster(
    req: StudioPosterRequest,
    width: int,
    height: int,
    *,
    api_key: str,
    base_url: str,
    model: str,
) -> dict[str, Any]:
    base_clean = _validate_safe_external_url(base_url)
    expanded = await _expand_image_prompt(req.title, req.prompt, req.style)
    size_star = "1280*720" if req.ratio == "16:9" else ("1024*1024" if req.ratio == "1:1" else "768*1024")
    size_x = "1344x768" if req.ratio == "16:9" else ("1024x1024" if req.ratio == "1:1" else "768x1024")

    data_url = ""
    resolved_model = ""
    if "dashscope.aliyuncs.com" in base_clean and "/compatible-mode" not in base_clean:
        # 阿里云百炼 DashScope 原生 Wanx 异步文生图接口
        wanx_model = model or "wanx2.1-t2i-turbo"
        resolved_model = wanx_model
        async with httpx.AsyncClient(timeout=45.0) as client:
            submit = await client.post(
                f"{base_clean}/services/aigc/text2image/image-synthesis",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "X-DashScope-Async": "enable",
                    "Content-Type": "application/json",
                },
                json={
                    "model": wanx_model,
                    "input": {"prompt": expanded},
                    "parameters": {"size": size_star, "n": 1},
                },
            )
            submit.raise_for_status()
            task_id = submit.json().get("output", {}).get("task_id")
            if not task_id:
                raise RuntimeError("DashScope Wanx 未返回 task_id")
            for _ in range(25):
                await asyncio.sleep(1.5)
                poll = await client.get(
                    f"{base_clean}/tasks/{task_id}",
                    headers={"Authorization": f"Bearer {api_key}"},
                )
                poll.raise_for_status()
                out = poll.json().get("output", {})
                status = out.get("task_status")
                if status == "SUCCEEDED":
                    img_url = ((out.get("results") or [{}])[0]).get("url")
                    if img_url:
                        dl = await client.get(img_url)
                        dl.raise_for_status()
                        mime = dl.headers.get("content-type", "image/png").split(";")[0]
                        data_url = f"data:{mime};base64,{base64.b64encode(dl.content).decode('ascii')}"
                    break
                if status in ("FAILED", "CANCELED"):
                    raise RuntimeError(out.get("message") or "Wanx 生图任务失败")
    else:
        use_model = model or "Kwai-Kolors/Kolors"
        resolved_model = use_model
        async with httpx.AsyncClient(timeout=50.0) as client:
            resp = await client.post(
                f"{base_clean}/images/generations",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": use_model,
                    "prompt": expanded,
                    "image_size": size_x,
                    "size": size_x,
                    "n": 1,
                    "response_format": "b64_json",
                },
            )
            resp.raise_for_status()
            payload = resp.json()
            item = (payload.get("data") or [{}])[0]
            b64 = item.get("b64_json")
            img_url = item.get("url")
            if b64:
                data_url = b64 if str(b64).startswith("data:") else f"data:image/png;base64,{b64}"
            elif img_url:
                dl = await client.get(img_url)
                dl.raise_for_status()
                mime = dl.headers.get("content-type", "image/png").split(";")[0]
                data_url = f"data:{mime};base64,{base64.b64encode(dl.content).decode('ascii')}"

    if not data_url:
        raise RuntimeError("文生图接口未返回有效图片数据")

    return {
        "ok": True,
        "engine": "diffusion",
        "model": resolved_model or model or "wanx2.1-t2i-turbo",
        "provider": "image-api",
        "svg": None,
        "data_url": data_url,
        "enhanced_prompt": expanded,
        "width": width,
        "height": height,
    }


def _append_poster_caption(svg_doc: str, width: int, height: int, title: str, style: str) -> str:
    esc = html.escape
    fy = height - 86
    overlay = (
        f'<g opacity="0.92">'
        f'<rect x="18" y="{fy}" width="{width - 36}" height="68" rx="14" fill="#050a14" fill-opacity="0.72" stroke="rgba(255,255,255,0.22)"/>'
        f'<text x="36" y="{fy + 28}" font-size="20" font-weight="800" font-family="\'PingFang SC\',\'Microsoft YaHei\',sans-serif" fill="#f8fafc">{esc(title.strip()[:30])}</text>'
        f'<text x="36" y="{fy + 52}" font-size="11.5" font-family="\'PingFang SC\',\'Microsoft YaHei\',sans-serif" fill="#a7f3d0">{esc(style)} · 知析 AI 创作</text>'
        f'</g></svg>'
    )
    return re.sub(r"</svg>\s*$", overlay, svg_doc, count=1, flags=re.IGNORECASE)


async def _generate_freeform_ai_svg_poster(req: StudioPosterRequest, width: int, height: int) -> dict[str, Any]:
    """当未配置栅格扩散模型时，由大模型直接按提示词与画风自由创作高表现力矢量插画 SVG（不套用无关死板模板）。"""
    system_prompt = (
        "你是顶尖矢量插画师与角色美术总监。请严格依据用户的「画面创意描述」与「艺术风格」，"
        f"直接绘制一幅完整、生动的 <svg viewBox=\"0 0 {width} {height}\" width=\"{width}\" height=\"{height}\" xmlns=\"http://www.w3.org/2000/svg\"> 艺术作品。\n"
        "严格要求：\n"
        "1. 100% 忠于用户描述的主体与情节（例如要求画可爱奶龙/橘猫/山水/人物/建筑，就必须在画面正中用丰富的圆角路径 path、贝塞尔曲线、五官表情、高光渐变、背景氛围元素细腻画出该主体，严禁偷懒画成 3 个矩形方框流程图、方块连线图或折线柱状图表充数！）。\n"
        "2. 必须包含 `<defs>` 渐变与至少 14 个有机曲线/造型元素（背景天空/光晕、地面/环境道具、主体轮廓+局部阴影+五官/纹理高光、漂浮粒子/光斑等）。\n"
        "3. 只输出纯 SVG 代码，禁止输出任何解释、脚本 `<script>` 或外链图片；不要把长段描述文字堆进画里。"
    )
    user_prompt = (
        f"作品标题：{req.title.strip()}\n"
        f"画面创意描述（必须精确画出该主体与场景）：{req.prompt.strip()}\n"
        f"指定艺术风格：{req.style}（{STYLE_DIRECTIVES.get(req.style, '')}）\n"
        f"画布尺寸：{width}x{height}"
    )

    raw_svg, provider, model = await _chat_complete(
        system_prompt, user_prompt, temperature=0.55, max_tokens=3200, timeout=50.0
    )
    clean_svg = sanitize_svg(raw_svg)
    if len(clean_svg) < 220:
        raise ValueError("生成 SVG 细节过少")
    if req.show_text_overlay and req.title.strip():
        clean_svg = _append_poster_caption(clean_svg, width, height, req.title, req.style)
        clean_svg = sanitize_svg(clean_svg)

    encoded = base64.b64encode(clean_svg.encode("utf-8")).decode("ascii")
    engine = "huawei-pangu-svg" if is_huawei_provider() else "llm-svg"
    return {
        "ok": True,
        "engine": engine,
        "model": model,
        "provider": provider,
        "svg": clean_svg,
        "data_url": f"data:image/svg+xml;base64,{encoded}",
        "enhanced_prompt": f"[{req.style}] {req.prompt.strip()}",
        "width": width,
        "height": height,
    }


async def _generate_pangu_scene_poster(req: StudioPosterRequest, width: int, height: int) -> dict:
    """降级场景蓝图引擎：盘古规划 JSON 视觉蓝图 -> 合成四层具象 SVG 场景海报。"""
    api_key, _base_url, model = get_llm_config()
    if not api_key:
        raise HTTPException(status_code=503, detail="未配置可用华为云大模型 API Key，无法生成 AI 视觉海报")

    system_prompt = (
        "你是知析 ZhiXi 海报美术总监（由华为云 ModelArts MaaS 盘古大模型驱动）。\n"
        "请根据用户的海报主标题、画面创意描述和艺术风格，输出严格 JSON 格式的视觉蓝图（禁止输出额外文字），字段如下：\n"
        '{\n'
        '  "scene_type": "cyber_arena | harmony_devices | ai_neural | science_lab | campus_study | nature_ink | editorial",\n'
        '  "palette": ["#主背景深色Hex", "#次背景色Hex", "#主视觉霓虹/主色Hex", "#高光强调色Hex"],\n'
        '  "subtitle": "不超过36字的副标题/场景文案",\n'
        '  "tagline": "不超过14字的标签",\n'
        '  "screen_labels": ["标签1", "标签2", "标签3"],\n'
        '  "custom_elements": []\n'
        '}'
    )
    user_prompt = (
        f"海报主标题：{req.title.strip()}\n"
        f"画面创意描述：{req.prompt.strip()}\n"
        f"艺术风格：{req.style}\n"
        f"画幅比例：{req.ratio}"
    )

    raw_blueprint = ""
    provider = get_provider_name()
    try:
        raw_blueprint, provider, model = await _chat_complete(
            system_prompt, user_prompt, temperature=0.4, max_tokens=700, timeout=35.0
        )
    except Exception as exc:
        logger.warning(f"[studio/poster] 盘古蓝图规划回退本地场景解析: {exc}")

    blueprint = _parse_json_blueprint(raw_blueprint, req.title, req.prompt, req.style)
    clean_svg = compose_pangu_scene_svg(
        req.title,
        req.prompt,
        req.style,
        width,
        height,
        blueprint,
        show_text_overlay=req.show_text_overlay,
    )
    encoded = base64.b64encode(clean_svg.encode("utf-8")).decode("ascii")
    engine = "huawei-pangu-svg" if is_huawei_provider() else "llm-svg"

    return {
        "ok": True,
        "engine": engine,
        "model": model,
        "provider": provider,
        "svg": clean_svg,
        "data_url": f"data:image/svg+xml;base64,{encoded}",
        "enhanced_prompt": f"[{req.style} / {blueprint['scene_type']}] {req.prompt.strip()}",
        "width": width,
        "height": height,
    }


BUILTIN_DIFFUSION_DIMS: dict[str, tuple[tuple[int, int], tuple[int, int]]] = {
    "16:9": ((1024, 576), (1024, 624)),
    "1:1": ((1024, 1024), (1024, 1088)),
    "3:4": ((768, 1024), (768, 1088)),
}


async def _generate_builtin_diffusion_poster(req: StudioPosterRequest) -> dict[str, Any]:
    """内置免配置真文生图引擎：基于提示词优化 + SDXL-Turbo 生成高分辨率实景/插画并裁切边缘。"""
    (out_w, out_h), (req_w, req_h) = BUILTIN_DIFFUSION_DIMS.get(req.ratio, ((1024, 576), (1024, 624)))
    expanded = await _expand_image_prompt(req.title, req.prompt, req.style)

    raw_bytes: bytes | None = None
    mime_out = "image/jpeg"
    last_err: Exception | None = None
    headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}

    async with httpx.AsyncClient(timeout=45.0, follow_redirects=True) as client:
        for _attempt in range(2):
            seed = random.randint(10, 999999)
            url = (
                f"https://image.pollinations.ai/prompt/{quote(expanded)}"
                f"?model=turbo&width={req_w}&height={req_h}&nologo=true&seed={seed}"
            )
            try:
                resp = await client.get(url, headers=headers)
                ctype = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
                if resp.status_code == 200 and ctype.startswith("image/") and len(resp.content) > 5000:
                    raw_bytes = resp.content
                    mime_out = ctype
                    break
                last_err = RuntimeError(f"HTTP {resp.status_code} ({ctype}, {len(resp.content)}B)")
            except Exception as exc:
                last_err = exc

    if not raw_bytes:
        raise RuntimeError(f"内置真文生图引擎不可用: {last_err}")

    if PILImage is not None:
        with PILImage.open(io.BytesIO(raw_bytes)) as im:
            rgb = im.convert("RGB")
            crop_h = max(1, int(rgb.height * 0.92))
            cropped = rgb.crop((0, 0, rgb.width, crop_h))
            resized = cropped.resize((out_w, out_h), PILImage.Resampling.LANCZOS)
            buf = io.BytesIO()
            resized.save(buf, format="JPEG", quality=88, optimize=True)
            final_bytes = buf.getvalue()
            mime_out = "image/jpeg"
    else:
        final_bytes = raw_bytes

    data_url = f"data:{mime_out};base64,{base64.b64encode(final_bytes).decode('ascii')}"
    return {
        "ok": True,
        "engine": "diffusion",
        "model": "SDXL-Turbo",
        "provider": "builtin-diffusion",
        "svg": None,
        "data_url": data_url,
        "enhanced_prompt": expanded,
        "width": out_w,
        "height": out_h,
    }


@router.post("/poster")
async def generate_studio_poster(req: StudioPosterRequest):
    """「智创工坊 · 配图工坊」AI 绘图（默认直出真文生图扩散实图，支持自由矢量 SVG 模式）。"""
    width, height = resolve_ratio_dims(req.ratio)

    if req.engine_mode != "svg":
        # 1. 若用户或 .env 配置了私有文生图扩散模型 Key（通义万相 / SiliconFlow），优先调用
        img_key = (req.custom_image_api_key or settings.image_api_key or "").strip()
        img_base = (req.custom_image_base_url or settings.image_api_base_url or "").strip()
        img_model = (req.custom_image_model or settings.image_model or "").strip()
        if img_key and not img_base:
            img_base = "https://dashscope.aliyuncs.com/api/v1" if img_key.startswith("sk-") else "https://api.siliconflow.cn/v1"

        if img_key and img_base:
            try:
                return await _generate_diffusion_poster(
                    req, width, height, api_key=img_key, base_url=img_base, model=img_model
                )
            except HTTPException:
                raise
            except Exception as exc:
                logger.warning(f"[studio/poster] 自定义文生图 Key 调用失败，改用内置真文生图引擎: {exc}")

        # 2. 内置免配置真文生图扩散模型（无需额外 Key，严格还原橘猫/人物/场景提示词）
        try:
            return await _generate_builtin_diffusion_poster(req)
        except Exception as exc:
            logger.warning(f"[studio/poster] 内置真文生图失败，降级自由矢量 AI 创作: {exc}")

    # 3. 矢量 SVG 模式 / 兜底：大模型按提示词自由创作矢量插画
    try:
        return await _generate_freeform_ai_svg_poster(req, width, height)
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning(f"[studio/poster] 自由 SVG 绘图回退场景蓝图: {exc}")
        return await _generate_pangu_scene_poster(req, width, height)

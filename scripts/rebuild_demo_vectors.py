#!/usr/bin/env python3
"""清理演示库 ChromaDB 脏向量（如 BV1GJ411x7h7）并与 demo_session 真实数据同源对齐。"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import chromadb
from sqlalchemy import select

from app.config import settings
from app.database import async_session_factory, init_db
from app.models import ContentSource, Segment, SourceType, VideoCache, VideoContent

DIRTY_BVIDS = {"BV1GJ411x7h7"}


def _source_type_for(raw: str | None) -> SourceType:
    val = (raw or "bilibili").strip().lower()
    for st in SourceType:
        if st.value == val:
            return st
    return SourceType.BILIBILI


async def rebuild_demo_vectors(delete_only: bool = False, max_chars: int = 3000) -> dict:
    await init_db()

    async with async_session_factory() as db:
        video_rows = (
            await db.execute(
                select(VideoCache).where(VideoCache.data_owner_mid == 0).order_by(VideoCache.id.asc())
            )
        ).scalars().all()
        valid_videos = [v for v in video_rows if v.bvid and v.bvid not in DIRTY_BVIDS]
        valid_bvids = {v.bvid for v in valid_videos}

        seg_rows = (
            await db.execute(
                select(Segment)
                .where(Segment.owner_mid == 0, Segment.video_bvid.in_(valid_bvids) if valid_bvids else False)
                .order_by(Segment.video_bvid.asc(), Segment.segment_index.asc())
            )
        ).scalars().all() if valid_bvids else []

        seg_text_map: dict[str, list[str]] = {}
        for seg in seg_rows:
            txt = (seg.raw_text or "").strip()
            if txt:
                seg_text_map.setdefault(seg.video_bvid, []).append(txt)

    if delete_only:
        chroma_client = chromadb.PersistentClient(path=settings.chroma_persist_directory)
        col = chroma_client.get_or_create_collection(name="bilibili_videos")
        rag = None
    else:
        from app.services.rag import get_shared_rag_service

        rag = get_shared_rag_service()
        col = getattr(rag.vectorstore, "_collection", None)
    if col is None:
        return {"ok": False, "error": "Chroma collection unavailable"}

    snapshot = col.get(include=["metadatas"])
    ids = snapshot.get("ids") or []
    metadatas = snapshot.get("metadatas") or []

    dirty_ids: list[str] = []
    dirty_bvids_removed: set[str] = set()
    clean_demo_bvids: set[str] = set()

    for doc_id, meta in zip(ids, metadatas):
        m = meta or {}
        bvid = str(m.get("bvid") or "").strip()
        sess = m.get("session_id")
        if bvid in DIRTY_BVIDS:
            dirty_ids.append(doc_id)
            dirty_bvids_removed.add(bvid)
            continue
        if sess in ("demo_session", "", None) and bvid not in valid_bvids:
            dirty_ids.append(doc_id)
            if bvid:
                dirty_bvids_removed.add(bvid)
            continue
        if sess == "demo_session" and bvid in valid_bvids:
            clean_demo_bvids.add(bvid)

    for idx in range(0, len(dirty_ids), 200):
        col.delete(ids=dirty_ids[idx : idx + 200])

    reindexed_videos = 0
    reindexed_chunks = 0
    if not delete_only and rag is not None:
        for video in valid_videos:
            if video.bvid in clean_demo_bvids:
                continue
            text = (video.content or "").strip()
            if not text:
                text = "\n".join(seg_text_map.get(video.bvid, [])).strip()
            if not text:
                text = (video.description or "").strip()
            if max_chars > 0:
                text = text[:max_chars]
            if len(text) < 10:
                continue
            chunks = rag.add_video_content(
                VideoContent(
                    bvid=video.bvid,
                    title=video.title or video.bvid,
                    content=text,
                    source=ContentSource.SUBTITLE,
                    source_type=_source_type_for(getattr(video, "source_type", None)),
                    session_id="demo_session",
                ),
                session_id="demo_session",
            )
            if chunks > 0:
                reindexed_videos += 1
                reindexed_chunks += chunks

    after = col.get(include=["metadatas"])
    after_metas = after.get("metadatas") or []
    bv1gj_remaining = sum(1 for m in after_metas if str((m or {}).get("bvid") or "") in DIRTY_BVIDS)

    return {
        "ok": True,
        "valid_demo_videos": len(valid_videos),
        "deleted_dirty_chunks": len(dirty_ids),
        "dirty_bvids_removed": sorted(dirty_bvids_removed),
        "reindexed_videos": reindexed_videos,
        "reindexed_chunks": reindexed_chunks,
        "final_total_chunks": len(after_metas),
        "bv1gj_remaining": bv1gj_remaining,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--delete-only", action="store_true", help="仅清理脏向量，不加载本地 ONNX 模型重建")
    parser.add_argument("--max-chars", type=int, default=3000, help="单视频向量化最大字符数（防低配 ECS 内存溢出）")
    args = parser.parse_args()
    result = asyncio.run(rebuild_demo_vectors(delete_only=args.delete_only, max_chars=args.max_chars))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result.get("ok") and result.get("bv1gj_remaining", 1) == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())

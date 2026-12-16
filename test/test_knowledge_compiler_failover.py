"""Unit tests for knowledge compiler failover, deterministic fallback, and ContentFetcher resilience."""
from __future__ import annotations

import json
import os
import sys
import unittest
from unittest.mock import AsyncMock, patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.database import Base
from app.models import Claim, Concept, KnowledgeNode, MemoryNode, Segment, VideoCache
from app.services import knowledge_compiler as kc
from app.services.content_fetcher import ContentFetcher


class _FakeBiliService:
    def __init__(self, *, fail_info: bool = False, summary: dict | None = None):
        self.fail_info = fail_info
        self.summary = summary

    async def get_video_info(self, bvid: str) -> dict:
        if self.fail_info:
            raise RuntimeError("Expecting value: line 1 column 1 (char 0)")
        return {
            "bvid": bvid,
            "cid": 123456,
            "aid": 999,
            "title": "离散数学二部图应用之匹配",
            "desc": "讲解二部图、完美匹配与霍尔定理的核心应用",
            "duration": 1064,
            "owner": {"name": "小青老师", "mid": 777},
            "subtitle": {"list": []},
        }

    async def get_player_info(self, bvid: str, cid: int, aid: int = None) -> dict:
        return {}

    async def get_video_summary(self, bvid: str, cid: int, up_mid: int = None) -> dict | None:
        return self.summary

    async def get_audio_url(self, bvid: str, cid: int) -> str | None:
        return None


class TestKnowledgeCompilerFailover(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        self.session_factory = async_sessionmaker(
            self.engine, class_=AsyncSession, expire_on_commit=False
        )

    async def asyncTearDown(self):
        await self.engine.dispose()

    def test_is_noise_concept_keeps_tech_acronyms(self):
        for abbr in ("AI", "LLM", "SQL", "DFS", "API"):
            self.assertFalse(kc._is_noise_concept(abbr), f"{abbr} should not be dropped")
        self.assertTrue(kc._is_noise_concept("xyz"))
        self.assertTrue(kc._is_noise_concept("123"))

    async def test_compile_from_web_failover_persists_full_graph_and_avoids_duplication(self):
        llm_payload = json.dumps(
            {
                "concepts": [
                    {"name": "二部图", "definition": "顶点可划分为两个互不相交子集的无向图", "difficulty": 2},
                    {"name": "最大匹配", "definition": "边数最多的互不相邻边集合", "difficulty": 3},
                    {"name": "Hall定理", "definition": "判定二部图存在完备匹配的充要条件", "difficulty": 4},
                ],
                "claims": [
                    {"concept": "二部图", "statement": "二部图不存在长度为奇数的简单回路，适合建模拟合配对关系。", "type": "definition", "confidence": 0.85},
                    {"concept": "最大匹配", "statement": "匈牙利算法通过不断寻找增广路径来求解二部图最大匹配。", "type": "explanation", "confidence": 0.9},
                    {"concept": "Hall定理", "statement": "任意左部子集S的邻域大小不小于|S|时存在完备匹配。", "type": "explanation", "confidence": 0.85},
                ],
                "prerequisites": ["二部图"],
            },
            ensure_ascii=False,
        )

        async with self.session_factory() as db:
            vc = VideoCache(
                bvid="BV1E94y1P7qv",
                cid=123456,
                title="离散数学二部图应用之匹配",
                description="二部图与匹配算法课程讲解",
                owner_name="小青老师",
                owner_mid=1001,
                duration=1064,
                source_type="bilibili",
                session_id="demo_session",
                is_processed=False,
                extraction_status="pending",
            )
            db.add(vc)
            await db.commit()

            fetcher = ContentFetcher(_FakeBiliService(fail_info=True), None)

            with (
                patch.object(kc, "get_llm_candidates", return_value=[("ds-key", "https://api.deepseek.com/v1", "deepseek-chat", {})]),
                patch.object(kc, "chat_complete_with_failover", AsyncMock(return_value=(llm_payload, "deepseek", "deepseek-chat"))),
            ):
                res1 = await kc.compile_video(
                    db=db,
                    bvid="BV1E94y1P7qv",
                    session_id="demo_session",
                    content_fetcher=fetcher,
                    owner_mid=1001,
                )
                self.assertEqual(res1["concept_count"], 3)
                self.assertGreaterEqual(res1["claim_count"], 3)
                self.assertEqual(res1["segment_count"], 1)

                # Recompile same video -> old claims/segments cleared atomically, no duplication
                res2 = await kc.compile_video(
                    db=db,
                    bvid="BV1E94y1P7qv",
                    session_id="demo_session",
                    content_fetcher=fetcher,
                    owner_mid=1001,
                )
                self.assertEqual(res2["concept_count"], 3)

            claim_total = await db.scalar(select(func.count()).select_from(Claim).where(Claim.video_bvid == "BV1E94y1P7qv"))
            seg_total = await db.scalar(select(func.count()).select_from(Segment).where(Segment.video_bvid == "BV1E94y1P7qv"))
            kn_total = await db.scalar(select(func.count()).select_from(KnowledgeNode).where(KnowledgeNode.owner_mid == 1001))
            mem_total = await db.scalar(select(func.count()).select_from(MemoryNode).where(MemoryNode.owner_mid == 1001))
            vc_refreshed = (await db.execute(select(VideoCache).where(VideoCache.bvid == "BV1E94y1P7qv"))).scalar_one()

            self.assertEqual(claim_total, res2["claim_count"])
            self.assertEqual(seg_total, 1)
            self.assertGreaterEqual(kn_total, 3)
            self.assertEqual(mem_total, 3)
            self.assertTrue(vc_refreshed.is_processed)
            self.assertEqual(vc_refreshed.knowledge_node_count, 3)

    async def test_compile_from_web_deterministic_fallback_when_all_llms_fail(self):
        async with self.session_factory() as db:
            vc = VideoCache(
                bvid="BV1testDet01",
                cid=654321,
                title="离散数学二部图应用之匹配",
                description="图论、二部图匹配与匈牙利算法",
                owner_name="小青老师",
                owner_mid=1002,
                duration=900,
                source_type="bilibili",
                session_id="demo_session",
            )
            db.add(vc)
            await db.commit()

            fetcher = ContentFetcher(_FakeBiliService(fail_info=True), None)
            with (
                patch.object(kc, "get_llm_candidates", return_value=[("hw-key", "https://api.modelarts-maas.com/openai/v1", "openpangu-2.1-pro", {})]),
                patch.object(kc, "chat_complete_with_failover", AsyncMock(side_effect=RuntimeError("ModelArts.81004 Forbidden"))),
            ):
                res = await kc.compile_video(
                    db=db,
                    bvid="BV1testDet01",
                    session_id="demo_session",
                    content_fetcher=fetcher,
                    owner_mid=1002,
                )

            self.assertGreaterEqual(res["concept_count"], 2)
            self.assertGreaterEqual(res["claim_count"], 2)
            self.assertEqual(res["segment_count"], 1)

    async def test_compile_segment_falls_back_to_rules_on_bad_json(self):
        sample_text = (
            "二部图是指顶点集合可以划分为两个互不相交的子集，且每条边的两个端点分别属于不同子集。"
            "在工程求解中，「匈牙利算法」通过不断寻找增广路径完成最大匹配计算。"
        )
        with (
            patch.object(kc, "get_llm_candidates", return_value=[("k", "https://api.deepseek.com/v1", "deepseek-chat", {})]),
            patch.object(kc, "chat_complete_with_failover", AsyncMock(return_value=("not valid json", "deepseek", "deepseek-chat"))),
        ):
            out = await kc._compile_segment(sample_text, "二部图匹配", 0.0, 60.0)
        self.assertGreaterEqual(len(out["concepts"]), 1)

    async def test_content_fetcher_reads_ai_summary_and_survives_view_failure(self):
        fetcher_err = ContentFetcher(_FakeBiliService(fail_info=True), None)
        segs_err = await fetcher_err.fetch_segments("BV1E94y1P7qv", cid=123456, title="离散数学二部图应用之匹配", duration=1064)
        self.assertEqual(len(segs_err), 1)
        self.assertEqual(segs_err[0]["source_type"], "basic")
        self.assertIn("离散数学二部图应用之匹配", segs_err[0]["raw_text"])

        ai_summary = {
            "model_result": {
                "summary": "视频讲解二部图的判定定理与最大匹配算法。",
                "outline": [
                    {
                        "title": "二部图定义与奇数环判定",
                        "timestamp": 12,
                        "part_outline": [{"content": "无向图为二部图当且仅当不存在奇圈。"}],
                    },
                    {
                        "title": "匈牙利算法与完备匹配",
                        "timestamp": 320,
                        "part_outline": [{"content": "从零匹配出发不断扩充增广链。"}],
                    },
                ],
            }
        }
        fetcher_ai = ContentFetcher(_FakeBiliService(fail_info=False, summary=ai_summary), None)
        segs_ai = await fetcher_ai.fetch_segments("BV1E94y1P7qv")
        self.assertEqual(len(segs_ai), 2)
        self.assertEqual(segs_ai[0]["source_type"], "ai_summary")
        self.assertEqual(segs_ai[0]["start_time"], 12.0)


if __name__ == "__main__":
    unittest.main()

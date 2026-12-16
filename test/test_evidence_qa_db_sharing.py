"""回归测试：/qa 底层数据库全表共享（VideoCache/Segment/KnowledgeNode/LiteratureDocument）、NULL owner_mid 兼容、多轮上下文与可信度分层。"""
import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

from sqlalchemy import delete, select

from app.database import get_db_context, init_db
from app.models import (
    KnowledgeNode,
    LiteratureDocument,
    Segment,
    UserSession,
    VideoCache,
)
from app.services.evidence_qa import _retrieve_evidence, ask_with_evidence
from app.utils import derive_isolated_owner_mid, owner_scope_clause


class EvidenceQaDbSharingTests(unittest.TestCase):
    SID_DEMO = "demo_session"
    SID_OTHER = "test_ev_qa_other_sess"
    ZH_BVID = "zh_test_fourier"
    LIT_TITLE = "信号处理与频谱分析讲义_TEST"

    @classmethod
    def setUpClass(cls):
        asyncio.run(init_db())

        async def _seed():
            mid_other = derive_isolated_owner_mid(f"user:{cls.SID_OTHER}")
            async with get_db_context() as db:
                await db.execute(delete(Segment).where(Segment.video_bvid == cls.ZH_BVID))
                await db.execute(delete(VideoCache).where(VideoCache.bvid == cls.ZH_BVID))
                await db.execute(
                    delete(KnowledgeNode).where(KnowledgeNode.name == "傅里叶级数测试节点")
                )
                await db.execute(
                    delete(LiteratureDocument).where(LiteratureDocument.title == cls.LIT_TITLE)
                )
                await db.execute(delete(UserSession).where(UserSession.session_id == cls.SID_OTHER))

                db.add(
                    UserSession(
                        session_id=cls.SID_OTHER,
                        bili_mid=mid_other,
                        bili_uname="隔离对照用户",
                        is_valid=True,
                    )
                )
                # 复现真实公网库场景：多平台导入的记录 data_owner_mid/owner_mid 为 NULL 且 session_id='demo_session'
                db.add(
                    VideoCache(
                        bvid=cls.ZH_BVID,
                        title="如何理解傅里叶变换？——从时域到频域的直观解释",
                        content="如何理解傅里叶变换？——从时域到频域的直观解释",
                        session_id=cls.SID_DEMO,
                        data_owner_mid=None,
                        source_type="zhihu",
                    )
                )
                db.add(
                    Segment(
                        video_bvid=cls.ZH_BVID,
                        segment_index=0,
                        start_time=0.0,
                        raw_text="如何理解傅里叶变换？——从时域到频域的直观解释",
                        session_id=cls.SID_DEMO,
                        owner_mid=None,
                    )
                )
                db.add(
                    KnowledgeNode(
                        node_type="concept",
                        name="傅里叶级数测试节点",
                        normalized_name="傅里叶级数测试节点",
                        definition="将周期函数拆解为正弦与余弦分量叠加的数学展开方法",
                        session_id=cls.SID_DEMO,
                        owner_mid=None,
                    )
                )
                db.add(
                    LiteratureDocument(
                        session_id=cls.SID_DEMO,
                        owner_mid=None,
                        title=cls.LIT_TITLE,
                        file_type="text",
                        content="快速傅里叶变换 FFT 将离散信号复杂度由 O(N^2) 降至 O(N log N)，广泛应用于音频频谱分析与通信调制。",
                        summary="FFT 核心思想是利用对称性与周期性做蝶形分解，实现时域到频域高效转换。",
                    )
                )
                await db.commit()

        asyncio.run(_seed())

    @classmethod
    def tearDownClass(cls):
        async def _cleanup():
            async with get_db_context() as db:
                await db.execute(delete(Segment).where(Segment.video_bvid == cls.ZH_BVID))
                await db.execute(delete(VideoCache).where(VideoCache.bvid == cls.ZH_BVID))
                await db.execute(
                    delete(KnowledgeNode).where(KnowledgeNode.name == "傅里叶级数测试节点")
                )
                await db.execute(
                    delete(LiteratureDocument).where(LiteratureDocument.title == cls.LIT_TITLE)
                )
                await db.execute(delete(UserSession).where(UserSession.session_id == cls.SID_OTHER))
                await db.commit()

        asyncio.run(_cleanup())

    def test_owner_scope_clause_includes_null_owner_for_matching_session_only(self):
        async def _check():
            async with get_db_context() as db:
                clause_demo = owner_scope_clause(VideoCache, 0, self.SID_DEMO, mid_col="data_owner_mid")
                clause_other = owner_scope_clause(VideoCache, -999999, self.SID_OTHER, mid_col="data_owner_mid")
                rows_demo = (
                    await db.execute(select(VideoCache.bvid).where(VideoCache.bvid == self.ZH_BVID, clause_demo))
                ).scalars().all()
                rows_other = (
                    await db.execute(select(VideoCache.bvid).where(VideoCache.bvid == self.ZH_BVID, clause_other))
                ).scalars().all()
                return rows_demo, rows_other

        rows_demo, rows_other = asyncio.run(_check())
        self.assertEqual(rows_demo, [self.ZH_BVID])
        self.assertEqual(rows_other, [])

    def test_retrieve_evidence_recalls_null_owner_zhihu_and_literature_with_isolation(self):
        async def _check():
            async with get_db_context() as db:
                ctx_demo, items_demo, cnt_demo = await _retrieve_evidence(
                    db, "如何理解傅里叶变换? 从时域到频域怎么解释?", session_id=self.SID_DEMO
                )
                ctx_other, items_other, cnt_other = await _retrieve_evidence(
                    db, "如何理解傅里叶变换? 从时域到频域怎么解释?", session_id=self.SID_OTHER
                )
                return ctx_demo, items_demo, cnt_demo, ctx_other, items_other, cnt_other

        with patch("app.services.evidence_qa.asyncio.to_thread", new=AsyncMock(return_value=[])):
            ctx_demo, items_demo, cnt_demo, ctx_other, items_other, cnt_other = asyncio.run(_check())

        self.assertGreaterEqual(len(items_demo), 1)
        self.assertGreaterEqual(cnt_demo, 1)
        self.assertIn("傅里叶变换", ctx_demo)
        titles = [it.get("video_title", "") for it in items_demo]
        self.assertTrue(any("如何理解傅里叶变换" in t for t in titles), titles)
        # LiteratureDocument 也应被共享召回
        self.assertTrue(any(self.LIT_TITLE in t for t in titles), titles)
        # 隔离用户绝不能看到 demo_session 的 NULL owner_mid 数据
        self.assertEqual(items_other, [])
        self.assertEqual(cnt_other, 0)

    def test_ask_with_evidence_injects_user_context_history_and_grounding_tiers(self):
        captured_messages = []

        class _FakeCompletions:
            async def create(self, **kwargs):
                captured_messages.append(kwargs.get("messages", []))
                return SimpleNamespace(
                    choices=[
                        SimpleNamespace(
                            message=SimpleNamespace(content="傅里叶变换把时域信号拆解成不同频率的正弦波叠加 [1]。")
                        )
                    ]
                )

        fake_client = MagicMock()
        fake_client.chat.completions = _FakeCompletions()
        fake_client.__aenter__ = AsyncMock(return_value=fake_client)
        fake_client.__aexit__ = AsyncMock(return_value=False)

        async def _run():
            async with get_db_context() as db:
                res_hit = await ask_with_evidence(
                    db,
                    "如何理解傅里叶变换? 从时域到频域怎么解释?",
                    session_id=self.SID_DEMO,
                    history=[
                        {"role": "user", "content": "信号处理基础是什么？"},
                        {"role": "assistant", "content": "主要包括时域与频域分析。"},
                    ],
                )
                res_miss = await ask_with_evidence(
                    db,
                    "完全不存在的量子纠缠偏振拓扑态是什么？",
                    session_id=self.SID_OTHER,
                )
                return res_hit, res_miss

        with (
            patch("app.services.evidence_qa.asyncio.to_thread", new=AsyncMock(return_value=[])),
            patch("app.services.evidence_qa.get_llm_candidates", return_value=[("k", "http://mock/v1", "pangu-test", {})]),
            patch("app.services.evidence_qa.AsyncOpenAI", return_value=fake_client),
        ):
            res_hit, res_miss = asyncio.run(_run())

        # 验证命中时的上下文快照与多轮历史注入
        self.assertIn(res_hit["grounding_status"], ("grounded", "partial_supplement"))
        sys_prompt_hit = captured_messages[0][0]["content"]
        self.assertIn("用户实时学习与环境上下文快照", sys_prompt_hit)
        self.assertEqual(captured_messages[0][1]["content"], "信号处理基础是什么？")
        self.assertEqual(captured_messages[0][2]["content"], "主要包括时域与频域分析。")

        # 验证未命中时返回 insufficient 与清晰的教程指引而非拒答
        self.assertEqual(res_miss["grounding_status"], "insufficient")
        self.assertIsNotNone(res_miss["supplement_note"])
        sys_prompt_miss = captured_messages[1][0]["content"]
        self.assertIn("绝对不要拒绝回答", sys_prompt_miss)

    def test_generic_subterms_do_not_false_positive_match(self):
        from types import SimpleNamespace as _NS

        async def _check():
            async with get_db_context() as db:
                db.add(
                    VideoCache(
                        bvid="BV_DISCRETE_TEST",
                        title="离散数学二部图应用之匹配",
                        content="讲解二部图、匹配算法与基本步骤",
                        session_id=self.SID_OTHER,
                        data_owner_mid=derive_isolated_owner_mid(f"user:{self.SID_OTHER}"),
                        source_type="bilibili",
                    )
                )
                db.add(
                    Segment(
                        video_bvid="BV_DISCRETE_TEST",
                        segment_index=0,
                        start_time=0.0,
                        raw_text="高数与离散数学二部图匹配算法与基本步骤",
                        session_id=self.SID_OTHER,
                        owner_mid=derive_isolated_owner_mid(f"user:{self.SID_OTHER}"),
                    )
                )
                await db.commit()
                fake_unrelated_doc = _NS(
                    metadata={"bvid": "BV_DISCRETE_TEST", "title": "离散数学二部图应用之匹配"},
                    page_content="讲解二部图、匹配算法与基本步骤",
                )
                with patch("app.services.evidence_qa.asyncio.to_thread", new=AsyncMock(return_value=[fake_unrelated_doc])):
                    ctx, items, cnt = await _retrieve_evidence(
                        db, "请讲讲反向传播算法的核心原理", session_id=self.SID_OTHER
                    )
                await db.execute(delete(Segment).where(Segment.video_bvid == "BV_DISCRETE_TEST"))
                await db.execute(delete(VideoCache).where(VideoCache.bvid == "BV_DISCRETE_TEST"))
                await db.commit()
                return ctx, items, cnt

        ctx, items, cnt = asyncio.run(_check())
        self.assertEqual(items, [])
        self.assertEqual(cnt, 0)
        self.assertNotIn("离散数学", ctx)

    def test_srs_persists_across_sessions_with_same_owner_mid(self):
        from datetime import datetime, timedelta, timezone
        from app.models import SRSRecord
        from app.services.srs import get_due_reviews, get_stats

        sid1 = "test_srs_cross_1"
        sid2 = "test_srs_cross_2"
        shared_mid = -87654321

        async def _run():
            now = datetime.now(timezone.utc).replace(tzinfo=None)
            try:
                async with get_db_context() as db:
                    for s in (sid1, sid2):
                        await db.execute(delete(SRSRecord).where(SRSRecord.session_id == s))
                        await db.execute(delete(UserSession).where(UserSession.session_id == s))
                    await db.execute(delete(KnowledgeNode).where(KnowledgeNode.name == "跨会话SRS节点测试"))
                    db.add(UserSession(session_id=sid1, bili_mid=shared_mid, bili_uname="华为测试账号", is_valid=True))
                    db.add(UserSession(session_id=sid2, bili_mid=shared_mid, bili_uname="华为测试账号", is_valid=True))
                    kn = KnowledgeNode(
                        node_type="concept",
                        name="跨会话SRS节点测试",
                        normalized_name="跨会话srs节点测试",
                        definition="验证同一 owner_mid 跨 OAuth 会话共享 SRS 间隔重复记录",
                        session_id=sid1,
                        owner_mid=shared_mid,
                    )
                    db.add(kn)
                    await db.flush()
                    db.add(
                        SRSRecord(
                            session_id=sid1,
                            owner_mid=shared_mid,
                            node_id=kn.id,
                            easiness_factor=2.5,
                            interval_days=1.0,
                            repetitions=0,
                            next_review_date=now - timedelta(hours=2),
                        )
                    )
                    await db.commit()

                async with get_db_context() as db:
                    due_s2 = await get_due_reviews(db, sid2)
                    stats_s2 = await get_stats(db, sid2)
                    return due_s2, stats_s2
            finally:
                async with get_db_context() as db:
                    await db.execute(delete(SRSRecord).where(SRSRecord.owner_mid == shared_mid))
                    await db.execute(delete(KnowledgeNode).where(KnowledgeNode.owner_mid == shared_mid))
                    await db.execute(delete(UserSession).where(UserSession.session_id.in_([sid1, sid2])))
                    await db.commit()

        due_s2, stats_s2 = asyncio.run(_run())
        self.assertTrue(any(d.get("name") == "跨会话SRS节点测试" for d in due_s2), due_s2)
        self.assertGreaterEqual(stats_s2.get("total_tracked", 0), 1)
        self.assertGreaterEqual(stats_s2.get("due_today", 0), 1)


if __name__ == "__main__":
    unittest.main()

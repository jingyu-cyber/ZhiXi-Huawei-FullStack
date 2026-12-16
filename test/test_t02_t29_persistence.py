"""T02.4 & T29.1/T29.2 回归测试：bvid 防绕过隔离、证据问答统一落库、CompileJob 断点持久化恢复。"""
import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.database import get_db_context, init_db
from app.main import app
from app.models import (
    ChatMessage,
    Claim,
    CompileJob,
    Concept,
    Conversation,
    Segment,
    UserSession,
    VideoCache,
    _utc_now,
)
from app.routers.compile import _persist_compile_job, compile_tasks
from app.utils import derive_isolated_owner_mid


class T02AndT29PersistenceTests(unittest.TestCase):
    SID_A = "test_t29_alpha_sess"
    SID_B = "test_t29_beta_sess"
    PRIV_BVID = "BV_T024_PRIV_A"
    TASK_ID = "task_t292_persist_001"

    @classmethod
    def setUpClass(cls):
        asyncio.run(init_db())

        async def _seed():
            mid_a = derive_isolated_owner_mid(f"user:{cls.SID_A}")
            mid_b = derive_isolated_owner_mid(f"user:{cls.SID_B}")
            now = _utc_now()
            async with get_db_context() as db:
                for sid in (cls.SID_A, cls.SID_B):
                    await db.execute(delete(ChatMessage).where(ChatMessage.session_id == sid))
                    await db.execute(delete(Conversation).where(Conversation.session_id == sid))
                    await db.execute(delete(CompileJob).where(CompileJob.session_id == sid))
                await db.execute(delete(CompileJob).where(CompileJob.task_id == cls.TASK_ID))
                await db.execute(delete(Claim).where(Claim.video_bvid == cls.PRIV_BVID))
                await db.execute(delete(Segment).where(Segment.video_bvid == cls.PRIV_BVID))
                await db.execute(delete(Concept).where(Concept.video_bvid == cls.PRIV_BVID))
                await db.execute(delete(VideoCache).where(VideoCache.bvid == cls.PRIV_BVID))

                for sid, mid, uname in ((cls.SID_A, mid_a, "甲同学"), (cls.SID_B, mid_b, "乙同学")):
                    if await db.get(UserSession, sid) is None:
                        db.add(UserSession(session_id=sid, bili_mid=mid, bili_uname=uname, is_valid=True))

                db.add(
                    VideoCache(
                        bvid=cls.PRIV_BVID,
                        title="甲同学私有密码学笔记",
                        content="机密椭圆曲线签名推导细节",
                        session_id=cls.SID_A,
                        owner_mid=mid_a,
                        data_owner_mid=mid_a,
                        source_type="bilibili",
                    )
                )
                seg = Segment(
                    video_bvid=cls.PRIV_BVID,
                    segment_index=0,
                    start_time=10.0,
                    end_time=42.0,
                    raw_text="机密椭圆曲线点乘公式与阶计算细节。",
                    session_id=cls.SID_A,
                    owner_mid=mid_a,
                )
                db.add(seg)
                concept = Concept(
                    name="机密椭圆曲线",
                    normalized_name="机密椭圆曲线",
                    definition="甲同学私有笔记中的椭圆曲线秘密推导。",
                    video_bvid=cls.PRIV_BVID,
                    session_id=cls.SID_A,
                    owner_mid=mid_a,
                )
                db.add(concept)
                await db.flush()
                db.add(
                    Claim(
                        concept_id=concept.id,
                        statement="机密椭圆曲线利用有限域点群离散对数困难性构造公钥加密。",
                        video_bvid=cls.PRIV_BVID,
                        segment_id=seg.id,
                        start_time=10.0,
                        end_time=42.0,
                        raw_text=seg.raw_text,
                        confidence=0.95,
                        session_id=cls.SID_A,
                        owner_mid=mid_a,
                    )
                )
                await db.commit()

        asyncio.run(_seed())

    @classmethod
    def tearDownClass(cls):
        async def _cleanup():
            async with get_db_context() as db:
                for sid in (cls.SID_A, cls.SID_B):
                    await db.execute(delete(ChatMessage).where(ChatMessage.session_id == sid))
                    await db.execute(delete(Conversation).where(Conversation.session_id == sid))
                    await db.execute(delete(CompileJob).where(CompileJob.session_id == sid))
                await db.execute(delete(CompileJob).where(CompileJob.task_id == cls.TASK_ID))
                await db.execute(delete(Claim).where(Claim.video_bvid == cls.PRIV_BVID))
                await db.execute(delete(Segment).where(Segment.video_bvid == cls.PRIV_BVID))
                await db.execute(delete(Concept).where(Concept.video_bvid == cls.PRIV_BVID))
                await db.execute(delete(VideoCache).where(VideoCache.bvid == cls.PRIV_BVID))
                await db.execute(delete(UserSession).where(UserSession.session_id.in_([cls.SID_A, cls.SID_B])))
                await db.commit()

        asyncio.run(_cleanup())

    def test_t024_bvid_cannot_bypass_tenant_isolation(self):
        from app.services.evidence_qa import _get_claims_for_concepts, _retrieve_evidence

        async def _check():
            async with get_db_context() as db:
                # 乙同学显式传入甲同学私有 bvid，证据池与 Claims 必须全空
                ctx_b, items_b, cnt_b = await _retrieve_evidence(
                    db, "机密椭圆曲线公式是什么", session_id=self.SID_B, bvid=self.PRIV_BVID
                )
                # 甲同学本人带同一 bvid 应正常召回
                ctx_a, items_a, cnt_a = await _retrieve_evidence(
                    db, "机密椭圆曲线公式是什么", session_id=self.SID_A, bvid=self.PRIV_BVID
                )
                return ctx_b, items_b, cnt_b, ctx_a, items_a, cnt_a

        with patch("app.services.evidence_qa.asyncio.to_thread", new=AsyncMock(return_value=[])):
            ctx_b, items_b, cnt_b, ctx_a, items_a, cnt_a = asyncio.run(_check())

        self.assertEqual(items_b, [])
        self.assertEqual(cnt_b, 0)
        self.assertNotIn("机密椭圆曲线", ctx_b)
        self.assertGreaterEqual(cnt_a, 1)
        self.assertGreaterEqual(len(items_a), 1)

    def test_t291_evidence_ask_persists_unified_history_and_guards_idor(self):
        fake_res = {
            "answer": "机密椭圆曲线基于有限域离散对数困难性 [1]。",
            "evidence": [
                {
                    "ref": 1,
                    "video_title": "甲同学私有密码学笔记",
                    "bvid": self.PRIV_BVID,
                    "time": "00:10-00:42",
                    "start_time": 10,
                    "end_time": 42,
                    "text": "机密椭圆曲线点乘公式与阶计算细节。",
                    "concept": "机密椭圆曲线",
                    "claim": "构造公钥加密",
                }
            ],
            "concept_count": 1,
        }
        with patch("app.routers.evidence.ask_with_evidence", new=AsyncMock(return_value=fake_res)):
            with TestClient(app) as client:
                r = client.post(
                    "/evidence/ask",
                    json={"question": "请解释椭圆曲线密码", "session_id": self.SID_A, "bvid": self.PRIV_BVID},
                )
                self.assertEqual(r.status_code, 200, r.text)
                conv_id = r.json().get("conversation_id")
                self.assertIsNotNone(conv_id)

                # 在统一 /chat/conversations/{id} 中立即可查到双端消息
                r_detail = client.get(f"/chat/conversations/{conv_id}", params={"session_id": self.SID_A})
                self.assertEqual(r_detail.status_code, 200, r_detail.text)
                msgs = r_detail.json().get("messages", [])
                self.assertEqual(len(msgs), 2)
                self.assertEqual(msgs[0]["role"], "user")
                self.assertEqual(msgs[1]["role"], "assistant")

                # 乙同学试图往甲同学 conversation_id 追加问答应返回 404
                r_idor = client.post(
                    "/evidence/ask",
                    json={
                        "question": "越权追问",
                        "session_id": self.SID_B,
                        "conversation_id": conv_id,
                    },
                )
                self.assertEqual(r_idor.status_code, 404)

    def test_t292_compile_job_persists_across_memory_clear(self):
        asyncio.run(
            _persist_compile_job(
                task_id=self.TASK_ID,
                bvid=self.PRIV_BVID,
                session_id=self.SID_A,
                status="completed",
                progress=1.0,
                message="编译完成: 5 个概念",
            )
        )
        compile_tasks.clear()

        with TestClient(app) as client:
            r_ok = client.get(f"/compile/status/{self.TASK_ID}", params={"session_id": self.SID_A})
            self.assertEqual(r_ok.status_code, 200, r_ok.text)
            self.assertEqual(r_ok.json()["status"], "completed")
            self.assertEqual(r_ok.json()["progress"], 1.0)

            r_cross = client.get(f"/compile/status/{self.TASK_ID}", params={"session_id": self.SID_B})
            self.assertEqual(r_cross.status_code, 404)


if __name__ == "__main__":
    unittest.main()

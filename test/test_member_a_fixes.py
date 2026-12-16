import asyncio
import base64
import json
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.config import settings
from app.database import get_db_context, init_db
from app.main import app
from app.models import (
    ChatMessage,
    Conversation,
    FavoriteFolder,
    KnowledgeNode,
    SRSRecord,
    UserSession,
    VideoCache,
)
from app.utils import derive_isolated_owner_mid


def _make_fake_id_token(claims: dict) -> str:
    header = base64.urlsafe_b64encode(b'{"alg":"none"}').decode("ascii").rstrip("=")
    body = base64.urlsafe_b64encode(json.dumps(claims).encode("utf-8")).decode("ascii").rstrip("=")
    return f"{header}.{body}.sig"


class MemberAFixesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        asyncio.run(init_db())

    @classmethod
    def tearDownClass(cls):
        async def _cleanup():
            async with get_db_context() as db:
                for sid in ("test_member_a_sess_1", "test_member_a_sess_2", "test_agent_no_hist_1"):
                    await db.execute(delete(FavoriteFolder).where(FavoriteFolder.session_id == sid))
                    await db.execute(delete(SRSRecord).where(SRSRecord.session_id == sid))
                    await db.execute(delete(KnowledgeNode).where(KnowledgeNode.session_id == sid))
                    await db.execute(delete(ChatMessage).where(ChatMessage.session_id == sid))
                    await db.execute(delete(Conversation).where(Conversation.session_id == sid))
                    await db.execute(delete(VideoCache).where(VideoCache.session_id == sid))
                    await db.execute(delete(UserSession).where(UserSession.session_id == sid))
                await db.execute(delete(VideoCache).where(VideoCache.bvid == "BV_TEST_OWNER_MID_1"))
                await db.execute(delete(UserSession).where(UserSession.bili_uname == "测试同学A"))
                await db.commit()

        asyncio.run(_cleanup())

    def test_huawei_oauth_reuses_stable_session_id_and_preserves_data(self):
        client = TestClient(app)
        fake_jwt = _make_fake_id_token({"sub": "hw_stable_user_9981", "nickname": "测试同学A"})

        class _FakeResp:
            def raise_for_status(self):
                return None

            def json(self):
                return {"access_token": "tok", "id_token": fake_jwt}

        class _FakeAsyncClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def post(self, *args, **kwargs):
                return _FakeResp()

        with (
            patch.object(settings, "huawei_oauth_client_id", "demo_cid"),
            patch.object(settings, "huawei_oauth_client_secret", "demo_csec"),
            patch.object(settings, "huawei_oauth_redirect_uri", "http://localhost:8000/auth/huawei/callback"),
            patch("app.routers.auth.httpx.AsyncClient", _FakeAsyncClient),
        ):
            qr1 = client.get("/auth/huawei/qrcode").json()
            cb1 = client.get(f"/auth/huawei/callback?code=c1&state={qr1['state']}")
            self.assertEqual(cb1.status_code, 200)
            poll1 = client.get(f"/auth/huawei/poll/{qr1['state']}").json()
            sid1 = poll1["session_id"]

            qr2 = client.get("/auth/huawei/qrcode").json()
            cb2 = client.get(f"/auth/huawei/callback?code=c2&state={qr2['state']}")
            self.assertEqual(cb2.status_code, 200)
            poll2 = client.get(f"/auth/huawei/poll/{qr2['state']}").json()
            sid2 = poll2["session_id"]

            self.assertEqual(sid1, sid2)
            self.assertTrue(sid1.startswith("huawei_"))

    def test_compile_result_uses_data_owner_mid_and_profile_isolates_folders_and_due_today(self):
        async def _seed_and_check():
            sid_a = "test_member_a_sess_1"
            sid_b = "test_member_a_sess_2"
            mid_a = derive_isolated_owner_mid(f"user:{sid_a}")
            mid_b = derive_isolated_owner_mid(f"user:{sid_b}")
            now = datetime.now(timezone.utc).replace(tzinfo=None)

            async with get_db_context() as db:
                for sid, mid, uname in ((sid_a, mid_a, "用户甲"), (sid_b, mid_b, "用户乙")):
                    existing = await db.get(UserSession, sid)
                    if existing is None:
                        db.add(UserSession(session_id=sid, bili_mid=mid, bili_uname=uname, is_valid=True))

                bvid = "BV_TEST_OWNER_MID_1"
                vc = await db.get(VideoCache, bvid)
                if vc is None:
                    db.add(
                        VideoCache(
                            bvid=bvid,
                            title="测试数据隔离视频",
                            owner_mid=88888888,  # UP主 UID，刻意不同于 data_owner_mid
                            data_owner_mid=mid_a,
                            session_id=sid_a,
                            is_processed=True,
                        )
                    )

                db.add(FavoriteFolder(session_id=sid_a, media_id=9101, title="甲专属收藏夹", media_count=2))
                db.add(FavoriteFolder(session_id=sid_b, media_id=9102, title="乙私密收藏夹", media_count=5))

                db.add(
                    SRSRecord(
                        session_id=sid_a,
                        node_id=99001,
                        next_review_date=now - timedelta(hours=1),
                        easiness_factor=2.5,
                        repetitions=1,
                        interval_days=1,
                    )
                )
                db.add(
                    SRSRecord(
                        session_id=sid_a,
                        node_id=99002,
                        next_review_date=now + timedelta(days=5),
                        easiness_factor=2.5,
                        repetitions=2,
                        interval_days=6,
                    )
                )

                db.add(
                    KnowledgeNode(
                        name="隔离测试主题X",
                        normalized_name="隔离测试主题x",
                        node_type="topic",
                        session_id=sid_a,
                        owner_mid=mid_a,
                        source_count=3,
                    )
                )
                db.add(
                    KnowledgeNode(
                        name="隔离测试主题X",
                        normalized_name="隔离测试主题x",
                        node_type="topic",
                        session_id=sid_b,
                        owner_mid=mid_b,
                        source_count=1,
                    )
                )
                await db.commit()

            return sid_a

        sid_a = asyncio.run(_seed_and_check())
        client = TestClient(app)

        comp_resp = client.get(f"/compile/result/BV_TEST_OWNER_MID_1?session_id={sid_a}")
        self.assertEqual(comp_resp.status_code, 200)
        self.assertEqual(comp_resp.json()["video"]["title"], "测试数据隔离视频")

        prof_resp = client.get(f"/api/profile?session_id={sid_a}")
        self.assertEqual(prof_resp.status_code, 200)
        prof = prof_resp.json()
        topic_names = [t["name"] for t in prof["dimensions"]["interest"]["detail"]["topics"]]
        self.assertIn("甲专属收藏夹", topic_names)
        self.assertNotIn("乙私密收藏夹", topic_names)
        self.assertEqual(prof["dimensions"]["mastery"]["detail"]["due_today"], 1)

        topics_resp = client.get(f"/tree/topics?session_id={sid_a}")
        self.assertEqual(topics_resp.status_code, 200)
        names = [t["name"] for t in topics_resp.json()]
        self.assertIn("隔离测试主题X", names)

    def test_agent_ask_save_history_false_skips_conversation_persistence(self):
        async def _prep():
            sid = "test_agent_no_hist_1"
            async with get_db_context() as db:
                if await db.get(UserSession, sid) is None:
                    db.add(
                        UserSession(
                            session_id=sid,
                            bili_mid=derive_isolated_owner_mid(f"user:{sid}"),
                            bili_uname="不落库测试",
                            is_valid=True,
                        )
                    )
                    await db.commit()
            return sid

        sid = asyncio.run(_prep())
        client = TestClient(app)

        with patch("app.routers.agent.KnowledgeAgent.run", new=AsyncMock(return_value={"answer": "建议先休息", "citations": [], "steps": []})):
            resp = client.post(
                "/agent/ask",
                json={"question": "今日天气穿搭建议", "session_id": sid, "save_history": False},
            )
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.json()["conversation_id"], 0)

        convs = client.get(f"/agent/conversations?session_id={sid}")
        self.assertEqual(convs.status_code, 200)
        self.assertEqual(convs.json()["conversations"], [])


if __name__ == "__main__":
    unittest.main()

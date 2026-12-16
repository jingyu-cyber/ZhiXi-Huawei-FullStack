"""成员 A (A3 + A4) 回归测试：小红书 xsec_token/Cookie、剪藏入库与 /qa 检索、真机配对与小艺真实知识库联调。"""
import asyncio
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.database import get_db_context, init_db
from app.main import app
from app.models import (
    KnowledgeNode,
    SRSRecord,
    Segment,
    UserCollection,
    UserSession,
    VideoCache,
)
from app.services.xiaohongshu import XiaohongshuService
from app.utils import derive_isolated_owner_mid


class MemberAA3A4Tests(unittest.TestCase):
    SID_A = "test_a3a4_sess_alpha"
    SID_B = "test_a3a4_sess_beta"
    CLIP_KEY_TITLE = "小红书剪藏测试_Transformer注意力机制A3"

    @classmethod
    def setUpClass(cls):
        asyncio.run(init_db())

        async def _seed():
            mid_a = derive_isolated_owner_mid(f"user:{cls.SID_A}")
            mid_b = derive_isolated_owner_mid(f"user:{cls.SID_B}")
            now = datetime.now(timezone.utc).replace(tzinfo=None)
            async with get_db_context() as db:
                for sid, mid, uname in ((cls.SID_A, mid_a, "同学甲"), (cls.SID_B, mid_b, "同学乙")):
                    if await db.get(UserSession, sid) is None:
                        db.add(UserSession(session_id=sid, bili_mid=mid, bili_uname=uname, is_valid=True))
                node = KnowledgeNode(
                    name="多头注意力机制A4",
                    normalized_name="多头注意力机制a4",
                    node_type="concept",
                    definition="Multi-Head Attention 将查询键值投影到多个子空间并行计算注意力。",
                    session_id=cls.SID_A,
                    owner_mid=mid_a,
                    source_count=2,
                )
                db.add(node)
                await db.flush()
                db.add(
                    SRSRecord(
                        session_id=cls.SID_A,
                        node_id=node.id,
                        next_review_date=now - timedelta(hours=2),
                        easiness_factor=2.5,
                        repetitions=1,
                        interval_days=1,
                    )
                )
                await db.commit()

        asyncio.run(_seed())

    @classmethod
    def tearDownClass(cls):
        async def _cleanup():
            async with get_db_context() as db:
                for sid in (cls.SID_A, cls.SID_B):
                    await db.execute(delete(SRSRecord).where(SRSRecord.session_id == sid))
                    await db.execute(delete(KnowledgeNode).where(KnowledgeNode.session_id == sid))
                    await db.execute(delete(Segment).where(Segment.session_id == sid))
                    await db.execute(delete(UserCollection).where(UserCollection.session_id == sid))
                    await db.execute(delete(VideoCache).where(VideoCache.session_id == sid))
                    await db.execute(delete(UserSession).where(UserSession.session_id == sid))
                await db.commit()

        asyncio.run(_cleanup())

    def test_xiaohongshu_preserves_xsec_token_and_cookie(self):
        async def _run():
            xhs = XiaohongshuService(cookie="a1=xyz; web_session=secret")
            try:
                self.assertEqual(xhs.client.headers.get("Cookie"), "a1=xyz; web_session=secret")
                captured_urls: list[str] = []

                async def _fake_get(url, *args, **kwargs):
                    captured_urls.append(str(url))
                    resp = MagicMock()
                    resp.status_code = 200
                    resp.text = '<meta property="og:title" content="测试笔记标题"><meta name="description" content="正文测试描述">'
                    resp.url = url
                    return resp

                xhs.client.get = _fake_get  # type: ignore[method-assign]
                full = "https://www.xiaohongshu.com/explore/65a1b2c3d4e5f60708090a0b?xsec_token=AB123456&xsec_source=pc_feed"
                note = await xhs.fetch_note("65a1b2c3d4e5f60708090a0b", full_url=full)
                self.assertIsNotNone(note)
                self.assertEqual(captured_urls[0], full)
            finally:
                await xhs.close()

        asyncio.run(_run())

    def test_import_clip_persists_and_is_searchable_with_isolation(self):
        client = TestClient(app)
        fake_extractor = MagicMock()
        fake_extractor.extract_from_segments = AsyncMock(return_value={"entities": [], "relations": []})
        fake_rag = MagicMock()
        fake_rag.delete_video = MagicMock()
        fake_rag.add_video_content = MagicMock(return_value=1)
        fake_rag.search = MagicMock(return_value=[])

        with (
            patch("app.routers.knowledge.get_extractor", return_value=fake_extractor),
            patch("app.routers.knowledge.get_rag_service", return_value=fake_rag),
            patch("app.routers.search.get_shared_rag_service", return_value=fake_rag),
        ):
            resp = client.post(
                "/knowledge/import-clip",
                json={
                    "platform": "xiaohongshu",
                    "title": self.CLIP_KEY_TITLE,
                    "content": "自注意力机制通过缩放点积计算 Token 间关联权重，核心公式为 softmax(QK^T / sqrt(d_k))V。",
                    "source_url": "https://www.xiaohongshu.com/explore/demo123",
                    "session_id": self.SID_A,
                },
            )
            self.assertEqual(resp.status_code, 200, resp.text)
            body = resp.json()
            self.assertTrue(body["source_id"].startswith("clip_xiao_"))
            self.assertGreaterEqual(body["segment_count"], 1)

            # 同账号立即可在 /search 搜到视频与命中片段
            sr_a = client.get("/search", params={"q": "缩放点积", "type": "all", "session_id": self.SID_A})
            self.assertEqual(sr_a.status_code, 200, sr_a.text)
            sa = sr_a.json()
            self.assertGreaterEqual(len(sa["videos"]), 1)
            self.assertGreaterEqual(len(sa["segments"]), 1)
            self.assertIn("缩放点积", sa["segments"][0]["content_preview"])

            # 另一独立账号不可搜到同学甲剪藏的内容
            sr_b = client.get("/search", params={"q": "缩放点积", "type": "all", "session_id": self.SID_B})
            self.assertEqual(sr_b.status_code, 200)
            sb = sr_b.json()
            self.assertEqual(len(sb["videos"]), 0)
            self.assertEqual(len(sb["segments"]), 0)

    def test_harmony_pairing_and_celia_real_knowledge_grounding(self):
        client = TestClient(app)

        pair_res = client.post(
            "/harmony/pair/create",
            json={"session_id": self.SID_A, "device_type": "phone", "origin": "http://127.0.0.1:3000"},
        )
        self.assertEqual(pair_res.status_code, 200, pair_res.text)
        pair_data = pair_res.json()
        pair_code = pair_data["pair_code"]
        self.assertEqual(len(pair_code), 6)
        self.assertTrue(pair_data["qrcode_image_base64"].startswith("data:image/png;base64,"))

        save_res = client.post(
            "/harmony/continuation/state",
            json={
                "session_id": self.SID_A,
                "source_device": "web",
                "target_device": "phone",
                "route": "/plan",
                "active_topic": "多头注意力机制A4",
                "due_count": 1,
                "summary": "推送至手机端复习注意力机制",
            },
        )
        self.assertEqual(save_res.status_code, 200)

        poll_res = client.get(f"/harmony/pair/{pair_code}", params={"device": "phone", "label": "我的华为手机"})
        self.assertEqual(poll_res.status_code, 200, poll_res.text)
        poll = poll_res.json()
        self.assertEqual(poll["state"]["active_topic"], "多头注意力机制A4")
        self.assertTrue(any(d["device_type"] == "phone" for d in poll["online_devices"]))
        self.assertTrue(any(d["name"] == "多头注意力机制A4" for d in poll["due_items_preview"]))

        # 小艺 A2A（屏蔽外部网络以测真实数据库知识库挂载）
        with patch("app.routers.huawei.check_system_capabilities", return_value={"llm_ready": False, "llm_provider": "huawei_maas", "huawei_maas_model": "openpangu-2.0-pro"}):
            celia_res = client.post(
                "/huawei/celia/invoke",
                json={"query": "帮我复习多头注意力机制A4", "session_id": self.SID_A, "device_type": "phone"},
            )
            self.assertEqual(celia_res.status_code, 200, celia_res.text)
            celia = celia_res.json()
            self.assertGreaterEqual(celia["grounded_stats"]["total_nodes"], 1)
            self.assertGreaterEqual(celia["grounded_stats"]["due_count"], 1)
            self.assertIn("多头注意力机制A4", celia["answer"])


if __name__ == "__main__":
    unittest.main()

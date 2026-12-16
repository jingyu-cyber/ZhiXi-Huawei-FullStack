"""A4 / 契约 C3 测试：同主题干扰项过滤噪音、数据库题库持久化恢复、答错返回原片时间窗。"""
import asyncio
import unittest
from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app.database import get_db_context, init_db
from app.main import app
from app.models import (
    ActiveGameChallenge,
    GameScore,
    KnowledgeNode,
    NodeSegmentLink,
    Segment,
    UserSession,
    VideoCache,
)
from app.routers.game import _select_distractors, active_challenges
from app.utils import derive_isolated_owner_mid


class GameQualityAndRemediationTests(unittest.TestCase):
    SID = "unit_game_quality_a4"
    OTHER_SID = "unit_game_quality_other"
    BVID = "BV_UNIT_GAME_A4"

    @classmethod
    def setUpClass(cls):
        asyncio.run(init_db())

        async def _seed():
            mid = derive_isolated_owner_mid(f"user:{cls.SID}")
            other_mid = derive_isolated_owner_mid(f"user:{cls.OTHER_SID}")
            now = datetime.now(timezone.utc).replace(tzinfo=None)
            async with get_db_context() as db:
                await db.execute(delete(ActiveGameChallenge).where(ActiveGameChallenge.session_id.in_([cls.SID, cls.OTHER_SID])))
                await db.execute(delete(GameScore).where(GameScore.session_id.in_([cls.SID, cls.OTHER_SID])))
                await db.execute(delete(NodeSegmentLink).where(NodeSegmentLink.owner_mid == mid))
                await db.execute(delete(Segment).where(Segment.owner_mid == mid))
                await db.execute(delete(KnowledgeNode).where(KnowledgeNode.owner_mid == mid))
                await db.execute(delete(VideoCache).where(VideoCache.bvid == cls.BVID, VideoCache.data_owner_mid == mid))

                if await db.get(UserSession, cls.SID) is None:
                    db.add(UserSession(session_id=cls.SID, bili_mid=mid, bili_uname="自测同学", is_valid=True))
                if await db.get(UserSession, cls.OTHER_SID) is None:
                    db.add(UserSession(session_id=cls.OTHER_SID, bili_mid=other_mid, bili_uname="旁观同学", is_valid=True))

                db.add(
                    VideoCache(
                        bvid=cls.BVID,
                        title="古典密码学实战解析",
                        content="凯撒密码、栅栏密码、维吉尼亚密码与仿射密码的核心原理讲解。",
                        session_id=cls.SID,
                        owner_mid=888777666,
                        data_owner_mid=mid,
                        source_type="bilibili",
                    )
                )
                seg = Segment(
                    video_bvid=cls.BVID,
                    segment_index=0,
                    start_time=45.0,
                    end_time=92.0,
                    raw_text="古典密码主要通过代换与置换规则对明文进行编码。",
                    session_id=cls.SID,
                    owner_mid=mid,
                )
                db.add(seg)
                await db.flush()

                concepts = [
                    ("凯撒密码", "将明文字母按固定位移循环替换的古典代换密码。", 0.92),
                    ("栅栏密码", "按固定栏数分组交叉重排明文位置的置换密码。", 0.91),
                    ("维吉尼亚密码", "利用多表循环密钥位移抵御单表频率分析的密码。", 0.90),
                    ("仿射密码", "结合线性同余方程对字母编号进行乘法与加法变换的密码。", 0.89),
                    ("中国传统女性服饰", "清代汉族女子与满族宫廷服饰穿搭文化介绍。", 0.95),
                    ("进口口红", "美妆穿搭测评中的口红色号选择技巧。", 0.95),
                ]
                for name, definition, conf in concepts:
                    node = KnowledgeNode(
                        node_type="concept",
                        name=name,
                        normalized_name=name.lower(),
                        definition=definition,
                        confidence=conf,
                        source_count=3,
                        session_id=cls.SID,
                        owner_mid=mid,
                        created_at=now,
                        updated_at=now,
                    )
                    db.add(node)
                    await db.flush()
                    db.add(
                        NodeSegmentLink(
                            node_id=node.id,
                            segment_id=seg.id,
                            video_bvid=cls.BVID,
                            relation="explains",
                            confidence=0.9,
                            session_id=cls.SID,
                            owner_mid=mid,
                        )
                    )
                await db.commit()

        asyncio.run(_seed())

    @classmethod
    def tearDownClass(cls):
        async def _cleanup():
            mid = derive_isolated_owner_mid(f"user:{cls.SID}")
            other_mid = derive_isolated_owner_mid(f"user:{cls.OTHER_SID}")
            async with get_db_context() as db:
                await db.execute(delete(ActiveGameChallenge).where(ActiveGameChallenge.session_id.in_([cls.SID, cls.OTHER_SID])))
                await db.execute(delete(GameScore).where(GameScore.session_id.in_([cls.SID, cls.OTHER_SID])))
                await db.execute(delete(NodeSegmentLink).where(NodeSegmentLink.owner_mid == mid))
                await db.execute(delete(Segment).where(Segment.owner_mid == mid))
                await db.execute(delete(KnowledgeNode).where(KnowledgeNode.owner_mid == mid))
                await db.execute(delete(VideoCache).where(VideoCache.bvid == cls.BVID, VideoCache.data_owner_mid == mid))
                await db.execute(delete(UserSession).where(UserSession.session_id.in_([cls.SID, cls.OTHER_SID])))
                await db.commit()

        asyncio.run(_cleanup())

    def test_same_topic_distractor_selection(self):
        target = {"name": "凯撒密码", "definition": "将明文字母按固定位移循环替换的古典代换密码。"}
        nodes = [
            (1, target),
            (2, {"name": "栅栏密码", "definition": "按固定栏数分组交叉重排明文位置的置换密码。"}),
            (3, {"name": "维吉尼亚密码", "definition": "利用多表循环密钥位移抵御单表频率分析的密码。"}),
            (4, {"name": "仿射密码", "definition": "结合线性同余方程进行线性加密的密码。"}),
            (5, {"name": "二部图匹配", "definition": "在二分图中求解互不交顶点的最大边集。"}),
            (6, {"name": "中国传统女性服饰", "definition": "清代汉族女子与满族宫廷服饰穿搭。"}),
        ]
        distractors = _select_distractors(1, target, nodes, count=3)
        self.assertEqual(len(distractors), 3)
        for d in distractors:
            self.assertNotIn("服饰", d)
            self.assertNotIn("二分图", d)

    def test_challenge_db_persistence_and_remediation_segment(self):
        with TestClient(app) as client:
            res = client.get("/game/challenge", params={"session_id": self.SID})
            self.assertEqual(res.status_code, 200, res.text)
            payload = res.json()
            self.assertFalse(payload.get("empty"))
            self.assertNotIn("服饰", payload["node_a"]["name"])
            self.assertNotIn("口红", payload["node_a"]["name"])
            for opt_text in payload["option_labels"].values():
                self.assertNotIn("服饰", opt_text)
                self.assertNotIn("口红", opt_text)

            node_id = payload["node_a"]["id"]
            correct_label = payload["correct_option"]
            wrong_label = next(lbl for lbl in payload["options"] if lbl != correct_label)

            # 模拟后端进程重启：清空内存 active_challenges，依赖 ActiveGameChallenge 表恢复
            active_challenges.clear()

            ans = client.post(
                "/game/answer",
                json={
                    "session_id": self.SID,
                    "node_a_id": node_id,
                    "node_b_id": 0,
                    "answer": wrong_label,
                },
            )
            self.assertEqual(ans.status_code, 200, ans.text)
            ans_data = ans.json()
            self.assertFalse(ans_data["correct"])
            self.assertEqual(ans_data["correct_answer_label"], correct_label)
            self.assertTrue(ans_data["correct_answer"])
            rem = ans_data.get("remediation_segment")
            self.assertIsInstance(rem, dict, f"Expected remediation_segment, got {ans_data}")
            self.assertEqual(rem["bvid"], self.BVID)
            self.assertEqual(rem["title"], "古典密码学实战解析")
            self.assertEqual(rem["start_time"], 45.0)
            self.assertEqual(rem["end_time"], 92.0)

            # 确认跨账号提交不会泄露原片信息
            cross_ans = client.post(
                "/game/answer",
                json={
                    "session_id": self.OTHER_SID,
                    "node_a_id": node_id,
                    "node_b_id": 0,
                    "answer": wrong_label,
                },
            )
            self.assertEqual(cross_ans.status_code, 200)
            self.assertIsNone(cross_ans.json().get("remediation_segment"))


if __name__ == "__main__":
    unittest.main()

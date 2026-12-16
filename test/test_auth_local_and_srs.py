"""契约 C1/C2 测试：本地注册/登录与 SRS 参数校验/跨账号隔离。"""
import asyncio
import unittest
from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.database import get_db_context, init_db
from app.main import app
from app.models import KnowledgeNode, LocalAccount, SRSRecord, UserSession
from app.utils import derive_isolated_owner_mid


class LocalAuthAndSrsValidationTests(unittest.TestCase):
    USER_A = "unit_local_alpha_a3"
    USER_B = "unit_local_beta_a3"
    PASS_A = "Passw0rd!Alpha"
    PASS_B = "Passw0rd!Beta"
    CREATED_NODE_ID = None

    @classmethod
    def setUpClass(cls):
        asyncio.run(init_db())

        async def _clean_before():
            mid_a = derive_isolated_owner_mid(f"local:{cls.USER_A}")
            mid_b = derive_isolated_owner_mid(f"local:{cls.USER_B}")
            async with get_db_context() as db:
                await db.execute(delete(LocalAccount).where(LocalAccount.username.in_([cls.USER_A, cls.USER_B])))
                await db.execute(delete(UserSession).where(UserSession.bili_mid.in_([mid_a, mid_b])))
                await db.execute(delete(KnowledgeNode).where(KnowledgeNode.owner_mid.in_([mid_a, mid_b])))
                await db.commit()

        asyncio.run(_clean_before())

    @classmethod
    def tearDownClass(cls):
        async def _cleanup():
            mid_a = derive_isolated_owner_mid(f"local:{cls.USER_A}")
            mid_b = derive_isolated_owner_mid(f"local:{cls.USER_B}")
            async with get_db_context() as db:
                if cls.CREATED_NODE_ID:
                    await db.execute(delete(SRSRecord).where(SRSRecord.node_id == cls.CREATED_NODE_ID))
                    await db.execute(delete(KnowledgeNode).where(KnowledgeNode.id == cls.CREATED_NODE_ID))
                await db.execute(delete(LocalAccount).where(LocalAccount.username.in_([cls.USER_A, cls.USER_B])))
                await db.execute(delete(UserSession).where(UserSession.bili_mid.in_([mid_a, mid_b])))
                await db.commit()

        asyncio.run(_cleanup())

    def test_register_login_and_srs_validation(self):
        with TestClient(app) as client:
            # 1. 注册账号 A & 重复注册拦截 (409)
            reg_a = client.post("/auth/register", json={"username": self.USER_A, "password": self.PASS_A})
            self.assertEqual(reg_a.status_code, 200, reg_a.text)
            data_a = reg_a.json()
            self.assertTrue(data_a["session_id"])
            self.assertEqual(data_a["user_info"]["uname"], self.USER_A)
            self.assertEqual(data_a["user_info"]["provider"], "local")
            mid_a = data_a["user_info"]["mid"]
            self.assertLess(mid_a, 0)

            dup = client.post("/auth/register", json={"username": self.USER_A, "password": self.PASS_A})
            self.assertEqual(dup.status_code, 409)

            # 2. 错误密码/不存在用户登录拦截 (401)
            bad_pw = client.post("/auth/login", json={"username": self.USER_A, "password": "wrong-password"})
            self.assertEqual(bad_pw.status_code, 401)
            bad_user = client.post("/auth/login", json={"username": "no_such_user_xyz", "password": self.PASS_A})
            self.assertEqual(bad_user.status_code, 401)

            # 3. 正确登录延续同一 owner_mid
            login_a = client.post("/auth/login", json={"username": self.USER_A, "password": self.PASS_A})
            self.assertEqual(login_a.status_code, 200)
            login_data = login_a.json()
            self.assertEqual(login_data["user_info"]["mid"], mid_a)
            sess_a = login_data["session_id"]

            # 注册账号 B 用于跨账号越权测试
            reg_b = client.post("/auth/register", json={"username": self.USER_B, "password": self.PASS_B})
            self.assertEqual(reg_b.status_code, 200)
            sess_b = reg_b.json()["session_id"]

            # 4. 为账号 A 写入一个知识点
            async def _seed_node() -> int:
                now = datetime.now(timezone.utc).replace(tzinfo=None)
                async with get_db_context() as db:
                    node = KnowledgeNode(
                        node_type="concept",
                        name="本地隔离测试节点",
                        normalized_name="本地隔离测试节点",
                        definition="验证本地账号与 SRS 隔离的测试概念。",
                        session_id=sess_a,
                        owner_mid=mid_a,
                        created_at=now,
                        updated_at=now,
                    )
                    db.add(node)
                    await db.commit()
                    await db.refresh(node)
                    return node.id

            node_id = asyncio.run(_seed_node())
            self.__class__.CREATED_NODE_ID = node_id

            # 5. SRS quality 越界返回 422
            too_high = client.post("/srs/review", json={"session_id": sess_a, "node_id": node_id, "quality": 99})
            self.assertEqual(too_high.status_code, 422)
            too_low = client.post("/srs/review", json={"session_id": sess_a, "node_id": node_id, "quality": -1})
            self.assertEqual(too_low.status_code, 422)

            # 6. 账号 B 越权复习账号 A 节点返回 404
            cross = client.post("/srs/review", json={"session_id": sess_b, "node_id": node_id, "quality": 4})
            self.assertEqual(cross.status_code, 404)

            # 7. 账号 A 正常复习返回 200
            ok = client.post("/srs/review", json={"session_id": sess_a, "node_id": node_id, "quality": 4})
            self.assertEqual(ok.status_code, 200, ok.text)

            # 8. 未注册/失效 session_id 调用 /api/profile、/favorites/local-videos、/tree/* 不得泄露全库数据
            blank_sid = "nonexistent_expired_session_xyz"
            blank_prof = client.get("/api/profile", params={"session_id": blank_sid})
            self.assertEqual(blank_prof.status_code, 200, blank_prof.text)
            bp = blank_prof.json()
            self.assertEqual(bp["dimensions"]["activity"]["detail"]["compiled_videos"], 0)
            self.assertEqual(bp["dimensions"]["activity"]["detail"]["collections"], 0)
            self.assertEqual(bp["dimensions"]["breadth"]["detail"]["knowledge_nodes"], 0)
            self.assertEqual(bp["composite_score"], 0.0)

            blank_lv = client.get("/favorites/local-videos", params={"session_id": blank_sid})
            self.assertEqual(blank_lv.status_code, 200)
            self.assertEqual(blank_lv.json().get("videos"), [])
            self.assertEqual(blank_lv.json().get("pagination", {}).get("total"), 0)

            blank_topics = client.get("/tree/topics", params={"session_id": blank_sid})
            self.assertEqual(blank_topics.status_code, 200)
            self.assertEqual(blank_topics.json(), [])

            blank_stats = client.get("/tree/stats", params={"session_id": blank_sid})
            self.assertEqual(blank_stats.status_code, 200)
            self.assertEqual(blank_stats.json().get("total_nodes"), 0)

            blank_review = client.post(
                f"/tree/node/{node_id}/review",
                params={"action": "approve", "session_id": blank_sid},
            )
            self.assertEqual(blank_review.status_code, 404)

            blank_segs = client.get(
                f"/tree/node/{node_id}/segments",
                params={"session_id": blank_sid},
            )
            self.assertEqual(blank_segs.status_code, 200)
            self.assertEqual(blank_segs.json(), [])

            # 9. 对话历史 IDOR 越权拦截（用户 B 无法读取/删除用户 A 对话）
            conv_create = client.post("/chat/conversations", params={"session_id": sess_a, "title": "账号A私密对话"})
            self.assertEqual(conv_create.status_code, 200, conv_create.text)
            conv_id = conv_create.json()["id"]
            self.assertEqual(client.get(f"/chat/conversations/{conv_id}", params={"session_id": sess_a}).status_code, 200)
            self.assertEqual(client.get(f"/chat/conversations/{conv_id}", params={"session_id": sess_b}).status_code, 404)
            self.assertEqual(client.delete(f"/chat/conversations/{conv_id}", params={"session_id": sess_b}).status_code, 404)
            self.assertEqual(client.delete(f"/chat/conversations/{conv_id}", params={"session_id": sess_a}).status_code, 200)


if __name__ == "__main__":
    unittest.main()

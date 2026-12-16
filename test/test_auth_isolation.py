"""华为账号数据隔离、历史会话自愈与 B 站 UID 解耦回归测试。"""
import unittest
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from fastapi.testclient import TestClient

from app.database import Base, get_db
from app.main import app
from app.models import (
    UserSession,
    VideoCache,
    UserCollection,
    KnowledgeNode,
    MemoryNode,
    Concept,
)
from app.routers.auth import login_sessions
from app.utils import derive_isolated_owner_mid, extract_bili_uid, resolve_owner_mid


class AuthIsolationUnitTest(unittest.TestCase):
    def test_derive_isolated_owner_mid_is_negative_stable_and_distinct(self):
        mid1 = derive_isolated_owner_mid("huawei:hid72764299")
        mid2 = derive_isolated_owner_mid("huawei:hid72764299")
        mid3 = derive_isolated_owner_mid("huawei:hid88888888")

        self.assertEqual(mid1, mid2)
        self.assertNotEqual(mid1, 0)
        self.assertLess(mid1, -99_999)
        self.assertNotEqual(mid1, mid3)

    def test_extract_bili_uid_never_uses_negative_isolated_id(self):
        self.assertEqual(
            extract_bili_uid({}, {"mid": -123456, "uname": "hid72764299"}),
            0,
        )
        self.assertEqual(
            extract_bili_uid(
                {"DedeUserID": "huawei_oauth"},
                {"mid": -123456, "uname": "hid72764299"},
            ),
            0,
        )
        self.assertEqual(
            extract_bili_uid(
                {"SESSDATA": "abc", "DedeUserID": "98765432"},
                {"mid": -123456, "bili_uid": 98765432, "uname": "hid72764299"},
            ),
            98765432,
        )


class AuthIsolationAsyncDBTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        self.SessionLocal = async_sessionmaker(
            self.engine, class_=AsyncSession, expire_on_commit=False
        )

        # Seed demo data (owner_mid = 0) and a legacy buggy Huawei row (bili_mid = 0)
        async with self.SessionLocal() as db:
            db.add(
                UserSession(
                    session_id="demo_session",
                    bili_mid=0,
                    bili_uname="演示用户",
                    dedeuserid="0",
                    is_valid=True,
                )
            )
            db.add(
                UserSession(
                    session_id="huawei_legacy_001",
                    bili_mid=0,
                    bili_uname="hid72764299",
                    dedeuserid="huawei_oauth",
                    is_valid=True,
                )
            )
            db.add(
                UserSession(
                    session_id="huawei_fresh_002",
                    bili_mid=derive_isolated_owner_mid("huawei:hid99999999"),
                    bili_uname="hid99999999",
                    dedeuserid="huawei:hid99999999",
                    is_valid=True,
                )
            )
            db.add(
                VideoCache(
                    bvid="BV1DEMO0001",
                    title="演示视频：离散数学",
                    data_owner_mid=0,
                    session_id="demo_session",
                    is_processed=True,
                    extraction_status="done",
                    knowledge_node_count=12,
                )
            )
            db.add(
                UserCollection(
                    bvid="BV1DEMO0001",
                    title="演示视频：离散数学",
                    owner_mid=0,
                    session_id="demo_session",
                )
            )
            db.add(
                KnowledgeNode(
                    node_type="concept",
                    name="二部图",
                    normalized_name="二部图",
                    owner_mid=0,
                    session_id="demo_session",
                )
            )
            db.add(
                Concept(
                    name="二部图",
                    normalized_name="二部图",
                    owner_mid=0,
                    session_id="demo_session",
                )
            )
            db.add(
                MemoryNode(
                    name="二部图",
                    normalized_name="二部图",
                    owner_mid=0,
                    session_id="demo_session",
                )
            )
            await db.commit()

    async def asyncTearDown(self):
        app.dependency_overrides.clear()
        login_sessions.pop("huawei_legacy_001", None)
        login_sessions.pop("huawei_fresh_002", None)
        login_sessions.pop("demo_session", None)
        await self.engine.dispose()

    async def test_legacy_huawei_row_auto_heals_and_never_sees_demo_data(self):
        async with self.SessionLocal() as db:
            demo_mid = await resolve_owner_mid(db, "demo_session")
            huawei_mid = await resolve_owner_mid(db, "huawei_legacy_001")
            self.assertEqual(demo_mid, 0)
            self.assertIsNotNone(huawei_mid)
            self.assertLess(huawei_mid, 0)

    def test_endpoints_isolate_huawei_from_demo_and_preserve_bili_uid(self):
        async def override_get_db():
            async with self.SessionLocal() as session:
                yield session

        app.dependency_overrides[get_db] = override_get_db
        with TestClient(app) as client:
            # 1) Legacy Huawei session should immediately isolate to 0 videos / 0 nodes
            res_hw = client.get("/auth/restore-state", params={"session_id": "huawei_legacy_001"})
            self.assertEqual(res_hw.status_code, 200, res_hw.text)
            data_hw = res_hw.json()
            self.assertEqual(data_hw["total_compiled"], 0)
            self.assertEqual(data_hw["knowledge_node_count"], 0)
            self.assertEqual(data_hw["memory_node_count"], 0)
            self.assertLess(data_hw["owner_mid"], 0)

            res_tree = client.get("/tree/stats", params={"session_id": "huawei_fresh_002"})
            self.assertEqual(res_tree.status_code, 200, res_tree.text)
            self.assertEqual(res_tree.json().get("total_nodes", 0), 0)

            res_srs = client.get("/srs/due", params={"session_id": "huawei_fresh_002"})
            self.assertEqual(res_srs.status_code, 200, res_srs.text)
            self.assertEqual(len(res_srs.json().get("items", [])), 0)

            res_plat = client.get("/auth/platforms/status", params={"session_id": "huawei_fresh_002"})
            self.assertEqual(res_plat.status_code, 200, res_plat.text)
            bili = next(p for p in res_plat.json()["platforms"] if p["id"] == "bilibili")
            self.assertFalse(bili["connected"])
            self.assertEqual(bili["imported_count"], 0)

            # 2) Demo session still sees its seeded demo data intact
            res_demo = client.get("/auth/restore-state", params={"session_id": "demo_session"})
            self.assertEqual(res_demo.status_code, 200, res_demo.text)
            data_demo = res_demo.json()
            self.assertEqual(data_demo["owner_mid"], 0)
            self.assertEqual(data_demo["total_compiled"], 1)
            self.assertEqual(data_demo["knowledge_node_count"], 1)
            self.assertEqual(data_demo["memory_node_count"], 1)


if __name__ == "__main__":
    unittest.main()

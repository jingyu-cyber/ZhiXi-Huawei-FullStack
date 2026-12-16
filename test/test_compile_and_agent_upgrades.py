"""Regression tests for Stage 1-3 upgrades:
1. VideoCache data_owner_mid isolation + legacy backfill on GET /compile/result/{bvid}
2. LLM multi-provider failover candidates (huawei_maas -> deepseek/openai)
3. Full-DB + client weather context snapshot in build_user_context_snapshot
4. Actionable XiaoXi commands (extract_app_actions + POST /agent/ask)
"""
from __future__ import annotations

import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import KnowledgeNode, SRSRecord, UserSession, VideoCache
from app.routers.auth import login_sessions
from app.services import llm_provider
from app.services.agent import extract_app_actions
from app.services.user_context import build_user_context_snapshot


class TestLLMProviderFailover(unittest.TestCase):
    def test_get_llm_candidates_includes_deepseek_fallback(self):
        with (
            patch.object(settings, "llm_provider", "huawei_maas"),
            patch.object(settings, "huawei_maas_api_key", "hw-key"),
            patch.object(settings, "huawei_maas_base_url", "https://api.modelarts-maas.com/v2"),
            patch.object(settings, "huawei_maas_model", "openpangu-2.1-pro"),
            patch.object(settings, "openai_api_key", ""),
            patch.dict(
                os.environ,
                {
                    "DEEPSEEK_API_KEY": "ds-fallback-key",
                    "DEEPSEEK_BASE_URL": "https://api.deepseek.com",
                    "DEEPSEEK_MODEL": "deepseek-chat",
                },
                clear=False,
            ),
        ):
            candidates = llm_provider.get_llm_candidates()

        self.assertGreaterEqual(len(candidates), 2)
        self.assertEqual(candidates[0][0], "hw-key")
        self.assertIn("deepseek", candidates[1][1])
        self.assertEqual(candidates[1][0], "ds-fallback-key")


class TestActionExtraction(unittest.TestCase):
    def test_extract_app_actions_matches_planets_and_review_sections(self):
        self.assertEqual(extract_app_actions("今天天气怎么样"), [])
        self.assertEqual(extract_app_actions("我有几个待复习"), [])

        rev = extract_app_actions("开始复习")
        self.assertEqual(len(rev), 1)
        self.assertEqual(rev[0]["type"], "navigate")
        self.assertEqual(rev[0]["target"], "/plan?tab=review")

        planet = extract_app_actions("帮我打开知识探索星")
        self.assertEqual(len(planet), 1)
        self.assertEqual(planet[0]["type"], "open_planet")
        self.assertEqual(planet[0]["target"], "knowledge")


class TestCompileAndAgentAsync(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        self.SessionLocal = async_sessionmaker(
            self.engine, class_=AsyncSession, expire_on_commit=False
        )

        self.huawei_mid = -29215249
        self.sess_id = "hw_test_sess"
        self.now = datetime.now(timezone.utc).replace(tzinfo=None)

        async with self.SessionLocal() as db:
            db.add(
                UserSession(
                    session_id=self.sess_id,
                    bili_mid=self.huawei_mid,
                    bili_uname="hid72764299",
                    dedeuserid="huawei_oauth",
                    is_valid=True,
                )
            )
            db.add(
                VideoCache(
                    bvid="BV1BP3CzfEcC",
                    title="计算机网络基础精讲",
                    owner_mid=888123,
                    data_owner_mid=self.huawei_mid,
                    session_id=self.sess_id,
                    extraction_status="done",
                    is_processed=True,
                )
            )
            db.add(
                VideoCache(
                    bvid="BV_LEGACY_HW",
                    title="遗留华为账号视频",
                    owner_mid=self.huawei_mid,
                    data_owner_mid=None,
                    session_id="older_hw_sess",
                    extraction_status="done",
                    is_processed=True,
                )
            )
            node = KnowledgeNode(
                node_type="concept",
                name="TCP 三次握手",
                normalized_name="tcp三次握手",
                definition="建立可靠连接的协议流程",
                owner_mid=self.huawei_mid,
                session_id=self.sess_id,
            )
            db.add(node)
            await db.flush()
            db.add(
                SRSRecord(
                    session_id=self.sess_id,
                    node_id=node.id,
                    next_review_date=self.now - timedelta(hours=1),
                    repetitions=1,
                )
            )
            await db.commit()

        login_sessions[self.sess_id] = {
            "mid": self.huawei_mid,
            "uname": "hid72764299",
            "sessdata": "",
            "dedeuserid": "huawei_oauth",
            "user_info": {"mid": self.huawei_mid, "uname": "hid72764299"},
        }

        async def _override_get_db():
            async with self.SessionLocal() as s:
                yield s

        app.dependency_overrides[get_db] = _override_get_db
        self._client = TestClient(app)

    async def asyncTearDown(self):
        app.dependency_overrides.clear()
        login_sessions.pop(self.sess_id, None)
        await self.engine.dispose()

    async def test_compile_result_returns_200_for_huawei_owner_and_backfills_legacy(self):
        resp_new = self._client.get(
            "/compile/result/BV1BP3CzfEcC",
            params={"session_id": self.sess_id},
        )
        self.assertEqual(resp_new.status_code, 200)
        self.assertEqual(resp_new.json()["video"]["bvid"], "BV1BP3CzfEcC")

        resp_legacy = self._client.get(
            "/compile/result/BV_LEGACY_HW",
            params={"session_id": self.sess_id},
        )
        self.assertEqual(resp_legacy.status_code, 200)
        self.assertEqual(resp_legacy.json()["video"]["title"], "遗留华为账号视频")

    async def test_user_context_snapshot_aggregates_db_and_weather(self):
        async with self.SessionLocal() as db:
            text, snap = await build_user_context_snapshot(
                db,
                self.sess_id,
                {
                    "local_time": "15:20",
                    "period": "下午",
                    "current_path": "/buddy",
                    "weather": {"city": "北京", "temp": 14, "condition": "晴", "humidity": 40, "wind": "10 km/h"},
                },
            )
        self.assertGreaterEqual(snap["videos"]["total"], 1)
        self.assertEqual(snap["srs"]["due_count"], 1)
        self.assertIn("北京天气：晴 14°C", text)
        self.assertIn("TCP 三次握手", text)
        self.assertIn("今日到期 1 张", text)

    async def test_agent_ask_injects_context_and_returns_actions(self):
        captured_messages = []

        class _FakeCompletions:
            async def create(self, **kwargs):
                captured_messages.append(kwargs.get("messages", []))
                return SimpleNamespace(
                    choices=[
                        SimpleNamespace(
                            finish_reason="stop",
                            message=SimpleNamespace(content="北京今天晴 14°C，你目前有 1 个知识点待复习，正在为你进入复习区块。", tool_calls=None),
                        )
                    ]
                )

        class _FakeAsyncOpenAI:
            def __init__(self, *args, **kwargs):
                self.api_key = kwargs.get("api_key", "k")
                self.base_url = kwargs.get("base_url", "https://api.deepseek.com/v1")
                self.chat = SimpleNamespace(completions=_FakeCompletions())

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

        with (
            patch("app.services.agent.get_llm_candidates", return_value=[("k", "https://api.deepseek.com/v1", "deepseek-chat", {})]),
            patch("app.services.agent.AsyncOpenAI", _FakeAsyncOpenAI),
        ):
            resp = self._client.post(
                "/agent/ask",
                json={
                    "question": "帮我开始复习",
                    "session_id": self.sess_id,
                    "save_history": False,
                    "client_context": {
                        "local_time": "15:25",
                        "weather": {"city": "北京", "temp": 14, "condition": "晴"},
                    },
                },
            )

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(captured_messages)
        system_prompt = captured_messages[0][0]["content"]
        self.assertIn("北京天气：晴 14°C", system_prompt)
        self.assertIn("TCP 三次握手", system_prompt)
        self.assertTrue(
            any(a.get("type") == "navigate" and a.get("target") == "/plan?tab=review" for a in body.get("actions", []))
        )


if __name__ == "__main__":
    unittest.main()

"""Regression tests for universal LLM failover across llm_provider, huawei A2A, learning_path, graph_rag, extractor."""
from __future__ import annotations

import asyncio
import json
import os
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi.testclient import TestClient

from app.main import app
from app.routers.learning_path import _generate_conceptual_path
from app.services import llm_provider


class TestUniversalFailover(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def test_chat_complete_with_failover_switches_to_secondary(self):
        class _FailoverOpenAI:
            def __init__(self, api_key="", base_url="", timeout=30.0):
                self.api_key = api_key
                self.chat = SimpleNamespace(completions=self)

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def create(self, **kwargs):
                if self.api_key == "hw-bad":
                    raise RuntimeError("403 ModelArts.81004")
                return SimpleNamespace(
                    choices=[SimpleNamespace(message=SimpleNamespace(content="failover-ok"))]
                )

        with (
            patch(
                "app.services.llm_provider.get_llm_candidates",
                return_value=[
                    ("hw-bad", "https://api.modelarts-maas.com/v2", "openpangu-2.1-pro", {}),
                    ("ds-good", "https://api.deepseek.com/v1", "deepseek-chat", {}),
                ],
            ),
            patch("app.services.llm_provider.AsyncOpenAI", _FailoverOpenAI),
        ):
            text, provider, model = asyncio.run(
                llm_provider.chat_complete_with_failover([{"role": "user", "content": "hi"}])
            )

        self.assertEqual(text, "failover-ok")
        self.assertEqual(provider, "deepseek")
        self.assertEqual(model, "deepseek-chat")

    def test_celia_invoke_uses_failover_and_returns_real_provider(self):
        class _FailoverOpenAI:
            def __init__(self, api_key="", base_url="", timeout=30.0):
                self.api_key = api_key
                self.chat = SimpleNamespace(completions=self)

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def create(self, **kwargs):
                if self.api_key == "hw-bad":
                    raise RuntimeError("403 ModelArts.81004")
                return SimpleNamespace(
                    choices=[SimpleNamespace(message=SimpleNamespace(content="小艺已联动知析知识库，今天建议优先复习。"))]
                )

        with (
            patch(
                "app.routers.huawei.check_system_capabilities",
                return_value={"llm_ready": True, "llm_provider": "huawei_maas", "huawei_maas_model": "openpangu-2.1-pro"},
            ),
            patch(
                "app.services.llm_provider.get_llm_candidates",
                return_value=[
                    ("hw-bad", "https://api.modelarts-maas.com/v2", "openpangu-2.1-pro", {}),
                    ("ds-good", "https://api.deepseek.com/v1", "deepseek-chat", {}),
                ],
            ),
            patch("app.services.llm_provider.AsyncOpenAI", _FailoverOpenAI),
        ):
            res = self.client.post(
                "/huawei/celia/invoke",
                json={"query": "今天我该复习什么", "session_id": "demo_session", "device_type": "phone"},
            )

        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertEqual(body["status"], "completed")
        self.assertEqual(body["provider"], "deepseek")
        self.assertIn("小艺已联动知析知识库", body["answer"])

    def test_learning_path_conceptual_fails_over_to_secondary_candidate(self):
        valid_path = json.dumps(
            {
                "target": {"name": "计算机网络", "description": "从物理层到应用层"},
                "mode": "standard",
                "steps": [
                    {"step": 1, "title": "OSI模型", "description": "七层架构", "reason": "基础", "difficulty": 1},
                    {"step": 2, "title": "TCP协议", "description": "三次握手", "reason": "核心", "difficulty": 2},
                    {"step": 3, "title": "HTTP协议", "description": "应用传输", "reason": "实战", "difficulty": 3},
                ],
                "summary": "循序渐进掌握网络核心原理。",
            },
            ensure_ascii=False,
        )

        class _FailoverLPClient:
            def __init__(self, api_key="", base_url="", **kwargs):
                self.api_key = api_key
                self.chat = SimpleNamespace(completions=self)

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def create(self, **kwargs):
                if self.api_key == "hw-bad":
                    raise RuntimeError("403 ModelArts.81004")
                return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=valid_path))])

        with (
            patch(
                "app.services.llm_provider.get_llm_candidates",
                return_value=[
                    ("hw-bad", "https://api.modelarts-maas.com/v2", "openpangu-2.1-pro", {}),
                    ("ds-good", "https://api.deepseek.com/v1", "deepseek-chat", {}),
                ],
            ),
            patch("app.routers.learning_path.AsyncOpenAI", _FailoverLPClient),
        ):
            data = asyncio.run(_generate_conceptual_path("计算机网络", "standard"))

        self.assertEqual(data["target"]["name"], "计算机网络")
        self.assertGreaterEqual(len(data["steps"]), 3)


if __name__ == "__main__":
    unittest.main()

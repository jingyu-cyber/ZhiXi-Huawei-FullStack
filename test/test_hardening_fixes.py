"""Regression tests for backend hardening fixes (learning_path fallback, studio SSRF, corrupted upload)."""

import asyncio
import os
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app
from app.routers.learning_path import _generate_conceptual_path
from app.routers.studio import _validate_safe_external_url


class TestHardeningFixes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def test_learning_path_offline_fallback_no_nameerror(self):
        """When LLM raises during conceptual path generation, logger + offline 3-step fallback must succeed."""

        class _FailingClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                raise RuntimeError("simulated upstream timeout")

            async def __aexit__(self, exc_type, exc, tb):
                return False

        with (
            patch("app.services.llm_provider.get_llm_config", return_value=("dummy-key", "https://example.invalid/v1", "test-model")),
            patch("app.services.llm_provider.get_model_name", return_value="test-model"),
            patch("app.services.llm_provider.get_extra_body", return_value={}),
            patch("app.routers.learning_path.AsyncOpenAI", _FailingClient),
        ):
            data = asyncio.run(_generate_conceptual_path("图论基础", "standard"))

        self.assertGreaterEqual(len(data.get("steps", [])), 3)
        self.assertEqual(data["target"]["name"], "图论基础")

    def test_studio_validate_safe_external_url_blocks_ssrf(self):
        """SSRF validator rejects loopback, metadata, RFC1918, and non-http schemes while keeping valid HTTPS."""
        for bad_url in (
            "http://127.0.0.1:8000",
            "http://169.254.169.254/latest/meta-data/",
            "http://10.0.0.1/v1",
            "file:///etc/passwd",
        ):
            with self.subTest(url=bad_url):
                with self.assertRaises(HTTPException) as ctx:
                    _validate_safe_external_url(bad_url)
                self.assertEqual(ctx.exception.status_code, 400)

        self.assertEqual(
            _validate_safe_external_url("https://api.siliconflow.cn/v1/"),
            "https://api.siliconflow.cn/v1",
        )

    def test_corrupted_pdf_upload_returns_400_not_500(self):
        """Uploading corrupted .pdf bytes returns HTTP 400 with clean error detail rather than 500."""
        resp = self.client.post(
            "/studio/literature/upload",
            files={"file": ("broken.pdf", b"%PDF-1.4-corrupted-garbage-bytes", "application/pdf")},
            data={"session_id": "demo_session"},
        )
        self.assertEqual(resp.status_code, 400)
        body = resp.json()
        self.assertIn("detail", body)


if __name__ == "__main__":
    unittest.main()

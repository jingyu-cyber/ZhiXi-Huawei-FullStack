import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.services.huawei_cloud import sign_huawei_sdk_hmac_sha256
from app.services.llm_provider import get_llm_config


class HuaweiCloudMigrationTests(unittest.TestCase):
    def test_sdk_hmac_sha256_signature_headers(self):
        signed = sign_huawei_sdk_hmac_sha256(
            method="POST",
            url="https://sis-ext.cn-north-4.myhuaweicloud.com/v1/proj-123/tts?format=mp3",
            headers={"Content-Type": "application/json"},
            body=b'{"text":"hello"}',
            ak="test_ak",
            sk="test_sk",
            timestamp="20261207T080000Z",
        )
        self.assertEqual(signed["Host"], "sis-ext.cn-north-4.myhuaweicloud.com")
        self.assertEqual(signed["X-Sdk-Date"], "20261207T080000Z")
        self.assertIn("SDK-HMAC-SHA256 Access=test_ak", signed["Authorization"])
        self.assertIn("SignedHeaders=content-type;host;x-sdk-date", signed["Authorization"])

    def test_llm_provider_supports_huawei_maas(self):
        with (
            patch.object(settings, "llm_provider", "huawei_maas"),
            patch.object(settings, "huawei_maas_api_key", "maas-test-key"),
            patch.object(settings, "huawei_maas_base_url", "https://api.modelarts-maas.com/v1"),
            patch.object(settings, "huawei_maas_model", "DeepSeek-V3"),
        ):
            key, base_url, model = get_llm_config()
            self.assertEqual(key, "maas-test-key")
            self.assertEqual(base_url, "https://api.modelarts-maas.com/v1")
            self.assertEqual(model, "DeepSeek-V3")

    def test_system_capabilities_and_celia_a2a_endpoints(self):
        client = TestClient(app)

        caps_resp = client.get("/system/capabilities")
        self.assertEqual(caps_resp.status_code, 200)
        caps = caps_resp.json()
        for field in (
            "llm_ready",
            "llm_provider",
            "rds_ready",
            "redis_ready",
            "obs_ready",
            "ocr_ready",
            "sis_ready",
            "celia_a2a_ready",
            "demo_ready",
            "missing_hints",
            "harmony_native_app_ready",
        ):
            self.assertIn(field, caps)
        self.assertTrue(caps["harmony_native_app_ready"])

        card_resp = client.get("/.well-known/agent.json")
        self.assertEqual(card_resp.status_code, 200)
        card = card_resp.json()
        self.assertEqual(len(card["skills"]), 4)

        a2a_resp = client.post(
            "/celia/a2a/invoke",
            json={"query": "给我安排今天的复习闪卡", "session_id": "demo_session", "device_type": "watch"},
        )
        self.assertEqual(a2a_resp.status_code, 200)
        a2a_data = a2a_resp.json()
        self.assertEqual(a2a_data["status"], "completed")
        self.assertEqual(a2a_data["skill"], "srs_due_review")
        self.assertIn("zhixi://open/", a2a_data["card"]["deep_link"])

    def test_harmony_continuation_and_huawei_oauth_qrcode(self):
        client = TestClient(app)

        save_resp = client.post(
            "/harmony/continuation/state",
            json={
                "session_id": "test_huawei_cont",
                "source_device": "web",
                "target_device": "tablet",
                "route": "/graph",
                "active_topic": "二部图",
                "due_count": 26,
                "summary": "跨端流转测试",
            },
        )
        self.assertEqual(save_resp.status_code, 200)
        get_resp = client.get("/harmony/continuation/state/test_huawei_cont")
        self.assertEqual(get_resp.status_code, 200)
        self.assertTrue(get_resp.json()["found"])
        self.assertEqual(get_resp.json()["state"]["target_device"], "tablet")

        with patch.object(settings, "huawei_oauth_client_id", ""):
            qr_unavail = client.get("/auth/huawei/qrcode")
            self.assertEqual(qr_unavail.status_code, 501)

        with (
            patch.object(settings, "huawei_oauth_client_id", "demo_hw_client"),
            patch.object(settings, "huawei_oauth_redirect_uri", "http://localhost:8000/auth/huawei/callback"),
        ):
            qr_ok = client.get("/auth/huawei/qrcode")
            self.assertEqual(qr_ok.status_code, 200)
            payload = qr_ok.json()
            self.assertTrue(payload["qrcode_image_base64"].startswith("data:image/png;base64,"))
            self.assertTrue(payload["is_localhost_redirect"])
            poll = client.get(f"/auth/huawei/poll/{payload['state']}")
            self.assertEqual(poll.status_code, 200)
            self.assertEqual(poll.json()["status"], "waiting")

        with (
            patch.object(settings, "huawei_oauth_client_id", "demo_hw_client"),
            patch.object(settings, "huawei_oauth_redirect_uri", "http://47.93.38.7/api/proxy/auth/huawei/callback"),
        ):
            qr_pub = client.get("/auth/huawei/qrcode")
            self.assertEqual(qr_pub.status_code, 200)
            self.assertFalse(qr_pub.json()["is_localhost_redirect"])

    def test_celia_bearer_token_and_obs_ocr_validation(self):
        client = TestClient(app)

        with patch.object(settings, "celia_api_token", "super-secret-token"):
            unauth = client.post(
                "/celia/a2a/invoke",
                json={"query": "复习计划", "session_id": "demo_session"},
            )
            self.assertEqual(unauth.status_code, 401)

            wrong = client.post(
                "/celia/a2a/invoke",
                headers={"Authorization": "Bearer wrong-token"},
                json={"query": "复习计划", "session_id": "demo_session"},
            )
            self.assertEqual(wrong.status_code, 401)

            authed = client.post(
                "/celia/a2a/invoke",
                headers={"Authorization": "Bearer super-secret-token"},
                json={"query": "复习计划", "session_id": "demo_session"},
            )
            self.assertEqual(authed.status_code, 200)

        # OBS path traversal & malformed base64 checks
        bad_key = client.post(
            "/huawei/obs/upload",
            json={"object_key": "../etc/passwd", "content_base64": "aGVsbG8="},
        )
        self.assertEqual(bad_key.status_code, 400)

        bad_b64 = client.post(
            "/huawei/obs/upload",
            json={"object_key": "covers/ok.txt", "content_base64": "!!!not-base64!!!"},
        )
        self.assertEqual(bad_b64.status_code, 400)

        # OCR empty payload & data-URI prefix normalization (501 when unconfigured)
        empty_ocr = client.post("/huawei/ocr/extract", json={})
        self.assertEqual(empty_ocr.status_code, 400)

        with patch.object(settings, "huawei_cloud_project_id", ""):
            prefixed_ocr = client.post(
                "/huawei/ocr/extract",
                json={"image_base64": "data:image/png;base64,aGVsbG8="},
            )
            self.assertEqual(prefixed_ocr.status_code, 501)


if __name__ == "__main__":
    unittest.main()

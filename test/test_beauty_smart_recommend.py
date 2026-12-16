"""Unit & API integration tests for /beauty smart recommendation & cross-social search."""
from __future__ import annotations

import json
import os
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi.testclient import TestClient

from app.main import app
from app.routers.beauty import classify_body_shape


class TestBeautySmartRecommend(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def test_classify_body_shape_variants(self):
        pear = classify_body_shape(158, 49, 82, 64, 94)
        self.assertEqual(pear["body_shape"], "梨形身材")
        self.assertEqual(pear["height_tier"], "小个子")

        hourglass = classify_body_shape(168, 55, 90, 62, 91)
        self.assertEqual(hourglass["body_shape"], "沙漏型身材")

        apple = classify_body_shape(164, 66, 92, 86, 94)
        self.assertEqual(apple["body_shape"], "苹果型身材")

        inv = classify_body_shape(172, 60, 96, 68, 88)
        self.assertEqual(inv["body_shape"], "倒三角身材")
        self.assertEqual(inv["height_tier"], "高挑身材")

        bmi_only = classify_body_shape(170, 50)
        self.assertEqual(bmi_only["body_shape"], "纤细轻盈型")

    def test_smart_recommend_returns_diagnosis_keywords_and_social_tutorials(self):
        llm_payload = json.dumps(
            {
                "diagnosis": {
                    "style_persona": "韩系清冷梨形美人",
                    "strengths": ["腰细比例优", "皮肤通透度佳"],
                    "avoid_tips": ["避免过宽臀部褶皱下装"],
                    "summary": "梨形小个子配合圆脸，高腰伞裙与斜向提亮最出彩。",
                },
                "extracted_keywords": [
                    {"keyword": "小个子梨形身材显瘦穿搭", "category": "outfit", "reason": "拉高腰线遮胯"},
                    {"keyword": "圆脸自然伪素颜妆容教程", "category": "makeup", "reason": "斜向修容显脸小"},
                ],
                "styling_plan": {
                    "outfit_tips": ["短款上衣配高腰A字长裙"],
                    "makeup_tips": ["斜向腮红 + 山根提亮"],
                    "hair_tips": ["八字刘海修饰太阳穴与颊侧"],
                },
            },
            ensure_ascii=False,
        )

        class _FakeCompletions:
            async def create(self, **kwargs):
                return SimpleNamespace(
                    choices=[SimpleNamespace(message=SimpleNamespace(content=llm_payload))]
                )

        class _FakeOpenAI:
            def __init__(self, *args, **kwargs):
                self.chat = SimpleNamespace(completions=_FakeCompletions())

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

        class _FakeHttpxClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def get(self, url, params=None, headers=None):
                if "bilibili.com" in url:
                    kw = (params or {}).get("keyword", "")
                    return SimpleNamespace(
                        status_code=200,
                        json=lambda: {
                            "code": 0,
                            "data": {
                                "result": [
                                    {
                                        "bvid": "BV1BEAUTY001",
                                        "title": f"<em class='keyword'>{kw}</em> 保姆级教程",
                                        "author": "穿搭化妆课代表",
                                        "pic": "//i0.hdslb.com/bfs/archive/demo.jpg",
                                        "play": 18500,
                                        "duration": "08:42",
                                        "description": "逐帧拆解技巧",
                                    }
                                ]
                            },
                        },
                    )
                return SimpleNamespace(status_code=200, text="<html></html>")

        with (
            patch(
                "app.routers.beauty.get_llm_candidates",
                return_value=[("fake-key", "https://api.deepseek.com/v1", "deepseek-chat", {})],
            ),
            patch("app.routers.beauty.AsyncOpenAI", _FakeOpenAI),
            patch("app.routers.beauty.httpx.AsyncClient", _FakeHttpxClient),
        ):
            res = self.client.post(
                "/beauty/smart-recommend",
                json={
                    "gender": "female",
                    "height": 158,
                    "weight": 49,
                    "bust": 82,
                    "waist": 64,
                    "hip": 94,
                    "skin_tone": "冷白透亮皮",
                    "face_shape": "圆脸型",
                    "preferences": ["休闲", "优雅"],
                    "custom_preference": "喜欢显瘦韩系日常伪素颜",
                    "scene": "校园上课",
                },
            )

        self.assertEqual(res.status_code, 200, res.text)
        data = res.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["diagnosis"]["body_shape"], "梨形身材")
        self.assertEqual(data["diagnosis"]["style_persona"], "韩系清冷梨形美人")
        self.assertGreaterEqual(len(data["extracted_keywords"]), 2)

        plats = {t["platform"] for t in data["tutorials"]}
        self.assertIn("bilibili", plats)
        self.assertIn("douyin", plats)
        self.assertIn("xiaohongshu", plats)
        bili_items = [t for t in data["tutorials"] if t["platform"] == "bilibili"]
        self.assertNotIn("<em", bili_items[0]["title"])
        self.assertTrue(bili_items[0]["cover"].startswith("https://"))

    def test_social_search_endpoint_returns_multi_platform_cards(self):
        class _FakeHttpxClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def get(self, url, params=None, headers=None):
                if "bilibili.com" in url:
                    return SimpleNamespace(
                        status_code=200,
                        json=lambda: {
                            "code": 0,
                            "data": {
                                "result": [
                                    {
                                        "bvid": "BV1SEARCH99",
                                        "title": "<em class='keyword'>鹅蛋脸</em> 高光修容技巧",
                                        "author": "美妆实验室",
                                        "pic": "//i0.hdslb.com/bfs/archive/s.jpg",
                                        "play": 9900,
                                        "duration": "06:15",
                                        "description": "三步立体面中",
                                    }
                                ]
                            },
                        },
                    )
                return SimpleNamespace(status_code=200, text="<html></html>")

        with patch("app.routers.beauty.httpx.AsyncClient", _FakeHttpxClient):
            res = self.client.post(
                "/beauty/social-search",
                json={"keyword": "鹅蛋脸 高光修容", "category": "makeup"},
            )

        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data["ok"])
        self.assertGreaterEqual(data["platform_counts"]["bilibili"], 1)
        self.assertGreaterEqual(data["platform_counts"]["douyin"], 1)
        self.assertGreaterEqual(data["platform_counts"]["xiaohongshu"], 1)

    def test_male_smart_recommend_and_tab_advice_roles(self):
        class _FakeHttpxClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def get(self, url, params=None, headers=None):
                return SimpleNamespace(status_code=200, json=lambda: {"code": 0, "data": {"result": []}}, text="")

        with (
            patch("app.routers.beauty.get_llm_candidates", return_value=[]),
            patch("app.routers.beauty.httpx.AsyncClient", _FakeHttpxClient),
        ):
            res = self.client.post(
                "/beauty/smart-recommend",
                json={
                    "gender": "male",
                    "height": 176,
                    "weight": 68,
                    "skin_tone": "健康暖麦皮",
                    "face_shape": "菱形脸",
                    "preferences": ["商务", "休闲"],
                    "scene": "求职面试",
                    "weather_summary": "北京 12°C 晴",
                },
            )

        self.assertEqual(res.status_code, 200, res.text)
        male_data = res.json()
        kws = [k["keyword"] for k in male_data["extracted_keywords"]]
        self.assertTrue(any("男生" in k and "求职面试" in k for k in kws), kws)
        all_tips = json.dumps(male_data["styling_plan"], ensure_ascii=False)
        self.assertNotIn("半身裙", all_tips)
        self.assertNotIn("腮红", all_tips)

        for mode in ("profile", "outfit", "makeup", "camera"):
            with (
                patch("app.routers.beauty.chat_complete_with_failover", side_effect=RuntimeError("offline-test")),
            ):
                tab_res = self.client.post(
                    "/beauty/tab-advice",
                    json={
                        "mode": mode,
                        "gender": "male" if mode in ("outfit", "makeup") else "female",
                        "scene": "求职面试",
                        "height": 175,
                        "weight": 66,
                        "face_shape": "鹅蛋脸",
                        "skin_tone": "自然中性",
                        "preferences": ["商务"],
                        "weather_summary": "北京 12°C 晴",
                    },
                )
            self.assertEqual(tab_res.status_code, 200, tab_res.text)
            tb = tab_res.json()
            self.assertTrue(tb["ok"])
            self.assertEqual(tb["mode"], mode)
            self.assertTrue(tb["role_title"])
            self.assertTrue(tb["advice"])
            self.assertGreaterEqual(len(tb["suggested_keywords"]), 1)


if __name__ == "__main__":
    unittest.main()

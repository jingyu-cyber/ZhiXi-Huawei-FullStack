"""Stage 3 / Studio V2 backend integration & unit tests."""

import asyncio
import io
import json
import os
import sys
import unittest
from unittest.mock import AsyncMock, patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import base64
from types import SimpleNamespace
import docx
from fastapi.testclient import TestClient
from PIL import Image as PILImage
from pptx import Presentation
from sqlalchemy import delete

from app.config import settings
from app.database import get_db_context, init_db
from app.main import app
from app.models import (
    LiteratureChatMessage,
    LiteratureDocument,
    VideoCache,
)
from app.routers.studio import _chat_complete, _parse_json_blueprint


class TestStudioV2(unittest.TestCase):
    SESSION_A = "test_studio_v2_sess_a"
    SESSION_B = "test_studio_v2_sess_b"
    UNRELATED_BVID = "BV_STUDIO_V2_UNRELATED"

    @classmethod
    def setUpClass(cls):
        asyncio.run(init_db())
        cls._seed()
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        cls._cleanup()

    @classmethod
    def _seed(cls):
        async def _run():
            async with get_db_context() as db:
                await db.execute(delete(LiteratureChatMessage).where(LiteratureChatMessage.session_id.in_([cls.SESSION_A, cls.SESSION_B])))
                await db.execute(delete(LiteratureDocument).where(LiteratureDocument.session_id.in_([cls.SESSION_A, cls.SESSION_B])))
                await db.execute(delete(VideoCache).where(VideoCache.bvid == cls.UNRELATED_BVID))
                db.add(
                    VideoCache(
                        bvid=cls.UNRELATED_BVID,
                        title="Win11双系统安装无关干扰视频",
                        owner_name="TestUploader",
                        owner_mid=998877,
                        session_id=cls.SESSION_A,
                    )
                )
                await db.commit()

        asyncio.run(_run())

    @classmethod
    def _cleanup(cls):
        async def _run():
            async with get_db_context() as db:
                await db.execute(delete(LiteratureChatMessage).where(LiteratureChatMessage.session_id.in_([cls.SESSION_A, cls.SESSION_B])))
                await db.execute(delete(LiteratureDocument).where(LiteratureDocument.session_id.in_([cls.SESSION_A, cls.SESSION_B])))
                await db.execute(delete(VideoCache).where(VideoCache.bvid == cls.UNRELATED_BVID))
                await db.commit()

        asyncio.run(_run())

    def test_ppt_structured_generation_and_export_pptx(self):
        mock_slides = {
            "title": "HerBench 多模态评测基准汇报",
            "subtitle": "结构化逻辑框架与知识图谱对比分析",
            "slides": [
                {
                    "title": "HerBench 问题定义与研究动机",
                    "layout": "cover",
                    "subtitle": "多模态基准评测核心挑战",
                    "bullets": ["长时序推理一致性", "跨模态幻觉控制", "细粒度指标分解"],
                    "diagram_nodes": [
                        {"label": "问题建模", "detail": "定义长程推理任务"},
                        {"label": "基准构建", "detail": "多视角评测集"},
                    ],
                    "speaker_notes": "开场阐述 HerBench 的研究背景与核心目标。",
                },
                {
                    "title": "端到端评测管线设计",
                    "layout": "flow",
                    "subtitle": "输入解析到指标聚合全链路",
                    "bullets": ["样本构造与清洗", "多模型并行推理", "一致性与鲁棒性打分"],
                    "diagram_nodes": [
                        {"label": "样本采样", "detail": "高质量筛选"},
                        {"label": "模型推理", "detail": "统一提示模板"},
                        {"label": "指标计算", "detail": "置信区间检验"},
                    ],
                    "speaker_notes": "重点说明管线如何保证不同模型间的公平比较。",
                },
                {
                    "title": "基线方案与 HerBench 对比",
                    "layout": "columns",
                    "subtitle": "评测维度与工程落地上限差异",
                    "bullets": ["覆盖更多跨模态组合", "减少静态模板捷径偏差", "支持自动化误差归因"],
                    "diagram_nodes": [
                        {"label": "传统基准", "detail": "单轮短文本为主"},
                        {"label": "HerBench", "detail": "多轮跨模态链路"},
                    ],
                    "speaker_notes": "通过双栏展示相对于传统方案的增益。",
                },
            ],
        }

        with patch("app.routers.studio._chat_complete", new=AsyncMock(return_value=(json.dumps(mock_slides, ensure_ascii=False), "huawei-maas", "pangu-pro"))):
            res = self.client.post(
                "/studio/ppt",
                json={
                    "topic": "HerBench 多模态评测基准",
                    "slide_count": 6,
                    "style": "学术答辩",
                    "session_id": self.SESSION_A,
                    "use_kb": False,
                    "with_visuals": True,
                },
            )
        self.assertEqual(res.status_code, 200, res.text)
        data = res.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["matched_nodes"], 0)
        self.assertGreaterEqual(data["slides_count"], 3)
        self.assertNotIn(self.UNRELATED_BVID, data["markdown"])
        self.assertNotIn("Win11双系统安装无关干扰视频", data["markdown"])
        self.assertTrue(all(slide.get("visual_svg", "").startswith("<svg") for slide in data["slides"]))

        export_res = self.client.post(
            "/studio/ppt/export-pptx",
            json={
                "title": data["title"],
                "subtitle": data["subtitle"],
                "theme": "cosmos",
                "slides": data["slides"],
            },
        )
        self.assertEqual(export_res.status_code, 200, export_res.text)
        self.assertIn("presentationml.presentation", export_res.headers.get("content-type", ""))
        prs = Presentation(io.BytesIO(export_res.content))
        self.assertEqual(len(prs.slides), len(data["slides"]))
        slide0_text = "\n".join(shape.text for shape in prs.slides[0].shapes if shape.has_text_frame)
        self.assertIn("HerBench", slide0_text)

    def test_literature_docx_upload_chat_and_isolation(self):
        doc_buf = io.BytesIO()
        word_doc = docx.Document()
        word_doc.add_heading("Transformer 注意力机制精读讲义", level=1)
        word_doc.add_paragraph("自注意力机制通过 Query、Key、Value 的缩放点积实现全局依赖建模，计算复杂度为 O(n^2 d)。")
        word_doc.add_paragraph("多头注意力允许模型在不同子空间并行捕获局部与长距离语义关联。")
        word_doc.save(doc_buf)
        doc_buf.seek(0)

        upload_res = self.client.post(
            "/studio/literature/upload",
            files={"file": ("attention_notes.docx", doc_buf.read(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
            data={"session_id": self.SESSION_A},
        )
        self.assertEqual(upload_res.status_code, 200, upload_res.text)
        up_data = upload_res.json()
        self.assertTrue(up_data["ok"])
        self.assertEqual(up_data["file_type"], "docx")
        self.assertGreater(up_data["char_count"], 20)
        self.assertIn("自注意力机制", up_data["text"])
        doc_id = up_data["doc_id"]

        with patch(
            "app.routers.studio._chat_complete",
            new=AsyncMock(return_value=("因为缩放因子 sqrt(d_k) 可以防止内积方差随维度增大而导致 Softmax 梯度消失。", "huawei-maas", "pangu-pro")),
        ):
            chat_res = self.client.post(
                "/studio/literature/chat",
                json={
                    "doc_id": doc_id,
                    "message": "为什么缩放点积注意力要除以 sqrt(d_k)？",
                    "tutor_mode": "socratic",
                    "session_id": self.SESSION_A,
                },
            )
        self.assertEqual(chat_res.status_code, 200, chat_res.text)
        chat_data = chat_res.json()
        self.assertTrue(chat_data["ok"])
        self.assertEqual(len(chat_data["messages"]), 2)
        self.assertEqual(chat_data["messages"][0]["role"], "user")
        self.assertEqual(chat_data["messages"][1]["role"], "assistant")

        docs_a = self.client.get(f"/studio/literature/docs?session_id={self.SESSION_A}")
        self.assertEqual(docs_a.status_code, 200)
        self.assertTrue(any(d["id"] == doc_id for d in docs_a.json()["docs"]))

        msgs_a = self.client.get(f"/studio/literature/docs/{doc_id}/messages?session_id={self.SESSION_A}")
        self.assertEqual(msgs_a.status_code, 200)
        self.assertEqual(len(msgs_a.json()["messages"]), 2)

        docs_b = self.client.get(f"/studio/literature/docs?session_id={self.SESSION_B}")
        self.assertEqual(docs_b.status_code, 200)
        self.assertEqual(len(docs_b.json()["docs"]), 0)

        msgs_b = self.client.get(f"/studio/literature/docs/{doc_id}/messages?session_id={self.SESSION_B}")
        self.assertEqual(msgs_b.status_code, 403)

        del_b = self.client.delete(f"/studio/literature/docs/{doc_id}?session_id={self.SESSION_B}")
        self.assertEqual(del_b.status_code, 403)

        del_a = self.client.delete(f"/studio/literature/docs/{doc_id}?session_id={self.SESSION_A}")
        self.assertEqual(del_a.status_code, 200)
        self.assertTrue(del_a.json()["ok"])

    def test_poster_blueprint_allows_polygon_and_freeform_svg(self):
        raw_bp = json.dumps(
            {
                "scene_type": "editorial",
                "palette": ["#111827", "#1f2937", "#fbbf24", "#fde68a"],
                "subtitle": "奶龙主题插画",
                "tagline": "AI自由矢量",
                "screen_labels": ["萌趣角色", "暖色光影", "手绘质感"],
                "custom_elements": ["<polygon points='0,0 20,20 0,20' fill='none' font-size='14'/>"],
            },
            ensure_ascii=False,
        )
        bp = _parse_json_blueprint(raw_bp, "奶龙萌趣海报", "一只黄色小奶龙在星空下抱着书本", "二次元")
        self.assertEqual(len(bp["custom_elements"]), 1)
        self.assertIn("<polygon", bp["custom_elements"][0])

        custom_svg = (
            "<svg viewBox='0 0 960 540' width='960' height='540'>"
            "<defs><linearGradient id='bg' x1='0' y1='0' x2='1' y2='1'>"
            "<stop offset='0%' stop-color='#1a1033'/><stop offset='100%' stop-color='#4c1d95'/>"
            "</linearGradient></defs>"
            "<rect width='960' height='540' fill='url(#bg)'/>"
            "<circle cx='480' cy='250' r='110' fill='#fde047' stroke='#f59e0b' stroke-width='6'/>"
            "<polygon points='430,150 455,105 475,155' fill='#facc15'/>"
            "<polygon points='485,155 505,105 530,150' fill='#facc15'/>"
            "<circle cx='445' cy='230' r='12' fill='#111827'/>"
            "<circle cx='515' cy='230' r='12' fill='#111827'/>"
            "<path d='M450 280 Q480 310 510 280' fill='none' stroke='#111827' stroke-width='6'/>"
            "<text x='480' y='410' text-anchor='middle' fill='#fef08a' font-size='28'>Nailong Starlight</text>"
            "</svg>"
        )
        with patch("app.routers.studio._chat_complete", new=AsyncMock(return_value=(custom_svg, "huawei-maas", "pangu-pro"))):
            res = self.client.post(
                "/studio/poster",
                json={
                    "title": "奶龙星空学习记",
                    "prompt": "一只黄色小奶龙在星空下看书",
                    "style": "二次元",
                    "ratio": "16:9",
                    "show_text_overlay": False,
                    "engine_mode": "svg",
                },
            )
        self.assertEqual(res.status_code, 200, res.text)
        data = res.json()
        self.assertTrue(data["ok"])
        self.assertIn("Nailong Starlight", data["svg"])
        self.assertIn("<polygon", data["svg"])
        self.assertTrue(data["data_url"].startswith("data:image/svg+xml;base64,"))

    def test_poster_builtin_diffusion_generates_clean_raster_image(self):
        noise = PILImage.effect_noise((1024, 624), 45).convert("RGB")
        buf = io.BytesIO()
        noise.save(buf, format="JPEG", quality=85)
        fake_jpeg = buf.getvalue()
        self.assertGreater(len(fake_jpeg), 5000)

        class _FakeHttpxClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def get(self, url, headers=None):
                return SimpleNamespace(
                    status_code=200,
                    headers={"content-type": "image/jpeg"},
                    content=fake_jpeg,
                )

        with (
            patch.object(settings, "image_api_key", ""),
            patch.object(settings, "image_api_base_url", ""),
            patch("app.routers.studio._expand_image_prompt", new=AsyncMock(return_value="a cute orange tabby cat by library window, no text")),
            patch("app.routers.studio.httpx.AsyncClient", _FakeHttpxClient),
        ):
            res = self.client.post(
                "/studio/poster",
                json={
                    "title": "图书馆学习笔记",
                    "prompt": "一只可爱的橘猫坐在图书馆窗边阅读学习笔记",
                    "style": "插画风格",
                    "ratio": "16:9",
                    "show_text_overlay": False,
                },
            )
        self.assertEqual(res.status_code, 200, res.text)
        data = res.json()
        self.assertEqual(data["engine"], "diffusion")
        self.assertEqual(data["model"], "SDXL-Turbo")
        self.assertTrue(data["data_url"].startswith("data:image/jpeg;base64,"))
        raw = base64.b64decode(data["data_url"].split(",", 1)[1])
        with PILImage.open(io.BytesIO(raw)) as out_im:
            self.assertEqual(out_im.size, (1024, 576))

    def test_studio_chat_complete_failover_to_secondary_provider(self):
        class _FailOpenAI:
            def __init__(self, api_key="", base_url="", timeout=30.0):
                self.api_key = api_key
                self.chat = SimpleNamespace(completions=self)

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def create(self, **kwargs):
                if self.api_key == "bad-key":
                    raise RuntimeError("403 ModelArts.81004")
                return SimpleNamespace(
                    choices=[SimpleNamespace(message=SimpleNamespace(content="ok-from-deepseek"))]
                )

        with (
            patch(
                "app.routers.studio.get_llm_candidates",
                return_value=[
                    ("bad-key", "https://api.modelarts-maas.com/v2", "openpangu-2.1-pro", {}),
                    ("good-key", "https://api.deepseek.com/v1", "deepseek-chat", {}),
                ],
            ),
            patch("app.routers.studio.AsyncOpenAI", _FailOpenAI),
        ):
            text, provider, model = asyncio.run(_chat_complete("sys", "user"))

        self.assertEqual(text, "ok-from-deepseek")
        self.assertEqual(provider, "deepseek")
        self.assertEqual(model, "deepseek-chat")


if __name__ == "__main__":
    unittest.main()

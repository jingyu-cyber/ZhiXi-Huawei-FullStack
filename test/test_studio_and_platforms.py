import unittest

from app.routers.studio import _parse_json_blueprint, compose_pangu_scene_svg, resolve_ratio_dims, sanitize_svg
from app.services.agent import _SYSTEM_PROMPT
from app.services.content_fetcher import identify_platform
from app.services.evidence_qa import _EVIDENCE_SYSTEM_PROMPT


class TestStudioAndMultiPlatform(unittest.TestCase):
    def test_identify_platform_multi_sources(self):
        plat, params = identify_platform("0.74 复制打开抖音，看看【知析学习】 https://v.douyin.com/iYabcd12/ 教程")
        self.assertEqual(plat, "douyin")
        self.assertEqual(params.get("url"), "https://v.douyin.com/iYabcd12/")

        plat2, params2 = identify_platform("https://www.icourse163.org/course/BIT-268001")
        self.assertEqual(plat2, "mooc")
        self.assertEqual(params2.get("url"), "https://www.icourse163.org/course/BIT-268001")

        plat3, params3 = identify_platform("https://www.bilibili.com/video/BV1E94y1P7qv")
        self.assertEqual(plat3, "bilibili")
        self.assertEqual(params3.get("bvid"), "BV1E94y1P7qv")

        plat4, _ = identify_platform("https://www.xiaohongshu.com/explore/65a1b2c3d4e5f60708090a0b")
        self.assertEqual(plat4, "xiaohongshu")

        plat5, _ = identify_platform("https://zhuanlan.zhihu.com/p/123456789")
        self.assertEqual(plat5, "zhihu")

    def test_sanitize_svg_strips_unsafe_constructs(self):
        dirty = """```svg
        <svg viewBox="0 0 960 540" onclick="alert(1)">
          <script>alert('xss')</script>
          <foreignObject><div>bad</div></foreignObject>
          <rect width="960" height="540" fill="#111827" />
          <a href="https://evil.example.com" onload="hack()"><text x="40" y="80">OK</text></a>
        </svg>
        ```"""
        cleaned = sanitize_svg(dirty)
        self.assertIn('xmlns="http://www.w3.org/2000/svg"', cleaned)
        self.assertNotIn("<script", cleaned.lower())
        self.assertNotIn("foreignObject", cleaned)
        self.assertNotIn("onclick", cleaned.lower())
        self.assertNotIn("onload", cleaned.lower())
        self.assertNotIn("evil.example.com", cleaned)

    def test_compose_pangu_scene_svg_concrete_artwork(self):
        svg = compose_pangu_scene_svg(
            title="信息安全实验室宣传报告",
            prompt="网络攻防竞赛现场，选手紧盯屏幕，数据流在暗光中闪烁",
            style="插画风格",
            width=960,
            height=540,
            blueprint={
                "scene_type": "cyber_arena",
                "palette": ["#0b1324", "#172a4a", "#22d3ee", "#fbbf24"],
                "subtitle": "网络攻防实时演练",
                "tagline": "插画风格 · 华为云盘古",
                "screen_labels": ["IDS-FLOW", "CTF-BLUE", "SOC-MAP"],
                "custom_elements": [],
            },
        )
        self.assertTrue(svg.startswith("<svg"))
        self.assertTrue(svg.endswith("</svg>"))
        self.assertIn("信息安全实验室宣传报告", svg)
        self.assertIn("IDS-FLOW", svg)
        self.assertNotIn("<script", svg.lower())

    def test_agent_prompt_is_pure_huawei_xiaoxi(self):
        self.assertIn("小析", _SYSTEM_PROMPT)
        self.assertIn("华为云", _SYSTEM_PROMPT)
        self.assertNotIn("小映", _SYSTEM_PROMPT)
        self.assertNotIn("讯飞星火", _SYSTEM_PROMPT)
        self.assertIn("小析", _EVIDENCE_SYSTEM_PROMPT)
        self.assertIn("华为云", _EVIDENCE_SYSTEM_PROMPT)
        self.assertNotIn("知映", _EVIDENCE_SYSTEM_PROMPT)

    def test_poster_cyber_priority_and_shuimohua_paper(self):
        bp = _parse_json_blueprint(
            '{"scene_type":"science_lab"}',
            "来一个信息安全实验室的宣传报告",
            "网络攻防竞赛现场，选手紧盯屏幕，数据流在暗光中闪烁",
            "插画风格",
        )
        self.assertEqual(bp["scene_type"], "cyber_arena")

        ink_svg = compose_pangu_scene_svg(
            title="数字电路与离散数学",
            prompt="山水墨韵演绎逻辑门演进",
            style="水墨画",
            width=960,
            height=540,
        )
        self.assertIn("#f4efe6", ink_svg)
        self.assertTrue(ink_svg.startswith("<svg") and ink_svg.endswith("</svg>"))

    def test_ratio_dimensions(self):
        self.assertEqual(resolve_ratio_dims("16:9"), (960, 540))
        self.assertEqual(resolve_ratio_dims("1:1"), (720, 720))
        self.assertEqual(resolve_ratio_dims("3:4"), (600, 800))

    def test_generic_import_emits_raw_text_and_strict_guard(self):
        import asyncio
        from app.models import SourceType
        from app.services.content_fetcher import ContentFetcher

        fetcher = ContentFetcher(bilibili_service=None, asr_service=None)  # type: ignore[arg-type]
        dead_url = "http://127.0.0.1:9/unreachable"

        content, segs = asyncio.run(fetcher._fetch_generic_page(
            "douyin", dead_url, "7.43 复制打开抖音，看看【TCP三次握手一图看懂】 " + dead_url, SourceType.DOUYIN,
        ))
        self.assertIn("raw_text", segs[0])
        self.assertIn("TCP三次握手", segs[0]["raw_text"])
        self.assertLessEqual(len(content.bvid), 17)

        with self.assertRaises(ValueError):
            asyncio.run(fetcher._fetch_generic_page("zhihu", dead_url, dead_url, SourceType.ZHIHU, strict=True))

        plat, params = identify_platform("【学习笔记】线性代数速通 http://xhslink.com/a/AbCd123 复制本条信息")
        self.assertEqual(plat, "xiaohongshu")
        self.assertIn("线性代数", params.get("raw_text", ""))

        xhs_content, _ = asyncio.run(fetcher._fetch_generic_page(
            "xiaohongshu",
            dead_url,
            "【考研数学】线性代数特征值速通笔记 " + dead_url + " 复制本条信息，打开【小红书】App查看精彩内容！",
            SourceType.XIAOHONGSHU,
            strict=True,
        ))
        self.assertEqual(xhs_content.title, "【考研数学】线性代数特征值速通笔记")


if __name__ == "__main__":
    unittest.main()

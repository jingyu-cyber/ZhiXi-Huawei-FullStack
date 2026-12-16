"""
美美空间（Beauty Space）AI 形象诊断与跨社媒教程检索路由：
1. POST /beauty/smart-recommend — AI 综合识别身材/脸型/肤色/个人喜好 -> 提炼关键词 -> 并发搜索抖音/小红书/B站/全网教程与视频
2. POST /beauty/social-search   — 按指定关键词即时刷新跨社媒相关教程与视频列表
"""
from __future__ import annotations

import asyncio
import html
import json
import re
from typing import Any, Literal, Optional
from urllib.parse import quote

import httpx
from fastapi import APIRouter
from loguru import logger
from openai import AsyncOpenAI
from pydantic import BaseModel, Field

from app.services.llm_provider import (
    chat_complete_with_failover,
    get_extra_body,
    get_llm_candidates,
    get_llm_config,
    get_provider_name,
)

router = APIRouter(prefix="/beauty", tags=["美美空间"])

_NOISE_DOMAINS = (
    "baike.baidu.com",
    "zdic.net",
    "zitie.wang",
    "dict.baidu.com",
    "hanyu.baidu.com",
    "cidian.",
)

_BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "zh-CN,zh;q=0.9",
}


class BeautySmartRecommendRequest(BaseModel):
    gender: str = Field(default="female", max_length=20)
    height: Optional[float] = None
    weight: Optional[float] = None
    bust: Optional[float] = None
    waist: Optional[float] = None
    hip: Optional[float] = None
    skin_tone: str = Field(default="自然中性", max_length=60)
    face_shape: str = Field(default="鹅蛋脸", max_length=60)
    preferences: list[str] = Field(default_factory=list)
    custom_preference: str = Field(default="", max_length=400)
    scene: str = Field(default="校园上课", max_length=60)
    weather_summary: str = Field(default="", max_length=120)
    photo_analysis: Optional[dict[str, Any]] = None
    platforms: list[str] = Field(default_factory=lambda: ["bilibili", "douyin", "xiaohongshu", "web"])
    session_id: Optional[str] = None


class BeautyTabAdviceRequest(BaseModel):
    mode: Literal["profile", "outfit", "makeup", "camera"]
    gender: str = Field(default="female", max_length=20)
    scene: str = Field(default="校园上课", max_length=60)
    height: Optional[float] = None
    weight: Optional[float] = None
    bust: Optional[float] = None
    waist: Optional[float] = None
    hip: Optional[float] = None
    skin_tone: str = Field(default="自然中性", max_length=60)
    face_shape: str = Field(default="鹅蛋脸", max_length=60)
    preferences: list[str] = Field(default_factory=list)
    custom_preference: str = Field(default="", max_length=400)
    weather_summary: str = Field(default="", max_length=120)
    selected_trend: str = Field(default="", max_length=80)
    photo_analysis: Optional[dict[str, Any]] = None


def _is_male_gender(gender: str) -> bool:
    return (gender or "").strip().lower() in ("male", "man", "boy", "男", "男生", "男性")


class BeautySocialSearchRequest(BaseModel):
    keyword: str = Field(..., min_length=1, max_length=120)
    category: str = Field(default="makeup", max_length=32)
    platforms: list[str] = Field(default_factory=lambda: ["bilibili", "douyin", "xiaohongshu", "web"])


def classify_body_shape(
    height_cm: Optional[float],
    weight_kg: Optional[float],
    bust_cm: Optional[float] = None,
    waist_cm: Optional[float] = None,
    hip_cm: Optional[float] = None,
) -> dict[str, Any]:
    """根据三围与身高/体重精确判定身型分类与身高档位。"""
    h = float(height_cm) if height_cm and height_cm > 80 else None
    w = float(weight_kg) if weight_kg and weight_kg > 20 else None
    bmi = round(w / ((h / 100.0) ** 2), 1) if (h and w) else None

    if h is None:
        height_tier = "中等身高"
    elif h < 160:
        height_tier = "小个子"
    elif h >= 170:
        height_tier = "高挑身材"
    else:
        height_tier = "中等身高"

    b = float(bust_cm) if bust_cm and bust_cm > 40 else None
    wa = float(waist_cm) if waist_cm and waist_cm > 35 else None
    hi = float(hip_cm) if hip_cm and hip_cm > 45 else None

    body_shape = "均衡标准型"
    basis = "身高体重比例"
    if b and wa and hi:
        basis = "三围比例"
        waist_hip_ratio = wa / hi
        bust_hip_diff = b - hi
        if abs(bust_hip_diff) <= 5 and waist_hip_ratio <= 0.76 and (b - wa) >= 16:
            body_shape = "沙漏型身材"
        elif hi - b >= 5 and waist_hip_ratio <= 0.80:
            body_shape = "梨形身材"
        elif b - hi >= 5:
            body_shape = "倒三角身材"
        elif waist_hip_ratio >= 0.85 or wa >= min(b, hi) - 8:
            body_shape = "苹果型身材"
        else:
            body_shape = "H型直筒身材"
    elif bmi is not None:
        if bmi < 18.5:
            body_shape = "纤细轻盈型"
        elif bmi < 24.0:
            body_shape = "均衡标准型"
        else:
            body_shape = "丰润舒展型"

    return {
        "body_shape": body_shape,
        "height_tier": height_tier,
        "bmi": bmi,
        "basis": basis,
    }


def _strip_html(raw: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", raw or "")).strip()


def _normalize_cover(url: str) -> str:
    clean = (url or "").strip()
    if clean.startswith("//"):
        return f"https:{clean}"
    return clean


def _build_fallback_diagnosis(
    req: BeautySmartRecommendRequest,
    body_info: dict[str, Any],
) -> dict[str, Any]:
    is_male = _is_male_gender(req.gender)
    gender_cn = "男生" if is_male else "女生"
    body_shape = body_info["body_shape"]
    height_tier = body_info["height_tier"]
    photo = req.photo_analysis or {}
    face_shape = (photo.get("faceShape") or req.face_shape or "鹅蛋脸").strip()
    skin_tone = (photo.get("skinTone") or req.skin_tone or "自然中性皮").strip()
    pref_text = "、".join(req.preferences[:3]) if req.preferences else "简约日常"
    custom = (req.custom_preference or "").strip()

    focus_tag = custom[:18] if custom else pref_text
    persona = f"{gender_cn} · {body_shape} · {req.scene}"

    if is_male:
        keywords = [
            {
                "keyword": f"男生 {height_tier} {req.scene} 显高利落穿搭",
                "category": "outfit",
                "reason": f"针对男性「{body_shape}（{height_tier}）」在「{req.scene}」场合定制版型",
            },
            {
                "keyword": f"男生 {face_shape} {skin_tone} 清爽理容修眉打底",
                "category": "makeup",
                "reason": f"围绕男性「{face_shape}」提升精气神，控油不假白",
            },
            {
                "keyword": f"男生 {face_shape} 显脸小利落发型教程",
                "category": "hair",
                "reason": f"用蓬松顶区与鬓角剪裁平衡「{face_shape}」比例",
            },
            {
                "keyword": f"男生 {pref_text} {req.scene} 穿搭公式" + (f" {custom[:10]}" if custom else ""),
                "category": "outfit",
                "reason": f"结合你偏好的「{focus_tag}」风格与「{req.scene}」得体着装规范",
            },
        ]
        body_tip = (
            f"男性「{body_shape}（{height_tier}）」在「{req.scene}」优先讲究肩线挺括与三七比例，"
            "选择合身直筒西裤/工装裤配微短款夹克或内搭扎进腰线。"
        )
        face_tip = f"「{face_shape} / {skin_tone}」建议重点打理干净剑眉、控油保湿打底及哑光自然润唇，突出立体轮廓。"
        hair_tip = f"男士「{face_shape}」推荐保留头顶纹理蓬松感与干净侧鬓，避免贴头皮长刘海。"
        avoid_list = [
            "避免过度松垮拖沓的裤脚堆叠或肩线塌陷导致显矮没精神",
            "底妆遮瑕切忌厚重泛白或过浓修容，保持自然哑光肌感",
        ]
    else:
        keywords = [
            {
                "keyword": f"女生 {body_shape} {height_tier} {req.scene} 显瘦穿搭",
                "category": "outfit",
                "reason": f"针对你的「{body_shape}（{height_tier}）」与「{req.scene}」场合定制剪裁",
            },
            {
                "keyword": f"{face_shape} {skin_tone} {req.scene} 妆容教程",
                "category": "makeup",
                "reason": f"匹配「{face_shape}」轮廓修容与「{req.scene}」氛围妆效",
            },
            {
                "keyword": f"{face_shape} 显脸小发型 修饰颧骨下颌",
                "category": "hair",
                "reason": f"用刘海与蓬松层次进一步优化「{face_shape}」比例",
            },
            {
                "keyword": f"{pref_text} {req.scene} 女生穿搭灵感" + (f" {custom[:10]}" if custom else ""),
                "category": "outfit",
                "reason": f"结合你偏好的「{focus_tag}」风格与「{req.scene}」场合需求",
            },
        ]
        body_tip = {
            "梨形身材": f"针对「{req.scene}」推荐上浅下深、强调肩线与高腰 A 字半裙/阔腿裤，轻松遮胯显腿长。",
            "沙漏型身材": f"在「{req.scene}」优先收腰或系带剪裁放大腰臀曲线优势，避免过度宽松直筒版型。",
            "苹果型身材": "选择 V 领露锁骨、垂坠直筒裤及微宽松中长款，拉长纵向视觉。",
            "倒三角身材": "上装选简约大领口柔和肩线，下装可搭配伞裙、阔腿裤增加量感平衡。",
            "H型直筒身材": "用腰带、短上衣+高腰下装或叠穿塑造清晰腰线与层次感。",
        }.get(body_shape, f"保持高腰线与色彩呼应，贴合你的「{height_tier}」与「{req.scene}」场合需求。")

        face_tip = {
            "圆脸型": "斜向腮红拉长中庭，眉峰略带弧度并加强山根/下巴高光纵深。",
            "长脸型": "平直微粗眉配横向眼影/面中横扫腮红，视觉缩短中庭更显幼态。",
            "菱形脸": "太阳穴与面中提亮，颧骨外侧用暖灰修容柔雾衔接，搭配柔和八字刘海。",
            "方形脸": "弱化下颌角边缘阴影、提升眼唇视觉重心，选法式碎发柔和下颌线。",
        }.get(face_shape, "保持自然原生眉眼弧度与通透水光底妆即可凸显气质。")
        hair_tip = f"「{face_shape}」建议保留颅顶蓬松度并搭配侧分弧度碎发修饰脸侧轮廓。"
        avoid_list = [
            "避免五五分腰线或与当前场合正式度明显冲突的单品",
            "妆面修容避免过重生硬边界，遵循少量多次柔雾晕染",
        ]

    if custom:
        keywords.append({
            "keyword": f"{gender_cn} {custom[:20]} {req.scene} 教程",
            "category": "makeup" if any(k in custom for k in ("妆", "口红", "眼影", "素颜", "底妆", "修眉", "理容")) else "outfit",
            "reason": f"直接围绕你输入的喜好「{custom[:20]}」结合性别与场合精准检索",
        })

    return {
        "diagnosis": {
            "body_shape": body_shape,
            "height_tier": height_tier,
            "face_shape": face_shape,
            "skin_tone": skin_tone,
            "style_persona": persona,
            "strengths": [
                f"{gender_cn}身型「{body_shape}」({body_info['basis']}，{height_tier})",
                f"脸型「{face_shape}」配合「{skin_tone}」，契合「{req.scene}」场合调性",
                f"偏好风格清晰：{pref_text}" + (f" / {custom[:20]}" if custom else ""),
            ],
            "avoid_tips": avoid_list,
            "summary": (
                f"面向「{gender_cn} · {req.scene}」场景，综合判定为「{body_shape}（{height_tier}）」+"
                f"「{face_shape} / {skin_tone}」，风格偏向「{pref_text}」。{body_tip}"
            ),
        },
        "extracted_keywords": keywords,
        "styling_plan": {
            "outfit_tips": [body_tip, f"结合「{req.scene}」{('与' + req.weather_summary) if req.weather_summary else ''}，优先选择「{pref_text}」质感单品叠穿。"],
            "makeup_tips": [face_tip, f"针对「{skin_tone}」在「{req.scene}」下建议选用自然贴合气色的配色方案。"],
            "hair_tips": [hair_tip],
        },
    }


def _infer_provider(base_url: str) -> str:
    low = (base_url or "").lower()
    if "modelarts" in low or "huaweicloud" in low:
        return "huawei_maas"
    if "deepseek" in low:
        return "deepseek"
    return get_provider_name()


def _parse_json_object(raw: str) -> dict[str, Any] | None:
    text = (raw or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end <= start:
        return None
    try:
        parsed = json.loads(text[start : end + 1])
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


async def _beauty_llm_diagnose(
    req: BeautySmartRecommendRequest,
    body_info: dict[str, Any],
) -> tuple[dict[str, Any], str, str]:
    fallback = _build_fallback_diagnosis(req, body_info)
    photo = req.photo_analysis or {}
    face_shape = photo.get("faceShape") or req.face_shape or "鹅蛋脸"
    skin_tone = photo.get("skinTone") or req.skin_tone or "自然中性皮"
    pref_str = "、".join(req.preferences) if req.preferences else "简约日常"

    is_male = _is_male_gender(req.gender)
    gender_cn = "男生" if is_male else "女生"
    gender_rule = (
        "当前用户为【男生】：严禁推荐半身裙、连衣裙、口红、腮红等女性向单品，所有建议与检索词必须明确贴合男性穿搭、男装版型、男士清爽理容（修眉/控油/素颜打底）与男士发型。"
        if is_male
        else "当前用户为【女生】：结合女性服装剪裁、妆容配色与发型修饰给出精准建议与检索词。"
    )
    system_prompt = (
        "你是知析 ZhiXi 的专业形象顾问、时尚穿搭师与美妆理容导师。\n"
        f"{gender_rule}\n"
        "请根据用户的性别、具体出行/社交场合、身材指标、脸型肤色、人像识别结果、实时天气以及个人喜好，先完成精准形象诊断，"
        "再提炼出 4~5 条最适合去「抖音 / 小红书 / B站」搜索学习相关教程与视频的高转化长尾关键词（必须带有性别与场景特征）。\n"
        "只输出严格合法的 JSON（不要输出解释文字），字段格式：\n"
        "{\n"
        '  "diagnosis": {\n'
        '    "style_persona": "不超过18字的形象人设标签",\n'
        '    "strengths": ["优势1", "优势2"],\n'
        '    "avoid_tips": ["避雷点1", "避雷点2"],\n'
        '    "summary": "60字以内的综合分析结论"\n'
        "  },\n"
        '  "extracted_keywords": [\n'
        '    {"keyword": "适合直接去抖音/小红书/B站搜的具体教程关键词(含性别+身材/脸型+场合/风格)", "category": "outfit|makeup|hair", "reason": "提取理由"}\n'
        "  ],\n"
        '  "styling_plan": {\n'
        '    "outfit_tips": ["穿搭建议1", "穿搭建议2"],\n'
        '    "makeup_tips": ["妆容/理容建议1", "妆容/理容建议2"],\n'
        '    "hair_tips": ["发型建议1"]\n'
        "  }\n"
        "}"
    )
    user_prompt = (
        f"性别：{gender_cn}（{req.gender}），身高：{req.height or '未填'}cm，体重：{req.weight or '未填'}kg，"
        f"系统初步身型判定：{body_info['body_shape']}（{body_info['height_tier']}，BMI {body_info['bmi'] or '--'}）\n"
        f"三围：胸{req.bust or '--'} / 腰{req.waist or '--'} / 臀{req.hip or '--'}\n"
        f"脸型：{face_shape}，肤色：{skin_tone}\n"
        f"风格标签偏好：{pref_str}\n"
        f"个人具体喜好补充：{req.custom_preference or '无'}\n"
        f"具体使用场合：{req.scene}\n"
        f"当前天气：{req.weather_summary or '温和室内外环境'}"
    )

    candidates = get_llm_candidates()
    if not candidates:
        k, u, m = get_llm_config()
        if k:
            candidates = [(k, u, m, get_extra_body())]

    for api_key, base_url, model, extra in candidates:
        if not api_key:
            continue
        provider_name = _infer_provider(base_url)
        kwargs: dict[str, Any] = {
            "model": model,
            "temperature": 0.4,
            "max_tokens": 1100,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        if extra:
            kwargs["extra_body"] = extra
        try:
            async with AsyncOpenAI(api_key=api_key, base_url=base_url, timeout=22.0) as client:
                resp = await client.chat.completions.create(**kwargs)
                raw = (resp.choices[0].message.content or "").strip()
                parsed = _parse_json_object(raw)
                if parsed and parsed.get("extracted_keywords"):
                    diag = dict(fallback["diagnosis"])
                    if isinstance(parsed.get("diagnosis"), dict):
                        for key in ("style_persona", "strengths", "avoid_tips", "summary"):
                            if parsed["diagnosis"].get(key):
                                diag[key] = parsed["diagnosis"][key]
                    kws: list[dict[str, str]] = []
                    for item in parsed.get("extracted_keywords", [])[:5]:
                        if isinstance(item, dict) and str(item.get("keyword", "")).strip():
                            cat = str(item.get("category") or "outfit")
                            kws.append({
                                "keyword": str(item["keyword"]).strip()[:60],
                                "category": cat if cat in ("outfit", "makeup", "hair") else "outfit",
                                "reason": str(item.get("reason") or "匹配个人身型与风格")[:80],
                            })
                    plan = dict(fallback["styling_plan"])
                    if isinstance(parsed.get("styling_plan"), dict):
                        for key in ("outfit_tips", "makeup_tips", "hair_tips"):
                            if isinstance(parsed["styling_plan"].get(key), list) and parsed["styling_plan"][key]:
                                plan[key] = [str(x) for x in parsed["styling_plan"][key][:3]]
                    return (
                        {
                            "diagnosis": diag,
                            "extracted_keywords": kws or fallback["extracted_keywords"],
                            "styling_plan": plan,
                        },
                        provider_name,
                        model,
                    )
        except Exception as exc:
            logger.warning(f"[beauty] LLM 诊断候选 {provider_name}/{model} 失败，尝试回退: {exc}")

    return fallback, "local-rule", "beauty-heuristic-v2"


async def _fetch_bilibili_tutorials(
    client: httpx.AsyncClient,
    keyword: str,
    category: str,
    limit: int = 3,
) -> list[dict[str, Any]]:
    url = "https://api.bilibili.com/x/web-interface/search/type"
    params = {
        "search_type": "video",
        "keyword": keyword,
        "page": 1,
        "page_size": max(limit, 3),
    }
    try:
        resp = await client.get(
            url,
            params=params,
            headers={**_BROWSER_HEADERS, "Referer": "https://search.bilibili.com/"},
        )
        if resp.status_code != 200:
            return []
        payload = resp.json()
        if payload.get("code") != 0:
            return []
        rows = (payload.get("data") or {}).get("result") or []
        out: list[dict[str, Any]] = []
        for item in rows[:limit]:
            bvid = str(item.get("bvid") or "").strip()
            if not bvid:
                continue
            out.append({
                "platform": "bilibili",
                "platform_label": "B站视频",
                "bvid": bvid,
                "title": _strip_html(item.get("title") or keyword),
                "author": str(item.get("author") or "B站创作者"),
                "url": f"https://www.bilibili.com/video/{bvid}",
                "cover": _normalize_cover(item.get("pic") or ""),
                "play_count": int(item.get("play") or 0),
                "duration": str(item.get("duration") or ""),
                "keyword": keyword,
                "category": category,
                "description": _strip_html(item.get("description") or "")[:90] or f"B站「{keyword}」实操视频教程",
                "live_fetched": True,
            })
        return out
    except Exception as exc:
        logger.debug(f"[beauty] B站搜索异常 ({keyword}): {exc}")
        return []


async def _fetch_web_guides(
    client: httpx.AsyncClient,
    keyword: str,
    category: str,
    limit: int = 2,
) -> list[dict[str, Any]]:
    try:
        resp = await client.get(
            "https://cn.bing.com/search",
            params={"q": f"{keyword} 图文教程", "count": 8},
            headers=_BROWSER_HEADERS,
        )
        if resp.status_code != 200:
            return []
        matches = re.findall(
            r'<li class="b_algo".*?<h2><a[^>]+href="(https?://[^"]+)"[^>]*>(.*?)</a>',
            resp.text,
            re.S,
        )
        out: list[dict[str, Any]] = []
        for href, raw_title in matches:
            low = href.lower()
            if any(noise in low for noise in _NOISE_DOMAINS):
                continue
            title = _strip_html(raw_title)
            if not title:
                continue
            out.append({
                "platform": "web",
                "platform_label": "全网攻略",
                "bvid": None,
                "title": title[:72],
                "author": "全网图文攻略",
                "url": href,
                "cover": "",
                "play_count": 0,
                "duration": "",
                "keyword": keyword,
                "category": category,
                "description": f"围绕「{keyword}」的图文避坑与教程整理",
                "live_fetched": True,
            })
            if len(out) >= limit:
                break
        return out
    except Exception as exc:
        logger.debug(f"[beauty] 全网搜索异常 ({keyword}): {exc}")
        return []


def _build_social_portal_cards(keyword_items: list[dict[str, str]], platforms: list[str]) -> list[dict[str, Any]]:
    cards: list[dict[str, Any]] = []
    for item in keyword_items[:4]:
        kw = item["keyword"]
        cat = item.get("category", "outfit")
        reason = item.get("reason", "精准匹配个人形象与偏好")
        if "douyin" in platforms:
            cards.append({
                "platform": "douyin",
                "platform_label": "抖音教程",
                "bvid": None,
                "title": f"抖音实拍教程：{kw}",
                "author": "抖音短视频精选搜索",
                "url": f"https://www.douyin.com/search/{quote(kw)}?type=video",
                "cover": "",
                "play_count": 0,
                "duration": "短视频",
                "keyword": kw,
                "category": cat,
                "description": f"{reason} · 一键直达抖音相关短视频教学",
                "live_fetched": False,
            })
        if "xiaohongshu" in platforms:
            cards.append({
                "platform": "xiaohongshu",
                "platform_label": "小红书笔记",
                "bvid": None,
                "title": f"小红书笔记攻略：{kw}",
                "author": "小红书高赞笔记直达",
                "url": f"https://www.xiaohongshu.com/search_result?keyword={quote(kw)}&source=web_search_result_notes",
                "cover": "",
                "play_count": 0,
                "duration": "图文/视频",
                "keyword": kw,
                "category": cat,
                "description": f"{reason} · 查看小红书博主实测图文与避坑清单",
                "live_fetched": False,
            })
    return cards


async def _search_social_tutorials(
    keyword_items: list[dict[str, str]],
    platforms: list[str],
) -> list[dict[str, Any]]:
    active_platforms = set(platforms or ["bilibili", "douyin", "xiaohongshu", "web"])
    tutorials: list[dict[str, Any]] = []

    async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
        tasks: list[asyncio.Future[Any] | Any] = []
        if "bilibili" in active_platforms:
            for item in keyword_items[:3]:
                tasks.append(_fetch_bilibili_tutorials(client, item["keyword"], item.get("category", "outfit"), limit=3))
        if "web" in active_platforms:
            for item in keyword_items[:2]:
                tasks.append(_fetch_web_guides(client, item["keyword"], item.get("category", "outfit"), limit=2))

        if tasks:
            gathered = await asyncio.gather(*tasks, return_exceptions=True)
            seen_urls: set[str] = set()
            for res in gathered:
                if isinstance(res, list):
                    for row in res:
                        u = row.get("url") or ""
                        if u and u not in seen_urls:
                            seen_urls.add(u)
                            tutorials.append(row)

    tutorials.extend(_build_social_portal_cards(keyword_items, list(active_platforms)))
    return tutorials


def _count_platforms(tutorials: list[dict[str, Any]]) -> dict[str, int]:
    counts: dict[str, int] = {"all": len(tutorials), "douyin": 0, "xiaohongshu": 0, "bilibili": 0, "web": 0}
    for t in tutorials:
        p = str(t.get("platform") or "")
        if p in counts:
            counts[p] += 1
    return counts


@router.post("/smart-recommend")
async def smart_recommend(req: BeautySmartRecommendRequest):
    """三步闭环：AI 识别身材/脸型/喜好 -> 提炼精准搜索关键词 -> 跨社媒搜索抖音/小红书/B站教程。"""
    body_info = classify_body_shape(req.height, req.weight, req.bust, req.waist, req.hip)
    ai_bundle, provider, model = await _beauty_llm_diagnose(req, body_info)
    keywords = ai_bundle["extracted_keywords"]
    tutorials = await _search_social_tutorials(keywords, req.platforms)

    return {
        "ok": True,
        "diagnosis": ai_bundle["diagnosis"],
        "extracted_keywords": keywords,
        "styling_plan": ai_bundle["styling_plan"],
        "tutorials": tutorials,
        "platform_counts": _count_platforms(tutorials),
        "provider": provider,
        "model": model,
    }


@router.post("/social-search")
async def social_search(req: BeautySocialSearchRequest):
    """按选定或自定义关键词实时检索抖音 / 小红书 / B站 / 全网教程与视频。"""
    kw = req.keyword.strip()
    items = [{"keyword": kw, "category": req.category, "reason": f"围绕「{kw}」实时检索"}]
    tutorials = await _search_social_tutorials(items, req.platforms)
    return {
        "ok": True,
        "keyword": kw,
        "tutorials": tutorials,
        "platform_counts": _count_platforms(tutorials),
    }


def _build_tab_advice_fallback(
    req: BeautyTabAdviceRequest,
    body_info: dict[str, Any],
) -> tuple[str, str, list[str]]:
    is_male = _is_male_gender(req.gender)
    gender_cn = "男生" if is_male else "女生"
    photo = req.photo_analysis or {}
    face_shape = str(photo.get("faceShape") or req.face_shape or "鹅蛋脸")
    skin_tone = str(photo.get("skinTone") or req.skin_tone or "自然中性皮")
    pref_text = "、".join(req.preferences[:3]) if req.preferences else "简约得体"
    body_shape = body_info["body_shape"]
    height_tier = body_info["height_tier"]

    if req.mode == "profile":
        title = f"形象建档顾问 · {gender_cn}综合评估"
        text = (
            f"1. **身型与比例**：当前判定为「{body_shape}（{height_tier}，BMI {body_info['bmi'] or '--'}）」，"
            f"在「{req.scene}」场合建议围绕「三七黄金腰线 + 上下版型反差」搭配。\n"
            f"2. **五官与肤色**：脸型「{face_shape}」、肤色「{skin_tone}」，适合「{pref_text}」风格基调。\n"
            f"3. **下一步建议**：可切到「智慧穿搭」看今日天气搭配，或进「AI 智能推荐」搜对应抖音/小红书教程。"
        )
        kws = [f"{gender_cn} {body_shape} {height_tier} 穿衣比例", f"{gender_cn} {face_shape} 形象改造指南"]
        return title, text, kws

    if req.mode == "outfit":
        title = f"天气×场合穿搭师 · {gender_cn} × {req.scene}"
        if is_male:
            text = (
                f"1. **核心上装**（适配 {req.weather_summary or '今日气温'} · {req.scene}）："
                f"推荐合身肩线立领夹克/牛津纺衬衫叠穿纯棉打底，兼顾男性「{body_shape}」体态舒展度。\n"
                f"2. **下装与鞋履**：垂坠直筒长裤/西裤拉直腿线，搭配干净德训鞋、乐福鞋或切尔西短靴。\n"
                f"3. **场合加分配色**：「{pref_text}」基调下用炭黑/深蓝/米白两色呼应，腕表提质感。"
            )
            kws = [f"男生 {req.scene} {body_shape} 穿搭", f"男生 {height_tier} {pref_text} 配色"]
        else:
            text = (
                f"1. **核心搭配**（适配 {req.weather_summary or '今日气温'} · {req.scene}）："
                f"围绕女性「{body_shape}（{height_tier}）」挑选高腰A字下装或垂坠阔腿裤搭配短款/修身上装。\n"
                f"2. **色彩与材质**：「{pref_text}」主调配合「{skin_tone}」显白领口色系，突出锁骨与肩颈线条。\n"
                f"3. **场合细节**：在「{req.scene}」点缀小巧金属耳饰与得体鞋包，整体比例更显高挑。"
            )
            kws = [f"女生 {body_shape} {req.scene} 显瘦穿搭", f"小个子 {req.scene} {pref_text} 搭配"]
        return title, text, kws

    if req.mode == "makeup":
        if is_male:
            title = f"男士清爽理容导师 · {req.scene}"
            text = (
                f"1. **Step 1 控油清洁保湿**：T区温和控油后用清爽水乳打底，保证「{skin_tone}」不泛油光。\n"
                f"2. **Step 2 自然伪素颜提气色**：薄涂轻润素颜乳均匀肤色，局部点涂遮盖黑眼圈与痘印。\n"
                f"3. **Step 3 修眉与轮廓修饰**：针对「{face_shape}」清理眉周杂毛，强化自然剑眉眉峰。\n"
                f"4. **Step 4 唇部与定妆**：无色哑光润唇膏 + 鼻翼透明散粉定妆，贴合「{req.scene}」零妆感要求。"
            )
            kws = [f"男生 {face_shape} 修眉洁面理容教程", f"男生 {req.scene} 伪素颜清爽打底"]
        else:
            trend_name = req.selected_trend or str(photo.get("recommendedTrend") or "通透日常妆")
            title = f"专属上妆与色彩导师 · {req.scene}"
            text = (
                f"1. **Step 1 服帖底妆**：针对「{skin_tone}」选用轻薄贴肤底妆，面中及法令纹少量多次提亮。\n"
                f"2. **Step 2 眉眼与骨相修容**：围绕「{face_shape}」调整眉峰与颧骨/下颌柔和阴影，切入「{trend_name}」。\n"
                f"3. **Step 3 氛围腮红唇色**：在「{req.scene}」下选显气色低饱和蜜桃/豆沙色，唇颊色系保持一致。\n"
                f"4. **Step 4 定妆与碎发**：重点区域轻压定妆蜜粉，整理太阳穴与颊侧修饰碎发。"
            )
            kws = [f"{face_shape} {trend_name} 教程", f"{skin_tone} {req.scene} 上妆步骤"]
        return title, text, kws

    title = f"出门前上镜质检官 · {gender_cn} × {req.scene}"
    brightness = str(photo.get("brightnessLabel") or "自然采光")
    text = (
        f"1. **当前画面质检**：肤色倾向「{skin_tone}」、脸型「{face_shape}」、采光「{brightness}」。\n"
        f"2. **1分钟微调**：面朝柔和窗光减少顶光眼下阴影；梳理颅顶蓬松度修饰「{face_shape}」两侧。\n"
        f"3. **场景复核**：「{req.scene}」出发前确认领口平整、{('胡茬/眉形干净清爽' if is_male else '嘴角不卡粉唇色匀称')}。"
    )
    kws = [f"{gender_cn} {face_shape} 上镜补光与发型微调", f"{req.scene} 仪态形象自检"]
    return title, text, kws


@router.post("/tab-advice")
async def get_tab_advice(req: BeautyTabAdviceRequest):
    """美美空间 4 大精细场景 AI 角色分工：形象建档顾问 / 天气场合穿搭师 / 妆容理容导师 / 实时质检官。"""
    body_info = classify_body_shape(req.height, req.weight, req.bust, req.waist, req.hip)
    role_title, fallback_text, fallback_kws = _build_tab_advice_fallback(req, body_info)

    is_male = _is_male_gender(req.gender)
    gender_cn = "男生" if is_male else "女生"
    photo = req.photo_analysis or {}
    face_shape = photo.get("faceShape") or req.face_shape or "鹅蛋脸"
    skin_tone = photo.get("skinTone") or req.skin_tone or "自然中性皮"
    pref_str = "、".join(req.preferences) if req.preferences else "简约得体"

    role_prompts = {
        "profile": (
            f"你是「知析 · 形象建档顾问」。请严格站在「{gender_cn}」与「{req.scene}」视角，评估用户身材（{body_info['body_shape']}，"
            f"{body_info['height_tier']}）、脸型（{face_shape}）、肤色（{skin_tone}）和风格偏好（{pref_str}），"
            "分点输出：①身型比例定位与黄金穿衣公式 ②脸型/肤色亮点与穿搭妆发雷区 ③可前往搭配或搜教程的建议（220字内，Markdown 分点）。"
        ),
        "outfit": (
            f"你是「知析 · 天气与场合专属穿搭师」。请严格按照性别「{gender_cn}」与具体场合「{req.scene}」，结合实时天气（{req.weather_summary or '舒适'}）、"
            f"身型（{body_info['body_shape']} / {body_info['height_tier']}）及喜好（{pref_str} / {req.custom_preference or '无'}），"
            f"{'严禁出现半身裙/高跟鞋/口红等女性单品，' if is_male else ''}分点给出完整可落地的【上装+下装+鞋包配饰+配色与场合礼仪技巧】（240字内）。"
        ),
        "makeup": (
            (
                f"你是「知析 · 男士清爽理容导师」。当前用户为男性，场合为「{req.scene}」，脸型「{face_shape}」、肤色「{skin_tone}」，"
                f"目标风格「{req.selected_trend or '干净素颜控油'}」。严禁出现腮红、唇釉等女性化彩妆词，输出 4 步可执行的男士洁面控油、修眉、素颜提气色与定妆方案（220字内）。"
            )
            if is_male
            else (
                f"你是「知析 · 专属上妆与色彩导师」。当前用户为女性，场合为「{req.scene}」，脸型「{face_shape}」、肤色「{skin_tone}」，"
                f"倾向风格「{req.selected_trend or '自然提气色'}」。请输出 4 步贴合脸型骨相与场合正式度的上妆指导（底妆/修容眉眼/腮红唇色/定妆，240字内）。"
            )
        ),
        "camera": (
            f"你是「知析 · 出门前上镜质检官」。结合当前自拍识别参数（采光：{photo.get('brightnessLabel') or '自然光'}、肤色：{skin_tone}、"
            f"脸型：{face_shape}）、性别「{gender_cn}」与即将参加的场合「{req.scene}」，给出简明的状态评价 + 3 条 1 分钟内可完成的光线/发型/领口与仪容微调建议（200字内）。"
        ),
    }

    user_msg = (
        f"身高 {req.height or '--'}cm · 体重 {req.weight or '--'}kg · 三围 {req.bust or '--'}/{req.waist or '--'}/{req.hip or '--'}\n"
        f"脸型：{face_shape} · 肤色：{skin_tone} · 性别：{gender_cn} · 场合：{req.scene}\n"
        f"喜好：{pref_str} {req.custom_preference}".strip()
    )

    advice = fallback_text
    provider = "local-rule"
    model = "beauty-role-v2"
    try:
        llm_text, used_provider, used_model = await chat_complete_with_failover(
            [
                {"role": "system", "content": role_prompts[req.mode]},
                {"role": "user", "content": user_msg},
            ],
            temperature=0.45,
            max_tokens=550,
            timeout=20.0,
        )
        if llm_text:
            advice = llm_text
            provider = used_provider
            model = used_model
    except Exception as exc:
        logger.warning(f"[beauty/tab-advice] LLM failed for {req.mode}, using fallback: {exc}")

    return {
        "ok": True,
        "mode": req.mode,
        "role_title": role_title,
        "advice": advice,
        "suggested_keywords": fallback_kws,
        "provider": provider,
        "model": model,
    }

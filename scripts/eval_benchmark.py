#!/usr/bin/env python3
"""T01.3 / T17 可复现后端质量评测脚本（输出 JSON 指标与可读汇总，支撑参赛报告 D01）。"""
from __future__ import annotations

import asyncio
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient

from app.database import init_db
from app.main import app


SEARCH_BENCHMARK_CASES = [
    {"query": "凯撒密码", "expected_keyword": "古典密码"},
    {"query": "二部图匹配", "expected_keyword": "二部图"},
    {"query": "数字电子技术", "expected_keyword": "数字电子技术"},
    {"query": "DeepSeek", "expected_keyword": "DeepSeek"},
]


def run_benchmark() -> dict:
    asyncio.run(init_db())
    t0 = time.perf_counter()

    search_top1_hits = 0
    search_details = []
    quiz_clean_passes = 0
    quiz_draws = 8
    noise_words = ("服饰", "口红", "锅巴", "糍粑", "折耳根", "脆哨")

    with TestClient(app) as client:
        # 1. Demo search precision on benchmark keywords
        for case in SEARCH_BENCHMARK_CASES:
            r = client.get("/search", params={"q": case["query"], "session_id": "demo_session"})
            data = r.json() if r.status_code == 200 else {}
            videos = data.get("videos") or []
            nodes = data.get("nodes") or []
            segs = data.get("segments") or []
            top_title = (videos[0].get("title") if videos else "") or ""
            blob = json.dumps({"v": videos[:2], "n": nodes[:3], "s": segs[:2]}, ensure_ascii=False)
            hit = case["expected_keyword"].lower() in blob.lower() and "BV1GJ411x7h7" not in blob
            if hit:
                search_top1_hits += 1
            search_details.append({
                "query": case["query"],
                "hit": hit,
                "top_video": top_title,
                "counts": {"videos": len(videos), "nodes": len(nodes), "segments": len(segs)},
            })

        # 2. Blank / expired session zero-leak benchmark
        blank_sid = "benchmark_nonexistent_tenant_999"
        leak_checks = {
            "favorites_local_videos": len((client.get("/favorites/local-videos", params={"session_id": blank_sid}).json() or {}).get("videos", [])),
            "tree_topics": len(client.get("/tree/topics", params={"session_id": blank_sid}).json() or []),
            "tree_stats_nodes": (client.get("/tree/stats", params={"session_id": blank_sid}).json() or {}).get("total_nodes", -1),
            "profile_compiled": ((client.get("/api/profile", params={"session_id": blank_sid}).json() or {}).get("dimensions", {}).get("activity", {}).get("detail", {}).get("compiled_videos", -1)),
        }
        zero_leak_rate = sum(1 for v in leak_checks.values() if v == 0) / len(leak_checks)

        # 3. Quiz cleanliness rate
        for _ in range(quiz_draws):
            rq = client.get("/game/challenge", params={"session_id": "demo_session"})
            if rq.status_code == 200 and not rq.json().get("empty"):
                txt = json.dumps(rq.json(), ensure_ascii=False)
                if not any(w in txt for w in noise_words):
                    quiz_clean_passes += 1

        # 4. SRS bounds & Celia quick latency
        srs_422 = client.post("/srs/review", json={"session_id": "demo_session", "node_id": 1, "quality": 99}).status_code == 422
        t_c0 = time.perf_counter()
        card_ok = client.get("/celia/agent-card").status_code == 200
        card_ms = round((time.perf_counter() - t_c0) * 1000, 2)

    elapsed = round(time.perf_counter() - t0, 2)
    summary = {
        "ok": (
            search_top1_hits == len(SEARCH_BENCHMARK_CASES)
            and zero_leak_rate == 1.0
            and quiz_clean_passes == quiz_draws
            and srs_422
            and card_ok
        ),
        "elapsed_sec": elapsed,
        "metrics": {
            "search_benchmark_recall": f"{search_top1_hits}/{len(SEARCH_BENCHMARK_CASES)} ({100.0 * search_top1_hits / len(SEARCH_BENCHMARK_CASES):.1f}%)",
            "tenant_zero_leak_rate": f"{100.0 * zero_leak_rate:.1f}%",
            "quiz_noise_free_rate": f"{quiz_clean_passes}/{quiz_draws} ({100.0 * quiz_clean_passes / quiz_draws:.1f}%)",
            "srs_boundary_guard_422": srs_422,
            "celia_agent_card_latency_ms": card_ms,
        },
        "search_details": search_details,
        "leak_checks": leak_checks,
    }
    return summary


if __name__ == "__main__":
    res = run_benchmark()
    print(json.dumps(res, ensure_ascii=False, indent=2))
    raise SystemExit(0 if res["ok"] else 1)

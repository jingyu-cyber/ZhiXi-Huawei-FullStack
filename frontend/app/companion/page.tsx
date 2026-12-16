"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  API_BASE_URL,
  huaweiApi,
  type HarmonyContinuationState,
  type HarmonyPairStatusResponse,
} from "@/lib/api";

const DEVICE_LABELS: Record<string, string> = {
  phone: "手机随身端",
  tablet: "平板精读端",
  watch: "手表腕上闪卡",
  headphone: "耳机语音听学",
  screen: "智慧屏看板",
};

function CompanionContent() {
  const searchParams = useSearchParams();
  const pairCode = (searchParams.get("pair") || "").trim().toUpperCase();
  const initialDev = (searchParams.get("device") || "phone").trim().toLowerCase();

  const [device, setDevice] = useState(initialDev || "phone");
  const [status, setStatus] = useState<HarmonyPairStatusResponse | null>(null);
  const [liveState, setLiveState] = useState<HarmonyContinuationState | null>(null);
  const [dueItems, setDueItems] = useState<HarmonyPairStatusResponse["due_items_preview"]>([]);
  const [cardIdx, setCardIdx] = useState(0);
  const [error, setError] = useState("");
  const [ack, setAck] = useState("");
  const [sseConnected, setSseConnected] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const streamSessionRef = useRef<string>("");
  const masteredIdsRef = useRef<Set<number>>(new Set());

  const missingPairError = !pairCode
    ? "链接缺少配对码（pair 参数），请在电脑端「鸿蒙多端同步」页面扫描二维码进入。"
    : "";
  const displayError = missingPairError || error;

  useEffect(() => {
    if (!pairCode) return;
    let cancelled = false;

    const runSync = async () => {
      try {
        const res = await huaweiApi.getPairStatus(pairCode, device, DEVICE_LABELS[device] || device);
        if (cancelled) return;
        setStatus(res);
        setError("");
        if (res.state) setLiveState(res.state);
        const filteredDue = (res.due_items_preview || []).filter(
          (item) => !masteredIdsRef.current.has(item.node_id)
        );
        setDueItems(filteredDue);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "配对码无效或连接后端失败");
      }
    };

    void runSync();
    const timer = setInterval(() => {
      void runSync();
    }, 3500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pairCode, device]);

  useEffect(() => {
    const sid = status?.session_id;
    if (!sid || streamSessionRef.current === sid) return;
    streamSessionRef.current = sid;

    const es = new EventSource(huaweiApi.getContinuationStreamUrl(sid));
    es.onopen = () => setSseConnected(true);
    es.onmessage = (ev) => {
      try {
        const next = JSON.parse(ev.data) as HarmonyContinuationState;
        setLiveState(next);
        setSseConnected(true);
        setAck(`⚡ 已实时收到电脑端推送：${next.active_topic || next.route}`);
      } catch {
        // ignore heartbeat/invalid frame
      }
    };
    es.onerror = () => setSseConnected(false);
    return () => {
      es.close();
      streamSessionRef.current = "";
    };
  }, [status?.session_id]);

  const currentCard = dueItems.length > 0 ? dueItems[cardIdx % dueItems.length] : null;

  const markMastered = async () => {
    if (!currentCard || !status?.session_id || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE_URL}/srs/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: status.session_id,
          node_id: currentCard.node_id,
          quality: 5,
        }),
      });
      if (!res.ok) {
        const msg = await res.text().catch(() => "");
        setError(msg ? `复习提交失败（HTTP ${res.status}）：${msg.slice(0, 80)}` : `复习提交失败（HTTP ${res.status}）`);
        return;
      }
      masteredIdsRef.current.add(currentCard.node_id);
      setError("");
      setDueItems((prev) => prev.filter((d) => d.node_id !== currentCard.node_id));
      setCardIdx(0);
      setAck(`✓ 已同步记录「${currentCard.name}」掌握状态`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "网络异常，复习记录提交失败");
    } finally {
      setSubmitting(false);
    }
  };

  const speakCard = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !currentCard) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(`${currentCard.name}。${currentCard.definition}`);
    u.lang = "zh-CN";
    window.speechSynthesis.speak(u);
  };

  return (
    <main
      style={{
        minHeight: "100vh",
        background: "linear-gradient(160deg, #061310 0%, #0b1f1a 55%, #091722 100%)",
        color: "#ecfdf5",
        padding: "18px 16px 36px",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      <div style={{ maxWidth: 680, margin: "0 auto", display: "grid", gap: 14 }}>
        <header
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            padding: "12px 16px",
            borderRadius: 16,
            background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(52,211,153,0.28)",
          }}
        >
          <div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>知析 ZhiXi · 多端实时伴随端</div>
            <div style={{ fontSize: 12, color: "#a7f3d0", marginTop: 2 }}>
              {status ? `账号：${status.user_name} · 配对码 ${status.pair_code}` : `配对码 ${pairCode || "—"}`}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span
              style={{
                fontSize: 12,
                padding: "4px 10px",
                borderRadius: 999,
                background: sseConnected ? "rgba(16,185,129,0.22)" : "rgba(251,191,36,0.18)",
                color: sseConnected ? "#6ee7b7" : "#fde68a",
              }}
            >
              {sseConnected ? "● SSE 实时连接" : "◐ 轮询同步中"}
            </span>
            <Link
              href="/harmony"
              style={{
                fontSize: 12,
                color: "#d1fae5",
                textDecoration: "none",
                border: "1px solid rgba(255,255,255,0.2)",
                padding: "5px 10px",
                borderRadius: 999,
              }}
            >
              返回控制台
            </Link>
          </div>
        </header>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {Object.entries(DEVICE_LABELS).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setDevice(k)}
              style={{
                padding: "6px 12px",
                borderRadius: 999,
                border: "1px solid",
                borderColor: device === k ? "#34d399" : "rgba(255,255,255,0.18)",
                background: device === k ? "rgba(16,185,129,0.24)" : "rgba(255,255,255,0.05)",
                color: "#ecfdf5",
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {displayError && (
          <div
            style={{
              padding: 14,
              borderRadius: 12,
              background: "rgba(220,38,38,0.18)",
              border: "1px solid rgba(248,113,113,0.4)",
              color: "#fecaca",
              fontSize: 13.5,
            }}
          >
            {displayError}
          </div>
        )}

        {ack && (
          <div
            style={{
              padding: "9px 14px",
              borderRadius: 12,
              background: "rgba(16,185,129,0.16)",
              border: "1px solid rgba(52,211,153,0.4)",
              fontSize: 13,
            }}
          >
            {ack}
          </div>
        )}

        <section
          data-testid="companion-live-state"
          style={{
            padding: 18,
            borderRadius: 18,
            background: "rgba(255,255,255,0.07)",
            border: "1px solid rgba(255,255,255,0.14)",
            display: "grid",
            gap: 8,
          }}
        >
          <div style={{ fontSize: 12, color: "#6ee7b7", fontWeight: 600 }}>
            电脑端实时流转画面 · {DEVICE_LABELS[device] || device}
          </div>
          {liveState ? (
            <>
              <h2 style={{ margin: 0, fontSize: 20 }}>
                {liveState.active_topic || "当前学习流转任务"}
              </h2>
              <p style={{ margin: 0, fontSize: 14, color: "#d1fae5", lineHeight: 1.6 }}>
                {liveState.summary || "已接续当前学习进度，可下方直接刷卡复习。"}
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, fontSize: 12, color: "#9ca3af" }}>
                <span>目标端：{DEVICE_LABELS[liveState.target_device] || liveState.target_device}</span>
                <span>目标路由：{liveState.route}</span>
                <span>待复习：{liveState.due_count} 项</span>
                <span>更新：{liveState.updated_at?.replace("T", " ").slice(0, 19)}</span>
              </div>
            </>
          ) : (
            <p style={{ margin: 0, fontSize: 13.5, color: "#cbd5e1" }}>
              已配对就绪，等待电脑端点击「推送至{DEVICE_LABELS[device] || device}」…
            </p>
          )}
        </section>

        <section
          style={{
            padding: 18,
            borderRadius: 18,
            background: "rgba(255,255,255,0.07)",
            border: "1px solid rgba(255,255,255,0.14)",
            display: "grid",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ fontSize: 14 }}>随身同步复习闪卡</strong>
            <span style={{ fontSize: 12, color: "#a7f3d0" }}>剩余 {dueItems.length} 项</span>
          </div>
          {currentCard ? (
            <>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{currentCard.name}</div>
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6, color: "#d1fae5" }}>
                {currentCard.definition || "来自你的个人共享知识库待复习知识点。"}
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void markMastered()}
                  style={{
                    padding: "8px 14px",
                    borderRadius: 10,
                    border: "none",
                    background: "#10b981",
                    color: "#052e16",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {submitting ? "同步中…" : "✓ 我记住了（写回后端）"}
                </button>
                <button
                  type="button"
                  onClick={() => setCardIdx((i) => i + 1)}
                  style={{
                    padding: "8px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(255,255,255,0.22)",
                    background: "transparent",
                    color: "#ecfdf5",
                    cursor: "pointer",
                  }}
                >
                  下一张
                </button>
                <button
                  type="button"
                  onClick={speakCard}
                  style={{
                    padding: "8px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(255,255,255,0.22)",
                    background: "transparent",
                    color: "#ecfdf5",
                    cursor: "pointer",
                  }}
                >
                  🔊 语音朗读
                </button>
              </div>
            </>
          ) : (
            <p style={{ margin: 0, fontSize: 13.5, color: "#a7f3d0" }}>
              当前暂无到期复习闪卡，或已全部完成巩固。
            </p>
          )}
        </section>
      </div>
    </main>
  );
}

export default function CompanionPage() {
  return (
    <Suspense>
      <CompanionContent />
    </Suspense>
  );
}

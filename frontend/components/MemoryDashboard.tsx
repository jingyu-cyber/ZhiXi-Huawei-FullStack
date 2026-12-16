"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useTheme } from "@/components/ThemeProvider";
import { withTimeout } from "@/lib/async";
import { getSessionId } from "@/lib/api";

const API_BASE = "/api/proxy/api/memory";

function fmt(sec: number): string {
  if (sec < 60) return `${sec} 秒`;
  if (sec < 3600) return `${Math.round(sec / 60)} 分钟`;
  return `${(sec / 3600).toFixed(1)} 小时`;
}

interface MemoryStats {
  total_concepts: number;
  study_logs: number;
  tracked_videos: number;
  total_seconds: number;
  study_days: number;
}

interface MemoryHistoryItem {
  node_id?: number | null;
  concept_name?: string;
  video_title?: string;
  duration_seconds?: number;
  created_at?: string;
}

export default function MemoryDashboard() {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const [stats, setStats] = useState<MemoryStats | null>(null);
  const [history, setHistory] = useState<MemoryHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");

  const loadData = async () => {
    const sid = getSessionId();
    if (!sid) return;
    const [s, h] = await Promise.all([
      withTimeout(fetch(`${API_BASE}/stats?session_id=${encodeURIComponent(sid)}`), 15000).then((r) =>
        r.ok ? r.json() : null
      ),
      withTimeout(fetch(`${API_BASE}/history?limit=30&session_id=${encodeURIComponent(sid)}`), 15000).then((r) =>
        r.ok ? r.json() : { items: [] }
      ),
    ]);
    if (s) setStats(s);
    setHistory(h?.items || []);
  };

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve()
      .then(() => {
        if (!cancelled) setLoading(true);
        return loadData();
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const doSync = async () => {
    const sid = getSessionId();
    if (!sid) {
      setSyncMsg("请先登录");
      return;
    }
    if (syncing) return;
    setSyncing(true);
    setSyncMsg("同步中…");
    try {
      const r = await fetch(`${API_BASE}/sync-from-knowledge?session_id=${encodeURIComponent(sid)}`, { method: "POST" });
      if (!r.ok) {
        setSyncMsg(`同步失败（HTTP ${r.status}）`);
        return;
      }
      const d = await r.json();
      const synced = Number(d.synced || 0);
      const skipped = Number(d.skipped || 0);
      setSyncMsg(
        synced === 0 && skipped > 0
          ? `✓ 已同步 0 条，跳过 ${skipped} 条（知识树已是最新）`
          : `✓ 已同步 ${synced} 条，跳过 ${skipped} 条`
      );
      await loadData();
    } catch {
      setSyncMsg("同步失败，请稍后重试");
    } finally {
      setSyncing(false);
    }
  };

  if (loading) {
    return <div style={{ textAlign: "center", padding: 60, color: "var(--text-tertiary)" }}>加载记忆数据...</div>;
  }

  const card = {
    padding: "16px 20px",
    borderRadius: 10,
    background: "var(--bg-elevated)",
    border: "1px solid var(--border)",
    textAlign: "center" as const,
  };

  const items = [
    { v: stats?.total_concepts || 0, l: "知识点总数", c: isDark ? "#34d399" : "#15803d" },
    { v: stats?.study_logs || 0, l: "学习记录", c: isDark ? "#60a5fa" : "#1d4ed8" },
    { v: fmt(stats?.total_seconds || 0), l: "累计学习", c: isDark ? "#a78bfa" : "#6d28d9" },
    { v: stats?.study_days || 0, l: "学习天数", c: isDark ? "#fbbf24" : "#b45309" },
    { v: stats?.tracked_videos || 0, l: "追踪视频", c: isDark ? "#f87171" : "#dc2626" },
  ];

  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12, marginBottom: 20 }}>
        {items.map((item) => (
          <div key={item.l} style={card}>
            <div style={{ fontSize: 26, fontWeight: 700, color: item.c }}>{item.v}</div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>{item.l}</div>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 20 }}>
        <button
          type="button"
          onClick={doSync}
          disabled={syncing}
          style={{ padding: "8px 20px", borderRadius: 8, border: "none", fontSize: 13, fontWeight: 600, cursor: syncing ? "wait" : "pointer", opacity: syncing ? 0.72 : 1, background: "var(--primary)", color: "var(--on-primary)" }}
        >
          {syncing ? "同步中…" : "同步知识树到记忆系统"}
        </button>
        {syncMsg ? (
          <span
            role="status"
            style={{
              padding: "4px 10px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 500,
              color: syncMsg.includes("失败") ? "#f87171" : "var(--primary)",
              background: "var(--surface)",
              border: "1px solid var(--border)",
            }}
          >
            {syncMsg}
          </span>
        ) : null}
      </div>

      <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>最近学习记录</h3>
      <div style={{ borderRadius: 10, overflow: "hidden", border: "1px solid var(--border)" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "var(--surface)" }}>
              <th style={{ padding: "8px 12px", textAlign: "left", fontWeight: 600, color: "var(--text-secondary)" }}>知识点</th>
              <th style={{ padding: "8px 12px", textAlign: "left", fontWeight: 600, color: "var(--text-secondary)" }}>来源</th>
              <th style={{ padding: "8px 12px", textAlign: "right", fontWeight: 600, color: "var(--text-secondary)" }}>时长</th>
              <th style={{ padding: "8px 12px", textAlign: "right", fontWeight: 600, color: "var(--text-secondary)" }}>日期</th>
            </tr>
          </thead>
          <tbody>
            {history.slice(0, 15).map((h, i) => (
              <tr key={`${h.node_id || "row"}-${i}`} style={{ borderTop: "1px solid var(--border)" }}>
                <td style={{ padding: "8px 12px", color: "var(--ink)" }}>
                  {h.node_id ? (
                    <Link href={`/node/${h.node_id}`} style={{ color: "var(--primary)", fontWeight: 600, textDecoration: "none" }}>
                      {(h.concept_name || "知识点").substring(0, 25)}
                    </Link>
                  ) : (
                    (h.concept_name || "知识点").substring(0, 25)
                  )}
                </td>
                <td style={{ padding: "8px 12px", color: "var(--text-secondary)", maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {((h.video_title || "知识树").toLowerCase() === "knowledge tree" ? "知识树" : h.video_title || "知识树").substring(0, 32)}
                </td>
                <td style={{ padding: "8px 12px", textAlign: "right", color: "var(--text-secondary)", fontFamily: "monospace" }}>{fmt(h.duration_seconds || 0)}</td>
                <td style={{ padding: "8px 12px", textAlign: "right", color: "var(--text-tertiary)", fontSize: 11 }}>{(h.created_at || "").substring(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: 11, color: "var(--text-tertiary)", textAlign: "center", marginTop: 12 }}>
        点击知识点可进入知识树对应章节，查看定义、来源视频和相关知识。
      </p>
    </div>
  );
}

"use client";

import { useState, useEffect } from "react";
import { profileApi, ProfileData } from "@/lib/api";
import { useTheme } from "@/components/ThemeProvider";
import RichMarkdown from "@/components/RichMarkdown";

const DETAIL_LABELS_ZH: Record<string, string> = {
  total_tracked: "追踪节点",
  mastered: "已掌握",
  due_today: "待复习",
  compiled_videos: "已编译视频",
  collections: "收藏夹",
  memory_nodes: "记忆节点",
  topic_count: "专题数",
  knowledge_nodes: "知识节点",
  topic_diversity: "主题广度",
  total_challenges: "累计挑战",
  correct_count: "答对次数",
  accuracy: "正确率",
  total_memories: "记忆总数",
  strong_memories: "稳固记忆",
  decaying_memories: "衰减记忆",
  avg_retention: "平均留存",
};

function formatProfileDetail(key: string, val: unknown): string {
  const label = DETAIL_LABELS_ZH[key] || key;
  if ((key === "accuracy" || key === "avg_retention") && typeof val === "number") {
    return `${label}: ${val <= 1 ? Math.round(val * 100) : Math.round(val)}%`;
  }
  return `${label}: ${String(val)}`;
}

const PROFILE_QUICK_PROMPTS = [
  "分析我最薄弱的 2 个维度",
  "给我制定 7 天提分复习计划",
  "如何提升记忆健康度与掌握度？",
];

interface Props {
  sessionId: string;
}

export default function ProfilePanel({ sessionId }: Props) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [dialogMsg, setDialogMsg] = useState("");
  const [dialogRes, setDialogRes] = useState("");
  const [dialogLoading, setDialogLoading] = useState(false);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setLoading(true);
    });
    profileApi
      .get(sessionId)
      .then((res) => {
        if (!cancelled) setProfile(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const sendDialog = async (overrideMsg?: string) => {
    const q = (overrideMsg ?? dialogMsg).trim();
    if (!q || !sessionId || dialogLoading) return;
    if (overrideMsg) setDialogMsg(overrideMsg);
    setDialogLoading(true);
    try {
      const res = await profileApi.dialog(q, sessionId);
      setDialogRes(res.response);
      if (res.profile) setProfile(res.profile);
    } catch {
      setDialogRes("对话失败，请稍后重试");
    } finally {
      setDialogLoading(false);
    }
  };

  if (loading) {
    return (
      <div style={{ textAlign: "center", padding: 40, color: "var(--text-tertiary)" }}>
        加载画像数据...
      </div>
    );
  }

  if (!profile || !profile.dimensions) {
    return (
      <div style={{ textAlign: "center", padding: 40, color: "var(--text-tertiary)" }}>
        暂无学习数据，编译视频并收藏后即可生成画像
      </div>
    );
  }

  const dims = profile.dimensions;
  const dimList = Object.values(dims) as ProfileData["dimensions"][keyof ProfileData["dimensions"]][];
  const radarData = profile.radar;
  const labels = radarData.labels.length > 0 ? radarData.labels : dimList.map((d) => d.label);
  const values = radarData.values.length > 0 ? radarData.values : dimList.map((d) => d.score);

  // SVG 雷达图参数
  const cx = 150, cy = 150, r = 110;
  const n = values.length;
  const angleSlice = (2 * Math.PI) / n;

  const getPoint = (i: number, val: number) => {
    const angle = angleSlice * i - Math.PI / 2;
    const dist = r * Math.max(0.02, val);
    return {
      x: cx + dist * Math.cos(angle),
      y: cy + dist * Math.sin(angle),
    };
  };

  // 背景网格
  const gridLevels = [0.25, 0.5, 0.75, 1.0];
  const gridPolygons = gridLevels.map((level) => {
    const pts = Array.from({ length: n }, (_, i) => {
      const p = getPoint(i, level);
      return `${p.x},${p.y}`;
    }).join(" ");
    return <polygon key={level} points={pts} fill="none" stroke="var(--border)" strokeWidth="1" opacity="0.65" />;
  });

  // 轴线
  const axes = Array.from({ length: n }, (_, i) => {
    const p = getPoint(i, 1.05);
    return <line key={`a${i}`} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke="var(--border)" strokeWidth="1" />;
  });

  // 数据多边形
  const dataPts = Array.from({ length: n }, (_, i) => {
    const p = getPoint(i, values[i]);
    return `${p.x},${p.y}`;
  }).join(" ");

  // 标签
  const labelPositions = Array.from({ length: n }, (_, i) => {
    const p = getPoint(i, 1.22);
    return { x: p.x, y: p.y, label: labels[i] };
  });

  const levelColors: Record<string, string> = isDark
    ? {
        expert: "#4ade80",
        advanced: "#60a5fa",
        intermediate: "#fbbf24",
        beginner: "#fb923c",
        novice: "#f87171",
      }
    : {
        expert: "#15803d",
        advanced: "#1d4ed8",
        intermediate: "#b45309",
        beginner: "#c2410c",
        novice: "#b91c1c",
      };

  return (
    <div>
      {/* 综合评级 */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 20,
          padding: "16px 20px",
          background: "var(--bg-elevated)",
          borderRadius: 12,
          border: "1px solid var(--border)",
        }}
      >
        <div>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 4 }}>
            综合学习评级
          </div>
          <div style={{ fontSize: 28, fontWeight: 700, color: "var(--ink)" }}>
            {profile.composite_label}
          </div>
        </div>
        <div
          style={{
            width: 58,
            height: 58,
            borderRadius: "50%",
            background: `conic-gradient(${levelColors[profile.composite_level] || "#3b82f6"} ${Math.round(profile.composite_score * 360)}deg, var(--bg-sunken) 0deg)`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: "50%",
              background: "var(--bg-elevated)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 13,
              fontWeight: 700,
              color: "var(--ink)",
            }}
          >
            {Math.round(profile.composite_score * 100)}%
          </div>
        </div>
      </div>

      {/* 6 维雷达图 */}
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          marginBottom: 20,
          padding: 16,
          background: "var(--bg-elevated)",
          borderRadius: 12,
          border: "1px solid var(--border)",
        }}
      >
        <svg width="316" height="316" viewBox="-18 -18 336 336" style={{ overflow: "visible" }}>
          {gridPolygons}
          {axes}
          <polygon
            points={dataPts}
            fill="rgba(59, 130, 246, 0.20)"
            stroke="#3b82f6"
            strokeWidth="2"
          />
          {Array.from({ length: n }, (_, i) => {
            const p = getPoint(i, values[i]);
            return <circle key={`d${i}`} cx={p.x} cy={p.y} r="4" fill="#3b82f6" />;
          })}
          {labelPositions.map((lp, i) => (
            <text
              key={`t${i}`}
              x={lp.x}
              y={lp.y}
              textAnchor="middle"
              dominantBaseline="middle"
              fontSize="11"
              fill="var(--text-secondary)"
            >
              {lp.label}
            </text>
          ))}
        </svg>
      </div>

      {/* 6 维详情卡片 */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 12, marginBottom: 20 }}>
        {dimList.map((dim) => (
          <div
            key={dim.label}
            style={{
              padding: "14px 16px",
              background: "var(--bg-elevated)",
              borderRadius: 10,
              border: "1px solid var(--border)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>{dim.label}</span>
              <span
                style={{
                  fontSize: 11,
                  padding: "2px 8px",
                  borderRadius: 10,
                  background: `${levelColors[dim.level] || (isDark ? "#60a5fa" : "#1d4ed8")}${isDark ? "24" : "18"}`,
                  color: levelColors[dim.level] || (isDark ? "#60a5fa" : "#1d4ed8"),
                  fontWeight: 600,
                }}
              >
                {dim.label_cn}
              </span>
            </div>
            {/* 进度条 */}
            <div style={{ height: 6, background: "var(--bg-sunken)", borderRadius: 3, marginBottom: 8 }}>
              <div
                style={{
                  height: "100%",
                  width: `${Math.round(dim.score * 100)}%`,
                  background: levelColors[dim.level] || "#3b82f6",
                  borderRadius: 3,
                  transition: "width 0.5s ease",
                }}
              />
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
              {Object.entries(dim.detail || {})
                .filter(([, v]) => typeof v !== "object")
                .slice(0, 3)
                .map(([k, v]) => formatProfileDetail(k, v))
                .join(" · ")}
            </div>
          </div>
        ))}
      </div>

      {/* 对话式画像入口 */}
      <div
        style={{
          padding: 16,
          marginBottom: 96,
          background: "var(--bg-elevated)",
          borderRadius: 12,
          border: "1px solid var(--border)",
        }}
      >
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10, color: "var(--ink)" }}>
          与 AI 对话分析你的学习状态
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
          {PROFILE_QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              className="lx-chip"
              disabled={dialogLoading}
              onClick={() => void sendDialog(q)}
            >
              {q}
            </button>
          ))}
        </div>
        {dialogRes && (
          <div
            style={{
              padding: "10px 14px",
              marginBottom: 10,
              background: "var(--surface)",
              borderRadius: 8,
            }}
          >
            <RichMarkdown content={dialogRes} />
          </div>
        )}
        <div className="lx-pet-safe-row" style={{ display: "flex", gap: 8 }}>
          <input
            type="text"
            value={dialogMsg}
            onChange={(e) => setDialogMsg(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void sendDialog()}
            placeholder="例如：我的薄弱环节在哪？给我一些建议..."
            style={{
              flex: 1,
              padding: "8px 12px",
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: "var(--bg-sunken)",
              color: "var(--ink)",
              fontSize: 13,
              outline: "none",
            }}
          />
          <button
            type="button"
            onClick={() => void sendDialog()}
            disabled={dialogLoading || !dialogMsg.trim()}
            style={{
              padding: "8px 16px",
              background: dialogLoading || !dialogMsg.trim() ? "var(--text-tertiary)" : "var(--primary)",
              color: "var(--on-primary)",
              border: "none",
              borderRadius: 8,
              fontSize: 13,
              fontWeight: 600,
              cursor: dialogLoading || !dialogMsg.trim() ? "not-allowed" : "pointer",
            }}
          >
            {dialogLoading ? "分析中..." : "提问"}
          </button>
        </div>
      </div>
    </div>
  );
}

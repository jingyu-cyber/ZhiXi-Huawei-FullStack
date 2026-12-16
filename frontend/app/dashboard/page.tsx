"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import { FEATURE_ICONS } from "@/components/FeatureIcon";
import { useBuddy } from "@/components/BuddyProvider";
import { API_BASE_URL, authApi, CompiledVideoItem, treeApi } from "@/lib/api";
import { PLANET_ZONES } from "@/lib/features";
import { cleanDueItems, type DueItem } from "@/lib/review";
import { useAuthSession } from "@/lib/session";

export default function DashboardPage() {
  const { sessionId, userName: sessionUserName } = useAuthSession();
  const { setDockOpen } = useBuddy();
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [compiledVideos, setCompiledVideos] = useState<CompiledVideoItem[]>([]);
  const [stats, setStats] = useState({
    compiled: 0,
    nodes: 0,
    memories: 0,
    dueCount: 0,
  });
  const [hasBeautyProfile] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return Boolean(localStorage.getItem("zhixi-beauty-profile"));
    } catch {
      return false;
    }
  });

  const fetchDashboardSnapshot = useCallback(async (sid: string) => {
    const [restored, treeStats, dueRes] = await Promise.all([
      authApi.restoreState(sid).catch(() => null),
      treeApi.getStats(sid).catch(() => null),
      fetch(`${API_BASE_URL}/srs/due?session_id=${encodeURIComponent(sid)}&limit=50`)
        .then((r) => (r.ok ? (r.json() as Promise<{ items?: DueItem[] }>) : null))
        .catch(() => null),
    ]);
    const dueCount = dueRes?.items ? cleanDueItems(dueRes.items).length : 0;
    return {
      videos: restored?.compiled_videos?.slice(0, 6) ?? [],
      stats: {
        compiled: restored?.total_compiled ?? treeStats?.total_videos ?? 0,
        nodes: treeStats?.total_nodes ?? restored?.knowledge_node_count ?? 0,
        memories: restored?.memory_node_count ?? 0,
        dueCount,
      },
    };
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      const snap = await fetchDashboardSnapshot(sessionId);
      setCompiledVideos(snap.videos);
      setStats(snap.stats);
      setLoaded(true);
    } finally {
      setLoading(false);
    }
  }, [sessionId, fetchDashboardSnapshot]);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    void fetchDashboardSnapshot(sessionId).then((snap) => {
      if (cancelled) return;
      setCompiledVideos(snap.videos);
      setStats(snap.stats);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId, fetchDashboardSnapshot]);

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 6) return "夜深了";
    if (hour < 12) return "上午好";
    if (hour < 18) return "下午好";
    return "晚上好";
  }, []);

  const userName = sessionUserName || "同学";

  return (
    <FeatureShell
      title="总览空间"
      subtitle="学习数据总览与四大星球工作台"
      actions={
        <div className="lx-dash-top-actions">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void loadDashboard()} disabled={loading}>
            {loading ? "同步中…" : "↻ 刷新数据"}
          </button>
          <Link href="/agent-pipeline" className="btn btn-primary btn-sm">
            Agent 管线 ›
          </Link>
        </div>
      }
    >
      <div className="feature-container lx-dash-page" style={{ maxWidth: 1120 }}>
        {/* 问候与核心快捷动作 */}
        <section className="lx-dash-hero">
          <div>
            <span className="lx-dash-kicker">ZhiXi Personal Workspace</span>
            <h1>
              {greeting}，{userName}
            </h1>
            <p>
              当前账号知识图谱已汇集 <strong>{loaded ? stats.nodes : "…"}</strong> 个知识节点、
              <strong>{loaded ? stats.compiled : "…"}</strong> 份编译视频资料，今日待复习{" "}
              <strong>{loaded ? stats.dueCount : "…"}</strong> 项。
            </p>
            <div className="lx-dash-hero-actions">
              <Link href="/plan" className="btn btn-primary btn-sm">
                开始今日复习 ({loaded ? stats.dueCount : "…"})
              </Link>
              <Link href="/qa?tab=ask" className="btn btn-outline btn-sm">
                向小析提问
              </Link>
              <Link href="/graph" className="btn btn-outline btn-sm">
                打开知识图谱
              </Link>
              <Link href="/decision" className="btn btn-outline btn-sm">
                AI 智慧决策
              </Link>
              <button
                type="button"
                data-testid="dashboard-open-galaxy"
                className="btn btn-outline btn-sm lx-dash-galaxy-btn"
                onClick={() => setDockOpen(true)}
              >
                🚀 打开 3D 功能宇宙
              </button>
            </div>
          </div>

          <div className="lx-dash-kpi-grid" aria-label="核心学习指标">
            <div className="lx-dash-kpi">
              <span className="lx-dash-kpi-label">已编译视频</span>
              <strong>{loaded ? stats.compiled : "…"}</strong>
            </div>
            <div className="lx-dash-kpi">
              <span className="lx-dash-kpi-label">共享知识节点</span>
              <strong>{loaded ? stats.nodes : "…"}</strong>
            </div>
            <div className="lx-dash-kpi">
              <span className="lx-dash-kpi-label">记忆轨迹节点</span>
              <strong>{loaded ? stats.memories : "…"}</strong>
            </div>
            <div className="lx-dash-kpi">
              <span className="lx-dash-kpi-label">今日待复习</span>
              <strong style={{ color: stats.dueCount > 0 ? "var(--accent)" : "var(--primary)" }}>
                {loaded ? stats.dueCount : "…"}
              </strong>
            </div>
          </div>
        </section>

        {/* 四大星球工作台直达 */}
        <section className="lx-dash-section">
          <div className="lx-dash-section-head">
            <h2>四大星球能力导航</h2>
            <span>{hasBeautyProfile ? "形象档案已就绪 · 全模块可用" : "点击下方卡片直达各星球能力模块"}</span>
          </div>

          <div className="lx-dash-zones">
            {PLANET_ZONES.map((zone) => (
              <div key={zone.id} className="lx-dash-zone-card">
                <div className="lx-dash-zone-head">
                  <span className="lx-dash-zone-dot" style={{ background: zone.accent }} />
                  <div>
                    <h3>{zone.name}</h3>
                    <p>{zone.subtitle}</p>
                  </div>
                </div>
                <div className="lx-dash-zone-links">
                  {zone.features.map((feat) => (
                    <Link key={feat.id} href={feat.href} className="lx-dash-feat-chip">
                      <span className="lx-dash-feat-icon" style={{ color: zone.accent }}>
                        {FEATURE_ICONS[feat.icon]}
                      </span>
                      <span className="lx-dash-feat-text">
                        <strong>{feat.shortLabel}</strong>
                        <small>{feat.desc}</small>
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 最近编译视频 */}
        <section className="lx-dash-section">
          <div className="lx-dash-section-head">
            <h2>最近已编译视频 ({compiledVideos.length})</h2>
            <Link href="/library" className="drawer-video-link">
              前往收藏库整理 →
            </Link>
          </div>
          {compiledVideos.length === 0 ? (
            <div className="qa-empty-box" data-testid="dashboard-empty-onboarding">
              {sessionId !== "demo_session" ? (
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <p style={{ margin: 0 }}>
                    当前是您的独立个人知识库（未混用演示账号数据）。绑定 B 站账号即可拉取个人收藏夹视频，或直接导入课程链接。
                  </p>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <Link href="/sources?bind=bilibili" className="btn btn-primary btn-sm">
                      📺 绑定我的 B 站收藏夹
                    </Link>
                    <Link href="/compile" className="btn btn-outline btn-sm">
                      + 导入学习链接 / 编译视频
                    </Link>
                  </div>
                </div>
              ) : (
                <p style={{ margin: 0 }}>暂未读取到编译记录，前往「视频编译」导入并解析首个学习视频。</p>
              )}
            </div>
          ) : (
            <div className="lx-dash-video-grid">
              {compiledVideos.map((v) => (
                <Link key={v.bvid} href={`/video/${v.bvid}`} className="lx-dash-video-card">
                  <div className="lx-dash-video-title">{v.title}</div>
                  <div className="lx-dash-video-meta">
                    <span>{v.owner_name || "UP主"}</span>
                    <span>{v.knowledge_node_count ?? 0} 个知识点</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </FeatureShell>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import KnowledgeTree from "@/components/KnowledgeTree";
import KnowledgeGraph3D from "@/components/KnowledgeGraph3D";
import ImportUrlModal from "@/components/ImportUrlModal";
import { BuildStatus, knowledgeApi, NodeDetail, treeApi, TreeStats } from "@/lib/api";
import { formatNodeType } from "@/lib/nodeLabels";
import {
  isActiveSession,
  KnowledgeBuildTaskSnapshot,
  readKnowledgeBuildTask,
  useAuthSession,
  writeKnowledgeBuildTask,
} from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";

type GraphPageStatus = "loading" | "building" | "failed" | "empty" | "ready";

interface PendingNodeItem {
  id: number;
  name: string;
  node_type: string;
  definition?: string;
  confidence: number;
  source_count: number;
}

const REVIEW_LABELS: Record<string, string> = {
  auto: "自动抽取",
  pending: "待复核",
  approved: "已确认准确",
  rejected: "标记需修订",
};

const SEMANTIC_EDGE_LEGEND = [
  { key: "prerequisite", label: "前置依赖", color: "#4f7a5b" },
  { key: "part_of", label: "包含归属", color: "#3b82f6" },
  { key: "contrast", label: "对比关联", color: "#d97706" },
  { key: "related", label: "延伸相关", color: "#9ca3af" },
] as const;

export default function GraphPage() {
  const { sessionId, scopeKey } = useAuthSession();
  const [stats, setStats] = useState<TreeStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
  const [nodeDetail, setNodeDetail] = useState<NodeDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [treeKey, setTreeKey] = useState(0);
  const [viewMode, setViewMode] = useState<"tree" | "graph3d">("tree");
  const [colorMode, setColorMode] = useState<"type" | "community">("type");

  useAgentCommand("/graph", (cmd) => {
    if (cmd.action === "view_3d" || cmd.payload?.view === "3d") {
      setViewMode("graph3d");
    } else if (cmd.action === "view_2d" || cmd.payload?.view === "2d") {
      setViewMode("tree");
    } else if (cmd.action === "open_import") {
      setImportModalOpen(true);
    }
  });

  useEffect(() => {
    const syncViewFromUrl = () => {
      if (typeof window === "undefined") return;
      const v = new URLSearchParams(window.location.search).get("view");
      if (v === "3d") {
        setViewMode("graph3d");
      } else if (v === "2d") {
        setViewMode("tree");
      }
    };
    void Promise.resolve().then(syncViewFromUrl);
    window.addEventListener("popstate", syncViewFromUrl);
    return () => window.removeEventListener("popstate", syncViewFromUrl);
  }, []);
  const [buildTask, setBuildTask] = useState<KnowledgeBuildTaskSnapshot | null>(null);
  const [pendingNodes, setPendingNodes] = useState<PendingNodeItem[]>([]);
  const [showPendingPop, setShowPendingPop] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewNotice, setReviewNotice] = useState("");

  const detailRequestId = useRef(0);
  const statsRequestId = useRef(0);
  const buildPollId = useRef(0);

  const refreshStats = useCallback(
    (activeSessionId?: string | null) => {
      const sid = activeSessionId ?? sessionId;
      if (!sid) {
        setStats(null);
        setStatsLoading(false);
        return;
      }
      const requestId = ++statsRequestId.current;
      setStatsLoading(true);
      treeApi
        .getStats(sid)
        .then((data) => {
          if (statsRequestId.current === requestId && isActiveSession(sid)) setStats(data);
        })
        .catch(() => {
          if (statsRequestId.current === requestId && isActiveSession(sid)) setStats(null);
        })
        .finally(() => {
          if (statsRequestId.current === requestId && isActiveSession(sid)) setStatsLoading(false);
        });
      treeApi
        .getPending(50)
        .then((list) => {
          if (isActiveSession(sid)) setPendingNodes(Array.isArray(list) ? list : []);
        })
        .catch(() => {
          if (isActiveSession(sid)) setPendingNodes([]);
        });
    },
    [sessionId]
  );

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setStats(null);
      setStatsLoading(false);
      setSelectedNodeId(null);
      setNodeDetail(null);
      setDetailLoading(false);
      setBuildTask(sessionId ? readKnowledgeBuildTask(sessionId) : null);
      setTreeKey((k) => k + 1);
      if (sessionId) refreshStats(sessionId);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId, scopeKey, refreshStats]);

  useEffect(() => {
    let cancelled = false;
    if (!sessionId) {
      void Promise.resolve().then(() => {
        if (!cancelled) setBuildTask(null);
      });
      return () => {
        cancelled = true;
      };
    }
    const syncTask = () => setBuildTask(readKnowledgeBuildTask(sessionId));
    void Promise.resolve().then(() => {
      if (!cancelled) syncTask();
    });
    window.addEventListener("storage", syncTask);
    window.addEventListener("bilimind:build-task-change", syncTask);
    return () => {
      cancelled = true;
      window.removeEventListener("storage", syncTask);
      window.removeEventListener("bilimind:build-task-change", syncTask);
    };
  }, [sessionId, scopeKey]);

  const latestBuildTaskRef = useRef(buildTask);
  useEffect(() => {
    latestBuildTaskRef.current = buildTask;
  }, [buildTask]);

  useEffect(() => {
    const taskId = buildTask?.taskId;
    const taskStatus = buildTask?.status;
    if (!sessionId || !taskId) return;
    if (taskStatus !== "pending" && taskStatus !== "running") return;

    const pollId = ++buildPollId.current;
    const activeSessionId = sessionId;
    let cancelled = false;

    const poll = async () => {
      try {
        const status: BuildStatus = await knowledgeApi.getBuildStatus(taskId, activeSessionId);
        if (cancelled || buildPollId.current !== pollId || !isActiveSession(activeSessionId)) return;
        const snapshot: KnowledgeBuildTaskSnapshot = {
          taskId: status.task_id,
          status: status.status,
          message: status.message,
          progress: status.progress,
          currentStep: status.current_step,
          updatedAt: Date.now(),
        };
        writeKnowledgeBuildTask(activeSessionId, snapshot);
        setBuildTask(snapshot);

        if (status.status === "pending" || status.status === "running") {
          setTimeout(poll, 1200);
          return;
        }
        refreshStats(activeSessionId);
        setTreeKey((k) => k + 1);
      } catch {
        if (cancelled || buildPollId.current !== pollId || !isActiveSession(activeSessionId)) return;
        const curTask = latestBuildTaskRef.current;
        const failedTask: KnowledgeBuildTaskSnapshot = {
          taskId,
          status: "failed",
          message: "构建状态获取失败，请稍后重试",
          progress: curTask?.progress ?? 0,
          currentStep: curTask?.currentStep ?? "",
          updatedAt: Date.now(),
        };
        writeKnowledgeBuildTask(activeSessionId, failedTask);
        setBuildTask(failedTask);
      }
    };

    void poll();
    return () => {
      cancelled = true;
    };
  }, [sessionId, buildTask?.taskId, buildTask?.status, refreshStats]);

  const handleNodeSelect = useCallback(
    (nodeId: number) => {
      setSelectedNodeId(nodeId);
      setReviewNotice("");
      if (nodeId <= 0 || !sessionId) {
        setNodeDetail(null);
        return;
      }
      const requestId = ++detailRequestId.current;
      const activeSessionId = sessionId;
      setDetailLoading(true);
      treeApi
        .getNodeDetail(nodeId, activeSessionId)
        .then((detail) => {
          if (detailRequestId.current === requestId && isActiveSession(activeSessionId)) setNodeDetail(detail);
        })
        .catch(() => setNodeDetail(null))
        .finally(() => {
          if (detailRequestId.current === requestId && isActiveSession(activeSessionId)) setDetailLoading(false);
        });
    },
    [sessionId]
  );

  const handleReviewNode = async (action: "approve" | "reject") => {
    if (!nodeDetail || !sessionId || reviewing) return;
    setReviewing(true);
    setReviewNotice("");
    try {
      const res = await treeApi.reviewNode(nodeDetail.id, action);
      setNodeDetail((prev) => (prev ? { ...prev, review_status: res.review_status } : prev));
      setPendingNodes((prev) => prev.filter((item) => item.id !== nodeDetail.id));
      setReviewNotice(action === "approve" ? "已确认为准确知识点" : "已标记为需修订");
      refreshStats(sessionId);
    } catch {
      setReviewNotice("复核提交失败，请稍后重试");
    } finally {
      setReviewing(false);
    }
  };

  const hasTreeData = (stats?.total_nodes || 0) > 0;
  let pageStatus: GraphPageStatus = "empty";
  if (statsLoading && !stats) {
    pageStatus = "loading";
  } else if (hasTreeData) {
    pageStatus = "ready";
  } else if (buildTask?.status === "pending" || buildTask?.status === "running") {
    pageStatus = "building";
  } else if (buildTask?.status === "failed") {
    pageStatus = "failed";
  }

  const actions = (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <div className="feature-seg-tabs" role="tablist" aria-label="图谱视图切换">
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === "tree"}
          className={`feature-seg-tab ${viewMode === "tree" ? "is-active" : ""}`}
          onClick={() => setViewMode("tree")}
        >
          2D 知识树
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === "graph3d"}
          className={`feature-seg-tab ${viewMode === "graph3d" ? "is-active" : ""}`}
          onClick={() => setViewMode("graph3d")}
        >
          3D 图谱
        </button>
      </div>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setImportModalOpen(true)}>
        + 导入链接
      </button>
    </div>
  );

  return (
    <FeatureShell title="知识图谱" subtitle="概念结构与 3D 关系网络" actions={actions} fullBleed>
      <div className="graph-stats-bar">
        <div className="graph-stats-items">
          <span>
            <strong>{stats?.total_nodes ?? 0}</strong> 知识点
          </span>
          <span>
            <strong>{stats?.total_topics ?? 0}</strong> 主题
          </span>
          <span>
            <strong>{stats?.total_edges ?? 0}</strong> 关系
          </span>
          <span>
            <strong>{stats?.total_videos ?? 0}</strong> 来源视频
          </span>
        </div>

        <div className="graph-bar-right">
          <div className="graph-legend-row" aria-label="教学语义边图例">
            {SEMANTIC_EDGE_LEGEND.map((item) => (
              <span key={item.key} className="graph-legend-item">
                <i style={{ background: item.color }} />
                {item.label}
              </span>
            ))}
          </div>

          <div className="graph-pending-wrap">
            <button
              type="button"
              className={`graph-pending-pill ${pendingNodes.length > 0 ? "has-pending" : ""}`}
              onClick={() => setShowPendingPop((v) => !v)}
            >
              待复核 {pendingNodes.length}
            </button>
            {showPendingPop && (
              <div className="graph-pending-pop" role="dialog" aria-label="待复核知识点列表">
                <div className="graph-pending-pop-head">
                  <strong>低置信 / 待复核节点 ({pendingNodes.length})</strong>
                  <button type="button" className="dock-close" onClick={() => setShowPendingPop(false)}>
                    ✕
                  </button>
                </div>
                {pendingNodes.length === 0 ? (
                  <p className="graph-pending-empty">当前没有待复核节点</p>
                ) : (
                  <div className="graph-pending-list">
                    {pendingNodes.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        className="graph-pending-item"
                        onClick={() => {
                          setShowPendingPop(false);
                          handleNodeSelect(n.id);
                        }}
                      >
                        <strong>{n.name}</strong>
                        <small>
                          {formatNodeType(n.node_type)} · 置信度 {Math.round(n.confidence * 100)}%
                        </small>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {(buildTask?.status === "pending" || buildTask?.status === "running") && (
            <span className="graph-build-pill">
              {buildTask.currentStep || "构建知识图谱中"} · {Math.round(buildTask.progress || 0)}%
            </span>
          )}
        </div>
      </div>

      <div className="graph-stage">
        <div className="graph-canvas">
          {pageStatus === "ready" && viewMode === "tree" && (
            <div className="graph-tree-scroll">
              <KnowledgeTree
                key={`${scopeKey}-${treeKey}`}
                sessionId={sessionId}
                onNodeSelect={handleNodeSelect}
                selectedNodeId={selectedNodeId}
              />
            </div>
          )}

          {pageStatus === "ready" && viewMode === "graph3d" && (
            <div className="graph-3d-wrap">
              <KnowledgeGraph3D
                key={`${scopeKey}-${treeKey}`}
                sessionId={sessionId}
                onNodeSelect={handleNodeSelect}
                selectedNodeId={selectedNodeId}
                colorMode={colorMode}
                onToggleColorMode={() => setColorMode((m) => (m === "type" ? "community" : "type"))}
              />
            </div>
          )}

          {pageStatus !== "ready" && (
            <div className="graph-empty-state">
              {pageStatus === "loading" ? (
                <div className="loading-state">正在加载当前账号的知识图谱...</div>
              ) : pageStatus === "building" ? (
                <>
                  <h3>正在构建知识图谱</h3>
                  <p>{buildTask?.currentStep || "正在抽取知识点和建立关系，请稍候…"}</p>
                  <span className="graph-build-pill">{Math.round(buildTask?.progress || 0)}%</span>
                </>
              ) : (
                <>
                  <h3>{pageStatus === "failed" ? "知识图谱构建失败" : "当前知识库暂无图谱节点"}</h3>
                  <p>
                    {pageStatus === "failed"
                      ? buildTask?.message || "请重新编译视频或导入链接"
                      : "前往「视频编译」处理收藏视频，或直接粘贴 B站 / 知乎 / 小红书链接导入。"}
                  </p>
                  <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
                    <Link href="/compile" className="btn btn-primary btn-sm">
                      前往视频编译 ›
                    </Link>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setImportModalOpen(true)}>
                      导入链接
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {selectedNodeId && selectedNodeId > 0 && (
          <aside className="graph-drawer" aria-label="节点详情抽屉">
            <div className="graph-drawer-head">
              <strong>节点详情</strong>
              <button
                type="button"
                className="dock-close"
                aria-label="关闭节点详情"
                onClick={() => {
                  setSelectedNodeId(null);
                  setNodeDetail(null);
                }}
              >
                ✕
              </button>
            </div>

            {detailLoading ? (
              <div className="loading-state" style={{ padding: 32 }}>
                加载节点详情...
              </div>
            ) : nodeDetail ? (
              <div className="graph-drawer-body">
                {nodeDetail.tree_position && nodeDetail.tree_position.length > 0 && (
                  <div className="node-breadcrumb" style={{ marginBottom: 10 }}>
                    {nodeDetail.tree_position.map((pos, i) => (
                      <span key={pos.id}>
                        {i > 0 && <span className="breadcrumb-arrow">›</span>}
                        <span
                          className={`breadcrumb-item ${pos.id === nodeDetail.id ? "current" : "clickable"}`}
                          onClick={() => pos.id !== nodeDetail.id && handleNodeSelect(pos.id)}
                        >
                          {pos.name}
                        </span>
                      </span>
                    ))}
                  </div>
                )}

                <div className="node-hero-card" style={{ marginBottom: 14 }}>
                  <div className="node-hero-top">
                    <span className={`node-type-pill pill-${nodeDetail.node_type}`}>{formatNodeType(nodeDetail.node_type)}</span>
                    <div className="node-hero-metrics">
                      <span className="metric">
                        <span className="metric-value">{"●".repeat(Math.max(1, nodeDetail.difficulty || 1))}</span>
                        <span className="metric-label">难度</span>
                      </span>
                      <span className="metric">
                        <span className="metric-value">{Math.round(nodeDetail.confidence * 100)}%</span>
                        <span className="metric-label">置信度</span>
                      </span>
                    </div>
                  </div>
                  <h2 className="node-hero-name" style={{ fontSize: 20 }}>
                    {nodeDetail.name}
                  </h2>
                  {nodeDetail.definition && <p className="node-hero-def">{nodeDetail.definition}</p>}

                  <div className="node-hero-actions" style={{ flexWrap: "wrap" }}>
                    <Link href={`/qa?q=${encodeURIComponent(nodeDetail.name)}`} className="btn btn-sm btn-primary">
                      去检索问答
                    </Link>
                    <Link href={`/node/${nodeDetail.id}`} className="btn btn-sm btn-outline">
                      完整详情
                    </Link>
                    <Link href={`/plan?target=${encodeURIComponent(nodeDetail.name)}`} className="btn btn-sm btn-outline">
                      生成路径
                    </Link>
                  </div>

                  <div className="review-action-box">
                    <div className="review-status-row">
                      <span className={`review-status-pill is-${nodeDetail.review_status || "auto"}`}>
                        {REVIEW_LABELS[nodeDetail.review_status] || nodeDetail.review_status || "自动抽取"}
                      </span>
                      {reviewNotice && <span className="review-notice">{reviewNotice}</span>}
                    </div>
                    <div className="review-action-row">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        disabled={reviewing}
                        onClick={() => void handleReviewNode("approve")}
                      >
                        ✓ 确认准确
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        disabled={reviewing}
                        onClick={() => void handleReviewNode("reject")}
                      >
                        ✕ 标记需修订
                      </button>
                    </div>
                  </div>
                </div>

                {nodeDetail.prerequisites.length > 0 && (
                  <div className="relation-block" style={{ marginBottom: 12 }}>
                    <h4 className="relation-title">↑ 前置知识</h4>
                    <div className="relation-chips">
                      {nodeDetail.prerequisites.map((p) => (
                        <span key={p.id} className="relation-chip" onClick={() => handleNodeSelect(p.id)}>
                          {p.name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {nodeDetail.successors.length > 0 && (
                  <div className="relation-block" style={{ marginBottom: 12 }}>
                    <h4 className="relation-title">↓ 后续知识</h4>
                    <div className="relation-chips">
                      {nodeDetail.successors.map((s) => (
                        <span key={s.id} className="relation-chip" onClick={() => handleNodeSelect(s.id)}>
                          {s.name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {nodeDetail.videos.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <h4 className="relation-title" style={{ marginBottom: 8 }}>
                      视频证据 ({nodeDetail.videos.length})
                    </h4>
                    <div className="evidence-list">
                      {nodeDetail.videos.map((v) => (
                        <div key={v.bvid} className="evidence-card">
                          <h5 className="evidence-title" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                            <Link href={`/video/${v.bvid}`}>{v.title}</Link>
                            <Link href={`/video/${v.bvid}`} className="drawer-video-link">
                              视频档案 →
                            </Link>
                          </h5>
                          {v.segments && v.segments.length > 0 && (
                            <div className="evidence-segments" style={{ marginTop: 6 }}>
                              {v.segments.map((seg, idx) => (
                                <a
                                  key={idx}
                                  href={`https://www.bilibili.com/video/${v.bvid}?t=${Math.floor(seg.start_time || 0)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="evidence-jump"
                                >
                                  <span className="jump-play">▶</span>
                                  <span className="jump-time">{seg.time_label}</span>
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="evidence-empty" style={{ padding: 24 }}>
                <p>未能读取该节点详情</p>
              </div>
            )}
          </aside>
        )}
      </div>

      <ImportUrlModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onSuccess={() => {
          setTreeKey((k) => k + 1);
          refreshStats(sessionId);
        }}
      />
    </FeatureShell>
  );
}

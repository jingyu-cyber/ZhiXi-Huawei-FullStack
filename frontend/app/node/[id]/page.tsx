"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import VideoPlayer from "@/components/VideoPlayer";
import { LearningPathResponse, NodeDetail, treeApi } from "@/lib/api";
import { dedupeRelatedNodes, formatNodeType } from "@/lib/nodeLabels";
import { isActiveSession, useAuthSession } from "@/lib/session";

const STATUS_LABELS: Record<string, string> = {
  auto: "自动",
  pending: "待审核",
  approved: "已通过",
  rejected: "已拒绝",
};
const MODE_LABELS: Record<string, string> = {
  beginner: "入门",
  standard: "标准",
  quick: "快速复习",
};

export default function NodeDetailPage() {
  const params = useParams();
  const nodeId = Number(params.id);
  const { sessionId, scopeKey } = useAuthSession();
  const [detail, setDetail] = useState<NodeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [path, setPath] = useState<LearningPathResponse | null>(null);
  const [pathMode, setPathMode] = useState<"beginner" | "standard" | "quick">("standard");
  const [pathLoading, setPathLoading] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewNotice, setReviewNotice] = useState("");
  const [activePlayer, setActivePlayer] = useState<{ bvid: string; title: string; startTime?: number | null } | null>(null);
  const detailRequestIdRef = useRef(0);
  const pathRequestIdRef = useRef(0);

  const loadLearningPath = (mode: "beginner" | "standard" | "quick", activeSid: string) => {
    setPathMode(mode);
    setPathLoading(true);
    const requestId = ++pathRequestIdRef.current;
    treeApi
      .getLearningPath(nodeId, mode)
      .then((data) => {
        if (pathRequestIdRef.current === requestId && isActiveSession(activeSid)) setPath(data);
      })
      .catch(() => {
        if (pathRequestIdRef.current === requestId && isActiveSession(activeSid)) setPath(null);
      })
      .finally(() => {
        if (pathRequestIdRef.current === requestId && isActiveSession(activeSid)) setPathLoading(false);
      });
  };

  useEffect(() => {
    let cancelled = false;
    const requestId = ++detailRequestIdRef.current;
    const activeSessionId = sessionId;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setDetail(null);
      setPath(null);
      setPathLoading(false);
      setActivePlayer(null);
      setLoading(!!activeSessionId && !!nodeId);
    });
    if (!nodeId || !activeSessionId) {
      return () => {
        cancelled = true;
      };
    }
    treeApi
      .getNodeDetail(nodeId, activeSessionId)
      .then((data) => {
        if (!cancelled && detailRequestIdRef.current === requestId && isActiveSession(activeSessionId)) {
          setDetail(data);
          loadLearningPath("standard", activeSessionId);
        }
      })
      .catch(() => {
        if (!cancelled && detailRequestIdRef.current === requestId && isActiveSession(activeSessionId)) setDetail(null);
      })
      .finally(() => {
        if (!cancelled && detailRequestIdRef.current === requestId && isActiveSession(activeSessionId)) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId, sessionId, scopeKey]);

  const dedupedRelated = useMemo(() => dedupeRelatedNodes(detail?.related_nodes ?? []), [detail?.related_nodes]);

  const stars = detail ? Array.from({ length: detail.difficulty }, () => "●").join("") : "";

  const handleReviewNode = async (action: "approve" | "reject") => {
    if (!detail || !sessionId || reviewing) return;
    setReviewing(true);
    setReviewNotice("");
    try {
      const res = await treeApi.reviewNode(detail.id, action);
      setDetail((prev) => (prev ? { ...prev, review_status: res.review_status } : prev));
      setReviewNotice(action === "approve" ? "已确认为准确知识点" : "已标记为需修订");
    } catch {
      setReviewNotice("复核提交失败");
    } finally {
      setReviewing(false);
    }
  };

  return (
    <FeatureShell title={detail?.name || "知识点详情"} subtitle="共享知识库节点档案与关联视频">
      <div className="feature-container node-detail-page" style={{ maxWidth: 920 }}>
        {loading ? (
          <div className="loading-state">加载中...</div>
        ) : !detail ? (
          <div className="qa-empty-box">
            <strong>未找到该知识节点</strong>
            <p style={{ marginBottom: 14 }}>可能已被删除或属于其他账号的知识库。</p>
            <Link href="/graph" className="btn btn-primary btn-sm">
              返回知识图谱 ›
            </Link>
          </div>
        ) : (
          <div className="app-content" style={{ padding: 0 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
              <Link href="/graph" className="detail-back" style={{ marginBottom: 0 }}>
                ← 返回知识图谱
              </Link>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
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
                <Link href={`/qa?q=${encodeURIComponent(detail.name)}`} className="btn btn-sm btn-primary">
                  去检索问答
                </Link>
                <Link href={`/plan?target=${encodeURIComponent(detail.name)}`} className="btn btn-sm btn-outline">
                  生成学习路径
                </Link>
                {reviewNotice && <span className="review-notice">{reviewNotice}</span>}
              </div>
            </div>

            <div className="detail-header">
              <h1>{detail.name}</h1>
              <div className="detail-meta">
                <span className={`node-badge ${detail.node_type}`}>{formatNodeType(detail.node_type)}</span>
                {detail.difficulty > 0 && <span className="node-stars">{stars}</span>}
                <span>置信度：{(detail.confidence * 100).toFixed(0)}%</span>
                <span>{detail.source_count} 个来源</span>
                <span>状态：{STATUS_LABELS[detail.review_status] || detail.review_status}</span>
              </div>
            </div>

            {detail.definition && (
              <div className="detail-section">
                <h2>定义</h2>
                <p>{detail.definition}</p>
              </div>
            )}

            {detail.tree_position && detail.tree_position.length > 0 && (
              <div className="detail-section">
                <h2>知识图谱位置</h2>
                <div className="breadcrumb">
                  {detail.tree_position.map((item, i) => (
                    <span key={item.id}>
                      {i > 0 && <span className="breadcrumb-sep"> &gt; </span>}
                      <Link href={`/node/${item.id}`}>{item.name}</Link>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {detail.main_topic && (
              <div className="detail-section">
                <h2>所属主题</h2>
                <Link href={`/node/${detail.main_topic.id}`} className="node-link">
                  {detail.main_topic.name}
                </Link>
              </div>
            )}

            {detail.related_topics.length > 0 && (
              <div className="detail-section">
                <h2>相关主题</h2>
                <div className="node-link-list">
                  {detail.related_topics.map((t) => (
                    <Link key={t.id} href={`/node/${t.id}`} className="node-link">
                      {t.name}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {detail.prerequisites.length > 0 && (
              <div className="detail-section">
                <h2>前置知识</h2>
                <div className="node-link-list">
                  {detail.prerequisites.map((n) => (
                    <Link key={n.id} href={`/node/${n.id}`} className="node-link">
                      {n.name}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {detail.successors.length > 0 && (
              <div className="detail-section">
                <h2>后续知识</h2>
                <div className="node-link-list">
                  {detail.successors.map((n) => (
                    <Link key={n.id} href={`/node/${n.id}`} className="node-link">
                      {n.name}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {dedupedRelated.length > 0 && (
              <div className="detail-section">
                <h2>相关节点</h2>
                <div className="node-link-list">
                  {dedupedRelated.map((n) => (
                    <Link key={n.id} href={`/node/${n.id}`} className="node-link">
                      <span className={`node-badge ${n.node_type}`}>{formatNodeType(n.node_type)}</span>
                      {n.name}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {detail.videos.length > 0 && (
              <div className="detail-section">
                <h2>相关视频</h2>
                {detail.videos.map((v) => {
                  const isPlayingThis = activePlayer?.bvid === v.bvid;
                  const firstStart = v.segments[0]?.start_time ?? 0;
                  return (
                    <div key={v.bvid} className="video-card">
                      <Link href={`/video/${v.bvid}`} className="video-card-title">
                        {v.title}
                      </Link>
                      {v.owner_name && <div className="video-card-meta">UP主：{v.owner_name}</div>}
                      <div className="video-action-row">
                        <button
                          type="button"
                          className={`btn btn-sm ${isPlayingThis ? "btn-outline" : "btn-primary"}`}
                          onClick={() =>
                            setActivePlayer((prev) =>
                              prev?.bvid === v.bvid
                                ? null
                                : { bvid: v.bvid, title: v.title, startTime: firstStart }
                            )
                          }
                        >
                          {isPlayingThis ? "收起播放器" : "▶ 页内播放"}
                        </button>
                        <Link href={`/video/${v.bvid}`} className="btn btn-sm btn-outline">
                          查看视频档案
                        </Link>
                        <a
                          href={`${v.url || `https://www.bilibili.com/video/${v.bvid}`}${firstStart ? `?t=${Math.floor(firstStart)}` : ""}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-sm btn-bilibili"
                        >
                          ↗ B 站原页
                        </a>
                      </div>
                      {isPlayingThis && activePlayer && (
                        <div className="video-inline-player">
                          <VideoPlayer
                            key={`${activePlayer.bvid}-${activePlayer.startTime ?? 0}`}
                            bvid={activePlayer.bvid}
                            title={activePlayer.title}
                            startTime={activePlayer.startTime}
                            autoPlay
                          />
                        </div>
                      )}
                      {v.segments.map((seg, i) => (
                        <div key={i} className="segment-item">
                          <span className="segment-time">
                            {seg.time_label ? (
                              <button
                                type="button"
                                className="kp-time-badge kp-time-btn"
                                title="点击在页内定位播放"
                                onClick={() =>
                                  setActivePlayer({
                                    bvid: v.bvid,
                                    title: v.title,
                                    startTime: seg.start_time ?? 0,
                                  })
                                }
                              >
                                ▶ {seg.time_label}
                              </button>
                            ) : (
                              "--:--"
                            )}
                          </span>
                          <span className="segment-text">{seg.text}</span>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="detail-section">
              <h2>节点前置路线</h2>
              <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
                {(["beginner", "standard", "quick"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`btn ${pathMode === m ? "btn-primary" : "btn-outline"}`}
                    style={{ fontSize: 13, padding: "6px 12px" }}
                    onClick={() => sessionId && loadLearningPath(m, sessionId)}
                  >
                    {MODE_LABELS[m]}
                  </button>
                ))}
              </div>
              {pathLoading && <div className="loading-state">生成路径中...</div>}
              {path && !pathLoading && (
                <div className="path-steps">
                  {path.steps.length === 0 ? (
                    <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>无需前置知识，可以直接学习。</p>
                  ) : (
                    path.steps.map((step) => (
                      <div
                        key={step.order}
                        className="path-step"
                        style={{
                          display: "flex",
                          gap: 12,
                          padding: "10px 0",
                          borderBottom: "1px solid var(--border-light)",
                          opacity: step.is_optional ? 0.7 : 1,
                        }}
                      >
                        <span style={{ fontWeight: 600, color: "var(--accent)", minWidth: 24 }}>{step.order}</span>
                        <div style={{ flex: 1 }}>
                          <Link href={`/node/${step.node_id}`} className="kp-name">
                            {step.name}
                          </Link>
                          <span className={`node-badge ${step.node_type ?? "concept"}`} style={{ marginLeft: 8 }}>
                            {formatNodeType(step.node_type)}
                          </span>
                          <span className="node-stars" style={{ marginLeft: 6 }}>
                            {Array.from({ length: step.difficulty ?? 0 }, () => "●").join("")}
                          </span>
                          {step.is_optional && (
                            <span className="node-meta" style={{ marginLeft: 6 }}>
                              （可选）
                            </span>
                          )}
                          <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 2 }}>{step.reason}</div>
                          {step.videos && step.videos.length > 0 && (
                            <div style={{ marginTop: 4 }}>
                              {step.videos.map((v) => (
                                <span key={v.bvid} style={{ fontSize: 12, marginRight: 8 }}>
                                  <a href={v.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--primary)" }}>
                                    {v.title}
                                  </a>
                                  {v.segments.map((s, i) =>
                                    s.url ? (
                                      <a key={i} className="kp-time-badge" href={s.url} target="_blank" rel="noopener noreferrer" style={{ marginLeft: 4 }}>
                                        {s.time_label}
                                      </a>
                                    ) : null
                                  )}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                  {path.total_steps > 0 && (
                    <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 8 }}>
                      共 {path.total_steps} 步，{path.estimated_videos} 个视频
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </FeatureShell>
  );
}

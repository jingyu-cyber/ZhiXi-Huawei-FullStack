"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import VideoPlayer from "@/components/VideoPlayer";
import { treeApi, VideoDetail } from "@/lib/api";
import { formatNodeType } from "@/lib/nodeLabels";

function formatDuration(seconds?: number): string {
  if (!seconds) return "--:--";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export default function VideoDetailPage() {
  const params = useParams();
  const bvid = params.bvid as string;
  const [detail, setDetail] = useState<VideoDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [seekTime, setSeekTime] = useState<number | null>(null);
  const [segQuery, setSegQuery] = useState("");
  const [showAllSegs, setShowAllSegs] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);
  const [coverLoaded, setCoverLoaded] = useState(false);
  const playerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!bvid) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setLoading(true);
      setPlayerOpen(false);
      setSeekTime(null);
      setSegQuery("");
      setShowAllSegs(false);
      setCoverFailed(false);
      setCoverLoaded(false);
    });
    treeApi
      .getVideoDetail(bvid)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((e) => console.error("Failed to load video:", e))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bvid]);

  const jumpToTime = (start?: number) => {
    setSeekTime(Math.max(0, Math.floor(start || 0)));
    setPlayerOpen(true);
    requestAnimationFrame(() => {
      playerRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  };

  const filteredSegments = useMemo(() => {
    const segs = detail?.segments ?? [];
    const q = segQuery.trim().toLowerCase();
    if (!q) return segs;
    return segs.filter(
      (s) =>
        s.text.toLowerCase().includes(q) ||
        (s.time_label || "").toLowerCase().includes(q)
    );
  }, [detail?.segments, segQuery]);

  const visibleSegments = useMemo(() => {
    if (showAllSegs || segQuery.trim()) return filteredSegments;
    return filteredSegments.slice(0, 12);
  }, [filteredSegments, showAllSegs, segQuery]);

  return (
    <FeatureShell title={detail?.title || "视频知识详情"} subtitle="视频摘要、提取知识点与可跳转片段">
      <div className="feature-container video-detail-page" style={{ maxWidth: 920 }}>
        {loading ? (
          <div className="loading-state">加载中...</div>
        ) : !detail ? (
          <div className="qa-empty-box">
            <strong>未找到该视频记录</strong>
            <p style={{ marginBottom: 14 }}>可能尚未完成编译或已被移除。</p>
            <Link href="/graph" className="btn btn-primary btn-sm">
              返回知识图谱 ›
            </Link>
          </div>
        ) : (
          <div className="app-content" style={{ padding: 0 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
              <Link href="/graph" className="detail-back" style={{ marginBottom: 0 }}>
                ← 返回知识图谱
              </Link>
              <Link href="/compile" className="btn btn-sm btn-outline">
                前往视频编译
              </Link>
            </div>

            <div className="video-header video-header-card">
              {detail.pic_url && !coverFailed && coverLoaded ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={detail.pic_url}
                  alt={detail.title}
                  className="video-thumb"
                  referrerPolicy="no-referrer"
                  onError={() => setCoverFailed(true)}
                />
              ) : (
                <div
                  className="video-thumb"
                  style={{
                    position: "relative",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    background: "linear-gradient(135deg, color-mix(in srgb, var(--primary) 18%, var(--bg-sunken)), var(--bg-elevated))",
                    border: "1px solid var(--border)",
                    color: "var(--primary)",
                    padding: 12,
                    textAlign: "center",
                  }}
                >
                  {detail.pic_url && !coverFailed && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={detail.pic_url}
                      alt=""
                      referrerPolicy="no-referrer"
                      onLoad={() => setCoverLoaded(true)}
                      onError={() => setCoverFailed(true)}
                      style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
                    />
                  )}
                  <span style={{ fontSize: 22, lineHeight: 1 }}>▶</span>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>B站课程档案</span>
                  <span style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                    {formatDuration(detail.duration)}
                  </span>
                </div>
              )}
              <div className="video-info">
                <h1>{detail.title}</h1>
                <div className="detail-meta">
                  {detail.owner_name && <span>UP：{detail.owner_name}</span>}
                  <span>时长：{formatDuration(detail.duration)}</span>
                  <span>知识点：{detail.knowledge_nodes.length} 个</span>
                  <span>字幕片段：{detail.segments.length} 条</span>
                </div>
                <div className="video-action-row">
                  <button
                    type="button"
                    className={`btn btn-sm ${playerOpen ? "btn-outline" : "btn-primary"}`}
                    onClick={() => setPlayerOpen((v) => !v)}
                  >
                    {playerOpen ? "收起播放器" : "▶ 页内播放"}
                  </button>
                  <Link
                    href={`/qa?tab=ask&q=${encodeURIComponent(`请总结视频《${detail.title}》的核心知识点与学习重点`)}`}
                    className="btn btn-sm btn-outline"
                  >
                    💬 向小析追问此视频
                  </Link>
                  <a
                    href={detail.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-sm btn-bilibili"
                  >
                    ↗ 在 B 站打开
                  </a>
                </div>
              </div>
            </div>

            {playerOpen && (
              <div ref={playerRef} className="video-inline-player" style={{ marginBottom: 16 }}>
                <VideoPlayer
                  key={`${detail.bvid}-${seekTime ?? 0}`}
                  bvid={detail.bvid}
                  title={detail.title}
                  startTime={seekTime}
                  autoPlay
                />
              </div>
            )}

            {detail.summary && (
              <div className="detail-section">
                <h2>内容摘要</h2>
                <p>{detail.summary}</p>
              </div>
            )}

            {detail.description && !detail.summary && (
              <div className="detail-section">
                <h2>简介</h2>
                <p>{detail.description}</p>
              </div>
            )}

            {detail.knowledge_nodes.length > 0 && (
              <div className="detail-section">
                <h2>知识点 ({detail.knowledge_nodes.length})</h2>
                {detail.knowledge_nodes.map((kn) => (
                  <div key={kn.id} className="kp-item video-kp-card">
                    <div style={{ flex: 1 }}>
                      <div className="video-kp-head">
                        <div>
                          <Link href={`/node/${kn.id}`} className="kp-name">
                            {kn.name}
                          </Link>
                          <span className={`node-badge ${kn.node_type}`} style={{ marginLeft: 8 }}>
                            {formatNodeType(kn.node_type)}
                          </span>
                          <span className="node-stars" style={{ marginLeft: 6 }}>
                            {Array.from({ length: kn.difficulty }, () => "\u25CF").join("")}
                          </span>
                        </div>
                        <Link
                          href={`/qa?tab=ask&q=${encodeURIComponent(`结合视频《${detail.title}》解释「${kn.name}」`)}`}
                          className="drawer-video-link"
                        >
                          向小析追问 →
                        </Link>
                      </div>
                      {kn.definition && (
                        <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 4 }}>{kn.definition}</div>
                      )}
                      {kn.segments.length > 0 && (
                        <div className="kp-times">
                          {kn.segments.map((seg, i) =>
                            seg.time_label ? (
                              <button
                                key={i}
                                type="button"
                                className="kp-time-badge kp-time-btn"
                                title="点击在页内播放并定位至此片段"
                                onClick={() => jumpToTime(seg.start_time)}
                              >
                                ▶ {seg.time_label}
                              </button>
                            ) : null
                          )}
                        </div>
                      )}
                      {kn.tree_position.length > 0 && (
                        <div className="breadcrumb" style={{ marginTop: 6 }}>
                          {kn.tree_position.map((item, i) => (
                            <span key={item.id}>
                              {i > 0 && <span className="breadcrumb-sep"> &gt; </span>}
                              <Link href={`/node/${item.id}`}>{item.name}</Link>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {detail.segments.length > 0 && (
              <div className="detail-section">
                <div className="video-seg-toolbar">
                  <h2 style={{ margin: 0 }}>视频分段字幕 ({filteredSegments.length})</h2>
                  <input
                    type="text"
                    className="tree-search"
                    placeholder="搜索字幕关键词或时间..."
                    value={segQuery}
                    onChange={(e) => setSegQuery(e.target.value)}
                    style={{ maxWidth: 260 }}
                  />
                </div>
                {visibleSegments.length === 0 ? (
                  <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>未找到匹配的字幕片段。</p>
                ) : (
                  visibleSegments.map((seg) => (
                    <div key={seg.id} className="segment-item">
                      <span className="segment-time">
                        {seg.time_label ? (
                          <button
                            type="button"
                            className="kp-time-badge kp-time-btn"
                            onClick={() => jumpToTime(seg.start_time)}
                          >
                            ▶ {seg.time_label}
                          </button>
                        ) : (
                          `#${seg.segment_index}`
                        )}
                      </span>
                      <span className="segment-text">{seg.text}</span>
                    </div>
                  ))
                )}
                {!segQuery.trim() && filteredSegments.length > 12 && (
                  <div style={{ marginTop: 12, textAlign: "center" }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={() => setShowAllSegs((v) => !v)}
                    >
                      {showAllSegs ? "收起字幕列表" : `展开全部 ${filteredSegments.length} 条字幕`}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </FeatureShell>
  );
}

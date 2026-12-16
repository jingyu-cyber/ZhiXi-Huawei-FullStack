"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import MemoryDashboard from "@/components/MemoryDashboard";
import ProfilePanel from "@/components/ProfilePanel";
import { authApi, collectionApi, CompiledVideoItem, FavoriteFolder, favoritesApi, treeApi } from "@/lib/api";
import { isActiveSession, useAuthSession } from "@/lib/session";

type LibraryTab = "organizer" | "memory" | "profile";

interface VideoItem {
  bvid: string;
  title: string;
  duration?: number;
  owner?: string;
  content_category?: string;
  series_name?: string;
  compiled?: boolean;
  conceptCount?: number;
  claimCount?: number;
  segmentCount?: number;
}

const SUBJECT_TAGS: Record<string, string[]> = {
  "电子/硬件": ["数字电子", "数电", "模电", "电路", "单片机", "verilog", "fpga", "信号", "位权"],
  "计算机/AI": ["ai", "llm", "大模型", "机器学习", "深度学习", "神经网络", "deepseek", "python", "java", "c++", "c语言", "golang", "c#", "php", "编程", "算法", "数据结构", "代码"],
  "网络安全": ["安全", "ctf", "渗透", "kali", "sql注入", "web安全", "信息安全", "密码学", "misc", "隐写", "流量分析", "黑客"],
  "通信/ICT": ["大唐杯", "5g", "ipv6", "ict", "通信", "基站", "云计算", "云模块", "hcia", "hcip", "hcie", "华为"],
  "英语": ["英语", "单词", "语法", "听力", "口语", "雅思", "托福", "四六级", "大英赛", "国际音标"],
  "数学": ["数学", "勾股", "建模", "微积分", "线代", "概率"],
  "工具/效率": ["docker", "工具", "效率", "ppt", "知识库", "openclaw", "obsidian", "vscode", "git", "linux"],
  "论文/科研": ["论文", "科研", "nature", "查重", "学术", "实验"],
  "大学/竞赛": ["竞赛", "大创", "保研", "大学", "四级", "六级"],
};

function classifySubject(title: string): string[] {
  const lower = title.toLowerCase();
  const tags: string[] = [];
  for (const [tag, keywords] of Object.entries(SUBJECT_TAGS)) {
    if (keywords.some((kw) => lower.includes(kw))) tags.push(tag);
  }
  return tags.length > 0 ? tags : ["其他"];
}

function classifyContentType(title: string): string {
  const lower = title.toLowerCase();
  if (/教程|实战|项目|从零|手把手|开发|搭建|案例|入门|基础/.test(lower)) return "教程实战";
  if (/是什么|原理|理解|概念|本质|详解/.test(lower)) return "概念讲解";
  if (/刷题|题解|习题|真题|练习/.test(lower)) return "刷题训练";
  if (/经验|分享|心得|建议|避坑|规划|路线/.test(lower)) return "经验分享";
  if (/资讯|新闻|解读|速递|更新|趋势/.test(lower)) return "资讯解读";
  return "概念讲解";
}

function formatDuration(seconds?: number): string {
  if (!seconds) return "--:--";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function LibraryPage() {
  const { sessionId, scopeKey } = useAuthSession();
  const [tab, setTab] = useState<LibraryTab>(() => {
    if (typeof window === "undefined") return "organizer";
    const t = new URLSearchParams(window.location.search).get("tab");
    return t === "memory" || t === "profile" || t === "organizer" ? t : "organizer";
  });

  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [subjectFilter, setSubjectFilter] = useState("全部");
  const [typeFilter, setTypeFilter] = useState("全部");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [heartedVideos, setHeartedVideos] = useState<Set<string>>(new Set());
  const [treeNodeCount, setTreeNodeCount] = useState(0);
  const [restoredCompiledTotal, setRestoredCompiledTotal] = useState(0);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!sessionId) return;
    collectionApi
      .list(sessionId)
      .then((list) => setHeartedVideos(new Set(list.map((v: { bvid: string }) => v.bvid))))
      .catch(() => {});
    treeApi
      .getStats(sessionId)
      .then((s) => setTreeNodeCount(s.total_nodes || 0))
      .catch(() => {});
  }, [sessionId]);

  const toggleHeart = async (bvid: string, title: string) => {
    if (!sessionId) return;
    setHeartedVideos((prev) => {
      const next = new Set(prev);
      if (next.has(bvid)) next.delete(bvid);
      else next.add(bvid);
      return next;
    });
    try {
      await collectionApi.toggle(bvid, title, sessionId);
    } catch {
      setHeartedVideos((prev) => {
        const next = new Set(prev);
        if (next.has(bvid)) next.delete(bvid);
        else next.add(bvid);
        return next;
      });
    }
  };

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    const activeSessionId = sessionId;

    void Promise.resolve()
      .then(() => {
        if (requestIdRef.current !== requestId) return null;
        setVideos([]);
        setError("");
        setLoading(!!activeSessionId);
        if (!activeSessionId) {
          setLoading(false);
          return null;
        }
        return Promise.allSettled([
          favoritesApi.getList(activeSessionId),
          authApi.restoreState(activeSessionId),
        ]);
      })
      .then(async (settled) => {
        if (!settled || !activeSessionId || requestIdRef.current !== requestId || !isActiveSession(activeSessionId)) return;
        const [foldersRes, restoredRes] = settled;
        const folders: FavoriteFolder[] = foldersRes.status === "fulfilled" ? foldersRes.value : [];
        const restored = restoredRes.status === "fulfilled" ? restoredRes.value : null;

        if (foldersRes.status === "rejected" && (!restored || (restored.compiled_videos?.length ?? 0) === 0)) {
          throw foldersRes.reason;
        }

        const allVideos: VideoItem[] = [];
        const seenBvids = new Set<string>();
        const targetFolders = folders.filter((f) => f.is_selected || f.is_default);
        const foldersToRead = targetFolders.length > 0 ? targetFolders : folders.slice(0, 3);

        for (const folder of foldersToRead) {
          if (allVideos.length >= 50) break;
          try {
            let page = 1;
            let hasMore = true;
            while (hasMore && page <= 3 && allVideos.length < 50) {
              const resp = await favoritesApi.getVideos(folder.media_id, activeSessionId, page);
              for (const v of resp.videos) {
                if (allVideos.length >= 50) break;
                if (!seenBvids.has(v.bvid)) {
                  seenBvids.add(v.bvid);
                  allVideos.push({
                    bvid: v.bvid,
                    title: v.title,
                    duration: v.duration,
                    owner: v.owner,
                    content_category: v.content_category,
                    series_name: v.series_name,
                  });
                }
              }
              hasMore = resp.has_more;
              page++;
            }
          } catch {
            // 跳过单文件夹异常
          }
        }

        if (requestIdRef.current !== requestId || !isActiveSession(activeSessionId)) return;
        const compiledMap = new Map<string, CompiledVideoItem>();
        for (const cv of restored?.compiled_videos ?? []) {
          compiledMap.set(cv.bvid, cv);
        }
        const totalCompiledCount = restored?.total_compiled ?? compiledMap.size;

        if (allVideos.length === 0 && (restored?.compiled_videos?.length ?? 0) > 0) {
          for (const cv of (restored?.compiled_videos ?? []).slice(0, 50)) {
            if (!seenBvids.has(cv.bvid)) {
              seenBvids.add(cv.bvid);
              allVideos.push({
                bvid: cv.bvid,
                title: cv.title,
                duration: cv.duration,
                owner: cv.owner_name,
                content_category: cv.content_category,
                compiled: true,
                conceptCount: cv.knowledge_node_count || 0,
                claimCount: 0,
                segmentCount: 0,
              });
            }
          }
        }

        const enriched = allVideos.slice(0, 50).map((video) => {
          const hit = compiledMap.get(video.bvid);
          return {
            ...video,
            compiled: video.compiled || Boolean(hit),
            conceptCount: video.conceptCount || hit?.knowledge_node_count || 0,
            claimCount: video.claimCount ?? 0,
            segmentCount: video.segmentCount ?? 0,
          };
        });

        if (requestIdRef.current === requestId && isActiveSession(activeSessionId)) {
          setVideos(enriched);
          setRestoredCompiledTotal(totalCompiledCount);
          const knCount = restored?.knowledge_node_count ?? 0;
          if (knCount > 0) {
            setTreeNodeCount((prev) => Math.max(prev, knCount));
          }
        }
      })
      .catch((err) => {
        if (activeSessionId && requestIdRef.current === requestId && isActiveSession(activeSessionId)) {
          setError(err?.message || "加载收藏夹失败");
        }
      })
      .finally(() => {
        if (requestIdRef.current === requestId && (!activeSessionId || isActiveSession(activeSessionId))) {
          setLoading(false);
        }
      });
  }, [sessionId, scopeKey]);

  const filteredVideos = useMemo(() => {
    return videos.filter((video) => {
      const tags = classifySubject(video.title);
      if (subjectFilter !== "全部" && !tags.includes(subjectFilter)) return false;
      if (typeFilter !== "全部" && classifyContentType(video.title) !== typeFilter) return false;
      if (query.trim()) {
        const haystack = `${video.title} ${video.owner || ""} ${video.series_name || ""} ${tags.join(" ")}`.toLowerCase();
        if (!haystack.includes(query.trim().toLowerCase())) return false;
      }
      return true;
    });
  }, [videos, subjectFilter, typeFilter, query]);

  const allSubjects = useMemo(() => {
    const set = new Set<string>();
    videos.forEach((v) => classifySubject(v.title).forEach((t) => set.add(t)));
    return Array.from(set).sort();
  }, [videos]);

  const stats = useMemo(() => {
    const sumConcepts = videos.reduce((acc, v) => acc + (v.conceptCount || 0), 0);
    const localCompiled = videos.filter((v) => v.compiled).length;
    return {
      total: videos.length,
      starred: videos.filter((v) => heartedVideos.has(v.bvid)).length,
      compiled: Math.max(localCompiled, restoredCompiledTotal),
      sharedNodes: Math.max(sumConcepts, treeNodeCount),
    };
  }, [videos, heartedVideos, treeNodeCount, restoredCompiledTotal]);

  const selectTab = (nextTab: LibraryTab) => {
    setTab(nextTab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", nextTab);
      window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    }
  };

  const actions = (
    <div className="feature-seg-tabs" role="tablist" aria-label="收藏与记忆视图">
      {(
        [
          ["organizer", "收藏整理"],
          ["memory", "学习记忆"],
          ["profile", "学习画像"],
        ] as const
      ).map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={tab === key}
          className={`feature-seg-tab ${tab === key ? "is-active" : ""}`}
          onClick={() => selectTab(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <FeatureShell title="整理与记忆" subtitle="收藏归档、记忆轨迹与画像" actions={actions}>
      <div className="feature-container">
        {tab === "organizer" && (
          <div className="organizer-page" style={{ padding: 0 }}>
            {loading && <div className="loading-state">加载收藏夹中...</div>}
            {error && (
              <div className="tree-empty">
                <p>{error}</p>
              </div>
            )}

            {!loading && !error && (
              <>
                <div className="organizer-stats-grid">
                  <div className="organizer-stat-card">
                    <div className="organizer-stat-value">{stats.total}</div>
                    <div className="organizer-stat-label">收藏视频</div>
                  </div>
                  <div className="organizer-stat-card">
                    <div className="organizer-stat-value">{stats.starred}</div>
                    <div className="organizer-stat-label">已标星</div>
                  </div>
                  <div className="organizer-stat-card">
                    <div className="organizer-stat-value">{stats.compiled}</div>
                    <div className="organizer-stat-label">已编译</div>
                  </div>
                  <div className="organizer-stat-card">
                    <div className="organizer-stat-value">{stats.sharedNodes}</div>
                    <div className="organizer-stat-label">共享知识节点</div>
                  </div>
                </div>

                <div className="organizer-filter-bar">
                  <input
                    className="input"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索标题 / UP主 / 标签"
                  />
                  <select className="tree-filter" value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)}>
                    <option value="全部">全部主题</option>
                    {allSubjects.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <select className="tree-filter" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                    <option value="全部">全部类型</option>
                    <option value="教程实战">教程实战</option>
                    <option value="概念讲解">概念讲解</option>
                    <option value="刷题训练">刷题训练</option>
                    <option value="经验分享">经验分享</option>
                    <option value="资讯解读">资讯解读</option>
                  </select>
                </div>

                <section className="organizer-section">
                  <div className="organizer-section-head">
                    <h3>视频总览</h3>
                    <span>{filteredVideos.length} 项</span>
                  </div>
                  {filteredVideos.length === 0 ? (
                    <div className="organizer-empty">没有匹配的视频，试试调整筛选条件</div>
                  ) : (
                    <div className="organizer-video-list">
                      {filteredVideos.map((video) => {
                        const tags = classifySubject(video.title);
                        const contentType = classifyContentType(video.title);
                        return (
                          <div key={video.bvid} className="organizer-video-card">
                            <div className="organizer-video-top">
                              <div>
                                <div className="organizer-video-title">
                                  <span
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void toggleHeart(video.bvid, video.title);
                                    }}
                                    style={{ cursor: "pointer", fontSize: 16, userSelect: "none", marginRight: 6 }}
                                    title={heartedVideos.has(video.bvid) ? "取消收藏" : "加入收藏"}
                                  >
                                    {heartedVideos.has(video.bvid) ? "♥" : "♡"}
                                  </span>
                                  {video.title}
                                </div>
                                <div className="organizer-video-meta">
                                  {video.owner && <span>UP: {video.owner}</span>}
                                  <span>{formatDuration(video.duration)}</span>
                                  {video.compiled && (
                                    <span style={{ color: "var(--primary)" }}>
                                      {(video.conceptCount || 0) > 0 ? `${video.conceptCount} 知识点` : "已编译"}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                                {video.compiled ? (
                                  <Link className="btn btn-sm btn-primary" href={`/video/${video.bvid}`}>
                                    知识详情
                                  </Link>
                                ) : (
                                  <Link className="btn btn-sm btn-outline" href="/compile">
                                    去编译
                                  </Link>
                                )}
                                <a
                                  className="btn btn-sm btn-outline"
                                  href={`https://www.bilibili.com/video/${video.bvid}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  B 站播放
                                </a>
                              </div>
                            </div>

                            <div className="organizer-tag-row">
                              {tags.map((tag) => (
                                <span key={tag} className={`organizer-chip ${tag === "其他" ? "organizer-chip-ghost" : ""}`}>
                                  {tag}
                                </span>
                              ))}
                              <span className="organizer-chip organizer-chip-ghost">{contentType}</span>
                              {video.series_name && <span className="organizer-chip">{video.series_name}</span>}
                            </div>

                            <div className="organizer-video-stats">
                              {video.compiled ? (
                                <span>已写入共享知识库 · {video.conceptCount || 0} 个知识点（点击右侧「知识详情」查看全部分段证据）</span>
                              ) : (
                                <span style={{ color: "var(--text-tertiary)" }}>未编译 — 点击右侧「去编译」写入共享知识库</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        )}

        {tab === "memory" && <MemoryDashboard />}

        {tab === "profile" && sessionId && <ProfilePanel sessionId={sessionId} />}
      </div>
    </FeatureShell>
  );
}

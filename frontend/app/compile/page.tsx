"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import FeatureShell from "@/components/FeatureShell";
import VideoPlayer from "@/components/VideoPlayer";
import KnowledgeTimeline from "@/components/KnowledgeTimeline";
import ConceptClaimList from "@/components/ConceptClaimList";
import ImportUrlModal from "@/components/ImportUrlModal";
import { useBuddy } from "@/components/BuddyProvider";
import {
  API_BASE_URL,
  authApi,
  collectionApi,
  compileApi,
  CompileResult,
  FavoriteFolder,
  favoritesApi,
  knowledgeApi,
  platformApi,
  treeApi,
  VideoDetail,
  VideoPageInfo,
} from "@/lib/api";
import { COMPILE_STEPS, ERROR_CODE_HINTS, resolveCompileStepIndex } from "@/lib/compileStages";
import { formatNodeType } from "@/lib/nodeLabels";
import { isActiveSession, useAuthSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";

const KnowledgeMap = dynamic(() => import("@/components/KnowledgeMap"), {
  ssr: false,
  loading: () => (
    <div style={{ padding: 24, textAlign: "center", color: "var(--text-tertiary)", fontSize: 13 }}>
      加载思维导图组件...
    </div>
  ),
});

type CompileTab = "video" | "map" | "claims";

interface VideoItem {
  bvid: string;
  title: string;
  duration?: number;
  owner?: string;
  content_category?: string;
  pages_count?: number;
  folderIds: number[];
}

function formatDuration(d?: number): string {
  if (!d) return "";
  const m = Math.floor(d / 60);
  const s = d % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function CompilePage() {
  const { sessionId, scopeKey } = useAuthSession();
  const { dispatchBuddyEvent } = useBuddy();

  const [folders, setFolders] = useState<FavoriteFolder[]>([]);
  const [folderFilter, setFolderFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [loadingVideos, setLoadingVideos] = useState(true);
  const [videoLoadError, setVideoLoadError] = useState("");

  const [selectedBvid, setSelectedBvid] = useState<string | null>(null);
  const [selectedCid, setSelectedCid] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<CompileTab>("video");
  const [compileResult, setCompileResult] = useState<CompileResult | null>(null);
  const [indexedVideoFallback, setIndexedVideoFallback] = useState<VideoDetail | null>(null);
  const [loadingResult, setLoadingResult] = useState(false);

  const [compiling, setCompiling] = useState<string | null>(null);
  const [compileProgress, setCompileProgress] = useState(0);
  const [compileStage, setCompileStage] = useState<string>("");
  const [compileMessage, setCompileMessage] = useState<string>("");
  const [compileError, setCompileError] = useState("");
  const [compileErrorCode, setCompileErrorCode] = useState<string>("");
  const [failedTarget, setFailedTarget] = useState<{ bvid: string; cid?: number; pageTitle?: string } | null>(null);

  const [batchBuilding, setBatchBuilding] = useState(false);
  const [batchProgress, setBatchProgress] = useState(0);
  const [batchMessage, setBatchMessage] = useState("");

  const [expandedCourses, setExpandedCourses] = useState<Set<string>>(new Set());
  const [coursePages, setCoursePages] = useState<Record<string, VideoPageInfo[]>>({});
  const [loadingPages, setLoadingPages] = useState<Set<string>>(new Set());
  const [heartedVideos, setHeartedVideos] = useState<Set<string>>(new Set());
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [biliConnected, setBiliConnected] = useState<boolean | null>(null);

  useAgentCommand("/compile", (cmd) => {
    if (cmd.action === "open_import") {
      setImportModalOpen(true);
    }
    const nextTab = cmd.payload?.tab;
    if (nextTab === "video" || nextTab === "map" || nextTab === "claims") {
      setActiveTab(nextTab);
    }
  });

  const activeTargetKeyRef = useRef<string>("");
  const compiledInSessionRef = useRef<Set<string>>(new Set());
  const compiledBvidSetRef = useRef<Set<string>>(new Set());
  const compiledIndexReadyRef = useRef(false);
  const autoSelectedScopeRef = useRef<string | null>(null);
  const listRequestIdRef = useRef(0);
  const resultRequestIdRef = useRef(0);
  const compilePollIdRef = useRef(0);
  const batchPollRef = useRef(0);

  const loadFavorites = useCallback(() => {
    if (!sessionId) {
      setFolders([]);
      setVideos([]);
      setLoadingVideos(false);
      return;
    }
    const requestId = ++listRequestIdRef.current;
    const activeSessionId = sessionId;
    compiledIndexReadyRef.current = false;
    setLoadingVideos(true);
    setVideoLoadError("");

    const restoreCompiledPromise = authApi
      .restoreState(activeSessionId)
      .then((state) => (state?.compiled_videos || []).map((v) => v.bvid).filter(Boolean))
      .catch(() => [] as string[]);

    platformApi
      .getStatus(activeSessionId)
      .then((res) => {
        if (listRequestIdRef.current !== requestId || !isActiveSession(activeSessionId)) return;
        const bili = (res.platforms || []).find((p) => p.id === "bilibili");
        setBiliConnected(Boolean(bili?.connected));
      })
      .catch(() => {
        if (listRequestIdRef.current === requestId) setBiliConnected(null);
      });

    favoritesApi
      .getList(activeSessionId)
      .then(async (folderList: FavoriteFolder[]) => {
        if (listRequestIdRef.current !== requestId || !isActiveSession(activeSessionId)) return;
        const targetFolders = folderList.filter((f) => f.is_selected || f.is_default);
        setFolders(targetFolders.length > 0 ? targetFolders : folderList);
        const listToLoad = targetFolders.length > 0 ? targetFolders : folderList.slice(0, 3);

        const videoMap = new Map<string, VideoItem>();
        for (const folder of listToLoad) {
          try {
            let page = 1;
            let hasMore = true;
            while (hasMore) {
              const resp = await favoritesApi.getVideos(folder.media_id, activeSessionId, page);
              for (const v of resp.videos) {
                const existing = videoMap.get(v.bvid);
                if (existing) {
                  if (!existing.folderIds.includes(folder.media_id)) existing.folderIds.push(folder.media_id);
                } else {
                  videoMap.set(v.bvid, {
                    bvid: v.bvid,
                    title: v.title,
                    duration: v.duration,
                    owner: v.owner,
                    content_category: v.content_category,
                    pages_count: v.pages_count,
                    folderIds: [folder.media_id],
                  });
                }
              }
              hasMore = resp.has_more;
              page++;
            }
          } catch {
            // 跳过单文件夹加载失败
          }
        }
        const knownCompiled = new Set<string>(await restoreCompiledPromise);
        try {
          const localRes = await fetch(
            `${API_BASE_URL}/favorites/local-videos?session_id=${encodeURIComponent(activeSessionId)}&page=1&page_size=200`
          );
          if (localRes.ok) {
            const localData = (await localRes.json().catch(() => null)) as {
              videos?: Array<{
                bvid: string;
                title?: string;
                duration?: number;
                owner_name?: string;
                content_category?: "single_video" | "course";
                series_name?: string;
                extraction_status?: string;
                knowledge_node_count?: number;
              }>;
            } | null;
            for (const lv of localData?.videos || []) {
              if (!lv.bvid) continue;
              if (lv.extraction_status === "completed" || (lv.knowledge_node_count ?? 0) > 0) {
                knownCompiled.add(lv.bvid);
              }
              if (videoMap.has(lv.bvid)) continue;
              videoMap.set(lv.bvid, {
                bvid: lv.bvid,
                title: lv.title || lv.bvid,
                duration: lv.duration,
                owner: lv.owner_name,
                content_category: lv.content_category,
                folderIds: [],
              });
            }
          }
        } catch {
          // 离线或无本地导入视频时忽略
        }
        if (listRequestIdRef.current === requestId && isActiveSession(activeSessionId)) {
          compiledBvidSetRef.current = knownCompiled;
          compiledIndexReadyRef.current = true;
          const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
          const targetBvid = params?.get("bvid")?.trim();
          const targetTitle = params?.get("title")?.trim();
          const nextList = Array.from(videoMap.values()).filter((v) => !v.title.includes("数字电子技术基础"));
          if (targetBvid && !nextList.some((v) => v.bvid === targetBvid)) {
            nextList.unshift({
              bvid: targetBvid,
              title: targetTitle || targetBvid,
              duration: 0,
              owner: "社媒直达推荐",
              folderIds: [],
            });
          }
          setVideos(nextList);
        }
      })
      .catch((err) => {
        if (listRequestIdRef.current === requestId && isActiveSession(activeSessionId)) {
          setVideos([]);
          setVideoLoadError(err?.message || "视频列表加载失败");
        }
      })
      .finally(() => {
        if (listRequestIdRef.current === requestId && isActiveSession(activeSessionId)) {
          setLoadingVideos(false);
        }
      });
  }, [sessionId]);

  useEffect(() => {
    let cancelled = false;
    activeTargetKeyRef.current = "";
    autoSelectedScopeRef.current = null;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setSelectedBvid(null);
      setSelectedCid(null);
      setCompileResult(null);
      setCompiling(null);
      setCompileProgress(0);
      setCompileStage("");
      setCompileMessage("");
      setCompileError("");
      setCompileErrorCode("");
      setFailedTarget(null);
      loadFavorites();
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId, scopeKey, loadFavorites]);

  useEffect(() => {
    if (!sessionId) return;
    collectionApi
      .list(sessionId)
      .then((list) => setHeartedVideos(new Set(list.map((v: { bvid: string }) => v.bvid))))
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

  const toggleCourseExpand = async (bvid: string) => {
    const nextExpanded = new Set(expandedCourses);
    if (nextExpanded.has(bvid)) {
      nextExpanded.delete(bvid);
      setExpandedCourses(nextExpanded);
      return;
    }
    nextExpanded.add(bvid);
    setExpandedCourses(nextExpanded);
    if (!coursePages[bvid]) {
      setLoadingPages((prev) => new Set(prev).add(bvid));
      try {
        const resp = await compileApi.getVideoPages(bvid);
        setCoursePages((prev) => ({ ...prev, [bvid]: resp.pages }));
      } catch {
        setCoursePages((prev) => ({ ...prev, [bvid]: [] }));
        setExpandedCourses((prev) => {
          const next = new Set(prev);
          next.delete(bvid);
          return next;
        });
      } finally {
        setLoadingPages((prev) => {
          const next = new Set(prev);
          next.delete(bvid);
          return next;
        });
      }
    }
  };

  const makeTargetKey = (bvid: string, cid?: number | null) => (cid ? `${bvid}_p${cid}` : bvid);

  const fetchResult = useCallback(
    async (bvid: string, pageCid?: number | null, activeSessionId?: string | null) => {
      const sid = activeSessionId || sessionId;
      const targetKey = makeTargetKey(bvid, pageCid);
      if (!sid) {
        if (activeTargetKeyRef.current === targetKey) {
          setCompileResult(null);
          setLoadingResult(false);
        }
        return;
      }
      const requestId = ++resultRequestIdRef.current;
      setLoadingResult(true);
      setIndexedVideoFallback(null);
      const stale = () =>
        resultRequestIdRef.current !== requestId ||
        activeTargetKeyRef.current !== targetKey ||
        !isActiveSession(sid);

      // 若已知当前账号已编译/入库集合且该单视频不在其中，直接展示未编译引导态，避免触发 404 控制台报错
      if (
        !pageCid &&
        compiledIndexReadyRef.current &&
        !compiledInSessionRef.current.has(targetKey) &&
        !compiledBvidSetRef.current.has(bvid)
      ) {
        if (!stale()) {
          setCompileResult(null);
          setIndexedVideoFallback(null);
          setLoadingResult(false);
        }
        return;
      }

      try {
        const result = await compileApi.getResult(bvid, pageCid ?? undefined, sid);
        if (!stale() && result && result.concepts && result.concepts.length > 0) {
          compiledInSessionRef.current.add(targetKey);
          compiledBvidSetRef.current.add(bvid);
          setCompileResult(result);
          setIndexedVideoFallback(null);
          setLoadingResult(false);
          return;
        }
      } catch {
        if (stale()) return;
      }

      // 兜底检查共享知识库档案：若尚无编译快照但已入库知识点，展示共享库摘要视图
      if (!pageCid) {
        try {
          const vd = await treeApi.getVideoDetail(bvid);
          if (stale()) return;
          if (vd && vd.knowledge_nodes && vd.knowledge_nodes.length > 0) {
            compiledBvidSetRef.current.add(bvid);
            setCompileResult(null);
            setIndexedVideoFallback(vd);
            setLoadingResult(false);
            return;
          }
        } catch {
          if (stale()) return;
        }
      }

      if (!stale()) {
        setCompileResult(null);
        setIndexedVideoFallback(null);
        setLoadingResult(false);
      }
    },
    [sessionId]
  );

  const fetchResultWithRetry = useCallback(
    async (bvid: string, pageCid: number | null | undefined, activeSessionId: string) => {
      const requestId = ++resultRequestIdRef.current;
      const targetKey = makeTargetKey(bvid, pageCid);
      if (activeTargetKeyRef.current !== targetKey) return;
      setLoadingResult(true);
      for (const delay of [0, 600, 1200, 2400]) {
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        if (
          resultRequestIdRef.current !== requestId ||
          activeTargetKeyRef.current !== targetKey ||
          !isActiveSession(activeSessionId)
        ) {
          return;
        }
        try {
          const result = await compileApi.getResult(bvid, pageCid ?? undefined, activeSessionId);
          if (
            resultRequestIdRef.current === requestId &&
            activeTargetKeyRef.current === targetKey &&
            isActiveSession(activeSessionId)
          ) {
            compiledInSessionRef.current.add(targetKey);
            setSelectedBvid(bvid);
            setSelectedCid(pageCid ?? null);
            setCompileResult(result);
            setLoadingResult(false);
          }
          return;
        } catch {
          // wait and retry
        }
      }
      if (
        resultRequestIdRef.current === requestId &&
        activeTargetKeyRef.current === targetKey &&
        isActiveSession(activeSessionId)
      ) {
        setCompileResult(null);
        setLoadingResult(false);
      }
    },
    []
  );

  const handleSelectVideo = (bvid: string, pageCid?: number | null) => {
    activeTargetKeyRef.current = makeTargetKey(bvid, pageCid);
    setSelectedBvid(bvid);
    setSelectedCid(pageCid ?? null);
    setCompileResult(null);
    setCompileError("");
    setCompileErrorCode("");
    setFailedTarget(null);
    void fetchResult(bvid, pageCid, sessionId);
  };

  // 视频列表首次加载完成后，优先选中 ?bvid= 参数指定的直达视频，否则自动预选第一个视频
  useEffect(() => {
    if (!loadingVideos && videos.length > 0 && !selectedBvid && autoSelectedScopeRef.current !== scopeKey) {
      autoSelectedScopeRef.current = scopeKey;
      const paramsBvid =
        typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("bvid")?.trim() : null;
      const first = (paramsBvid && videos.find((v) => v.bvid === paramsBvid)) || videos[0];
      activeTargetKeyRef.current = makeTargetKey(first.bvid, null);
      setSelectedBvid(first.bvid);
      setSelectedCid(null);
      setCompileResult(null);
      setCompileError("");
      setCompileErrorCode("");
      setFailedTarget(null);
      void fetchResult(first.bvid, null, sessionId);
    }
  }, [loadingVideos, videos, selectedBvid, scopeKey, sessionId, fetchResult]);

  const handleCompile = async (bvid: string, cid?: number, pageTitle?: string) => {
    if (!sessionId) {
      setCompileError("会话已过期，请刷新页面重新登录");
      return;
    }
    const compileKey = makeTargetKey(bvid, cid);
    activeTargetKeyRef.current = compileKey;
    setSelectedBvid(bvid);
    setSelectedCid(cid ?? null);
    setCompileError("");
    setCompileErrorCode("");
    setFailedTarget(null);
    setCompiling(compileKey);
    setCompileProgress(0);
    setCompileStage("queued");
    setCompileMessage("准备提取字幕与语义分析…");
    dispatchBuddyEvent({ event: "COMPILE_PROGRESS", emotion: "compiling", speech_text: "正在提取视频知识点…" });

    try {
      const { task_id } = await compileApi.compileVideo(bvid, sessionId, cid, pageTitle);
      const pollId = ++compilePollIdRef.current;
      const activeSessionId = sessionId;
      let simulated = 0;

      const poll = async () => {
        try {
          const status = await compileApi.getStatus(task_id, activeSessionId);
          if (compilePollIdRef.current !== pollId || !isActiveSession(activeSessionId)) return;
          const raw = Number(status.progress) || 0;
          const real = raw > 1 ? raw / 100 : raw;
          simulated = Math.max(simulated, real);
          if (real < 0.3 && simulated < 0.85) simulated = Math.min(simulated + 0.03, 0.85);
          setCompileProgress(Math.round(simulated * 100) / 100);
          setCompileStage(status.stage || "");
          setCompileMessage(status.message || "");

          if (status.status === "completed") {
            compiledBvidSetRef.current.add(bvid);
            setCompileError("");
            setCompileErrorCode("");
            setFailedTarget(null);
            setCompileProgress(1);
            setCompileStage("completed");
            setTimeout(() => {
              setCompiling(null);
              setCompileProgress(0);
              setCompileStage("");
              setCompileMessage("");
              dispatchBuddyEvent({
                event: "COMPILE_PROGRESS",
                emotion: "celebrate",
                speech_text: "视频编译完成，知识库与图谱已同步更新",
              });
            }, 400);
            if (activeTargetKeyRef.current === compileKey) {
              void fetchResultWithRetry(bvid, cid, activeSessionId);
            }
          } else if (status.status === "failed") {
            setCompiling(null);
            setCompileStage("");
            const msg = status.message || "编译失败，请重试";
            setCompileError(msg);
            setCompileErrorCode(status.error_code || "");
            setFailedTarget({ bvid, cid, pageTitle });
            dispatchBuddyEvent({
              event: "COMPILE_PROGRESS",
              emotion: "comfort",
              speech_text: "编译遇到小插曲，点击上方重试即可",
            });
          } else {
            setTimeout(poll, 2000);
          }
        } catch (err: unknown) {
          if (compilePollIdRef.current === pollId && isActiveSession(activeSessionId)) {
            setCompiling(null);
            setCompileStage("");
            setCompileError(err instanceof Error ? err.message : "编译失败，请重试");
            setFailedTarget({ bvid, cid, pageTitle });
            dispatchBuddyEvent({ event: "COMPILE_PROGRESS", emotion: "comfort", speech_text: "编译中断，请稍后重试" });
          }
        }
      };
      setTimeout(poll, 1800);
    } catch (err: unknown) {
      setCompiling(null);
      setCompileStage("");
      setCompileError(err instanceof Error ? err.message : "启动编译失败");
      setFailedTarget({ bvid, cid, pageTitle });
      dispatchBuddyEvent({ event: "COMPILE_PROGRESS", emotion: "comfort", speech_text: "无法启动编译，请检查网络" });
    }
  };

  const handleBatchCompile = async () => {
    if (!sessionId || batchBuilding) return;
    setBatchBuilding(true);
    setBatchProgress(0);
    setBatchMessage("正在启动批量编译...");
    dispatchBuddyEvent({ event: "COMPILE_PROGRESS", emotion: "compiling", speech_text: "开始批量编译收藏视频…" });

    try {
      const folderIds = folderFilter === "all" ? [] : [Number(folderFilter)];
      const { task_id } = await knowledgeApi.build({ folder_ids: folderIds, exclude_bvids: [] }, sessionId);
      const activeSessionId = sessionId;
      const pollId = ++batchPollRef.current;

      const poll = async () => {
        try {
          const status = await knowledgeApi.getBuildStatus(task_id, activeSessionId);
          if (batchPollRef.current !== pollId || !isActiveSession(activeSessionId)) return;
          setBatchProgress(status.progress || 0);
          setBatchMessage(status.current_step || `编译中: ${status.processed_videos || 0}/${status.total_videos || "?"}`);
          if (status.status === "completed") {
            setBatchBuilding(false);
            setBatchMessage("批量编译完成，已写入共享知识库");
            dispatchBuddyEvent({ event: "COMPILE_PROGRESS", emotion: "celebrate", speech_text: "批量编译完成，去图谱或问答看看吧" });
            if (selectedBvid) void fetchResult(selectedBvid, selectedCid, activeSessionId);
          } else if (status.status === "failed") {
            setBatchBuilding(false);
            setBatchMessage(status.message || "批量编译失败");
            dispatchBuddyEvent({ event: "COMPILE_PROGRESS", emotion: "comfort", speech_text: "批量编译未能完成" });
          } else {
            setTimeout(poll, 3000);
          }
        } catch {
          if (batchPollRef.current === pollId && isActiveSession(activeSessionId)) {
            setBatchBuilding(false);
            setBatchMessage("进度查询失败");
          }
        }
      };
      setTimeout(poll, 2500);
    } catch {
      setBatchBuilding(false);
      setBatchMessage("启动批量编译失败，请先同步收藏夹");
    }
  };

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return videos.filter((v) => {
      if (folderFilter !== "all" && !v.folderIds.includes(Number(folderFilter))) return false;
      if (q && !`${v.title} ${v.owner || ""} ${v.bvid}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [videos, folderFilter, searchQuery]);

  const selectedVideo = videos.find((v) => v.bvid === selectedBvid);
  const selectedPage =
    selectedBvid && selectedCid
      ? (coursePages[selectedBvid] || []).find((p) => p.cid === selectedCid)
      : undefined;
  const activeCompileKey = selectedBvid ? (selectedCid ? `${selectedBvid}_p${selectedCid}` : selectedBvid) : "";
  const isCurrentCompiling = !!activeCompileKey && compiling === activeCompileKey;
  const hasCompiledData =
    !!compileResult && ((compileResult.stats?.concept_count ?? 0) > 0 || (compileResult.timeline?.length ?? 0) > 0);

  const indexedMindMapGroups = useMemo(() => {
    const nodes = indexedVideoFallback?.knowledge_nodes ?? [];
    const grouped = new Map<string, typeof nodes>();
    for (const n of nodes) {
      const label = formatNodeType(n.node_type);
      const list = grouped.get(label) ?? [];
      list.push(n);
      grouped.set(label, list);
    }
    return Array.from(grouped.entries());
  }, [indexedVideoFallback]);

  const actions = (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <Link href="/sources" className="btn btn-outline btn-sm">
        学习应用绑定
      </Link>
      <button type="button" className="btn btn-outline btn-sm" onClick={() => setImportModalOpen(true)}>
        + 导入链接
      </button>
      <Link href="/graph" className="btn btn-primary btn-sm">
        查看知识图谱 ›
      </Link>
    </div>
  );

  return (
    <FeatureShell title="视频编译" subtitle="概念抽取与时间轴同步" actions={actions} fullBleed>
      <div className="compile-layout">
        <aside className="compile-sidebar">
          <div className="compile-sidebar-head">
            <input
              type="text"
              className="input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="筛选视频标题 / UP主..."
            />
            {folders.length > 1 && (
              <select
                aria-label="筛选收藏夹"
                className="tree-filter"
                value={folderFilter}
                onChange={(e) => setFolderFilter(e.target.value)}
                style={{ width: "100%" }}
              >
                <option value="all">全部收藏夹 ({videos.length})</option>
                {folders.map((f) => (
                  <option key={f.media_id} value={String(f.media_id)}>
                    {f.title} ({f.media_count})
                  </option>
                ))}
              </select>
            )}
            {videos.length > 0 && (
              <div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ width: "100%" }}
                  disabled={batchBuilding}
                  onClick={handleBatchCompile}
                >
                  {batchBuilding ? `批量编译中 ${Math.round(batchProgress * 100)}%` : "批量编译当前列表"}
                </button>
                {batchMessage && <p className="compile-batch-msg">{batchMessage}</p>}
              </div>
            )}
          </div>

          <div className="compile-video-list">
            {loadingVideos ? (
              <div className="loading-state" style={{ padding: 24 }}>
                加载收藏视频中...
              </div>
            ) : filteredVideos.length === 0 ? (
              <div className="compile-empty-side">
                {videoLoadError ? (
                  <>
                    <p style={{ color: "var(--danger)" }}>{videoLoadError}</p>
                    <button type="button" className="btn btn-sm btn-outline" onClick={loadFavorites}>
                      重试
                    </button>
                  </>
                ) : sessionId !== "demo_session" && biliConnected === false ? (
                  <div data-testid="compile-bili-bind-cta" style={{ display: "grid", gap: 10, justifyItems: "center", textAlign: "center" }}>
                    <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: "var(--text-secondary)" }}>
                      当前为独立个人账号，未混用演示数据；请先绑定 B 站获取您的个人收藏夹，或直接导入单个链接。
                    </p>
                    <Link href="/sources?bind=bilibili" className="btn btn-sm btn-primary">
                      扫码绑定我的 B 站
                    </Link>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={() => setImportModalOpen(true)}
                    >
                      + 粘贴单视频链接导入
                    </button>
                  </div>
                ) : (
                  <div style={{ display: "grid", gap: 8, justifyItems: "center", textAlign: "center" }}>
                    <p style={{ margin: 0 }}>没有匹配的收藏视频</p>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={() => setImportModalOpen(true)}
                    >
                      + 粘贴视频链接导入
                    </button>
                  </div>
                )}
              </div>
            ) : (
              filteredVideos.map((v) => {
                const isCourse = v.content_category === "course";
                const isExpanded = expandedCourses.has(v.bvid);
                const isLoadingPages = loadingPages.has(v.bvid);
                const pages = coursePages[v.bvid] || [];
                const isSelected = selectedBvid === v.bvid && !selectedCid;

                return (
                  <div key={v.bvid} className="compile-video-group">
                    <div
                      className={`video-sidebar-item ${isSelected && !isCourse ? "selected" : ""}`}
                      onClick={() => (isCourse ? toggleCourseExpand(v.bvid) : handleSelectVideo(v.bvid))}
                    >
                      <div className="video-sidebar-title">
                        <span
                          onClick={(e) => {
                            e.stopPropagation();
                            void toggleHeart(v.bvid, v.title);
                          }}
                          style={{ cursor: "pointer", marginRight: 4 }}
                          title={heartedVideos.has(v.bvid) ? "取消收藏" : "加入收藏"}
                        >
                          {heartedVideos.has(v.bvid) ? "♥" : "♡"}
                        </span>
                        {isCourse && <span className="course-expand-arrow">{isExpanded ? "▼" : "▶"}</span>}
                        {isCourse && <span className="course-page-count">{v.pages_count ? `${v.pages_count}集` : "多集"}</span>}
                        <span>{v.title}</span>
                      </div>
                      <div className="video-sidebar-meta">
                        {v.owner && <span>{v.owner}</span>}
                        {v.duration ? <span style={{ marginLeft: 6 }}>{formatDuration(v.duration)}</span> : null}
                      </div>
                    </div>

                    {isCourse && isExpanded && (
                      <div className="course-pages-container">
                        {isLoadingPages ? (
                          <div style={{ padding: "8px 14px", fontSize: 12, color: "var(--text-tertiary)" }}>加载分集...</div>
                        ) : (
                          pages.map((page) => {
                            const pageSelected = selectedBvid === v.bvid && selectedCid === page.cid;
                            return (
                              <div
                                key={`${v.bvid}_${page.cid}`}
                                className={`video-sidebar-item video-sidebar-child ${pageSelected ? "selected" : ""}`}
                                onClick={() => handleSelectVideo(v.bvid, page.cid)}
                              >
                                <div className="video-sidebar-title">
                                  <span className="video-episode-badge">P{page.page}</span>
                                  {page.part}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        <section className="compile-main">
          {!selectedBvid ? (
            <div className="center-placeholder">
              <h3 className="placeholder-title">选择一个收藏视频开始编译</h3>
              <p className="placeholder-desc">编译后的知识点、概念关系与证据片段会自动写入共享知识库。</p>
            </div>
          ) : (
            <>
              <div className="compile-hero">
                <div className="compile-hero-info">
                  <h2>{selectedPage ? `${selectedVideo?.title || ""} · P${selectedPage.page} ${selectedPage.part}` : selectedVideo?.title || selectedBvid}</h2>
                  <div className="compile-hero-meta">
                    {selectedVideo?.owner && <span>UP: {selectedVideo.owner}</span>}
                    {hasCompiledData && compileResult && (
                      <>
                        <span>{compileResult.stats.concept_count} 概念</span>
                        <span>{compileResult.stats.claim_count} 论断</span>
                        <span>{compileResult.stats.peak_count} 知识密集段</span>
                      </>
                    )}
                    {!hasCompiledData && indexedVideoFallback && (
                      <>
                        <span>{indexedVideoFallback.knowledge_nodes.length} 知识点</span>
                        <span>{indexedVideoFallback.segments.length} 字幕片段</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="compile-hero-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={isCurrentCompiling}
                    onClick={() => handleCompile(selectedBvid, selectedCid ?? undefined, selectedPage?.part)}
                  >
                    {isCurrentCompiling
                      ? `编译中 ${Math.round(compileProgress * 100)}%`
                      : hasCompiledData
                        ? "重新编译"
                        : "编译此视频"}
                  </button>
                  {(hasCompiledData || indexedVideoFallback) && (
                    <Link
                      href={`/qa?q=${encodeURIComponent(selectedPage?.part || selectedVideo?.title || "")}`}
                      className="btn btn-outline btn-sm"
                    >
                      去检索问答
                    </Link>
                  )}
                </div>
              </div>

              {isCurrentCompiling && (
                <div className="compile-progress-box">
                  <div className="compile-stages" aria-label="编译五阶段进度">
                    {COMPILE_STEPS.map((label, idx) => {
                      const activeStep = resolveCompileStepIndex(compileStage, compileProgress, compileMessage);
                      const cls = idx < activeStep ? "is-done" : idx === activeStep ? "is-active" : "is-pending";
                      return (
                        <span key={label} className={`compile-stage-pill ${cls}`}>
                          <span className="compile-stage-num">{idx + 1}</span>
                          {label}
                        </span>
                      );
                    })}
                  </div>
                  <div className="progress" style={{ marginTop: 8 }}>
                    <div className="progress-bar" style={{ width: `${Math.max(6, compileProgress * 100)}%` }} />
                  </div>
                  {compileMessage && <p className="compile-stage-msg">{compileMessage}</p>}
                </div>
              )}

              <div className="compile-tabs-bar">
                <div className="feature-seg-tabs" role="tablist" aria-label="编译结果视图">
                  {(
                    [
                      ["video", "视频与时间轴"],
                      ["map", "思维导图"],
                      ["claims", "概念与论断"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === key}
                      className={`feature-seg-tab ${activeTab === key ? "is-active" : ""}`}
                      onClick={() => setActiveTab(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="compile-stage">
                {compileError && (
                  <div className="compile-error-card" role="alert">
                    <div className="compile-error-info">
                      <strong>视频编译未能完成</strong>
                      <p>{compileError}</p>
                      {compileErrorCode && (
                        <small>
                          {compileErrorCode}
                          {ERROR_CODE_HINTS[compileErrorCode] ? ` · ${ERROR_CODE_HINTS[compileErrorCode]}` : ""}
                        </small>
                      )}
                    </div>
                    <div className="compile-error-actions">
                      {failedTarget && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => void handleCompile(failedTarget.bvid, failedTarget.cid, failedTarget.pageTitle)}
                        >
                          重新编译
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => {
                          setCompileError("");
                          setCompileErrorCode("");
                          setFailedTarget(null);
                        }}
                      >
                        关闭
                      </button>
                    </div>
                  </div>
                )}
                {loadingResult ? (
                  <div className="center-placeholder">
                    <div className="placeholder-spinner" />
                    <span>读取编译结果...</span>
                  </div>
                ) : !hasCompiledData ? (
                  indexedVideoFallback && activeTab === "map" ? (
                    <div className="compile-cta-box" style={{ textAlign: "left" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
                        <div>
                          <strong style={{ display: "block", fontSize: 15 }}>
                            🧠 共享知识库思维导图：{indexedVideoFallback.title}
                          </strong>
                          <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                            已结构化沉淀 {indexedVideoFallback.knowledge_nodes.length} 个知识点，按类型聚类展示
                          </span>
                        </div>
                        <Link href="/graph" className="btn btn-sm btn-primary">
                          在 3D 知识图谱查看全貌 →
                        </Link>
                      </div>
                      <div style={{ display: "grid", gap: 12 }}>
                        {indexedMindMapGroups.map(([groupLabel, groupNodes]) => (
                          <div
                            key={groupLabel}
                            style={{
                              padding: 12,
                              borderRadius: 12,
                              border: "1px solid var(--border)",
                              background: "var(--bg-soft, rgba(148,163,184,0.06))",
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                              <strong style={{ fontSize: 13 }}>{groupLabel}分支</strong>
                              <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{groupNodes.length} 项</span>
                            </div>
                            <div className="lx-prompt-chips">
                              {groupNodes.map((kn) => (
                                <Link key={kn.id} href={`/node/${kn.id}`} className="lx-chip" style={{ textDecoration: "none" }}>
                                  <span>{kn.name}</span>
                                  <span style={{ opacity: 0.68, marginLeft: 6, fontSize: 11 }}>
                                    {Math.round((kn.confidence ?? 0.8) * 100)}%
                                  </span>
                                </Link>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : indexedVideoFallback && activeTab === "claims" ? (
                    <div className="compile-cta-box" style={{ textAlign: "left" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
                        <div>
                          <strong style={{ display: "block", fontSize: 15 }}>
                            📑 共享库概念与证据片段（{indexedVideoFallback.knowledge_nodes.length} 概念 · {indexedVideoFallback.segments.length} 片段）
                          </strong>
                          <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                            点击任一概念可直达知识节点详情与学习路径
                          </span>
                        </div>
                        <Link href={`/video/${selectedBvid}`} className="btn btn-sm btn-primary">
                          查看完整视频档案 →
                        </Link>
                      </div>
                      <div style={{ display: "grid", gap: 10 }}>
                        {indexedVideoFallback.knowledge_nodes.map((kn) => (
                          <div
                            key={kn.id}
                            style={{
                              padding: 12,
                              borderRadius: 12,
                              border: "1px solid var(--border)",
                              background: "var(--bg-soft, rgba(148,163,184,0.06))",
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                              <span className={`node-type-pill pill-${kn.node_type || "concept"}`}>
                                {formatNodeType(kn.node_type)}
                              </span>
                              <Link href={`/node/${kn.id}`} style={{ fontWeight: 600, color: "var(--ink)", textDecoration: "none" }}>
                                {kn.name}
                              </Link>
                              <span style={{ fontSize: 12, color: "var(--text-tertiary)", marginLeft: "auto" }}>
                                难度 {"★".repeat(Math.max(1, Math.min(5, kn.difficulty || 1)))} · 置信度 {Math.round((kn.confidence ?? 0.8) * 100)}%
                              </span>
                            </div>
                            <p style={{ margin: "4px 0 6px", fontSize: 13, color: "var(--text-secondary)" }}>
                              {kn.definition || "已关联至共享知识库节点，点击名称可查看前置依赖与关联视频。"}
                            </p>
                            {kn.segments && kn.segments.length > 0 && (
                              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                {kn.segments.slice(0, 4).map((seg, idx) => (
                                  <span key={idx} className="lx-chip" style={{ fontSize: 11, padding: "2px 8px" }}>
                                    ⏱ {seg.time_label}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                      {indexedVideoFallback.segments.length > 0 && (
                        <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px dashed var(--border)" }}>
                          <strong style={{ display: "block", fontSize: 13, marginBottom: 8 }}>
                            关键字幕论断摘录
                          </strong>
                          <div style={{ display: "grid", gap: 8 }}>
                            {indexedVideoFallback.segments.slice(0, 6).map((seg) => (
                              <div key={seg.id} style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                                <span style={{ fontWeight: 600, color: "var(--primary)", marginRight: 8 }}>[{seg.time_label}]</span>
                                <span>{seg.summary || seg.text}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="compile-uncompiled">
                      {importModalOpen ? (
                        <div className="compile-cta-box" style={{ minHeight: 450, display: "flex", alignItems: "center", justifyContent: "center" }}>
                          正在打开外部链接导入弹窗…
                        </div>
                      ) : (
                        <VideoPlayer
                          key={`${selectedBvid}_${selectedCid || selectedPage?.page || 1}`}
                          bvid={selectedBvid}
                          title={selectedPage?.part || selectedVideo?.title}
                          cid={selectedCid}
                          page={selectedPage?.page}
                        />
                      )}
                      {indexedVideoFallback ? (
                        <div className="compile-cta-box" style={{ textAlign: "left" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
                            <strong>✓ 该视频已入库共享知识库（{indexedVideoFallback.knowledge_nodes.length} 个知识点）</strong>
                            <div style={{ display: "flex", gap: 8 }}>
                              <Link href={`/video/${selectedBvid}`} className="btn btn-sm btn-primary">
                                查看视频档案 →
                              </Link>
                              <Link href="/graph" className="btn btn-sm btn-outline">
                                查看知识图谱
                              </Link>
                            </div>
                          </div>
                          {indexedVideoFallback.summary && (
                            <p style={{ marginBottom: 10 }}>{indexedVideoFallback.summary}</p>
                          )}
                          <div className="lx-prompt-chips">
                            {indexedVideoFallback.knowledge_nodes.slice(0, 12).map((kn) => (
                              <Link key={kn.id} href={`/node/${kn.id}`} className="lx-chip" style={{ textDecoration: "none" }}>
                                {kn.name}
                              </Link>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="compile-cta-box">
                          <strong>
                            {activeTab === "map"
                              ? "尚未生成该视频的思维导图"
                              : activeTab === "claims"
                                ? "尚未提取该视频的概念与论断"
                                : "该视频尚未编译入知识库"}
                          </strong>
                          <p>点击上方「编译此视频」，即可抽取概念、生成思维导图并同步到知识图谱与问答系统。</p>
                        </div>
                      )}
                    </div>
                  )
                ) : activeTab === "video" ? (
                  <div className="compile-video-pane">
                    {importModalOpen ? (
                      <div className="compile-cta-box" style={{ minHeight: 450, display: "flex", alignItems: "center", justifyContent: "center" }}>
                        正在打开外部链接导入弹窗…
                      </div>
                    ) : (
                      <VideoPlayer
                        key={`${selectedBvid}_${selectedCid || selectedPage?.page || 1}`}
                        bvid={selectedBvid}
                        title={selectedPage?.part || selectedVideo?.title}
                        cid={selectedCid}
                        page={selectedPage?.page}
                      />
                    )}
                    <KnowledgeTimeline
                      timeline={compileResult.timeline}
                      duration={selectedPage?.duration || selectedVideo?.duration || compileResult.video?.duration || 0}
                      videoTitle={selectedPage?.part || selectedVideo?.title}
                    />
                  </div>
                ) : activeTab === "map" ? (
                  <KnowledgeMap compileResult={compileResult} />
                ) : (
                  <ConceptClaimList concepts={compileResult.concepts} />
                )}
              </div>
            </>
          )}
        </section>
      </div>

      <ImportUrlModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onSuccess={() => {
          loadFavorites();
          dispatchBuddyEvent({ event: "COMPILE_PROGRESS", emotion: "celebrate", speech_text: "外部链接内容已导入共享知识库" });
        }}
      />
    </FeatureShell>
  );
}

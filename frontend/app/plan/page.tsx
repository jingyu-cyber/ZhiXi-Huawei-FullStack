"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import FeatureShell from "@/components/FeatureShell";
import KnowledgeGraph3D from "@/components/KnowledgeGraph3D";
import { useBuddy } from "@/components/BuddyProvider";
import { API_BASE_URL, learningPathApi, LearningPathResponse, LearningPathStep, PopularTopic, treeApi } from "@/lib/api";
import { dedupeRelatedNodes } from "@/lib/nodeLabels";
import { cleanDueItems, DueItem } from "@/lib/review";
import { useAuthSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";

type PlanTab = "review" | "path";

interface ReviewStats {
  total_tracked: number;
  due_today: number;
  mastered: number;
  avg_retention: number;
}

interface ReviewResult {
  node_id: number;
  interval_days: number;
}

interface MemoryHistoryItem {
  node_id?: number;
  concept_name: string;
}

const REVIEW_ACTIONS = [
  { value: 1, label: "1 完全遗忘", hint: "重来清零", tone: "weak" },
  { value: 2, label: "2 很模糊", hint: "明天复盘", tone: "weak" },
  { value: 3, label: "3 勉强想起", hint: "短间隔巩固", tone: "ok" },
  { value: 4, label: "4 正常记住", hint: "稳步拉长", tone: "ok" },
  { value: 5, label: "5 秒答精通", hint: "长期记忆", tone: "good" },
] as const;

const NODE_TYPE_ZH: Record<string, string> = {
  topic: "主题",
  concept: "概念",
  method: "方法",
  tool: "工具",
  task: "任务",
};

function formatDate(value: string | null) {
  if (!value) return "今天";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "今天";
  return date.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

export default function PlanPage() {
  return (
    <Suspense>
      <PlanContent />
    </Suspense>
  );
}

function PlanContent() {
  const searchParams = useSearchParams();
  const initialTarget = searchParams.get("target") || "";
  const initialTab: PlanTab = initialTarget || searchParams.get("tab") === "path" ? "path" : "review";
  const { sessionId, scopeKey } = useAuthSession();
  const { dispatchBuddyEvent } = useBuddy();
  const dueAnnouncedScopeRef = useRef<string | null>(null);

  const [tab, setTab] = useState<PlanTab>(initialTab);

  // ---------- 今日复习 ----------
  const [items, setItems] = useState<DueItem[]>([]);
  const [history, setHistory] = useState<MemoryHistoryItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [reviewResult, setReviewResult] = useState<ReviewResult | null>(null);
  const [stats, setStats] = useState<ReviewStats>({ total_tracked: 0, due_today: 0, mastered: 0, avg_retention: 0 });
  const [reviewLoading, setReviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showAnswer, setShowAnswer] = useState(false);
  const [reviewError, setReviewError] = useState("");

  // ---------- 学习路径 ----------
  const [query, setQuery] = useState(initialTarget);
  const [mode, setMode] = useState<"beginner" | "standard" | "quick">("standard");
  const [path, setPath] = useState<LearningPathResponse | null>(null);
  const [pathLoading, setPathLoading] = useState(false);
  const [pathError, setPathError] = useState("");
  const [popularTopics, setPopularTopics] = useState<PopularTopic[]>([]);
  const [kbTopics, setKbTopics] = useState<Array<{ id: number; name: string; source_count: number }>>([]);
  const [focusedStepId, setFocusedStepId] = useState<number | null>(null);

  const refreshStats = useCallback(async () => {
    if (!sessionId) return;
    const statsRes = await fetch(`${API_BASE_URL}/srs/stats?session_id=${encodeURIComponent(sessionId)}`);
    if (statsRes.ok) setStats(await statsRes.json());
  }, [sessionId]);

  const loadReviewData = useCallback(async () => {
    if (!sessionId) return;
    setReviewLoading(true);
    setReviewError("");
    try {
      const [dueRes, statsRes, historyRes] = await Promise.all([
        fetch(`${API_BASE_URL}/srs/due?session_id=${encodeURIComponent(sessionId)}`),
        fetch(`${API_BASE_URL}/srs/stats?session_id=${encodeURIComponent(sessionId)}`),
        fetch(`${API_BASE_URL}/api/memory/history?session_id=${encodeURIComponent(sessionId)}&limit=24`),
      ]);
      if (!dueRes.ok) throw new Error("复习任务加载失败");
      const dueData = await dueRes.json();
      const validItems = cleanDueItems(dueData.items || []);
      setItems(validItems);
      setCurrentIndex(0);
      setSelectedId(validItems[0]?.node_id ?? null);
      if (validItems.length > 0 && dueAnnouncedScopeRef.current !== sessionId) {
        dueAnnouncedScopeRef.current = sessionId;
        dispatchBuddyEvent({
          event: "SRS_DUE_LOADED",
          emotion: "review_due",
          speech_text: `今天有 ${validItems.length} 个知识点待复习，一起巩固吧`,
        });
      }
      if (statsRes.ok) setStats(await statsRes.json());
      if (historyRes.ok) {
        const hData = await historyRes.json();
        setHistory((hData.items || []).filter((it: MemoryHistoryItem) => it.node_id));
      }
      setReviewResult(null);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : "复习任务加载失败");
    } finally {
      setReviewLoading(false);
    }
  }, [sessionId, dispatchBuddyEvent]);

  const handleGeneratePath = useCallback(
    async (target?: string, modeOverride?: "beginner" | "standard" | "quick") => {
      const t = (target ?? query).trim();
      if (!t || !sessionId) return;
      setQuery(t);
      setPathLoading(true);
      setPathError("");
      setPath(null);
      try {
        const res = await learningPathApi.aiGenerate({ topic: t, mode: modeOverride || mode });
        setPath(res);
      } catch (e: unknown) {
        setPathError(e instanceof Error ? e.message : "生成学习路径失败");
      } finally {
        setPathLoading(false);
      }
    },
    [query, sessionId, mode]
  );

  useAgentCommand("/plan", (cmd) => {
    if (cmd.action === "generate_path" || cmd.payload?.tab === "path") {
      setTab("path");
      const target = (cmd.payload?.topic || cmd.payload?.target || "").trim();
      if (target) {
        setQuery(target);
        void handleGeneratePath(target);
      }
    } else if (cmd.payload?.tab === "review") {
      setTab("review");
    }
  });

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setItems([]);
      setHistory([]);
      setCurrentIndex(0);
      setSelectedId(null);
      setReviewResult(null);
      setStats({ total_tracked: 0, due_today: 0, mastered: 0, avg_retention: 0 });
      setPath(null);
      setPathError("");
      setFocusedStepId(null);
      setPopularTopics([]);

      if (!sessionId) return;
      void loadReviewData();
      learningPathApi
        .getPopularTopics(12)
        .then((res) => {
          if (!cancelled) setPopularTopics(res);
        })
        .catch(() => {});
      treeApi
        .getTopics(sessionId)
        .then((res) => {
          if (!cancelled) setKbTopics(res);
        })
        .catch(() => {});
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId, scopeKey, loadReviewData]);

  useEffect(() => {
    if (!initialTarget || !sessionId) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setTab("path");
      setQuery(initialTarget);
      void handleGeneratePath(initialTarget);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTarget, sessionId, scopeKey]);

  const submitReview = async (quality: number) => {
    const current = items.find((it) => it.node_id === selectedId) || items[currentIndex] || null;
    if (!sessionId || !current || submitting) return;
    setSubmitting(true);
    setReviewError("");
    try {
      const res = await fetch(`${API_BASE_URL}/srs/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, node_id: current.node_id, quality }),
      });
      if (!res.ok) throw new Error("提交复习结果失败");
      const data: ReviewResult = await res.json();
      setReviewResult(data);
      dispatchBuddyEvent({
        event: "REMEDIATION_PASSED",
        emotion: "celebrate",
        speech_text: `已完成「${current.name}」复习，下次间隔 ${data.interval_days} 天`,
      });
      const reviewedNodeId = current.node_id;
      const nextHistory = history.filter((it) => it.node_id !== reviewedNodeId);
      const nextItems = items.filter((it) => it.node_id !== reviewedNodeId);
      const nextIndex = Math.min(currentIndex, Math.max(nextItems.length - 1, 0));
      const nextSelectedId = nextItems[nextIndex]?.node_id ?? null;
      setHistory(nextHistory);
      setItems(nextItems);
      setTimeout(() => {
        setCurrentIndex(nextIndex);
        setSelectedId(nextSelectedId);
        setReviewResult(null);
        setShowAnswer(false);
        void refreshStats();
      }, 650);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : "提交失败");
    } finally {
      setSubmitting(false);
    }
  };

  const current = items.find((it) => it.node_id === selectedId) || items[currentIndex] || null;
  const selectedHistory = useMemo(
    () => history.find((it) => it.node_id === selectedId) || history[0] || null,
    [history, selectedId]
  );
  const progress = items.length ? Math.min(100, Math.round((currentIndex / items.length) * 100)) : 100;

  const pathNodeIds = useMemo(() => {
    if (!path) return [];
    return path.steps.map((s) => s.node_id).filter((id): id is number => typeof id === "number");
  }, [path]);

  const displayTopics = useMemo(() => {
    const raw = [
      ...kbTopics.map((t) => ({ id: t.id, name: t.name, count: t.source_count || 0 })),
      ...popularTopics.map((t) => ({ id: t.id, name: t.name, count: t.video_count || 0 })),
    ];
    const filtered = raw.filter((item) => {
      const name = item.name.trim();
      if (name.length < 2) return false;
      if (/^(?:基础\d+天|零基础入门|零基础入门到精通教程|代码速度|快捷键)$/.test(name)) return false;
      return true;
    });
    return dedupeRelatedNodes(filtered)
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  }, [kbTopics, popularTopics]);

  const actions = (
    <div className="feature-seg-tabs" role="tablist" aria-label="规划与复习切换">
      <button
        type="button"
        role="tab"
        aria-selected={tab === "review"}
        className={`feature-seg-tab ${tab === "review" ? "is-active" : ""}`}
        onClick={() => setTab("review")}
      >
        <span>今日复习</span>
        {items.length > 0 && <span className="feature-badge">{items.length}</span>}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={tab === "path"}
        className={`feature-seg-tab ${tab === "path" ? "is-active" : ""}`}
        onClick={() => setTab("path")}
      >
        学习路径
      </button>
    </div>
  );

  return (
    <FeatureShell title="学习规划与复习" subtitle="今日遗忘曲线复习与知识依赖学习路线" actions={actions}>
      <div className="feature-container">
        {tab === "review" ? (
          <div className="plan-review-wrap">
            <div className="plan-head-row">
              <div>
                <h2>今日复习队列</h2>
                <p>从知识树与记忆记录自动汇总今日到期知识点，评分后自动安排下次复习间隔。</p>
              </div>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => void loadReviewData()} disabled={reviewLoading}>
                {reviewLoading ? "刷新中..." : "刷新任务"}
              </button>
            </div>

            <div className="plan-metrics">
              <div className="plan-metric-card">
                <strong>{reviewLoading ? <span className="lx-skeleton" /> : items.length}</strong>
                <span>待复习任务</span>
              </div>
              <div className="plan-metric-card">
                <strong>{reviewLoading ? <span className="lx-skeleton" /> : stats.mastered}</strong>
                <span>已掌握</span>
              </div>
              <div className="plan-metric-card">
                <strong>{reviewLoading ? <span className="lx-skeleton" /> : stats.total_tracked || history.length}</strong>
                <span>追踪知识点</span>
              </div>
              <div className="plan-metric-card">
                <strong>{reviewLoading ? <span className="lx-skeleton" /> : `${Math.round((stats.avg_retention || 0) * 100)}%`}</strong>
                <span>记忆保持率</span>
              </div>
            </div>

            {reviewError && <div className="compile-alert">{reviewError}</div>}

            <div className="plan-review-grid">
              <div className="plan-card-panel">
                <div className="plan-panel-head">
                  <span>{reviewLoading ? "正在读取今日复习队列..." : items.length ? `当前 ${currentIndex + 1} / ${items.length}` : "暂无到期卡片"}</span>
                  <strong>{reviewLoading ? "--%" : `${progress}%`}</strong>
                </div>
                <div className="progress" style={{ marginBottom: 16 }}>
                  <div className="progress-bar" style={{ width: `${progress}%` }} />
                </div>

                {reviewLoading ? (
                  <div className="loading-state" style={{ padding: 48 }}>
                    正在读取今日复习队列...
                  </div>
                ) : current ? (
                  <article className="plan-flashcard">
                    <div className="plan-flash-meta">
                      <span className={`node-type-pill pill-${current.node_type || "concept"}`}>
                        {NODE_TYPE_ZH[current.node_type || "concept"] || current.node_type || "概念"}
                      </span>
                      <span>下次计划 {formatDate(current.next_review_date)}</span>
                    </div>
                    <h3>{current.name}</h3>
                    <div style={{ margin: "10px 0 8px" }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => setShowAnswer((v) => !v)}
                      >
                        {showAnswer ? "🙈 隐藏答案解析" : "👁 显示答案与解析"}
                      </button>
                    </div>
                    {showAnswer ? (
                      <p>{current.definition || "来自你的共享知识库，点击下方可查看对应知识节点与视频证据。"}</p>
                    ) : (
                      <p style={{ color: "var(--text-tertiary)", fontStyle: "italic" }}>
                        先尝试回忆该概念的核心定义，再点击「显示答案与解析」核对后打分（SM-2 1~5 分制）。
                      </p>
                    )}
                    <div className="plan-flash-sub">
                      已复习 {current.repetitions} 次 · 间隔 {current.interval_days} 天 · 难度系数 {current.easiness_factor}
                    </div>
                    <div className="plan-rate-row">
                      {REVIEW_ACTIONS.map((act) => (
                        <button
                          key={act.value}
                          type="button"
                          className={`plan-rate-btn is-${act.tone}`}
                          disabled={submitting}
                          onClick={() => void submitReview(act.value)}
                        >
                          <b>{act.label}</b>
                          <small>{act.hint}</small>
                        </button>
                      ))}
                    </div>
                    <div style={{ marginTop: 14, display: "flex", gap: 8 }}>
                      <Link href={`/node/${current.node_id}`} className="btn btn-sm btn-outline">
                        查看节点与视频证据
                      </Link>
                      <Link href={`/qa?q=${encodeURIComponent(current.name)}`} className="btn btn-sm btn-outline">
                        去检索问答
                      </Link>
                    </div>
                    {reviewResult && (
                      <div className="plan-result-tip">已记录评分，下次复习间隔调整为 {reviewResult.interval_days} 天</div>
                    )}
                  </article>
                ) : (
                  <div className="qa-empty-box">
                    <strong>今天没有待复习的知识点</strong>
                    <p>可以切换到「学习路径」规划新目标，或前往「知识自测」巩固掌握度。</p>
                  </div>
                )}
              </div>

              <aside className="plan-queue-panel">
                <div className="plan-panel-head">
                  <span>队列预览</span>
                  <strong>{items.length} 条</strong>
                </div>
                <div className="plan-queue-list">
                  {items.slice(0, 14).map((item, idx) => (
                    <button
                      key={item.node_id}
                      type="button"
                      className={`plan-queue-item ${selectedId === item.node_id ? "is-active" : ""}`}
                      onClick={() => {
                        setCurrentIndex(idx);
                        setSelectedId(item.node_id);
                        setShowAnswer(false);
                      }}
                    >
                      <strong>{item.name}</strong>
                      <small>{item.repetitions ? `已复习 ${item.repetitions} 次` : "新任务"} · {formatDate(item.next_review_date)}</small>
                    </button>
                  ))}
                  {items.length === 0 && selectedHistory?.node_id && (
                    <Link href={`/node/${selectedHistory.node_id}`} className="plan-queue-item">
                      <strong>回顾：{selectedHistory.concept_name}</strong>
                      <small>点击查看关联视频</small>
                    </Link>
                  )}
                  {items.length === 0 && !selectedHistory?.node_id && (
                    <p style={{ fontSize: 13, color: "var(--text-tertiary)" }}>暂无待复习列表</p>
                  )}
                </div>
              </aside>
            </div>
          </div>
        ) : (
          <div className="plan-path-wrap">
            <div className="plan-head-row">
              <div>
                <h2>学习路径规划</h2>
                <p>基于共享知识库的依赖关系，从基础概念递进到目标知识点并关联视频片段。</p>
              </div>
            </div>

            <div className="path-input-bar">
              <input
                type="text"
                className="input"
                style={{ flex: 1 }}
                placeholder="输入目标知识点，如: 机器学习、动态规划、React Hooks..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void handleGeneratePath()}
              />
              <select
                aria-label="选择学习模式"
                className="tree-filter"
                value={mode}
                onChange={(e) => {
                  const next = e.target.value as "beginner" | "standard" | "quick";
                  setMode(next);
                  if (path && query.trim()) void handleGeneratePath(query, next);
                }}
                style={{ padding: "8px 12px" }}
              >
                <option value="beginner">入门路径</option>
                <option value="standard">标准路径</option>
                <option value="quick">快速复习</option>
              </select>
              <button
                type="button"
                className="btn btn-primary"
                disabled={pathLoading || !query.trim() || !sessionId}
                onClick={() => void handleGeneratePath()}
              >
                {pathLoading ? "规划中..." : "生成路径"}
              </button>
            </div>

            {!path && displayTopics.length > 0 && (
              <div className="topics-grid">
                <p style={{ width: "100%", fontSize: 13, color: "var(--text-secondary)", marginBottom: 8 }}>
                  知识库热门主题（点击直接规划学习路径）：
                </p>
                {displayTopics.map((t) => (
                  <button
                    key={`${t.id}_${t.name}`}
                    type="button"
                    className="topic-chip"
                    title={t.name}
                    onClick={() => {
                      setQuery(t.name);
                      void handleGeneratePath(t.name);
                    }}
                  >
                    {t.name.length > 18 ? `${t.name.slice(0, 17)}…` : t.name}
                    {t.count > 0 && <small style={{ opacity: 0.65 }}> ({t.count})</small>}
                  </button>
                ))}
              </div>
            )}

            {!path && displayTopics.length === 0 && (
              <div className="topics-grid">
                <p style={{ width: "100%", fontSize: 13, color: "var(--text-secondary)", marginBottom: 8 }}>
                  试试常见学习主题（编译视频后可优先使用个人知识库生成）：
                </p>
                {["机器学习", "数据结构", "Linux系统", "网络安全", "深度学习"].map((topic) => (
                  <button
                    key={topic}
                    type="button"
                    className="topic-chip"
                    onClick={() => {
                      setQuery(topic);
                      void handleGeneratePath(topic);
                    }}
                  >
                    {topic}
                  </button>
                ))}
                <p style={{ width: "100%", fontSize: 12, color: "var(--text-tertiary)", marginTop: 8 }}>
                  尚未编译视频？前往 <Link href="/compile" style={{ color: "var(--primary)", textDecoration: "underline" }}>视频编译</Link> 添加内容。
                </p>
              </div>
            )}

            {pathError && <div className="compile-alert">{pathError}</div>}

            {path && (
              <div className="learning-path-result">
                <div className="path-result-header">
                  <h3>学习路线：{typeof path.target === "string" ? path.target : path.target?.name}</h3>
                  <span style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                    {path.total_steps} 步 · {path.estimated_videos ?? 0} 个视频
                  </span>
                </div>

                {path.summary && typeof path.summary === "string" && (
                  <div className="path-explanation" style={{ background: "var(--primary-muted)", padding: 12, borderRadius: 10, fontSize: 13, marginBottom: 16 }}>
                    {path.summary}
                  </div>
                )}

                <div className="path-split-view">
                  <div className="path-steps-panel">
                    <div className="path-steps">
                      {path.steps.map((step, i) => (
                        <PathStepCard
                          key={step.node_id ?? step.step ?? i}
                          step={step}
                          isLast={i === path.steps.length - 1}
                          isFocused={focusedStepId === (step.node_id ?? step.step)}
                          onFocus={() => setFocusedStepId(step.node_id ?? step.step ?? null)}
                        />
                      ))}
                    </div>
                  </div>
                  {pathNodeIds.length > 0 && (
                    <div className="path-graph-panel">
                      <KnowledgeGraph3D
                        sessionId={sessionId}
                        selectedNodeId={focusedStepId}
                        onNodeSelect={(id) => setFocusedStepId(id)}
                        highlightPath={pathNodeIds}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </FeatureShell>
  );
}

function PathStepCard({
  step,
  isLast,
  isFocused,
  onFocus,
}: {
  step: LearningPathStep;
  isLast: boolean;
  isFocused?: boolean;
  onFocus?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const order = step.step ?? step.order ?? 0;
  const name = step.title ?? step.name ?? "";
  const desc = step.description ?? step.definition ?? "";
  const reason = step.reason ?? "";
  const difficulty = step.difficulty ?? 1;
  const nodeId = step.node_id;
  const vidCount = step.video_count ?? (step.video ? 1 : 0);

  return (
    <div className={`path-step${step.is_optional ? " path-step-optional" : ""}${isFocused ? " path-step-focused" : ""}`}>
      <div className="path-step-connector">
        <div className={`path-step-dot${isFocused ? " dot-focused" : ""}`} />
        {!isLast && <div className="path-step-line" />}
      </div>
      <div className="path-step-content" onClick={() => onFocus?.()}>
        <div
          className="path-step-header"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((x) => !x);
            onFocus?.();
          }}
        >
          <span className="path-step-order">{order}</span>
          <span className="node-stars" title={`难度: ${difficulty}/5`}>
            {"●".repeat(Math.max(1, difficulty))}
            {"○".repeat(Math.max(0, 5 - difficulty))}
          </span>
          {nodeId ? (
            <Link href={`/node/${nodeId}`} className="path-step-name" onClick={(e) => e.stopPropagation()}>
              {name}
            </Link>
          ) : (
            <span className="path-step-name" style={{ fontWeight: 600 }}>
              {name}
            </span>
          )}
          {vidCount > 0 && <span className="node-meta">{vidCount} 视频</span>}
          <span className="path-expand">{expanded ? "▲" : "▼"}</span>
        </div>

        {reason && <p style={{ color: "var(--text-secondary)", fontSize: 13, marginTop: 4 }}>{reason}</p>}
        {desc && <p style={{ fontSize: 13, marginTop: 4, color: "var(--text-tertiary)" }}>{desc}</p>}

        {step.video && (
          <div className="path-step-videos" style={{ marginTop: 8 }}>
            <a
              href={step.video.url || `https://www.bilibili.com/video/${step.video.bvid}`}
              target="_blank"
              rel="noopener noreferrer"
              className="jump-bilibili-btn"
            >
              ▶ {step.video.title}
            </a>
          </div>
        )}

        {expanded && step.videos && step.videos.length > 0 && (
          <div className="path-step-videos">
            {step.videos.map((v) => (
              <div key={v.bvid} className="video-card-mini">
                <a href={v.url} target="_blank" rel="noopener noreferrer" className="video-card-title">
                  {v.title}
                </a>
                {v.segments && v.segments.length > 0 && (
                  <div className="video-segments-list">
                    {v.segments.map((seg, j) => (
                      <a key={j} href={seg.url || v.url} target="_blank" rel="noopener noreferrer" className="jump-bilibili-btn">
                        ▶ {seg.time_label}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

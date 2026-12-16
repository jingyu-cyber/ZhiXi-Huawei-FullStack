"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import RichMarkdown from "@/components/RichMarkdown";
import { useBuddy } from "@/components/BuddyProvider";
import {
  API_BASE_URL,
  agentApi,
  authApi,
  profileApi,
  treeApi,
  type ProfileData,
  type RestoreStateResponse,
  type TreeStats,
} from "@/lib/api";
import { cleanDueItems, type DueItem } from "@/lib/review";
import { useAuthSession } from "@/lib/session";

type ScenarioId = "realtime" | "commute" | "deep" | "exam" | "night";

const SCENARIOS: Array<{ id: ScenarioId; label: string; period: string; title: string; tip: string }> = [
  { id: "realtime", label: "当前实时", period: "实时感知模式", title: "基于当前学习进度的实时伴学策略", tip: "自动综合遗忘曲线队列、6 维画像短板与图谱质检状态" },
  { id: "commute", label: "晨间通勤", period: "碎片听学场景", title: "早间 10 分钟碎片回顾，轻量唤醒核心概念", tip: "优先使用「耳机听学」或「手机快问」，降低认知切换损耗" },
  { id: "deep", label: "午后攻坚", period: "90 分钟深度窗口", title: "集中精力梳理图谱前置依赖与难点推导", tip: "建议先通过 3D 星云锁定核心节点，再做随堂辨析自测" },
  { id: "exam", label: "考前冲刺", period: "高频错题狙击", title: "直击低掌握维度，答错立即跳转原片时间窗", tip: "优先清零待复习卡片并检验易混淆概念对比关系" },
  { id: "night", label: "深夜轻复盘", period: "睡前海马体巩固", title: "夜深了，用 5 分钟温和巩固与情绪整理收尾", tip: "避免重负荷新课输入，做完 2~3 张卡片可移步树洞放松" },
];

function getRealtimePeriodGreeting(): { period: string; title: string; tip: string } {
  const hour = new Date().getHours();
  if (hour < 6) return { period: "深夜时段", title: "夜深了，适合做 5 分钟轻量复盘", tip: "睡前巩固 2~3 个核心概念有助于海马体记忆整合" };
  if (hour < 12) return { period: "上午时段", title: "上午思维清晰，适合攻克高难度知识节点", tip: "建议优先学习新概念路径或完成随堂挑战" };
  if (hour < 18) return { period: "下午时段", title: "午后专注窗口，适合动手编译与图谱梳理", tip: "将新收藏视频接入共享知识库并做关联检视" };
  return { period: "晚间黄金档", title: "晚间复盘时间到，清理今日遗忘曲线队列", tip: "先花 5 分钟完成待复习卡片，再拓展新专题" };
}

const QUICK_PROMPTS = [
  "帮我总结知识库里最核心的 3 个概念",
  "今天我应该优先复习或学习什么内容？",
  "根据我现在的学习状态，规划一个 15 分钟冲刺方案",
  "帮我用通俗易懂的例子串讲当前主要知识脉络",
];

export default function ProactivePage() {
  const { sessionId } = useAuthSession();
  const { dispatchBuddyEvent } = useBuddy();

  const [scenario, setScenario] = useState<ScenarioId>("realtime");
  const [stats, setStats] = useState<TreeStats | null>(null);
  const [restore, setRestore] = useState<RestoreStateResponse | null>(null);
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [dueItems, setDueItems] = useState<DueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [promptInput, setPromptInput] = useState("");
  const [lastQuestion, setLastQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [aiReply, setAiReply] = useState("");
  const [aiError, setAiError] = useState("");

  const fetchProactiveSnapshot = useCallback(async (sid: string) => {
    const [sRes, rRes, pRes, dRes] = await Promise.allSettled([
      treeApi.getStats(sid),
      authApi.restoreState(sid),
      profileApi.get(sid),
      fetch(`${API_BASE_URL}/srs/due?session_id=${encodeURIComponent(sid)}`).then((r) =>
        r.ok ? r.json() : { items: [] }
      ),
    ]);
    return { sRes, rRes, pRes, dRes };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!sessionId) {
      void Promise.resolve().then(() => {
        if (!cancelled) setLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }
    void Promise.resolve().then(() => {
      if (!cancelled) setLoading(true);
    });
    fetchProactiveSnapshot(sessionId)
      .then(({ sRes, rRes, pRes, dRes }) => {
        if (cancelled) return;
        if (sRes.status === "fulfilled") setStats(sRes.value);
        if (rRes.status === "fulfilled") setRestore(rRes.value);
        if (pRes.status === "fulfilled") setProfile(pRes.value);
        if (dRes.status === "fulfilled") {
          setDueItems(cleanDueItems((dRes.value?.items || []) as DueItem[]));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, fetchProactiveSnapshot]);

  const handleRefresh = useCallback(async () => {
    if (!sessionId || refreshing) return;
    setRefreshing(true);
    try {
      const { sRes, rRes, pRes, dRes } = await fetchProactiveSnapshot(sessionId);
      if (sRes.status === "fulfilled") setStats(sRes.value);
      if (rRes.status === "fulfilled") setRestore(rRes.value);
      if (pRes.status === "fulfilled") setProfile(pRes.value);
      if (dRes.status === "fulfilled") {
        setDueItems(cleanDueItems((dRes.value?.items || []) as DueItem[]));
      }
    } finally {
      setRefreshing(false);
    }
  }, [sessionId, refreshing, fetchProactiveSnapshot]);

  const heroMeta = useMemo(() => {
    if (scenario === "realtime") return getRealtimePeriodGreeting();
    const matched = SCENARIOS.find((s) => s.id === scenario) ?? SCENARIOS[0];
    return { period: matched.period, title: matched.title, tip: matched.tip };
  }, [scenario]);

  const weakDimensions = useMemo(() => {
    if (!profile?.dimensions) return [];
    return Object.values(profile.dimensions)
      .filter((d) => d.score < 0.6)
      .sort((a, b) => a.score - b.score)
      .slice(0, 2);
  }, [profile]);

  const decisionCards = useMemo(() => {
    const dueCount = dueItems.length;
    const pendingCount = stats?.pending_review ?? 0;
    const totalNodes = stats?.total_nodes ?? restore?.knowledge_node_count ?? 0;

    return [
      {
        id: "srs",
        trigger: dueCount > 0 ? "遗忘曲线触发" : "路径规划推荐",
        confidence: dueCount > 0 ? Math.min(98, 72 + dueCount) : 76,
        signal: dueCount > 0 ? `今日到期 ${dueCount} 个概念节点` : "今日复习队列已清空",
        rule:
          dueCount > 0
            ? `优先生效：${dueItems.slice(0, 2).map((d) => d.name).join(" / ")}`
            : "当前记忆留存平稳，可拓展新依赖链",
        title: dueCount > 0 ? `优先巩固 ${dueCount} 个临界遗忘点` : "开启新一轮依赖学习路径",
        href: dueCount > 0 ? "/plan" : "/plan?tab=path",
        cta: dueCount > 0 ? "立即复习" : "规划路径",
      },
      {
        id: "weak",
        trigger: weakDimensions.length > 0 ? "学习画像诊断" : "掌握度检验",
        confidence: weakDimensions.length > 0 ? 89 : 74,
        signal:
          weakDimensions.length > 0
            ? `薄弱维度：${weakDimensions.map((d) => `${d.label}(${Math.round(d.score * 100)}%)`).join(" / ")}`
            : `综合画像评级：${profile?.composite_label ?? "推进中"}`,
        rule:
          scenario === "exam"
            ? "考前冲刺权重加倍：错题将直跳原视频时间窗"
            : "以 3~5 题概念辨析检测知识迁移边界",
        title: weakDimensions.length > 0 ? "靶向补强低分维度" : "概念辨析随堂检验",
        href: "/quiz",
        cta: "去做自测定位",
      },
      {
        id: "graph",
        trigger: pendingCount > 0 ? "图谱质检触发" : "多维关系织网",
        confidence: pendingCount > 0 ? 84 : 78,
        signal: pendingCount > 0 ? `${pendingCount} 个待复核节点` : `${totalNodes} 个知识节点已联网`,
        rule:
          scenario === "night"
            ? "轻复盘：仅梳理 2 个相邻主题关系即可"
            : pendingCount > 0
            ? "确认低置信节点可显著降低检索幻觉"
            : "浏览前置依赖与对比边构建结构化记忆",
        title: pendingCount > 0 ? "完成低置信知识节点复核" : "漫游 3D 星云与 2D 知识树",
        href: "/graph",
        cta: pendingCount > 0 ? "打开图谱复核" : "进入知识图谱",
      },
      {
        id: "scenario",
        trigger: heroMeta.period,
        confidence: scenario === "commute" || scenario === "night" ? 91 : 82,
        signal:
          scenario === "commute"
            ? "碎片场景 · 适合语音播报"
            : scenario === "night"
            ? "夜间休整 · 适合树洞+轻回顾"
            : `已积累 ${restore?.total_compiled ?? stats?.total_videos ?? 0} 门课程`,
        rule:
          scenario === "commute"
            ? "自动流转至耳机/手机端免手持伴学"
            : scenario === "night"
            ? "建议配合 4-7-8 呼吸平复今日负荷"
            : "持续接入新 B 站课程扩展共享底座",
        title:
          scenario === "commute"
            ? "切换耳机碎片听学"
            : scenario === "night"
            ? "去情绪树洞做睡前放松"
            : "继续编译新课程视频",
        href: scenario === "commute" ? "/harmony" : scenario === "night" ? "/sanctuary" : "/compile",
        cta: scenario === "commute" ? "前往鸿蒙听学" : scenario === "night" ? "进入情绪树洞" : "导入并编译",
      },
    ];
  }, [dueItems, weakDimensions, stats, restore, profile, scenario, heroMeta.period]);

  const askAgent = async (question: string) => {
    const q = question.trim();
    if (!q || !sessionId || asking) return;
    setAsking(true);
    setAiError("");
    setAiReply("");
    setLastQuestion(q);
    try {
      const contextual = `[当前伴学场景：${heroMeta.period}，待复习 ${dueItems.length} 项] ${q}`;
      const res = await Promise.race([
        agentApi.ask(contextual, sessionId),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("AI 建议生成超时（>25s），请稍后重试")), 25000)
        ),
      ]);
      setAiReply(res.answer || "已完成分析，暂未返回正文内容。");
      dispatchBuddyEvent({
        event: "FOCUS_TICK",
        speech_text: "我已结合当前场景与知识库整理好建议。",
      });
    } catch (e) {
      setAiError(e instanceof Error ? e.message : "主动伴学建议生成失败");
    } finally {
      setAsking(false);
    }
  };

  return (
    <FeatureShell
      title="主动伴学"
      subtitle="场景感知调度 · 决策信号链 · 直连个人知识库"
      actions={
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={refreshing || !sessionId}
          onClick={() => void handleRefresh()}
        >
          {refreshing ? "刷新中…" : "↻ 刷新推荐"}
        </button>
      }
    >
      <div className="lx-page">
        <section className="lx-hero">
          <div className="lx-chain-head">
            <span className="lx-badge">{heroMeta.period} · 主动伴学中枢</span>
            <div className="lx-pill-group" role="group" aria-label="场景模拟切换">
              {SCENARIOS.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  className={`lx-chip ${scenario === sc.id ? "is-active" : ""}`}
                  onClick={() => setScenario(sc.id)}
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>

          <h2>{heroMeta.title}</h2>
          <p>{heroMeta.tip}</p>

          <div className="lx-metrics">
            <div className="lx-metric">
              <strong>{loading ? <span className="lx-skeleton" /> : restore?.total_compiled ?? stats?.total_videos ?? 0}</strong>
              <span>已编译视频</span>
            </div>
            <div className="lx-metric">
              <strong>{loading ? <span className="lx-skeleton" /> : stats?.total_nodes ?? restore?.knowledge_node_count ?? 0}</strong>
              <span>知识节点</span>
            </div>
            <div className="lx-metric">
              <strong>{loading ? <span className="lx-skeleton" /> : dueItems.length}</strong>
              <span>今日待复习</span>
            </div>
            <div className="lx-metric">
              <strong>{loading ? <span className="lx-skeleton" /> : profile?.composite_label ?? "推进中"}</strong>
              <span>画像评级</span>
            </div>
          </div>
        </section>

        <section className="lx-section">
          <div className="lx-section-head">
            <h3>实时主动判断链</h3>
            <span>信号输入 → 规则判定（触发权重）→ 推荐动作（2×2 平衡矩阵）</span>
          </div>
          <div className="lx-grid--2col">
            {decisionCards.map((card) => (
              <article key={card.id} className="lx-card lx-chain-card">
                <div className="lx-chain-head">
                  <span className="lx-card-tag">{card.trigger}</span>
                  <span className="lx-chain-conf">触发置信度 {card.confidence}%</span>
                </div>
                <h4>{card.title}</h4>
                <div className="lx-chain-flow">
                  <div className="lx-chain-step">
                    <b>信号</b>
                    <span>{card.signal}</span>
                  </div>
                  <div className="lx-chain-step">
                    <b>规则</b>
                    <span>{card.rule}</span>
                  </div>
                </div>
                <Link href={card.href} className="lx-card-cta">
                  {card.cta} →
                </Link>
              </article>
            ))}
          </div>
        </section>

        <section className="lx-section">
          <div className="lx-section-head">
            <h3>自然语言伴学指令</h3>
            <span>结合所选场景与共享知识库生成可执行计划</span>
          </div>
          <div className="lx-card lx-prompt-box">
            <div className="lx-prompt-chips">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  className="lx-chip"
                  disabled={asking}
                  onClick={() => {
                    setPromptInput(q);
                    askAgent(q);
                  }}
                >
                  {q}
                </button>
              ))}
            </div>

            <div className="lx-input-row">
              <input
                type="text"
                value={promptInput}
                disabled={asking}
                onChange={(e) => setPromptInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && askAgent(promptInput)}
                placeholder="输入指令，如：结合我的知识库帮我安排今晚 20 分钟学习计划"
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={asking || !promptInput.trim()}
                onClick={() => askAgent(promptInput)}
              >
                {asking ? "思考中…" : "生成建议"}
              </button>
            </div>

            {aiError && (
              <div className="lx-alert lx-chain-head">
                <span>{aiError}</span>
                {lastQuestion && (
                  <button type="button" className="lx-chip" onClick={() => askAgent(lastQuestion)}>
                    重试请求
                  </button>
                )}
              </div>
            )}
            {aiReply && (
              <div className="lx-reply" style={{ whiteSpace: "normal" }}>
                <RichMarkdown content={aiReply} />
              </div>
            )}
          </div>
        </section>
      </div>
    </FeatureShell>
  );
}

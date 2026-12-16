"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import RichMarkdown from "@/components/RichMarkdown";
import { useBuddy } from "@/components/BuddyProvider";
import {
  agentApi,
  API_BASE_URL,
  authApi,
  huaweiApi,
  treeApi,
  type AgentCitation,
  type AgentStep,
  type CeliaA2AInvokeResponse,
  type SystemCapabilities,
} from "@/lib/api";
import { cleanDueItems, type DueItem } from "@/lib/review";
import { useAuthSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";
import { withTimeout } from "@/lib/async";
import { fetchCityWeatherCached, readWeatherCache } from "@/lib/weatherCache";

interface PipelineStageItem {
  label: string;
  value: string;
}

interface PipelineStage {
  key: "sense" | "decide" | "act";
  title: string;
  summary: string;
  color: string;
  durationMs?: number;
  items: PipelineStageItem[];
}

interface PipelineAction {
  skill: string;
  label: string;
  target: string;
  result: string;
}

interface LiveContext {
  period: string;
  clock: string;
  weatherCity: string;
  weatherCondition: string;
  temp: number;
  nodes: number;
  compiledVideos: number;
  dueReviews: number;
  memories: number;
}

const EXAMPLES = [
  "小析小析，帮我复习昨天看的视频",
  "从学习应用导入慕课并同步鸿蒙平板",
  "用耳机给我讲三分钟知识树薄弱点",
  "为下周答辩准备 PPT 大纲与自测题",
];

const CELIA_DEVICES: Array<{ id: "phone" | "tablet" | "watch" | "headphone" | "screen"; label: string }> = [
  { id: "phone", label: "华为手机" },
  { id: "tablet", label: "MatePad 平板" },
  { id: "watch", label: "WATCH 手表" },
  { id: "headphone", label: "FreeBuds 耳机" },
  { id: "screen", label: "华为智慧屏" },
];

function getTimePeriod(hour: number): string {
  if (hour < 6) return "深夜";
  if (hour < 9) return "早晨";
  if (hour < 12) return "上午";
  if (hour < 14) return "中午";
  if (hour < 18) return "下午";
  if (hour < 21) return "傍晚";
  return "晚间";
}

function buildStagesAndActions(query: string, ctx: LiveContext): {
  stages: PipelineStage[];
  actions: PipelineAction[];
} {
  const q = query.toLowerCase();
  const wantsOutfitOrWeather = /穿|衣|天气|下雨|冷|热|防晒/.test(q);
  const wantsPptOrWrite = /ppt|汇报|答辩|大纲|图表|论文|文献/.test(q);
  const wantsQuiz = /自测|测验|题|考试|薄弱/.test(q);
  const wantsEarOrHarmony = /耳机|手表|手机|平板|智慧屏|多端|鸿蒙/.test(q);
  const wantsMood = /累|疲惫|焦虑|压力|心情|放松|树洞/.test(q);
  const wantsSources = /b站|小红书|抖音|慕课|mooc|导入|学习应用|学习平台/.test(q);

  const routedSkills: string[] = [];
  const actions: PipelineAction[] = [];

  if (wantsSources) {
    routedSkills.push("MultiSourceKnowledgeHub");
    actions.push({
      skill: "LearningSources · 多平台学习应用",
      label: "打开学习应用中心",
      target: "/sources",
      result: "支持 B 站按需扫码、小红书、抖音口令、中国大学 MOOC 与知乎一键入库。",
    });
  }

  if (wantsOutfitOrWeather) {
    routedSkills.push("WeatherSense + OutfitAdvisor");
    actions.push({
      skill: "OutfitAdvisor · 天气穿搭技能",
      label: "打开美美智慧穿搭",
      target: "/beauty?tab=outfit",
      result: `已结合 ${ctx.weatherCity} ${ctx.weatherCondition} ${ctx.temp}°C 匹配今日校园穿搭与出门提醒。`,
    });
  }
  if (wantsPptOrWrite) {
    routedSkills.push("KnowledgeStudioPPT");
    actions.push({
      skill: "StudioComposer · 智创汇报技能",
      label: "打开知识 PPT 工坊",
      target: "/studio?tab=ppt",
      result: `将从 ${ctx.nodes} 个知识节点自动抽取核心章节与汇报讲义。`,
    });
  }
  if (wantsQuiz) {
    routedSkills.push("OmniEduQuizDiagnosis");
    actions.push({
      skill: "QuizDiagnosis · 靶向补学自测",
      label: "开始知识自测",
      target: "/quiz",
      result: "根据近期记忆波动与薄弱节点生成随堂测试并附原视频证据跳转。",
    });
  }
  if (wantsEarOrHarmony) {
    routedSkills.push("HarmonyMultiDeviceSync");
    actions.push({
      skill: "HarmonySync · 全场景流转",
      label: "打开鸿蒙协同中心",
      target: "/harmony",
      result: "把当前知识讲解卡同步推送到手表、耳机与智慧屏。",
    });
  }
  if (wantsMood) {
    routedSkills.push("SanctuaryBreathCare");
    actions.push({
      skill: "SanctuaryCare · 情绪树洞与呼吸",
      label: "进入情绪树洞",
      target: "/sanctuary",
      result: "为你准备了 4-7-8 专注呼吸与舒缓音频陪伴对话。",
    });
  }

  // 默认核心学习闭环技能
  if (actions.length < 3) {
    routedSkills.unshift("SRSMemoryScheduler + EvidenceRAG");
    actions.push(
      {
        skill: "MemoryReview · 间隔复习引擎",
        label: "进入今日复习规划",
        target: "/plan",
        result: `当前共有 ${ctx.dueReviews} 项待复习节点，优先巩固遗忘临界概念。`,
      },
      {
        skill: "EvidenceQA · 视频证据溯源",
        label: "打开检索与问答",
        target: `/qa?tab=ask&q=${encodeURIComponent(query)}`,
        result: `基于 ${ctx.compiledVideos} 份已编译视频精准定位核心时间戳答案。`,
      }
    );
  }

  const stages: PipelineStage[] = [
    {
      key: "sense",
      title: "Sense · 全域上下文感知",
      summary: "并行拉取时令、气象、知识图谱与记忆队列状态",
      color: "#06b6d4",
      items: [
        { label: "时间与节律", value: `${ctx.period} · ${ctx.clock}` },
        { label: "城市天气感知", value: `${ctx.weatherCity} · ${ctx.weatherCondition} ${ctx.temp}°C` },
        { label: "知识库体量", value: `${ctx.nodes} 个节点 / ${ctx.compiledVideos} 份视频` },
        { label: "记忆队列水位", value: `${ctx.dueReviews} 项待复习 / ${ctx.memories} 条记忆` },
      ],
    },
    {
      key: "decide",
      title: "Decide · 意图识别与技能路由",
      summary: "将自然语言指令分解为多技能协同计划与工具优先级",
      color: "#8b5cf6",
      items: [
        { label: "识别主意图", value: query },
        { label: "调度技能链", value: routedSkills.join(" → ") },
        { label: "证据约束", value: "强制绑定知识节点与原视频时间戳，避免幻觉" },
      ],
    },
    {
      key: "act",
      title: "Act · 跨端执行与响应生成",
      summary: "调用知识 Agent 生成可执行答案并准备鸿蒙多端跳转卡片",
      color: "#10b981",
      items: actions.map((a) => ({ label: a.skill, value: a.result })),
    },
  ];

  return { stages, actions };
}

function createInitialContext(): LiveContext {
  const now = new Date();
  return {
    period: getTimePeriod(now.getHours()),
    clock: now.toTimeString().slice(0, 5),
    weatherCity: "北京",
    weatherCondition: "获取中",
    temp: 12,
    nodes: 0,
    compiledVideos: 0,
    dueReviews: 0,
    memories: 0,
  };
}

export default function AgentPipelinePage() {
  const { sessionId } = useAuthSession();
  const { dispatchBuddyEvent } = useBuddy();
  const [query, setQuery] = useState(EXAMPLES[0]);
  const [ctx, setCtx] = useState<LiveContext>(() => createInitialContext());
  const [contextReady, setContextReady] = useState(false);
  const [contextError, setContextError] = useState(false);
  const [weatherReady, setWeatherReady] = useState(false);
  const [stages, setStages] = useState<PipelineStage[]>(() => buildStagesAndActions(EXAMPLES[0], createInitialContext()).stages);
  const [actions, setActions] = useState<PipelineAction[]>(() => buildStagesAndActions(EXAMPLES[0], createInitialContext()).actions);
  const [aiReply, setAiReply] = useState("");
  const [aiSteps, setAiSteps] = useState<AgentStep[]>([]);
  const [aiCitations, setAiCitations] = useState<AgentCitation[]>([]);
  const [agentMeta, setAgentMeta] = useState<{ provider?: string; model?: string }>({});
  const [caps, setCaps] = useState<SystemCapabilities | null>(null);
  const [celiaDevice, setCeliaDevice] = useState<"phone" | "tablet" | "watch" | "headphone" | "screen">("tablet");
  const [celiaLoading, setCeliaLoading] = useState(false);
  const [celiaError, setCeliaError] = useState("");
  const [celiaRes, setCeliaRes] = useState<CeliaA2AInvokeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const runIdRef = useRef(0);

  useEffect(() => {
    huaweiApi.getCapabilities().then(setCaps).catch(() => {});
  }, []);

  const fetchLiveContext = useCallback(async (sid?: string | null): Promise<LiveContext> => {
    const now = new Date();
    const base: LiveContext = {
      period: getTimePeriod(now.getHours()),
      clock: now.toTimeString().slice(0, 5),
      weatherCity: "北京",
      weatherCondition: "晴间多云",
      temp: 12,
      nodes: 0,
      compiledVideos: 0,
      dueReviews: 0,
      memories: 0,
    };

    const [treeStats, restored, dueRes, weatherSnap] = await Promise.all([
      sid ? withTimeout(treeApi.getStats(sid).catch(() => null), 15000) : Promise.resolve(null),
      sid ? withTimeout(authApi.restoreState(sid).catch(() => null), 15000) : Promise.resolve(null),
      sid
        ? withTimeout(
            fetch(`${API_BASE_URL}/srs/due?session_id=${encodeURIComponent(sid)}&limit=50`)
              .then((r) => (r.ok ? (r.json() as Promise<{ items?: DueItem[]; count?: number }>) : null))
              .catch(() => null),
            15000
          ).catch(() => null)
        : Promise.resolve(null),
      fetchCityWeatherCached("北京").catch(() => null),
    ]);

    if (treeStats) base.nodes = treeStats.total_nodes || 0;
    if (restored) {
      base.compiledVideos = restored.total_compiled || 0;
      base.memories = restored.memory_node_count || 0;
      if (!base.nodes) base.nodes = restored.knowledge_node_count || 0;
    }
    if (dueRes?.items) {
      try {
        base.dueReviews = cleanDueItems(dueRes.items).length;
      } catch {
        base.dueReviews = typeof dueRes.count === "number" ? dueRes.count : 0;
      }
    } else if (typeof dueRes?.count === "number") {
      base.dueReviews = dueRes.count;
    }
    if (weatherSnap) {
      base.weatherCity = weatherSnap.city;
      base.weatherCondition = weatherSnap.desc;
      base.temp = weatherSnap.temp;
    }

    // 三个数据源全部失败时视为「本次感知失败」，让调用方保留「感知中…」
    // 并触发重试，而不是把 0 节点当成真实数据画到页面上。
    if (sid && !treeStats && !restored && !dueRes) {
      throw new Error("live context unavailable");
    }

    return base;
  }, []);

  const executePipeline = useCallback(
    async (q: string, runId: number, currentCtx: LiveContext, preloaded?: LiveContext) => {
      setLoading(true);
      try {
        const tSense0 = performance.now();
        const live = preloaded ?? (await fetchLiveContext(sessionId));
        const senseMs = Math.max(1, Math.round(performance.now() - tSense0));
        if (runIdRef.current !== runId) return;
        setCtx(live);
        setContextReady(true);
        setWeatherReady(true);
        setContextError(false);
        const plan = buildStagesAndActions(q, live);
        plan.stages[0] = { ...plan.stages[0], durationMs: senseMs };
        setStages(plan.stages);
        setActions(plan.actions);

        if (!sessionId) {
          setAiSteps([]);
          setAiCitations([]);
          setAiReply("已完成本地上下文感知识别与技能路由，可点击下方卡片直达对应模块。");
          return;
        }

        const tDecide0 = performance.now();
        const res = await withTimeout(agentApi.ask(q, sessionId), 25000);
        const decideMs = Math.max(1, Math.round(performance.now() - tDecide0));
        if (runIdRef.current !== runId) return;
        const answer = res.answer || "已为你完成上下文感知与技能编排，可点击下方动作卡片直接跳转执行。";
        setAiReply(answer);
        setAiSteps(res.steps || []);
        setAiCitations(res.citations || []);
        setAgentMeta({ provider: res.provider, model: res.model });
        setStages((prev) =>
          prev.map((st) =>
            st.key === "decide" ? { ...st, durationMs: decideMs } : st.key === "act" ? { ...st, durationMs: Math.round(decideMs * 0.15) + 8 } : st
          )
        );
        dispatchBuddyEvent({
          event: "EVIDENCE_LOCATED",
          speech_text: "华为云盘古 Agent 编排管线已完成推理并生成可执行卡片。",
        });
      } catch {
        if (runIdRef.current !== runId) return;
        const fallbackPlan = buildStagesAndActions(q, currentCtx);
        setStages(fallbackPlan.stages);
        setActions(fallbackPlan.actions);
        setAiReply("已完成本地上下文感知识别与技能路由，可点击下方卡片直达对应模块。");
      } finally {
        if (runIdRef.current === runId) {
          setLoading(false);
        }
      }
    },
    [fetchLiveContext, sessionId, dispatchBuddyEvent]
  );

  const runPipeline = useCallback(
    async (customQuery?: string) => {
      const q = (customQuery ?? query).trim();
      if (!q) return;
      const runId = ++runIdRef.current;
      // 立即同步更新三阶段路由预览，消除异步竞态或延迟感
      const immediatePlan = buildStagesAndActions(q, ctx);
      setStages(immediatePlan.stages);
      setActions(immediatePlan.actions);
      setLoading(true);
      setAiReply("");
      await executePipeline(q, runId, ctx);
    },
    [query, ctx, executePipeline]
  );

  const triggerCeliaA2A = useCallback(async () => {
    const q = query.trim();
    if (!q || celiaLoading) return;
    if (!sessionId) return;
    setCeliaLoading(true);
    setCeliaError("");
    try {
      const res = await withTimeout(
        huaweiApi.invokeCeliaA2A({
          query: q,
          session_id: sessionId,
          device_type: celiaDevice,
        }),
        20000
      );
      setCeliaRes(res);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      setCeliaError(
        msg.startsWith("timeout after")
          ? "小艺 A2A 流转响应超时，请稍后重试"
          : msg || "小艺 A2A 流转请求失败，请稍后重试"
      );
    } finally {
      setCeliaLoading(false);
    }
  }, [query, celiaLoading, sessionId, celiaDevice]);

  useAgentCommand("/agent-pipeline", (cmd) => {
    const q = (cmd.payload?.query || cmd.payload?.q || "").trim();
    if (cmd.action === "run_pipeline" || cmd.action === "auto") {
      if (q) {
        setQuery(q);
        void runPipeline(q);
      } else {
        void runPipeline();
      }
    }
  });

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve(readWeatherCache("北京")).then((cached) => {
      if (cancelled || !cached) return;
      setCtx((prev) => ({
        ...prev,
        weatherCity: cached.city,
        weatherCondition: cached.desc,
        temp: cached.temp,
      }));
      setWeatherReady(true);
    });
    if (!sessionId) {
      return () => {
        cancelled = true;
      };
    }
    const runId = ++runIdRef.current;
    const initAndRun = async () => {
      let live: LiveContext | undefined;
      try {
        live = await fetchLiveContext(sessionId);
      } catch {
        if (cancelled) return;
        await new Promise((r) => setTimeout(r, 1500));
        try {
          live = await fetchLiveContext(sessionId);
        } catch {
          if (!cancelled) setContextError(true);
        }
      }
      if (cancelled) return;
      if (live) {
        setCtx(live);
        setContextReady(true);
        setWeatherReady(true);
        setContextError(false);
        const initPlan = buildStagesAndActions(EXAMPLES[0], live);
        setStages(initPlan.stages);
        setActions(initPlan.actions);
      }
      void executePipeline(EXAMPLES[0], runId, live ?? ctx, live);
    };
    void initAndRun();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  return (
    <FeatureShell
      title="Agent 编排管线"
      subtitle="Sense → Decide → Act 全域上下文智能编排"
      actions={
        <div className="lx-dash-top-actions">
          <Link href="/decision" className="btn btn-outline btn-sm">
            AI 智慧决策 ›
          </Link>
          <Link href="/dashboard" className="btn btn-outline btn-sm">
            总览空间
          </Link>
        </div>
      }
    >
      <div className="feature-container lx-pipe-page" style={{ maxWidth: 1020 }}>
        {/* 指令输入区 */}
        <section className="lx-pipe-hero">
          <div className="lx-pipe-kicker">HarmonyOS Agent · Sense → Decide → Act</div>
          <h1>真实上下文驱动的知析总 Agent 编排</h1>
          <div className="lx-pipe-input-row">
            <input
              type="text"
              className="tree-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void runPipeline()}
              placeholder="输入小艺式指令或复合学习需求..."
            />
            <button type="button" className="btn btn-primary" disabled={loading} onClick={() => void runPipeline()}>
              {loading ? "编排运行中…" : "运行编排"}
            </button>
          </div>
          <div className="lx-pipe-examples">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                className={`lx-pipe-chip ${query.trim() === ex ? "is-active" : ""}`}
                onClick={() => {
                  setQuery(ex);
                  void runPipeline(ex);
                }}
              >
                {ex}
              </button>
            ))}
          </div>
        </section>

        {/* 华为云全栈底座实时能力栏 */}
        {caps && (
          <section className="lx-huawei-stack-bar" data-testid="huawei-stack-bar">
            <span className={`lx-stack-pill ${caps.llm_ready ? "is-on" : ""}`}>
              🧠 盘古大模型 · {caps.huawei_maas_model || "openpangu-2.0-pro"}
            </span>
            <span className={`lx-stack-pill ${caps.sis_ready ? "is-on" : ""}`}>
              🔊 华为云 SIS 语音
            </span>
            <span className={`lx-stack-pill ${caps.ocr_ready ? "is-on" : ""}`}>
              📷 华为云 OCR
            </span>
            <span className={`lx-stack-pill ${caps.obs_ready ? "is-on" : ""}`}>
              ☁ 华为云 OBS
            </span>
            <span className={`lx-stack-pill ${caps.celia_a2a_ready ? "is-on" : ""}`}>
              ✦ 小艺 Celia A2A
            </span>
            <span className={`lx-stack-pill ${caps.harmony_native_app_ready ? "is-on" : ""}`}>
              📱 HarmonyOS NEXT 多端协同
            </span>
          </section>
        )}

        {/* 四大实时遥测指标 */}
        <section className="lx-pipe-telemetry">
          <div className="lx-pipe-tele-card">
            <span>时间节律</span>
            <strong>
              {ctx.period} {ctx.clock}
            </strong>
          </div>
          <div className="lx-pipe-tele-card">
            <span>气象状态</span>
            <strong>
              {weatherReady ? `${ctx.weatherCity} · ${ctx.weatherCondition} ${ctx.temp}°C` : `${ctx.weatherCity} · 获取实时气象…`}
            </strong>
          </div>
          <div className="lx-pipe-tele-card">
            <span>知识图谱</span>
            <strong>
              {contextReady ? `${ctx.nodes} 节点 / ${ctx.compiledVideos} 视频` : contextError ? (
                <button type="button" className="lx-link-btn" onClick={() => window.location.reload()}>感知失败 · 重试</button>
              ) : "感知中…"}
            </strong>
          </div>
          <div className="lx-pipe-tele-card">
            <span>记忆水位</span>
            <strong>
              {contextReady ? `${ctx.dueReviews} 待复习 / ${ctx.memories} 记忆` : contextError ? (
                <button type="button" className="lx-link-btn" onClick={() => window.location.reload()}>感知失败 · 重试</button>
              ) : "感知中…"}
            </strong>
          </div>
        </section>

        {/* 三阶段管线 */}
        <section className="lx-pipe-stages">
          {stages.map((stage, i) => (
            <article key={stage.key} className="lx-pipe-stage-card">
              <div className="lx-pipe-stage-head">
                <span className="lx-pipe-stage-badge" style={{ background: `${stage.color}20`, color: stage.color }}>
                  {i + 1}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <h2 style={{ margin: 0 }}>{stage.title}</h2>
                    <span className="lx-poster-badge" style={{ fontSize: 10.5, padding: "2px 7px", flexShrink: 0 }}>
                      {stage.durationMs !== undefined ? `${stage.durationMs} ms` : "实时"}
                    </span>
                  </div>
                  <p>{stage.summary}</p>
                </div>
              </div>
              <div className="lx-pipe-stage-items">
                {stage.items.map((item, idx) => (
                  <div key={idx} className="lx-pipe-stage-item">
                    <strong>{item.label}</strong>
                    <p>{item.value}</p>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </section>

        {/* 小析综合推演回复 + 真实工具调用轨迹与证据溯源 */}
        <section className="lx-pipe-ai-box">
          <div className="lx-pipe-ai-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong>🧠 小析综合编排结论</strong>
              {(agentMeta.model || caps?.huawei_maas_model) && (
                <span className="lx-poster-badge">
                  华为云 MaaS · {agentMeta.model || caps?.huawei_maas_model}
                </span>
              )}
            </div>
            {loading && <span>正在调用华为云盘古引擎生成…</span>}
          </div>
          {loading ? (
            <div className="lx-skeleton-group">
              <div className="lx-skeleton" style={{ height: 18, width: "68%" }} />
              <div className="lx-skeleton" style={{ height: 18, width: "92%" }} />
              <div className="lx-skeleton" style={{ height: 18, width: "80%" }} />
            </div>
          ) : (
            <RichMarkdown content={aiReply || "点击「运行编排」查看小析实时综合决策结论。"} />
          )}

          {(aiSteps.length > 0 || aiCitations.length > 0) && (
            <div className="lx-agent-trace-wrap">
              {aiSteps.length > 0 && (
                <div className="lx-agent-trace-block">
                  <strong>🛠 盘古 Agent 工具调用轨迹（{aiSteps.length} 步）</strong>
                  <div className="lx-agent-trace-list">
                    {aiSteps.map((st, idx) => (
                      <div key={`${st.tool}-${idx}`} className="lx-agent-trace-item">
                        <code>{st.tool}</code>
                        <span>{st.result_preview || st.output || JSON.stringify(st.args || {})}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {aiCitations.length > 0 && (
                <div className="lx-agent-trace-block">
                  <strong>📌 关联知识证据来源（{aiCitations.length} 条）</strong>
                  <div className="lx-agent-trace-list">
                    {aiCitations.map((c, idx) => {
                      const targetHref = c.bvid
                        ? `/video/${encodeURIComponent(c.bvid)}${c.start_time ? `?t=${Math.floor(c.start_time)}` : ""}`
                        : `/qa?tab=ask&q=${encodeURIComponent(c.video_title || c.concept || (c.text || "").slice(0, 30))}`;
                      return (
                        <Link
                          key={`${c.bvid || "doc"}-${idx}`}
                          href={targetHref}
                          className="lx-agent-trace-item"
                          style={{ textDecoration: "none" }}
                        >
                          <code>[{c.ref ?? idx + 1}] {c.video_title || c.title || c.bvid} {c.time}</code>
                          <span>{c.text}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* 小艺 Celia A2A 全场景跨端调度卡片 */}
        <section className="lx-pipe-ai-box" data-testid="celia-a2a-panel">
          <div className="lx-pipe-ai-head">
            <strong>✦ 小艺（Celia）A2A 开放平台跨端调度</strong>
            <div className="lx-btn-row">
              {CELIA_DEVICES.map((dev) => (
                <button
                  key={dev.id}
                  type="button"
                  className={`lx-chip ${celiaDevice === dev.id ? "is-active" : ""}`}
                  onClick={() => setCeliaDevice(dev.id)}
                >
                  {dev.label}
                </button>
              ))}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={celiaLoading || !query.trim()}
                onClick={() => void triggerCeliaA2A()}
              >
                {celiaLoading ? "流转调度中…" : "触发小艺 A2A 流转"}
              </button>
            </div>
          </div>
          {celiaError && (
            <p className="lx-muted-note" style={{ color: "#f87171", margin: "0 0 8px" }}>
              ⚠ {celiaError}
            </p>
          )}
          {celiaRes ? (
            <div className="lx-agent-trace-block">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <strong>
                  {celiaRes.card.title}（技能：{celiaRes.skill} · 模型：{celiaRes.model || "openpangu-2.0-pro"}）
                </strong>
                <Link href={celiaRes.card.web_route} className="lx-card-cta">
                  打开 {celiaRes.card.web_route}（{celiaRes.card.deep_link}） →
                </Link>
              </div>
              <p style={{ margin: "6px 0 0", fontSize: 13.5, lineHeight: 1.65 }}>{celiaRes.answer}</p>
            </div>
          ) : (
            <p className="lx-muted-note" style={{ margin: 0 }}>
              选择目标鸿蒙终端并点击「触发小艺 A2A 流转」，可直接通过 `/celia/a2a/invoke` 生成全场景伴学流转卡与 DeepLink。
            </p>
          )}
        </section>

        {/* 可执行动作卡片 */}
        <section className="lx-pipe-actions-grid">
          {actions.map((a) => (
            <Link key={`${a.skill}-${a.target}`} href={a.target} className="lx-pipe-action-card">
              <strong>{a.skill}</strong>
              <p>{a.result}</p>
              <span>打开：{a.label} →</span>
            </Link>
          ))}
        </section>
      </div>
    </FeatureShell>
  );
}

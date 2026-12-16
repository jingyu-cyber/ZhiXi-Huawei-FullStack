"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import RichMarkdown from "@/components/RichMarkdown";
import { agentApi, API_BASE_URL, authApi, treeApi } from "@/lib/api";
import { cleanDueItems, type DueItem } from "@/lib/review";
import { useAuthSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";
import { withTimeout } from "@/lib/async";
import { fetchCityWeatherCached, readWeatherCache } from "@/lib/weatherCache";

interface DecisionCard {
  icon: string;
  title: string;
  color: string;
  insight: string;
  action: string;
  href: string;
}

type DecisionScenario = "auto" | "exam" | "commute" | "deep" | "relax";

const SCENARIO_OPTIONS: Array<{ id: DecisionScenario; label: string; focus: string }> = [
  { id: "auto", label: "智能感知", focus: "按实时作息、气象与复习水位平衡安排" },
  { id: "exam", label: "考前冲刺", focus: "优先攻克待复习薄弱点与高频自测题" },
  { id: "commute", label: "通勤碎片", focus: "优先使用 5 分钟闪卡、语音伴学与轻复盘" },
  { id: "deep", label: "深度科研", focus: "集中块时间编译课程、精读文献与整理图谱" },
  { id: "relax", label: "轻度放松", focus: "降低负荷，结合情绪树洞与轻量巩固维持节奏" },
];

export default function DecisionPage() {
  const { sessionId } = useAuthSession();
  const [refreshing, setRefreshing] = useState(false);
  const [learningLoaded, setLearningLoaded] = useState(false);
  const [learningError, setLearningError] = useState(false);
  const [scenario, setScenario] = useState<DecisionScenario>("auto");
  const [clockInfo, setClockInfo] = useState({ hour: -1, period: "当前" });
  const [weather, setWeather] = useState({ temp: 12, condition: "多云", isRain: false, icon: "⛅" });
  const [learning, setLearning] = useState({ due: 0, nodes: 0, videos: 0 });
  const [askInput, setAskInput] = useState("");
  const [askReply, setAskReply] = useState("");
  const [asking, setAsking] = useState(false);

  const fetchLearningSnapshot = useCallback(async (sid?: string | null) => {
    const h = new Date().getHours();
    const period = h < 6 ? "深夜" : h < 9 ? "早晨" : h < 12 ? "上午" : h < 14 ? "中午" : h < 18 ? "下午" : h < 21 ? "傍晚" : "晚间";
    const [treeStats, restored, dueRes] = await Promise.all([
      sid ? withTimeout(treeApi.getStats(sid).catch(() => null), 8000).catch(() => null) : Promise.resolve(null),
      sid ? withTimeout(authApi.restoreState(sid).catch(() => null), 8000).catch(() => null) : Promise.resolve(null),
      sid
        ? withTimeout(
            fetch(`${API_BASE_URL}/srs/due?session_id=${encodeURIComponent(sid)}&limit=50`)
              .then((r) => (r.ok ? (r.json() as Promise<{ items?: DueItem[] }>) : null))
              .catch(() => null),
            8000
          ).catch(() => null)
        : Promise.resolve(null),
    ]);
    let due = 0;
    if (dueRes?.items) {
      try {
        due = cleanDueItems(dueRes.items).length;
      } catch {
        due = 0;
      }
    }
    return {
      clock: { hour: h, period },
      ok: Boolean(treeStats || restored || dueRes),
      learning: {
        due,
        nodes: treeStats?.total_nodes ?? restored?.knowledge_node_count ?? 0,
        videos: restored?.total_compiled ?? treeStats?.total_videos ?? 0,
      },
    };
  }, []);

  const fetchWeatherSnapshot = useCallback(async () => {
    const h = new Date().getHours();
    const snap = await fetchCityWeatherCached("北京");
    const icon = snap.isRain ? "🌧" : h < 6 || h >= 21 ? "🌙" : snap.code <= 1 ? "☀️" : "⛅";
    return {
      temp: snap.temp,
      condition: snap.desc,
      isRain: snap.isRain,
      icon,
    };
  }, []);

  // 学业快照单独加载：天气失败不能连带把「复习水位 / 图谱规模」卡在同步中。
  const loadLearning = useCallback(async (sid?: string | null) => {
    try {
      const res = await fetchLearningSnapshot(sid);
      setClockInfo(res.clock);
      setLearning(res.learning);
      if (!res.ok) {
        setLearningLoaded(false);
        setLearningError(true);
        return false;
      }
      setLearningLoaded(true);
      setLearningError(false);
      return true;
    } catch {
      setLearningError(true);
      return false;
    }
  }, [fetchLearningSnapshot]);

  const loadContext = useCallback(async () => {
    setRefreshing(true);
    const learningTask = loadLearning(sessionId);
    void fetchWeatherSnapshot().then((w) => setWeather(w)).catch(() => {});
    try {
      const ok = await learningTask;
      if (!ok) {
        // 后端冷启动或瞬时超时：自动重试一次
        await new Promise((r) => setTimeout(r, 1200));
        await loadLearning(sessionId);
      }
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  }, [sessionId, loadLearning, fetchWeatherSnapshot]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve(readWeatherCache("北京")).then((snap) => {
      if (cancelled || !snap) return;
      const h = new Date().getHours();
      const icon = snap.isRain ? "🌧" : h < 6 || h >= 21 ? "🌙" : snap.code <= 1 ? "☀️" : "⛅";
      setWeather({ temp: snap.temp, condition: snap.desc, isRain: snap.isRain, icon });
    });
    const run = async () => {
      const ok = await loadLearning(sessionId);
      if (cancelled) return;
      if (!ok) {
        await new Promise((r) => setTimeout(r, 1200));
        if (!cancelled) await loadLearning(sessionId);
      }
      if (cancelled) return;
      void fetchWeatherSnapshot().then((w) => {
        if (!cancelled) setWeather(w);
      }).catch(() => {});
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [sessionId, loadLearning, fetchWeatherSnapshot]);

  const compositeScore = useMemo(() => {
    const nodeBonus = Math.min(18, Math.round(learning.nodes / 10));
    const duePenalty = Math.min(15, learning.due * 2);
    return Math.max(72, Math.min(98, 84 + nodeBonus - duePenalty));
  }, [learning]);

  const decisions: DecisionCard[] = useMemo(() => {
    const activeHour = clockInfo.hour >= 0 ? clockInfo.hour : 12;
    const isNight = activeHour < 6 || activeHour >= 21;
    const isMorning = activeHour >= 6 && activeHour < 10;
    const activeScenario = SCENARIO_OPTIONS.find((s) => s.id === scenario) || SCENARIO_OPTIONS[0];
    const dueText = learningLoaded ? `${learning.due}` : "—";
    const nodesText = learningLoaded ? `${learning.nodes}` : "—";
    const videosText = learningLoaded ? `${learning.videos}` : "—";

    const scenarioStudyInsight =
      scenario === "exam"
        ? `考前冲刺模式：优先处理 ${dueText} 个待复习薄弱节点，并搭配 10 道自测强化记忆提取。`
        : scenario === "commute"
        ? `通勤碎片模式：推荐使用语音伴学与 5 分钟速刷闪卡（待复习 ${dueText} 项），零散时间高效巩固。`
        : scenario === "deep"
        ? `深度科研模式：当前已有 ${nodesText} 个知识节点，适合集中编译视频或进入文献精读输出报告。`
        : scenario === "relax"
        ? `轻度放松模式：今日天气 ${weather.temp}°C ${weather.icon}，建议只完成 3 项轻松复习后去树洞或花园休息。`
        : isMorning
        ? `${clockInfo.period}专注力巅峰，今日 ${weather.temp}°C ${weather.icon}。建议先处理 ${dueText} 个到期复习节点，再补充编译新视频。`
        : isNight
        ? `${clockInfo.period}时段宜轻量巩固。知识库共 ${nodesText} 个节点，推荐用「快速复习」与 5 分钟闪卡收尾，保证睡眠节律。`
        : `${clockInfo.period}节奏稳定。已编译 ${videosText} 份视频资料，当前待复习 ${dueText} 项，约 15 分钟即可完成闭环。`;

    return [
      {
        icon: "🎯",
        title: scenario === "auto" ? `${clockInfo.period}学习建议` : `${activeScenario.label} · 学习建议`,
        color: "#059669",
        insight: scenarioStudyInsight,
        action: scenario === "exam" ? "去知识自测" : scenario === "deep" ? "去文献精读" : "去学习规划",
        href: scenario === "exam" ? "/quiz" : scenario === "deep" ? "/studio?tab=literature" : "/plan",
      },
      {
        icon: "👗",
        title: "穿搭智慧推荐",
        color: "#f59e0b",
        insight: weather.isRain
          ? `当前${weather.temp}°C ${weather.condition}，建议防泼水轻薄外套 + 透气内搭，出门记得带折叠伞与防滑鞋。`
          : weather.temp >= 28
          ? `偏暖天气（${weather.temp}°C），推荐吸汗透气短袖 + 轻薄防晒外搭，室内自习室温差可备薄开衫。`
          : weather.temp <= 5
          ? `寒冷天气（${weather.temp}°C），外出请穿羽绒服或厚大衣，内搭保暖针织与围巾，注意防风御寒。`
          : weather.temp <= 16
          ? `偏凉天气（${weather.temp}°C），推荐针织衫叠穿防风外套与长裤，注意早晚保暖。`
          : `${weather.temp}°C 体感舒适，推荐衬衫或卫衣搭配休闲长裤，兼顾图书馆自习与校园通勤。`,
        action: "看穿搭详情",
        href: "/beauty?tab=outfit",
      },
      {
        icon: "💚",
        title: "情绪关怀决策",
        color: "#ec4899",
        insight: isMorning
          ? `早上好！今天从拆解一个小概念开始，完成一轮番茄钟后别忘了站起来伸展放松。`
          : isNight
          ? `夜晚辛苦了！如果觉得思路有点卡壳，不妨去「情绪树洞」跟着 4-7-8 呼吸律动放空 2 分钟。`
          : `今日知识积累稳步推进中，保持节奏与适度补水，适时用情绪树洞记录灵感与状态。`,
        action: "去情绪树洞",
        href: "/sanctuary",
      },
      {
        icon: "💄",
        title: "妆容与形象适配",
        color: "#e11d48",
        insight: weather.temp >= 28
          ? `${weather.temp}°C 温暖时段：清透防晒隔离 + 轻散粉控油定妆，搭配水润蜜桃唇色，全天清爽不脱妆。`
          : weather.temp <= 8
          ? `${weather.temp}°C 低温干燥时段：加强保湿妆前与滋润型粉底，搭配润唇打底与淡暖腮红，防起皮卡粉。`
          : `当前温度适合自然清透日常妆：轻薄粉底 + 淡暖腮红 + 柔和眉形，拍照汇报更显精神气。`,
        action: "AI 妆容分析",
        href: "/beauty?tab=makeup",
      },
      {
        icon: "📊",
        title: "高效创作优化",
        color: "#3b82f6",
        insight: `你的知识树已积累 ${nodesText} 个节点，可直接一键生成答辩 PPT 大纲、雷达分析图与视觉海报配图。`,
        action: "打开智创工坊",
        href: "/studio",
      },
      {
        icon: "🌟",
        title: "综合学习状态评估",
        color: "#8b5cf6",
        insight: `知识覆盖度良好 · 待复习 ${dueText} 项 · 气象适配 92% · 综合指数 ${learningLoaded ? compositeScore : "—"}/100。`,
        action: "进入总览空间",
        href: "/dashboard",
      },
    ];
  }, [clockInfo, weather, learning, compositeScore, learningLoaded, scenario]);

  const askCustomDecision = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? askInput).trim();
    if (!q || asking) return;
    setAsking(true);
    setAskReply("");
    if (!sessionId) {
      setAskReply("建议优先完成当前待复习重点，再结合精力窗口推进下一任务。");
      setAsking(false);
      return;
    }
    try {
      const activeScenario = SCENARIO_OPTIONS.find((s) => s.id === scenario) || SCENARIO_OPTIONS[0];
      const prompt = `当前情景：${clockInfo.period}、模式「${activeScenario.label}（${activeScenario.focus}）」、天气 ${weather.temp}°C ${weather.condition}、知识库 ${learning.nodes} 节点、待复习 ${learning.due} 项。用户想做的决策问题是：「${q}」。请给出清晰可执行的两步建议。`;
      const res = await agentApi.ask(prompt, sessionId, { saveHistory: false });
      setAskReply(res.answer || "建议优先完成当前待复习重点，再结合精力窗口推进下一任务。");
    } catch {
      setAskReply("建议结合当下精力：先花 10 分钟处理到期复习，再完成核心创作任务。");
    } finally {
      setAsking(false);
    }
  };

  useAgentCommand("/decision", (cmd) => {
    const q = (cmd.payload?.question || cmd.payload?.q || "").trim();
    if (q) {
      setAskInput(q);
      void askCustomDecision(q);
    }
  });

  return (
    <FeatureShell
      title="智慧决策"
      subtitle="融合时间 · 天气 · 学习 · 情绪 · 形象的多维主动建议"
      actions={
        <div className="lx-dash-top-actions">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void loadContext()} disabled={refreshing}>
            {refreshing ? "已刷新" : "↻ 刷新上下文"}
          </button>
          <Link href="/agent-pipeline" className="btn btn-primary btn-sm">
            Agent 编排管线 ›
          </Link>
        </div>
      }
    >
      <div className="feature-container lx-dec-page" style={{ maxWidth: 1020 }}>
        {/* 实时遥测条 */}
        <section className="lx-pipe-telemetry">
          <div className="lx-pipe-tele-card">
            <span>当前时段气象</span>
            <strong style={{ color: "#06b6d4" }}>
              {clockInfo.period} · {weather.icon} {weather.temp}°C
            </strong>
          </div>
          <div className="lx-pipe-tele-card">
            <span>复习水位</span>
            <strong style={{ color: "var(--primary)" }}>
              {learningLoaded ? `${learning.due} 项待复习` : learningError ? <button type="button" className="lx-link-btn" onClick={() => void loadContext()}>同步失败 · 重试</button> : "同步中…"}
            </strong>
          </div>
          <div className="lx-pipe-tele-card">
            <span>图谱规模</span>
            <strong style={{ color: "#ec4899" }}>
              {learningLoaded ? `${learning.nodes} 知识节点` : learningError ? <button type="button" className="lx-link-btn" onClick={() => void loadContext()}>同步失败 · 重试</button> : "同步中…"}
            </strong>
          </div>
          <div className="lx-pipe-tele-card">
            <span>综合状态分</span>
            <strong style={{ color: "#f59e0b" }}>{learningLoaded ? `${compositeScore} 分` : "—"}</strong>
          </div>
        </section>

        {/* 情景模式切换器 */}
        <section className="lx-dec-ask-bar" style={{ paddingBlock: 12 }}>
          <div className="lx-dec-ask-head" style={{ marginBottom: 0 }}>
            <strong>🧭 情景模式切换</strong>
            <div className="lx-dec-quick-tags" role="group" aria-label="决策情景模式">
              {SCENARIO_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`lx-pipe-chip ${scenario === opt.id ? "is-active" : ""}`}
                  onClick={() => setScenario(opt.id)}
                  title={opt.focus}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* 自定义决策速问 */}
        <section className="lx-dec-ask-bar">
          <div className="lx-dec-ask-head">
            <strong>✨ 向小析咨询此刻决策</strong>
            <div className="lx-dec-quick-tags">
              {["今晚先复习还是先做 PPT？", "去图书馆自习带什么衣物与资料？"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`lx-pipe-chip ${askInput.trim() === preset ? "is-active" : ""}`}
                  onClick={() => {
                    setAskInput(preset);
                    void askCustomDecision(preset);
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
          <div className="lx-pipe-input-row">
            <input
              type="text"
              className="tree-search"
              value={askInput}
              onChange={(e) => setAskInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void askCustomDecision()}
              placeholder="例如：我现在只剩 30 分钟空闲，优先学什么收益最大？"
            />
            <button type="button" className="btn btn-primary" disabled={asking || !askInput.trim()} onClick={() => void askCustomDecision()}>
              {asking ? "分析中…" : "生成决策建议"}
            </button>
          </div>
          {askReply && (
            <div className="lx-dec-reply">
              <RichMarkdown content={askReply} />
            </div>
          )}
        </section>

        {/* 六大主动决策卡片 */}
        <section className="lx-dec-grid">
          {decisions.map((d) => (
            <article key={d.title} className="lx-dec-card">
              <div className="lx-dec-card-head">
                <span className="lx-dec-icon" style={{ background: `${d.color}18` }}>
                  {d.icon}
                </span>
                <h3>{d.title}</h3>
              </div>
              <p>{d.insight}</p>
              <Link href={d.href} className="lx-dec-cta" style={{ background: `${d.color}16`, color: d.color }}>
                {d.action} →
              </Link>
            </article>
          ))}
        </section>
      </div>
    </FeatureShell>
  );
}

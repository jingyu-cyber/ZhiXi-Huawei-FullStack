"use client";

import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import RichMarkdown from "@/components/RichMarkdown";
import { useBuddy } from "@/components/BuddyProvider";
import {
  API_BASE_URL,
  huaweiApi,
  treeApi,
  type HarmonyContinuationState,
  type HarmonyOnlineDevice,
  type HarmonyPairResponse,
  type HuaweiOCRResult,
  type SystemCapabilities,
  type TreeStats,
} from "@/lib/api";
import { cleanDueItems, type DueItem } from "@/lib/review";
import { useAuthSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";
import { fetchCityWeatherCached, type CachedWeatherSnapshot } from "@/lib/weatherCache";

type DeviceId = "phone" | "tablet" | "watch" | "headphone" | "screen";

interface HarmonyBridgeHandle {
  getSessionId?: () => string;
  notifyRouteChange?: (route: string) => void;
}

interface AgentCardSkill {
  id: string;
  name: string;
  description?: string;
}

interface AgentCardSummary {
  name?: string;
  description?: string;
  url?: string;
  version?: string;
  provider?: {
    organization?: string;
    cloud_stack?: string;
  };
  skills?: AgentCardSkill[];
}

function getHarmonyBridge(): HarmonyBridgeHandle | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { zhixiHarmonyBridge?: HarmonyBridgeHandle };
  return w.zhixiHarmonyBridge ?? null;
}

function friendlyHuaweiError(message: string): string {
  if (/not subscribed|ModelArts\.4204|4204/i.test(message)) {
    return "华为云 OCR 通用文字识别 API 尚未订阅（ModelArts.4204），请先在华为云控制台开通该服务后重试。";
  }
  if (/401|Unauthorized|鉴权/i.test(message)) {
    return "华为云服务鉴权失败（401），请检查 AK/SK、区域与项目 ID 是否匹配。";
  }
  return message;
}

interface HarmonyDevice {
  id: DeviceId;
  name: string;
  role: string;
  capability: string;
  accent: string;
  defaultPrompt: string;
}

// 视频级节点只有“B站收藏视频: xxx”这类元数据，不适合作为闪卡正文；
// 排序时把它们放到队尾，保证首屏永远是真正有定义的概念卡。
function isThinDefinition(value?: string | null): boolean {
  const text = (value || "").trim();
  return !text || text.startsWith("B站收藏视频") || text.length < 6;
}

const DEVICES: HarmonyDevice[] = [  {
    id: "phone",
    name: "手机",
    role: "随身快学主控端",
    capability: "扫码导片 · 碎片闪卡 · 通勤速览",
    accent: "#059669",
    defaultPrompt: "生成适合手机竖屏 3 屏滑看的「核心知识点速记卡」",
  },
  {
    id: "tablet",
    name: "平板",
    role: "双栏深度精读端",
    capability: "目录+详情双栏 · 对比推演 · 思维导图",
    accent: "#2563eb",
    defaultPrompt: "针对平板分栏精读屏幕，输出「概念拆解 + 对比记忆表」",
  },
  {
    id: "watch",
    name: "手表",
    role: "1 分钟腕上闪卡",
    capability: "抬腕速记 · 遗忘临界振动 · 打卡反馈",
    accent: "#7c3aed",
    defaultPrompt: "提炼 50 字以内的超精简核心口诀，适合手表小屏一眼记住",
  },
  {
    id: "headphone",
    name: "耳机",
    role: "免手持语音听学",
    capability: "「你好小析」播报 · 声波陪练 · 口播脚本",
    accent: "#d97706",
    defaultPrompt: "用口语化播客风格写一段 90 字概念串讲，适合通勤耳机收听",
  },
  {
    id: "screen",
    name: "智慧屏",
    role: "16:9 汇报大屏端",
    capability: "全局知识驾驶舱 · 知识树投屏 · 答辩看板",
    accent: "#dc2626",
    defaultPrompt: "为 16:9 客厅智慧屏输出一段结构化的今日学习成果总览与下一阶段目标",
  },
];

function DeviceIcon({ id }: { id: DeviceId }) {
  if (id === "phone") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="6" y="2" width="12" height="20" rx="2.5" />
        <line x1="11" y1="18" x2="13" y2="18" />
      </svg>
    );
  }
  if (id === "tablet") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="4" width="18" height="16" rx="2.5" />
        <line x1="12" y1="17" x2="12" y2="17.01" />
      </svg>
    );
  }
  if (id === "watch") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="6" />
        <path d="M9 6V3h6v3M9 18v3h6v-3" />
      </svg>
    );
  }
  if (id === "headphone") {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M4 14v-2a8 8 0 0116 0v2" />
        <rect x="2" y="13" width="4" height="7" rx="1.5" />
        <rect x="18" y="13" width="4" height="7" rx="1.5" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="2" y="4" width="20" height="14" rx="2" />
      <path d="M8 20h8M12 18v2" />
    </svg>
  );
}

export default function HarmonyPage() {
  const { sessionId } = useAuthSession();
  const { dispatchBuddyEvent } = useBuddy();

  const [selectedDevice, setSelectedDevice] = useState<DeviceId>("phone");
  const [stats, setStats] = useState<TreeStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [dueItems, setDueItems] = useState<DueItem[]>([]);
  const [topics, setTopics] = useState<Array<{ id: number; name: string; definition?: string }>>([]);
  const [cardIdx, setCardIdx] = useState(0);
  const [masteredAck, setMasteredAck] = useState<string>("");
  const [speaking, setSpeaking] = useState(false);

  const [flowPrompt, setFlowPrompt] = useState(DEVICES[0].defaultPrompt);
  const [flowSending, setFlowSending] = useState(false);
  const [flowOutput, setFlowOutput] = useState("");
  const [celiaGrounded, setCeliaGrounded] = useState<{
    total_nodes: number;
    due_count: number;
    matched_nodes: string[];
    due_items: string[];
  } | null>(null);
  const [deepLinkUrl, setDeepLinkUrl] = useState("");
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [capsLoading, setCapsLoading] = useState(true);
  const [capsError, setCapsError] = useState("");
  const [showMissingHints, setShowMissingHints] = useState(false);
  const [savedContinuation, setSavedContinuation] = useState<HarmonyContinuationState | null>(null);
  const [pairInfo, setPairInfo] = useState<HarmonyPairResponse | null>(null);
  const [pairLoading, setPairLoading] = useState(false);
  const [pairError, setPairError] = useState("");
  const [onlineDevices, setOnlineDevices] = useState<HarmonyOnlineDevice[]>([]);
  const [copiedPairUrl, setCopiedPairUrl] = useState(false);
  const [weatherSnap, setWeatherSnap] = useState<CachedWeatherSnapshot | null>(null);
  const [nativeBridgeReady] = useState<boolean>(() => Boolean(getHarmonyBridge()));
  const [advancingCard, setAdvancingCard] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [agentCardLoading, setAgentCardLoading] = useState(false);
  const [agentCardSummary, setAgentCardSummary] = useState<AgentCardSummary | null>(null);
  const [agentCardRawJson, setAgentCardRawJson] = useState("");
  const [agentCardError, setAgentCardError] = useState("");
  const [showAgentJson, setShowAgentJson] = useState(false);

  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrFileName, setOcrFileName] = useState("");
  const [ocrResult, setOcrResult] = useState<HuaweiOCRResult | null>(null);
  const [ocrMessage, setOcrMessage] = useState("");

  const probeCapabilities = () => {
    setCapsLoading(true);
    setCapsError("");
    void huaweiApi
      .getCapabilities()
      .then((caps) => {
        setCapabilities(caps);
      })
      .catch((err) => {
        setCapsError(err instanceof Error ? err.message : "能力探测失败");
      })
      .finally(() => {
        setCapsLoading(false);
      });
  };

  useEffect(() => {
    let cancelled = false;
    void fetchCityWeatherCached("北京").then((snap) => {
      if (!cancelled) setWeatherSnap(snap);
    });
    void huaweiApi
      .getCapabilities()
      .then((caps) => {
        if (!cancelled) setCapabilities(caps);
      })
      .catch((err) => {
        if (!cancelled) setCapsError(err instanceof Error ? err.message : "能力探测失败");
      })
      .finally(() => {
        if (!cancelled) setCapsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const createRealPair = async (devType: DeviceId = selectedDevice) => {
    if (!sessionId || pairLoading) return;
    setPairLoading(true);
    setPairError("");
    try {
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const res = await huaweiApi.createPair({
        session_id: sessionId,
        device_type: devType,
        origin,
      });
      setPairInfo(res);
      setOnlineDevices([]);
    } catch (e) {
      setPairError(e instanceof Error ? e.message : "生成真机同步二维码失败，请稍后重试");
    } finally {
      setPairLoading(false);
    }
  };

  useAgentCommand("/harmony", (cmd) => {
    if (cmd.action === "create_pair" || cmd.action === "auto") {
      const dev = cmd.payload?.device as DeviceId | undefined;
      if (dev && (dev === "phone" || dev === "tablet" || dev === "watch" || dev === "headphone" || dev === "screen")) {
        setSelectedDevice(dev);
        void createRealPair(dev);
      } else {
        void createRealPair();
      }
    }
  });

  useEffect(() => {
    if (!pairInfo?.pair_code) return;
    let cancelled = false;
    const poll = () => {
      void huaweiApi
        .getPairStatus(pairInfo.pair_code)
        .then((st) => {
          if (!cancelled) setOnlineDevices(st.online_devices || []);
        })
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pairInfo?.pair_code]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setStatsLoading(true);
      return Promise.allSettled([
        treeApi.getStats(sessionId),
        treeApi.getTopics(sessionId),
        fetch(`${API_BASE_URL}/srs/due?session_id=${encodeURIComponent(sessionId)}`).then((r) =>
          r.ok ? r.json() : { items: [] }
        ),
        huaweiApi.getContinuationState(sessionId),
      ]);
    })
      .then(([sRes, tRes, dRes, cRes]) => {
        if (cancelled) return;
        if (sRes.status === "fulfilled") setStats(sRes.value);
        if (tRes.status === "fulfilled") setTopics(tRes.value || []);
        if (dRes.status === "fulfilled") setDueItems(cleanDueItems((dRes.value?.items || []) as DueItem[]));
        if (cRes.status === "fulfilled" && cRes.value?.found && cRes.value.state) {
          setSavedContinuation(cRes.value.state);
        }
      })
      .finally(() => {
        if (!cancelled) setStatsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const activeDevice = useMemo(
    () => DEVICES.find((d) => d.id === selectedDevice) ?? DEVICES[0],
    [selectedDevice]
  );

  const orderedDueItems = useMemo(() => {
    const meaningful = dueItems.filter((item) => !isThinDefinition(item.definition));
    const thin = dueItems.filter((item) => isThinDefinition(item.definition));
    return [...meaningful, ...thin];
  }, [dueItems]);

  const flashcard = useMemo(() => {
    if (orderedDueItems.length > 0) {
      const idx = cardIdx % orderedDueItems.length;
      const item = orderedDueItems[idx];
      return {
        index: idx + 1,
        total: orderedDueItems.length,
        title: item.name,
        body: item.definition || "来自遗忘曲线待复习队列，建议结合原视频片段完成巩固。",
        tag: "待复习闪卡",
        nodeId: item.node_id,
      };
    }
    if (topics.length > 0) {
      const idx = cardIdx % topics.length;
      const t = topics[idx];
      return {
        index: idx + 1,
        total: topics.length,
        title: t.name,
        body: t.definition || "来自共享知识库主题节点。",
        tag: "核心主题卡",
        nodeId: undefined,
      };
    }
    return {
      index: 1,
      total: 1,
      title: "知析多端共享知识库",
      body: "导入或编译视频后，多端元服务卡片将自动同步真实概念摘要。",
      tag: "系统状态卡",
      nodeId: undefined,
    };
  }, [orderedDueItems, topics, cardIdx]);

  // 同一张知识卡按终端形态重新排版：手机拆 3 条短句、手表压成一句、耳机转播客口播
  const cardChunks = useMemo(() => {
    const cleaned = flashcard.body.replace(/\s+/g, " ").trim();
    const parts = cleaned
      .split(/[。；;！!？?，,]/)
      .map((part) => part.trim())
      .filter(Boolean);
    return parts.length > 0 ? parts : [cleaned];
  }, [flashcard.body]);

  const phoneLines = useMemo(() => cardChunks.slice(0, 3), [cardChunks]);
  const watchLine = useMemo(() => {
    const line = cardChunks[0] || flashcard.body;
    return line.length > 42 ? `${line.slice(0, 42)}…` : line;
  }, [cardChunks, flashcard.body]);
  const podcastLines = useMemo(() => cardChunks.slice(0, 3), [cardChunks]);
  const displayTopics = useMemo(
    () =>
      topics.filter(
        (topic) =>
          topic.name.length <= 14 &&
          !topic.name.startsWith("B站收藏") &&
          !/^\d+分钟/.test(topic.name)
      ),
    [topics]
  );
  const tabletRelated = useMemo(
    () =>
      displayTopics
        .filter((topic) => topic.name !== flashcard.title)
        .slice(0, 3),
    [displayTopics, flashcard.title]
  );
  const cardProgress =
    flashcard.total > 0 ? Math.min(100, Math.round((flashcard.index / flashcard.total) * 100)) : 0;

  const targetDeviceName = (deviceId?: string | null) =>
    DEVICES.find((device) => device.id === deviceId)?.name ??
    (deviceId === "web" ? "Web" : deviceId || "未知终端");

  const copyDeepLink = () => {
    if (typeof window === "undefined") return;
    const link =
      deepLinkUrl ||
      `zhixi://open${savedContinuation?.route || "/harmony"}`;
    const write = navigator.clipboard?.writeText(link);
    if (!write) {
      setMasteredAck("当前浏览器不支持剪贴板，请手动复制下方协议文本");
      return;
    }
    void write
      .then(() => {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 1800);
      })
      .catch(() => setMasteredAck("复制失败，请手动选择下方协议文本"));
  };

  const skipCard = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window && speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
    }
    setCardIdx((i) => i + 1);
    setMasteredAck(`已切换${activeDevice.name}下一条预览卡片`);
  };

  const advanceCard = async () => {
    if (advancingCard) return;
    const currentDue = flashcard.nodeId
      ? dueItems.find((item) => item.node_id === flashcard.nodeId)
      : undefined;
    if (currentDue && sessionId) {
      setAdvancingCard(true);
      try {
        const res = await fetch(`${API_BASE_URL}/srs/review`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            session_id: sessionId,
            node_id: currentDue.node_id,
            quality: 5,
          }),
        });
        if (res.ok) {
          const remaining = Math.max(0, dueItems.length - 1);
          setDueItems((prev) => prev.filter((item) => item.node_id !== currentDue.node_id));
          setCardIdx(0);
          setMasteredAck(`已在${activeDevice.name}同步写入遗忘曲线（剩余 ${remaining} 项待复习）`);
          return;
        }
      } catch {
        // 降级本地切卡
      } finally {
        setAdvancingCard(false);
      }
      setCardIdx((i) => i + 1);
      setMasteredAck(`已在${activeDevice.name}切换下一张（本地预览模式）`);
      return;
    }

    setCardIdx((i) => i + 1);
    setMasteredAck(`已在${activeDevice.name}标记已掌握并切换下一张`);
  };

  const toggleAudioRead = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setMasteredAck("当前浏览器不支持本地语音合成，可看上方播报文案");
      return;
    }
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(`${flashcard.title}。${flashcard.body}`);
    utter.lang = "zh-CN";
    utter.rate = 1.02;
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  const selectDevice = (dev: HarmonyDevice) => {
    setSelectedDevice(dev.id);
    setMasteredAck("");
    setFlowPrompt(dev.defaultPrompt);
    if (typeof window !== "undefined" && "speechSynthesis" in window && speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
    }
  };

  const runCrossDeviceFlow = async () => {
    if (!sessionId || !flowPrompt.trim() || flowSending) return;
    setFlowSending(true);
    try {
      const targetRoute =
        selectedDevice === "watch" || selectedDevice === "phone"
          ? "/plan"
          : selectedDevice === "tablet"
            ? "/graph"
            : selectedDevice === "screen"
              ? "/garden"
              : "/buddy";

      const contRes = await huaweiApi.saveContinuationState({
        session_id: sessionId,
        source_device: "web",
        target_device: selectedDevice,
        route: targetRoute,
        active_topic: flashcard.title,
        due_count: dueItems.length,
        summary: flowPrompt.trim(),
      });
      if (contRes?.state) setSavedContinuation(contRes.state);
      getHarmonyBridge()?.notifyRouteChange?.(targetRoute);
      setDeepLinkUrl(`zhixi://open${targetRoute}`);
      setFlowOutput(`已实时推送至${activeDevice.name}，正在生成小艺跨端适配建议…`);

      try {
        const a2aRes = await Promise.race([
          huaweiApi.invokeCeliaA2A({
            query: `当前卡片知识点「${flashcard.title}」，面向${activeDevice.name}（${activeDevice.role}）：${flowPrompt.trim()}`,
            session_id: sessionId,
            device_type: selectedDevice,
          }),
          new Promise<never>((_, reject) =>
            window.setTimeout(() => reject(new Error("Celia A2A timeout")), 20000)
          ),
        ]);
        setFlowOutput(a2aRes.answer || "小艺 A2A 调度与流转状态保存完成。");
        setCeliaGrounded(a2aRes.grounded_stats ?? null);
        setDeepLinkUrl(a2aRes.card?.deep_link || `zhixi://open${targetRoute}`);
      } catch {
        setFlowOutput(
          `已将「${flashcard.title}」实时同步推送至${activeDevice.name}（小艺伴学文案生成超时，跨端流转已完成）。`
        );
      }

      dispatchBuddyEvent({
        event: "FOCUS_TICK",
        speech_text: `已通过小艺 A2A 将内容流转至${activeDevice.name}。`,
      });
    } catch {
      setFlowOutput("小艺 A2A 调度或跨端流转状态保存失败，请确认后端服务运行中。");
    } finally {
      setFlowSending(false);
    }
  };

  const probeAgentCard = async () => {
    if (agentCardLoading) return;
    setAgentCardLoading(true);
    setAgentCardError("");
    try {
      const raw = await huaweiApi.getAgentCard();
      setAgentCardSummary(raw as unknown as AgentCardSummary);
      setAgentCardRawJson(JSON.stringify(raw, null, 2));
    } catch (err) {
      setAgentCardError(err instanceof Error ? err.message : "AgentCard 探测失败");
    } finally {
      setAgentCardLoading(false);
    }
  };

  const handleOcrFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setOcrFileName(file.name);
    setOcrResult(null);
    setOcrMessage("");
    setOcrLoading(true);

    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      // FileReader 返回 data:image/png;base64,xxx，华为云 OCR 需要纯 Base64
      const imageBase64 = raw.replace(/^data:[^;]+;base64,/, "");
      if (!imageBase64) {
        setOcrLoading(false);
        setOcrMessage("读取图像内容失败，请更换图片重试。");
        return;
      }
      void huaweiApi
        .ocrExtract({ image_base64: imageBase64 })
        .then((res) => {
          setOcrResult(res);
          setOcrMessage(res.count > 0 ? `成功识别 ${res.count} 行文字` : "未检测到明显文字内容");
        })
        .catch((err) => {
          setOcrMessage(
            friendlyHuaweiError(err instanceof Error ? err.message : "华为云 OCR 调用失败")
          );
        })
        .finally(() => {
          setOcrLoading(false);
        });
    };
    reader.onerror = () => {
      setOcrLoading(false);
      setOcrMessage("本地图片读取异常，请重新选择图片。");
    };
    reader.readAsDataURL(file);
  };

  type CapabilityState = "ready" | "fallback" | "missing";

  const cloudMatrix = useMemo(() => {
    if (!capabilities) return [] as Array<{
      key: string;
      label: string;
      hint: string;
      state: CapabilityState;
    }>;
    const rows: Array<{ key: string; label: string; hint: string; state: CapabilityState }> = [
      {
        key: "llm",
        label: `大模型 (${capabilities.llm_provider})`,
        hint: capabilities.huawei_maas_model || "MaaS",
        state: capabilities.llm_ready ? "ready" : "missing",
      },
      {
        key: "rds",
        label: capabilities.rds_ready ? "华为云 RDS" : "数据库 · SQLite 本地",
        hint: capabilities.rds_ready
          ? "云端数据库已连接"
          : "本地兜底可用 · 可切 RDS",
        // SQLite 是明确可用的降级路径，不应被算作“未就绪”
        state: capabilities.rds_ready ? "ready" : "fallback",
      },
      {
        key: "redis",
        label: "DCS Redis",
        hint: capabilities.redis_ready ? "云缓存已连" : "JSON 接续兜底",
        state: capabilities.redis_ready ? "ready" : "fallback",
      },
      {
        key: "obs",
        label: "OBS 对象存储",
        hint: capabilities.obs_ready ? "已配密钥 · 以桶权限为准" : "待填密钥",
        state: capabilities.obs_ready ? "ready" : "missing",
      },
      {
        key: "sis",
        label: "SIS 语音合成",
        hint: capabilities.sis_ready ? "已配密钥 · 以订阅为准" : "浏览器本地降级",
        state: capabilities.sis_ready ? "ready" : "fallback",
      },
      {
        key: "ocr",
        label: "OCR 视觉识别",
        hint: capabilities.ocr_ready ? "已配密钥 · 以订阅为准" : "待填密钥",
        state: capabilities.ocr_ready ? "ready" : "missing",
      },
      {
        key: "celia",
        label: "小艺 A2A 协议",
        hint: capabilities.celia_a2a_ready ? "AgentCard 已开放" : "协议待启用",
        state: capabilities.celia_a2a_ready ? "ready" : "missing",
      },
      {
        key: "hwid",
        label: "华为账号 OAuth",
        hint: capabilities.huawei_account_ready ? "已开通" : "待填 AppID",
        state: capabilities.huawei_account_ready ? "ready" : "missing",
      },
    ];
    return rows;
  }, [capabilities]);

  const capSummary = useMemo(() => {
    const total = cloudMatrix.length;
    const cloud = cloudMatrix.filter((item) => item.state === "ready").length;
    const fallback = cloudMatrix.filter((item) => item.state === "fallback").length;
    const missing = cloudMatrix.filter((item) => item.state === "missing").length;
    return { total, cloud, fallback, missing, available: cloud + fallback };
  }, [cloudMatrix]);

  return (
    <FeatureShell title="鸿蒙全场景" subtitle="五端硬件形态适配 · 实时元服务卡片 · 跨端协同流转">
      <div className="lx-page">
        <section className="lx-hero">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <span className="lx-badge">HarmonyOS NEXT + 华为云底座 · 全栈协同</span>
            <span
              className="lx-chip"
              data-testid="harmony-bridge-badge"
              style={{
                borderColor: nativeBridgeReady ? "var(--primary)" : undefined,
                color: nativeBridgeReady ? "var(--primary)" : "var(--text-secondary)",
                fontSize: 12,
              }}
            >
              {nativeBridgeReady ? "✓ HarmonyOS NEXT 原生 ArkWeb 已桥接" : "◎ Web 多端模拟器"}
            </span>
          </div>
          <h2>一处知识沉淀，五端原位形态伴学</h2>
          <p>
            依据不同屏幕尺寸与交互通道，将共享知识库（{statsLoading ? "…" : stats?.total_nodes ?? 0} 个节点 / {statsLoading ? "…" : dueItems.length} 项待复习）实时投影为手机、平板双栏、手表表盘、耳机听学与智慧屏看板，并支持 HarmonyOS NEXT 分布式流转（Continuation）与小艺 A2A 开放协议。
          </p>
          <div className="lx-harmony-status-strip" aria-label="鸿蒙多端实时状态">
            <span className="lx-harmony-status-item">
              <i className="lx-live-dot" aria-hidden="true" />
              5 端在线
            </span>
            <span className="lx-harmony-status-item">
              共享知识库 <strong>{statsLoading ? "…" : stats?.total_nodes ?? 0}</strong> 节点
            </span>
            <span className="lx-harmony-status-item">
              待复习 <strong>{statsLoading ? "…" : dueItems.length}</strong> 项
            </span>
            <span className="lx-harmony-status-item">
              能力{" "}
              <strong>
                {capSummary.total > 0
                  ? `${capSummary.available}/${capSummary.total}`
                  : capsLoading
                    ? "探活中"
                    : "探测失败"}
              </strong>{" "}
              {capSummary.total > 0 ? "已配置" : capsError ? (
                <button
                  type="button"
                  className="lx-chip"
                  style={{ marginLeft: 4, padding: "1px 8px", fontSize: 11 }}
                  onClick={probeCapabilities}
                >
                  重试
                </button>
              ) : null}
            </span>
            <span className="lx-harmony-status-item">
              同步方式 <strong>Continuation</strong>
            </span>
          </div>
        </section>

        {cloudMatrix.length > 0 && (
          <section className="lx-section">
            <div className="lx-section-head">
              <h3>☁️ 华为云底座能力配置矩阵</h3>
              <button
                type="button"
                className="lx-chip"
                onClick={() => setShowMissingHints((v) => !v)}
              >
                {showMissingHints
                  ? "收起配置提示"
                  : `能力配置 · ${capSummary.available}/${capSummary.total} 已配置${
                      capSummary.fallback > 0 ? `（${capSummary.cloud} 云端 + ${capSummary.fallback} 本地兜底）` : ""
                    }`}
              </button>
            </div>
            <div className="lx-prompt-chips">
              {cloudMatrix.map((item) => (
                <span
                  key={item.key}
                  className={`lx-chip lx-cap-chip is-${item.state}`}
                >
                  <span className="lx-cap-mark" aria-hidden="true">
                    {item.state === "ready" ? "✓" : item.state === "fallback" ? "◐" : "○"}
                  </span>
                  {item.label} · {item.hint}
                </span>
              ))}
            </div>
            <p className="lx-cap-legend">
              <span><b className="is-ready">✓</b> 云端已配置</span>
              <span><b className="is-fallback">◐</b> 本地兜底（功能可用）</span>
              <span><b className="is-missing">○</b> 未配置</span>
              {capSummary.missing > 0 && <span>当前 {capSummary.missing} 项待配置</span>}
            </p>
            <p className="lx-cap-note">
              配置就绪 ≠ 服务已开通：SIS / OCR 需在华为云控制台订阅对应 API，OBS 需授权桶权限；
              实际可用性以下方「华为云开放能力实时验真」的真实调用结果为准。
            </p>
            {showMissingHints && capabilities?.missing_hints && capabilities.missing_hints.length > 0 && (
              <div className="lx-card" style={{ marginTop: 10, padding: "12px 16px" }}>
                <strong style={{ display: "block", fontSize: 13, marginBottom: 6 }}>
                  华为云 `.env` 密钥对接清单（填入后重启后端即切换为全绿云底座）：
                </strong>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.7 }}>
                  {capabilities.missing_hints.map((hint) => (
                    <li key={hint}>{hint}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        <section className="lx-section">
          <div className="lx-section-head">
            <h3>选择协同终端预览</h3>
            <span>切换不同硬件终端，实时切换真机硬件容器与提示词</span>
          </div>

          <div className="lx-device-grid">
            {DEVICES.map((dev) => {
              const isCur = dev.id === selectedDevice;
              return (
                <button
                  key={dev.id}
                  type="button"
                  data-device-id={dev.id}
                  className={`lx-device-card ${isCur ? "is-active" : ""}`}
                  onClick={() => selectDevice(dev)}
                >
                  <div className="lx-device-head">
                    <span className="lx-device-dot" style={{ background: dev.accent }} />
                    <DeviceIcon id={dev.id} />
                    <strong>{dev.name}</strong>
                  </div>
                  <small>{dev.role}</small>
                  <span>{dev.capability}</span>
                </button>
              );
            })}
          </div>

          <div className="lx-card lx-device-stage">
            <div className="lx-device-stage-head">
              <div className="lx-device-stage-title">
                <i className="lx-live-dot" aria-hidden="true" />
                <strong>{activeDevice.name}</strong>
                <span>{activeDevice.role}</span>
              </div>
              <div className="lx-device-stage-meta">
                <span className={`lx-sync-pill ${statsLoading ? "is-loading" : ""}`}>
                  {statsLoading ? "数据同步中…" : "● 已同步"}
                </span>
                <span>同源知识卡</span>
                <strong>{flashcard.index}/{flashcard.total}</strong>
              </div>
            </div>
            <div className="lx-device-stage-body">
              <div className="lx-device-canvas">
              {selectedDevice === "phone" && (
                <div className="lx-hw-phone" data-testid="device-stage-phone">
                  <div className="lx-hw-statusbar">
                    <span>9:41</span>
                    <span>5G · 86%</span>
                  </div>
                  <div className="lx-hw-notch" />
                  <div className="lx-chain-head" style={{ marginBottom: 8 }}>
                    <span className="lx-card-tag">{flashcard.tag}</span>
                    <small className="lx-muted-note">{flashcard.index} / {flashcard.total}</small>
                  </div>
                  <h4>{flashcard.title}</h4>
                  <div className="lx-phone-screens">
                    {phoneLines.map((line, i) => (
                      <p key={i} className="lx-phone-line">
                        <b>{i + 1}</b>
                        <span>{line}</span>
                      </p>
                    ))}
                  </div>
                  <div className="lx-phone-dots" aria-hidden="true">
                    {phoneLines.map((_, i) => (
                      <i key={i} className={i === 0 ? "is-on" : ""} />
                    ))}
                  </div>
                  <div className="lx-btn-row">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={advancingCard}
                      onClick={() => void advanceCard()}
                    >
                      {advancingCard ? "同步中…" : "记住了 · 下一张"}
                    </button>
                    <Link href="/plan" className="lx-card-cta" style={{ marginTop: 0 }}>
                      完整复习 →
                    </Link>
                  </div>
                </div>
              )}

              {selectedDevice === "tablet" && (
                <div className="lx-hw-tablet" data-testid="device-stage-tablet">
                  <div className="lx-hw-tablet-nav">
                    <strong>双栏知识目录</strong>
                    {(orderedDueItems.length > 0 ? orderedDueItems.slice(0, 4) : displayTopics.slice(0, 4)).map((it, i) => (
                      <button
                        key={i}
                        type="button"
                        className={`lx-chip ${i === (cardIdx % Math.max(1, Math.min(4, orderedDueItems.length || displayTopics.length))) ? "is-active" : ""}`}
                        style={{ textAlign: "left" }}
                        onClick={() => setCardIdx(i)}
                      >
                        {it.name.slice(0, 12)}
                      </button>
                    ))}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <span className="lx-card-tag">平板双栏精读 · {flashcard.tag}</span>
                    <h4>{flashcard.title}</h4>
                    <p>{flashcard.body}</p>
                    {tabletRelated.length > 0 && (
                      <div className="lx-tablet-related">
                        <span>关联主题</span>
                        {tabletRelated.map((topic) => (
                          <span key={topic.id} className="lx-tablet-topic">
                            {topic.name}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="lx-btn-row">
                      <button type="button" className="lx-chip" onClick={skipCard}>
                        下一精读点
                      </button>
                      <Link href="/graph" className="lx-card-cta" style={{ marginTop: 0 }}>
                        查看 3D 图谱关联 →
                      </Link>
                    </div>
                  </div>
                </div>
              )}

              {selectedDevice === "watch" && (
                <div className="lx-hw-watch" data-testid="device-stage-watch">
                  <span style={{ fontSize: 11, color: "#a78bfa", fontWeight: 700 }}>
                    抬腕闪卡 · {flashcard.index}/{flashcard.total}
                  </span>
                  <div className="lx-watch-meter" aria-hidden="true">
                    <span style={{ width: `${cardProgress}%` }} />
                  </div>
                  <h4>{flashcard.title.slice(0, 18)}</h4>
                  <p>{watchLine}</p>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={advancingCard}
                    onClick={() => void advanceCard()}
                  >
                    {advancingCard ? "同步中…" : "✓ 记住了"}
                  </button>
                </div>
              )}

              {selectedDevice === "headphone" && (
                <div className="lx-hw-audio" data-testid="device-stage-headphone">
                  <div className="lx-chain-head">
                    <span className="lx-card-tag">FreeBuds 语音听学 · 播客模式</span>
                    <div className={`lx-eq-bars ${speaking ? "is-playing" : ""}`} aria-hidden="true">
                      <span className="lx-eq-bar" />
                      <span className="lx-eq-bar" />
                      <span className="lx-eq-bar" />
                      <span className="lx-eq-bar" />
                      <span className="lx-eq-bar" />
                    </div>
                  </div>
                  <h4>正在播报：{flashcard.title}</h4>
                  <p>{flashcard.body}</p>
                  <div className="lx-podcast-lines">
                    {podcastLines.map((line, i) => (
                      <span key={i} className="lx-podcast-line">
                        <b>{String(i + 1).padStart(2, "0")}</b>
                        {line}
                      </span>
                    ))}
                  </div>
                  <div className="lx-btn-row">
                    <button type="button" className="btn btn-primary btn-sm" onClick={toggleAudioRead}>
                      {speaking ? "停止语音播报" : "🔊 耳机试听播报"}
                    </button>
                    <button type="button" className="lx-chip" onClick={skipCard}>
                      切下一条
                    </button>
                  </div>
                </div>
              )}

              {selectedDevice === "screen" && (
                <div className="lx-hw-screen" data-testid="device-stage-screen">
                  <div className="lx-chain-head">
                    <span style={{ fontSize: 12, color: "#38bdf8", fontWeight: 700 }}>智慧屏 16:9 知识汇报看板</span>
                    <Link href="/garden" style={{ fontSize: 12, color: "#93c5fd", textDecoration: "none" }}>
                      投屏 3D 知识花园 →
                    </Link>
                  </div>
                  <h4>{flashcard.title}</h4>
                  <p>{flashcard.body}</p>
                  <div className="lx-hw-screen-kpis">
                    <div className="lx-hw-screen-kpi">
                      <span>总知识星</span>
                      <strong>{stats?.total_nodes ?? 0}</strong>
                    </div>
                    <div className="lx-hw-screen-kpi">
                      <span>教学关系线</span>
                      <strong>{stats?.total_edges ?? 0}</strong>
                    </div>
                    <div className="lx-hw-screen-kpi">
                      <span>今日待巩固</span>
                      <strong>{dueItems.length}</strong>
                    </div>
                  </div>
                  {displayTopics.length > 0 && (
                    <div className="lx-screen-topics">
                      {displayTopics.slice(0, 4).map((topic) => (
                        <span key={topic.id} className="lx-screen-topic">
                          {topic.name.slice(0, 10)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {masteredAck && <div className="lx-muted-note" style={{ marginTop: 10 }}>{masteredAck}</div>}
            </div>

            <div className="lx-device-preview-aside">
              <div className="lx-mini-stat">
                <span>当前模拟终端</span>
                <strong>{activeDevice.name}</strong>
              </div>
              <div className="lx-mini-stat">
                <span>知识库主题数</span>
                <strong>{statsLoading ? "…" : stats?.total_topics ?? topics.length}</strong>
              </div>
              <div className="lx-mini-stat">
                <span>证据片段数</span>
                <strong>{statsLoading ? "…" : stats?.total_segments ?? 0}</strong>
              </div>
              <div className="lx-mini-stat">
                <span>端云同步</span>
                <strong className="lx-sync-ok">{statsLoading ? "连接中" : "5 端同源"}</strong>
              </div>
            </div>
            </div>
          </div>
        </section>

        <section className="lx-section lx-harmony-push">
          <div className="lx-section-head">
            <h3>跨端内容适配推送</h3>
            <span>提示词已自动匹配「{activeDevice.name}」的屏幕与语音约束</span>
          </div>
          <div className="lx-card lx-prompt-box">
            <div className="lx-input-row">
              <input
                type="text"
                value={flowPrompt}
                onChange={(e) => setFlowPrompt(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && runCrossDeviceFlow()}
                placeholder="输入需流转推送的知识点或问题..."
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={flowSending || !flowPrompt.trim()}
                onClick={runCrossDeviceFlow}
              >
                {flowSending ? "适配推送中…" : `推送至${activeDevice.name}`}
              </button>
            </div>
            {flowOutput && (
              <div className="lx-reply lx-harmony-reply" style={{ whiteSpace: "normal" }}>
                <RichMarkdown content={flowOutput} />
                {celiaGrounded && (
                  <p className="lx-muted-note" style={{ marginTop: 8, marginBottom: 0 }}>
                    小艺实时绑定知识库：{celiaGrounded.total_nodes} 个节点 · {celiaGrounded.due_count} 项待复习
                    {celiaGrounded.matched_nodes.length > 0
                      ? ` · 命中：${celiaGrounded.matched_nodes.join(" / ")}`
                      : ""}
                  </p>
                )}
                {deepLinkUrl && (
                  <p className="lx-muted-note" style={{ marginTop: 6, marginBottom: 0 }}>
                    鸿蒙拉起协议：{deepLinkUrl}
                  </p>
                )}
              </div>
            )}
            <div
              data-testid="harmony-real-sync-card"
              style={{
                marginTop: 12,
                padding: "12px 14px",
                borderRadius: 12,
                border: "1px dashed rgba(16,185,129,0.45)",
                background: "rgba(16,185,129,0.06)",
                display: "grid",
                gap: 10,
              }}
            >
              <div className="lx-chain-head">
                <div>
                  <strong style={{ fontSize: 13.5 }}>📱 真实手机 / 平板扫码实时同步</strong>
                  <p className="lx-muted-note" style={{ margin: "2px 0 0" }}>
                    用真实手机扫码或在第二窗口打开，电脑端点击「推送至{activeDevice.name}」后手机端画面毫秒级同步
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="harmony-create-pair-btn"
                  className="btn btn-outline btn-sm"
                  disabled={pairLoading}
                  onClick={() => void createRealPair(selectedDevice)}
                >
                  {pairLoading ? "生成中…" : pairInfo ? "刷新配对码" : "生成真机同步二维码"}
                </button>
              </div>
              {pairError && <div style={{ fontSize: 12.5, color: "#f87171" }}>{pairError}</div>}
              {pairInfo && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center" }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={pairInfo.qrcode_image_base64}
                    alt="鸿蒙多端实时同步二维码"
                    width={120}
                    height={120}
                    style={{ borderRadius: 10, background: "#fff", padding: 4 }}
                  />
                  <div style={{ display: "grid", gap: 6, fontSize: 12.5 }}>
                    <div>
                      配对码：<strong style={{ letterSpacing: 2, fontSize: 15 }}>{pairInfo.pair_code}</strong>
                    </div>
                    <div>
                      在线伴随端：
                      {onlineDevices.length > 0
                        ? onlineDevices.map((d) => `${d.label} (${d.device_type})`).join("、")
                        : "等待手机扫码接入…"}
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <Link
                        href={pairInfo.companion_path}
                        target="_blank"
                        className="btn btn-primary btn-sm"
                      >
                        打开伴随端实时窗口 ↗
                      </Link>
                      <button
                        type="button"
                        className="lx-chip"
                        onClick={() => {
                          void navigator.clipboard?.writeText(pairInfo.companion_url).then(() => {
                            setCopiedPairUrl(true);
                            setTimeout(() => setCopiedPairUrl(false), 1800);
                          });
                        }}
                      >
                        {copiedPairUrl ? "✓ 已复制同步链接" : "复制同步链接"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
            {savedContinuation && (
              <div className="lx-continuation">
                <div className="lx-continuation-head">
                  <strong>最近一次分布式流转</strong>
                  <span>{savedContinuation.storage_backend || "local_json"}</span>
                </div>
                <div className="lx-continuation-route">
                  <span className="lx-continuation-node">Web</span>
                  <i aria-hidden="true">→</i>
                  <span className="lx-continuation-node is-target">
                    {targetDeviceName(savedContinuation.target_device)}
                  </span>
                  <small>{savedContinuation.active_topic || "未命名主题"}</small>
                </div>
                <div className="lx-continuation-meta">
                  <span>路由 {savedContinuation.route}</span>
                  <span>待复习 {savedContinuation.due_count}</span>
                  <span>{savedContinuation.updated_at?.replace("T", " ").slice(0, 16)}</span>
                </div>
                <div className="lx-continuation-actions">
                  <button type="button" className="lx-chip" onClick={copyDeepLink}>
                    {copiedLink ? "✓ 已复制" : "复制拉起协议"}
                  </button>
                  <Link className="lx-chip" href={savedContinuation.route || "/harmony"}>
                    在{targetDeviceName(savedContinuation.target_device)}端继续 →
                  </Link>
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="lx-section">
          <div className="lx-section-head">
            <h3>🔬 华为云开放能力实时验真</h3>
            <span>联调小艺 A2A AgentCard 协议端点与华为云 OCR 板书识图接口</span>
          </div>
          <div className="lx-harmony-cards-grid">
            <div className="lx-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="lx-chain-head">
                <strong>小艺 A2A AgentCard 实时探针</strong>
                <button
                  type="button"
                  data-testid="agent-card-probe-btn"
                  className="btn btn-primary btn-sm"
                  disabled={agentCardLoading}
                  onClick={() => void probeAgentCard()}
                >
                  {agentCardLoading ? "探测中…" : agentCardSummary ? "重新探测" : "立即探测 /celia/agent-card"}
                </button>
              </div>
              {agentCardError && (
                <p className="lx-muted-note" style={{ color: "#dc2626", margin: 0 }}>{agentCardError}</p>
              )}
              {agentCardSummary ? (
                <div data-testid="agent-card-probe-result" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>{agentCardSummary.name}</div>
                  {agentCardSummary.provider?.cloud_stack && (
                    <div className="lx-muted-note" style={{ margin: 0 }}>
                      云底座：{agentCardSummary.provider.cloud_stack}
                    </div>
                  )}
                  {agentCardSummary.skills && agentCardSummary.skills.length > 0 && (
                    <div className="lx-prompt-chips">
                      {agentCardSummary.skills.map((sk) => (
                        <span key={sk.id} className="lx-chip" style={{ fontSize: 12 }}>
                          {sk.name} ({sk.id})
                        </span>
                      ))}
                    </div>
                  )}
                  <div>
                    <button
                      type="button"
                      className="lx-chip"
                      onClick={() => setShowAgentJson((v) => !v)}
                    >
                      {showAgentJson ? "收起原始 JSON" : "查看原始 AgentCard JSON"}
                    </button>
                  </div>
                  {showAgentJson && (
                    <pre
                      style={{
                        margin: 0,
                        padding: 10,
                        borderRadius: 8,
                        fontSize: 11.5,
                        overflowX: "auto",
                        background: "var(--bg-secondary, rgba(0,0,0,0.06))",
                      }}
                    >
                      {agentCardRawJson}
                    </pre>
                  )}
                </div>
              ) : (
                <p className="lx-muted-note" style={{ margin: 0 }}>
                  点击上方按钮实时获取小艺开放平台 A2A 元数据、技能清单与华为云全栈标识。
                </p>
              )}
            </div>

            <div className="lx-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="lx-chain-head">
                <strong>华为云 OCR 课件 / 板书识图体验</strong>
                <label className="lx-chip" style={{ cursor: "pointer", margin: 0 }}>
                  {ocrLoading ? "识别中…" : "选择课件截图"}
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: "none" }}
                    disabled={ocrLoading}
                    onChange={handleOcrFileChange}
                  />
                </label>
              </div>
              {ocrFileName && (
                <div className="lx-muted-note" style={{ margin: 0 }}>
                  已选图像：{ocrFileName}
                </div>
              )}
              {ocrMessage && (
                <div className="lx-muted-note" style={{ margin: 0 }}>
                  {ocrMessage}
                </div>
              )}
              {ocrResult && ocrResult.blocks.length > 0 ? (
                <div className="lx-reply" style={{ maxHeight: 180, overflowY: "auto" }}>
                  {ocrResult.text}
                </div>
              ) : (
                <p className="lx-muted-note" style={{ margin: 0 }}>
                  支持上传视频板书、PPT 或题目截图，通过 <code>/huawei/ocr/extract</code> 实时提取可检索文本（需后端已配置 AK/SK）。
                </p>
              )}
            </div>
          </div>
        </section>

        <section className="lx-section">
          <div className="lx-section-head">
            <h3>📨 跨端元服务通知卡片</h3>
            <span>直连真实待复习水位、图谱规模与实时气象，一键流转对应星球端体验</span>
          </div>
          <div className="lx-harmony-cards-grid">
            {[
              {
                title: "今日学习复习卡",
                body: `${dueItems.length} 个到期复习知识点 · 预计 ${Math.max(4, Math.min(25, dueItems.length * 2))} 分钟巩固闭环`,
                cta: "进入学习规划",
                href: "/plan",
                color: "#059669",
              },
              {
                title: "知识点证据闪卡",
                body: `${flashcard.title}：${flashcard.body.slice(0, 48)}${flashcard.body.length > 48 ? "…" : ""}`,
                cta: "打开证据问答",
                href: `/qa?tab=ask&q=${encodeURIComponent(flashcard.title)}`,
                color: "#2563eb",
              },
              {
                title: "气象穿搭联动卡",
                body: weatherSnap
                  ? `${weatherSnap.city} ${weatherSnap.temp}°C ${weatherSnap.desc} · 同步推送出门穿搭与自习建议`
                  : "结合城市实时气温与降雨状态，推送每日出门穿搭建议",
                cta: "查看智慧穿搭",
                href: "/beauty?tab=outfit",
                color: "#0891b2",
              },
              {
                title: "晚间情绪关怀卡",
                body: "高强度刷课后做一轮 4-7-8 呼吸放松，让小析陪你稳住专注节奏",
                cta: "进入情绪树洞",
                href: "/sanctuary",
                color: "#db2777",
              },
            ].map((card) => (
              <Link key={card.title} href={card.href} className="lx-harmony-smart-card">
                <strong>{card.title}</strong>
                <p>{card.body}</p>
                <span style={{ color: card.color }}>{card.cta} →</span>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </FeatureShell>
  );
}

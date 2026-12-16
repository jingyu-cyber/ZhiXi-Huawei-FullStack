"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import FeatureShell from "@/components/FeatureShell";
import RichMarkdown from "@/components/RichMarkdown";
import StudioChartWorkbench, { type ChartRowItem } from "@/components/studio/StudioChartWorkbench";
import { useBuddy } from "@/components/BuddyProvider";
import { profileApi, treeApi } from "@/lib/api";
import {
  studioV2Api,
  type LiteratureChatTurn,
  type LiteratureDocSummary,
  type StructuredPptSlide,
} from "@/lib/studioApi";
import { useAuthSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";
import "./studio.css";

type StudioTab = "ppt" | "charts" | "literature" | "images";
type SlideTheme = "forest" | "cosmos" | "amber";
type ArtStyle = "写实摄影" | "插画风格" | "二次元" | "油画质感" | "水墨画" | "3D渲染";
type AspectRatioKey = "16:9" | "1:1" | "3:4";
type TutorMode = "qa" | "socratic" | "simplify" | "quiz";

interface PosterRecord {
  id: string;
  title: string;
  style: ArtStyle;
  ratio: AspectRatioKey;
  prompt: string;
  dataUrl: string;
  svg?: string | null;
  engineLabel?: string;
  enhancedPrompt?: string;
  createdAt: number;
}

const SLIDE_THEMES: Array<{ id: SlideTheme; label: string }> = [
  { id: "forest", label: "林间学术" },
  { id: "cosmos", label: "深空极客" },
  { id: "amber", label: "暖金汇报" },
];

const LAYOUT_LABELS: Record<string, string> = {
  cover: "封面页",
  flow: "逻辑流程图",
  columns: "双栏对比",
  metrics: "指标看板",
  timeline: "演进时间轴",
  summary: "总结规划",
};

const TUTOR_MODES: Array<{ id: TutorMode; label: string; hint: string }> = [
  { id: "qa", label: "精准答疑", hint: "结合原文直接解答疑问" },
  { id: "socratic", label: "苏格拉底引导", hint: "启发提问引导思考" },
  { id: "simplify", label: "通俗拆解", hint: "生活类比讲透难点" },
  { id: "quiz", label: "出题检验", hint: "出 2 题检验理解深度" },
];

const SAMPLE_LITERATURE = `标题：基于间隔重复与知识图谱的多模态学习记忆增强框架\n\n摘要：传统视频学习普遍存在“看完即忘、概念孤立”的困境。通过将长视频字幕流解析为具备语义关系（前置依赖、包含归属、对比关联）的知识图谱，并把测试错题自动映射回原始视频时间窗，学习者能够在遗忘临界点前完成精准回看，显著提升概念辨析准确率和长期记忆留存率。\n\n核心发现：\n1. 引入图谱结构化召回后，跨视频检索问答的证据命中率提升 38.4%。\n2. 结合 SM-2 动态间隔调度算法，单周有效复习时长缩短约 27%。`;

function buildInstantSampleSlides(topicName: string, style: string, count: 6 | 8 | 10 = 8): StructuredPptSlide[] {
  const t = topicName.trim() || "知识库核心概念体系";
  const base: StructuredPptSlide[] = [
    {
      title: `${t}（${style}）`,
      layout: "cover",
      subtitle: "知析 ZhiXi · 结构化逻辑演示预览",
      bullets: [
        `核心主题：围绕「${t}」梳理定义、框架与核心机制`,
        `展示形式：自动匹配流程图、双栏对比与核心指标看板`,
      ],
      diagram_nodes: [{ label: t.slice(0, 12), desc: style }],
    },
    {
      title: "背景动机与核心问题树",
      layout: "flow",
      subtitle: "从问题起点到核心机制的逻辑推进链路",
      bullets: [
        "明确研究/工程痛点与前提条件约束",
        "建立输入、核心处理模块与输出评估的三段闭环",
        "串联前置依赖概念，避免知识点孤立断裂",
      ],
      diagram_nodes: [
        { label: "痛点输入", desc: "前提边界" },
        { label: "核心机制", desc: "关键推演" },
        { label: "效果沉淀", desc: "评估闭环" },
      ],
    },
    {
      title: "关键架构与双维对比分析",
      layout: "columns",
      subtitle: "横向对比核心方案与传统路径的差异",
      bullets: [
        "左栏视角：核心假设、表征能力与计算复杂度分析",
        "右栏视角：工程鲁棒性、可扩展性与典型适用场景",
      ],
      diagram_nodes: [
        { label: "核心方案", desc: "优势与创新" },
        { label: "传统基线", desc: "局限对比" },
      ],
    },
    {
      title: "核心指标与量化收益看板",
      layout: "metrics",
      subtitle: "重点关注准确率、效率与资源消耗权衡",
      bullets: [
        "提炼关键评测基准与消融实验核心发现",
        "标注边界条件下的退化风险与调参建议",
      ],
      diagram_nodes: [
        { label: "准确率", desc: "关键提升" },
        { label: "效率", desc: "耗时对比" },
        { label: "泛化性", desc: "跨域验证" },
      ],
    },
    {
      title: "演进路径与学习推进时间轴",
      layout: "timeline",
      subtitle: "按入门 → 进阶 → 实战分阶段推进掌握",
      bullets: [
        "阶段 1：吃透基础术语与数学/逻辑直觉",
        "阶段 2：复现核心推导并做变体对比测试",
      ],
      diagram_nodes: [
        { label: "Stage 1", desc: "概念界定" },
        { label: "Stage 2", desc: "机制推导" },
        { label: "Stage 3", desc: "实验迁移" },
      ],
    },
  ];

  if (count >= 8) {
    base.push(
      {
        title: "易混淆概念辨析与避坑清单",
        layout: "columns",
        subtitle: "识别常见误解与典型边界反例",
        bullets: [
          "对比相似术语的适用假设与数学定义差异",
          "梳理高频失分细节与排查检查清单",
        ],
        diagram_nodes: [
          { label: "常见误区", desc: "边界混用" },
          { label: "正确范式", desc: "条件验证" },
        ],
      },
      {
        title: "实践落地与工程权衡",
        layout: "flow",
        subtitle: "从理论推导走向实际部署",
        bullets: [
          "权衡吞吐、时延、内存占用与模型复杂度",
          "建立可观测监控与持续迭代反馈机制",
        ],
        diagram_nodes: [
          { label: "原型验证", desc: "基线跑通" },
          { label: "性能优化", desc: "降本提效" },
          { label: "线上闭环", desc: "指标监控" },
        ],
      }
    );
  }

  if (count === 10) {
    base.push(
      {
        title: "答辩高频追问与应答要点",
        layout: "columns",
        subtitle: "提前准备评审最关心的边界追问",
        bullets: [
          "假设失效场景下的降级策略与兜底保障",
          "与主流公开方案的公平对比依据说明",
        ],
        diagram_nodes: [
          { label: "问题假设", desc: "可验证性" },
          { label: "证据应答", desc: "数据支撑" },
        ],
      },
      {
        title: "后续研究与拓展方向",
        layout: "timeline",
        subtitle: "从当前成果延伸至跨模态与自动化演进",
        bullets: [
          "引入更多真实场景基准检验鲁棒性",
          "沉淀可复用工具链与自动化评测脚本",
        ],
        diagram_nodes: [
          { label: "近期", desc: "基线巩固" },
          { label: "中期", desc: "多维拓展" },
          { label: "远期", desc: "全栈落地" },
        ],
      }
    );
  }

  base.push({
    title: "阶段总结与复习规划",
    layout: "summary",
    subtitle: "建议按 1 天 / 3 天 / 7 天间隔巩固关键结论",
    bullets: [
      "点击上方「生成结构化 PPT」可由大模型按主题定制每页流程图与讲演备注",
      "支持直接导出为可编辑的 .pptx 演示文稿或独立 HTML 放映包",
    ],
    diagram_nodes: [
      { label: "核心结论", desc: "结构闭环" },
      { label: "间隔巩固", desc: "长期留存" },
    ],
  });

  return base;
}

function slidesToMarkdown(slides: StructuredPptSlide[]): string {
  return slides
    .map((s, i) => {
      const cleanT = s.title.replace(/^第\d+页[:：]?\s*/, "");
      return [`## 第${i + 1}页：${cleanT}`, ...s.bullets.map((b) => `- ${b}`)].join("\n");
    })
    .join("\n\n");
}

function downloadTextFile(filename: string, content: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function buildStandalonePresentationHtml(title: string, slides: StructuredPptSlide[]): string {
  const simple = slides.map((s) => ({
    title: s.title,
    body: [s.subtitle, ...s.bullets.map((b) => `• ${b}`)].filter(Boolean).join("\n"),
  }));
  const payload = JSON.stringify(simple).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#f8fafc;display:flex;flex-direction:column;height:100vh}
main{flex:1;display:flex;align-items:center;justify-content:center;padding:32px}.deck{width:min(960px,92vw);aspect-ratio:16/9;background:linear-gradient(145deg,#1e293b,#0f172a);border:1px solid #334155;border-radius:18px;padding:42px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between}
h1{margin:0 0 18px;font-size:30px;color:#38bdf8;border-bottom:2px solid #334155;padding-bottom:12px}pre{white-space:pre-wrap;font-family:inherit;font-size:18px;line-height:1.75;color:#e2e8f0;margin:0}
footer{padding:14px 28px;display:flex;justify-content:space-between;align-items:center;background:#020617}button{padding:8px 18px;border-radius:8px;border:1px solid #475569;background:#1e293b;color:#f8fafc;cursor:pointer}</style></head>
<body><main><section class="deck"><div><div id="idx" style="font-size:13px;color:#94a3b8;margin-bottom:8px"></div><h1 id="t"></h1><pre id="b"></pre></div><div style="font-size:12px;color:#64748b">知析 ZhiXi · 智创工坊导出</div></section></main>
<footer><button onclick="go(-1)">← 上一页</button><span id="pg"></span><button onclick="go(1)">下一页 →</button></footer>
<script>const slides=${payload};let i=0;function render(){const s=slides[i]||{title:'',body:''};document.getElementById('idx').textContent='Slide '+(i+1)+' / '+slides.length;document.getElementById('t').textContent=s.title;document.getElementById('b').textContent=s.body;document.getElementById('pg').textContent=(i+1)+' / '+slides.length;}
function go(d){i=Math.max(0,Math.min(slides.length-1,i+d));render();}document.addEventListener('keydown',e=>{if(e.key==='ArrowLeft')go(-1);if(e.key==='ArrowRight')go(1);});render();</script></body></html>`;
}

const ART_STYLES: Array<{ label: ArtStyle; emoji: string }> = [
  { label: "写实摄影", emoji: "📷" },
  { label: "插画风格", emoji: "🎨" },
  { label: "二次元", emoji: "🌸" },
  { label: "油画质感", emoji: "🖼️" },
  { label: "水墨画", emoji: "🏔️" },
  { label: "3D渲染", emoji: "💎" },
];

async function exportPosterAsPng(
  dataUrl: string,
  title: string,
  ratio: AspectRatioKey,
  caption?: { subtitle: string } | null
): Promise<void> {
  if (!dataUrl) return;
  const filename = `${(title || "zhixi-poster").trim()}.png`;
  const hasOverlay = Boolean(caption && title.trim() && !dataUrl.startsWith("data:image/svg+xml"));
  if (dataUrl.startsWith("data:image/png") && !hasOverlay) {
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = filename;
    a.click();
    return;
  }
  const dims = ratio === "16:9" ? [1440, 810] : ratio === "1:1" ? [1080, 1080] : [900, 1200];
  const img = new Image();
  img.crossOrigin = "anonymous";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("图片栅格化失败"));
    img.src = dataUrl;
  });
  const canvas = document.createElement("canvas");
  canvas.width = dims[0];
  canvas.height = dims[1];
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(img, 0, 0, dims[0], dims[1]);
  if (hasOverlay && caption) {
    const boxW = dims[0] - 48;
    const boxH = 92;
    const boxX = 24;
    const boxY = dims[1] - boxH - 24;
    ctx.save();
    ctx.fillStyle = "rgba(5, 10, 20, 0.74)";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 16);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#f8fafc";
    ctx.font = "800 30px 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.fillText(title.trim().slice(0, 30), boxX + 24, boxY + 42);
    ctx.fillStyle = "#a7f3d0";
    ctx.font = "500 18px 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.fillText(caption.subtitle, boxX + 24, boxY + 74);
    ctx.restore();
  }
  const a = document.createElement("a");
  a.href = canvas.toDataURL("image/png");
  a.download = filename;
  a.click();
}

export default function StudioPage() {
  const { sessionId } = useAuthSession();
  const { dispatchBuddyEvent } = useBuddy();

  const [tab, setTab] = useState<StudioTab>("ppt");
  const [topics, setTopics] = useState<Array<{ id: number; name: string; definition?: string; source_count: number }>>([]);

  // Tab 1: PPT 工坊 V2
  const [pptTopic, setPptTopic] = useState("");
  const [pptCount, setPptCount] = useState<6 | 8 | 10>(8);
  const [pptStyle, setPptStyle] = useState<"学术答辩" | "课程复盘" | "技术分享">("学术答辩");
  const [slideTheme, setSlideTheme] = useState<SlideTheme>("forest");
  const [pptUseKb, setPptUseKb] = useState(false);
  const [pptWithVisuals, setPptWithVisuals] = useState(true);
  const [pptLoading, setPptLoading] = useState(false);
  const [pptExporting, setPptExporting] = useState(false);
  const [pptEngineLabel, setPptEngineLabel] = useState("");
  const [pptError, setPptError] = useState("");
  const [pptSlides, setPptSlides] = useState<StructuredPptSlide[]>(() =>
    buildInstantSampleSlides("知析个人知识体系汇报", "学术答辩", 8)
  );
  const [pptMarkdown, setPptMarkdown] = useState("");
  const [userEditedDeck, setUserEditedDeck] = useState(false);
  const [pptSlideIdx, setPptSlideIdx] = useState(0);
  const [pptCopied, setPptCopied] = useState(false);

  // Tab 2: 图表画室 V2
  const [chartExtCmd, setChartExtCmd] = useState<{ id: string; mode: "func2d" | "chart3d"; expr?: string } | null>(null);
  const [chartTitle, setChartTitle] = useState("知识掌握与学习投入分布");
  const [chartRows, setChartRows] = useState<ChartRowItem[]>([
    { label: "核心概念", fullLabel: "核心概念掌握度", value: 82 },
    { label: "实践推理", fullLabel: "实践推理能力", value: 68 },
    { label: "记忆留存", fullLabel: "长期记忆留存", value: 54 },
    { label: "错题攻克", fullLabel: "高频错题攻克", value: 76 },
    { label: "图谱广度", fullLabel: "知识图谱广度", value: 88 },
  ]);
  const [chartNote, setChartNote] = useState("");

  // Tab 3: 文献精读 V2（PDF/DOCX 上传 + 持久化引导对话）
  const [litDocId, setLitDocId] = useState<number | null>(null);
  const [litTitle, setLitTitle] = useState("");
  const [litText, setLitText] = useState("");
  const [litMode, setLitMode] = useState<"核心摘要与论点" | "对比我的知识库" | "生成 3 道精读思考题">("核心摘要与论点");
  const [litLoading, setLitLoading] = useState(false);
  const [litUploading, setLitUploading] = useState(false);
  const [litResult, setLitResult] = useState("");
  const [litError, setLitError] = useState("");
  const [litCopied, setLitCopied] = useState(false);
  const [litDocs, setLitDocs] = useState<LiteratureDocSummary[]>([]);
  const [litMessages, setLitMessages] = useState<LiteratureChatTurn[]>([]);
  const [litChatInput, setLitChatInput] = useState("");
  const [litTutorMode, setLitTutorMode] = useState<TutorMode>("qa");
  const [litChatLoading, setLitChatLoading] = useState(false);

  // Tab 4: 配图工坊 V2
  const [imgTitle, setImgTitle] = useState("可爱奶龙与知识星空");
  const [imgPrompt, setImgPrompt] = useState("一只可爱的黄色奶龙在樱花树下看书学习，治愈系温暖光影");
  const [imgStyle, setImgStyle] = useState<ArtStyle>("插画风格");
  const [imgRatio, setImgRatio] = useState<AspectRatioKey>("16:9");
  const [imgEngineMode, setImgEngineMode] = useState<"auto" | "svg">("auto");
  const [showTextOverlay, setShowTextOverlay] = useState(false);
  const [showApiConfig, setShowApiConfig] = useState(false);
  const [customImgKey, setCustomImgKey] = useState("");
  const [customImgBase, setCustomImgBase] = useState("https://dashscope.aliyuncs.com/api/v1");
  const [customImgModel, setCustomImgModel] = useState("wanx2.1-t2i-turbo");
  const [imgUrl, setImgUrl] = useState("");
  const [imgSvg, setImgSvg] = useState<string | null>(null);
  const [imgEngineLabel, setImgEngineLabel] = useState("");
  const [imgEnhancedPrompt, setImgEnhancedPrompt] = useState("");
  const [imgGenerating, setImgGenerating] = useState(false);
  const [imgError, setImgError] = useState("");
  const [imgPolishing, setImgPolishing] = useState(false);
  const [imgHistory, setImgHistory] = useState<PosterRecord[]>([]);

  const refreshLiteratureDocs = useCallback(async () => {
    if (!sessionId) return;
    try {
      const res = await studioV2Api.listLiteratureDocs(sessionId);
      setLitDocs(res.docs || []);
    } catch {
      // ignore
    }
  }, [sessionId]);

  useEffect(() => {
    let cancelled = false;
    const syncTabFromUrl = () => {
      const t = new URLSearchParams(window.location.search).get("tab");
      if (t === "charts" || t === "literature" || t === "ppt" || t === "images") setTab(t);
    };
    void Promise.resolve().then(() => {
      if (cancelled) return;
      syncTabFromUrl();
      try {
        const raw = localStorage.getItem("zhixi_studio_images");
        if (raw) {
          const parsed = JSON.parse(raw) as PosterRecord[];
          if (Array.isArray(parsed)) setImgHistory(parsed.slice(0, 6));
        }
        const k = localStorage.getItem("zhixi_custom_img_key");
        const b = localStorage.getItem("zhixi_custom_img_base");
        const m = localStorage.getItem("zhixi_custom_img_model");
        if (k) setCustomImgKey(k);
        if (b) setCustomImgBase(b);
        if (m) setCustomImgModel(m);
      } catch {
        // ignore
      }
    });
    window.addEventListener("popstate", syncTabFromUrl);
    return () => {
      cancelled = true;
      window.removeEventListener("popstate", syncTabFromUrl);
    };
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    treeApi
      .getTopics(sessionId)
      .then((list) => {
        if (cancelled) return;
        const cleanList = list || [];
        setTopics(cleanList);
        if (cleanList.length > 0 && !userEditedDeck) {
          setPptTopic((prev) => prev || cleanList[0].name);
        }
      })
      .catch(() => {});
    studioV2Api
      .listLiteratureDocs(sessionId)
      .then((res) => {
        if (cancelled) return;
        setLitDocs(res.docs || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sessionId, userEditedDeck]);

  const safeSlideIdx = Math.min(pptSlideIdx, Math.max(0, pptSlides.length - 1));
  const currentSlide = pptSlides[safeSlideIdx];
  const activeMarkdown = useMemo(
    () => pptMarkdown || slidesToMarkdown(pptSlides),
    [pptMarkdown, pptSlides]
  );

  useEffect(() => {
    if (tab !== "ppt" || pptSlides.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowLeft") setPptSlideIdx((i) => Math.max(0, i - 1));
      if (e.key === "ArrowRight") setPptSlideIdx((i) => Math.min(pptSlides.length - 1, i + 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, pptSlides.length]);

  const generatePpt = async (topicOverride?: string) => {
    const effectiveTopic = (topicOverride ?? pptTopic).trim();
    if (!effectiveTopic || pptLoading) return;
    setPptLoading(true);
    setPptError("");
    setUserEditedDeck(true);
    setPptSlideIdx(0);
    setPptCopied(false);
    try {
      const res = await studioV2Api.generatePpt({
        topic: effectiveTopic,
        slide_count: pptCount,
        style: pptStyle,
        session_id: sessionId,
        use_kb: pptUseKb,
        with_visuals: pptWithVisuals,
      });
      if (!res.slides?.length) throw new Error("后端未返回有效 PPT 结构");
      setPptSlides(res.slides);
      setPptMarkdown(res.markdown || "");
      setPptEngineLabel(
        `华为云盘古大模型 · ${res.model}` +
          (pptUseKb && res.matched_nodes > 0 ? ` · 精准匹配 ${res.matched_nodes} 个知识节点` : " · 纯主题结构化")
      );
      dispatchBuddyEvent({
        event: "FOCUS_TICK",
        speech_text: `已为「${effectiveTopic}」生成 ${res.slides_count} 页含逻辑框架与配图的结构化 PPT。`,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "PPT 生成失败，请稍后重试。";
      setPptError(msg);
    } finally {
      setPptLoading(false);
    }
  };

  const handleExportPptx = async () => {
    if (pptExporting || !pptSlides.length) return;
    setPptExporting(true);
    setPptError("");
    try {
      await studioV2Api.exportPptx({
        title: pptTopic.trim() || "知析演示文稿",
        subtitle: `${pptStyle} · 知析 ZhiXi`,
        theme: slideTheme,
        slides: pptSlides,
      });
    } catch (e) {
      setPptError(e instanceof Error ? e.message : "导出 .pptx 失败");
    } finally {
      setPptExporting(false);
    }
  };

  const loadProfileToChart = async () => {
    if (!sessionId) return;
    try {
      const prof = await profileApi.get(sessionId);
      if (prof?.radar?.labels?.length && prof.radar.values.length) {
        const cleanShort = (s: string) => s.trim().slice(0, 12).replace(/[【(\[（][^】)\]）]*$/, "").trim() || s.trim().slice(0, 12);
        const nextRows = prof.radar.labels.map((label, i) => ({
          label: cleanShort(label),
          fullLabel: label,
          value: Math.round((prof.radar.values[i] ?? 0) * 100),
        }));
        setChartRows(nextRows);
        setChartTitle("知析 6 维学习画像得分 (%)");
        setChartNote(`已载入真实 ${nextRows.length} 维学习画像得分`);
      }
    } catch {
      setChartNote("暂未读取到画像数据");
    }
  };

  const loadTopicsToChart = () => {
    if (!topics.length) {
      setChartNote("知识库暂无主题统计，可先在「视频编译」导入课程");
      return;
    }
    const cleanShort = (s: string) => s.trim().slice(0, 12).replace(/[【(\[（][^】)\]）]*$/, "").trim() || s.trim().slice(0, 12);
    const nextRows = topics.slice(0, 7).map((t) => ({
      label: cleanShort(t.name),
      fullLabel: t.name,
      value: Math.max(1, t.source_count || 1),
    }));
    setChartRows(nextRows);
    setChartTitle("知识库主题关联视频数分布");
    setChartNote(`已载入 ${nextRows.length} 个知识库主题`);
  };

  const handleUploadLiterature = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLitUploading(true);
    setLitError("");
    try {
      const res = await studioV2Api.uploadLiteratureFile(file, sessionId);
      setLitDocId(res.doc_id);
      setLitTitle(res.title);
      setLitText(res.text);
      setLitResult("");
      setLitMessages([]);
      await refreshLiteratureDocs();
      dispatchBuddyEvent({
        event: "FOCUS_TICK",
        speech_text: `已解析 ${res.file_type.toUpperCase()} 文件《${res.title}》（${res.char_count} 字），可以开始精读或直接提问。`,
      });
    } catch (err) {
      setLitError(err instanceof Error ? err.message : "文件上传解析失败");
    } finally {
      setLitUploading(false);
      e.target.value = "";
    }
  };

  const selectSavedDoc = async (id: number) => {
    setLitError("");
    try {
      const res = await studioV2Api.getLiteratureMessages(id, sessionId);
      setLitDocId(res.doc.id);
      setLitTitle(res.doc.title);
      setLitText(res.doc.content);
      setLitResult(res.doc.summary || "");
      setLitMessages(res.messages || []);
    } catch (err) {
      setLitError(err instanceof Error ? err.message : "加载历史文献失败");
    }
  };

  const analyzeLiterature = async () => {
    if (!litText.trim() || litLoading) return;
    setLitLoading(true);
    setLitError("");
    setLitCopied(false);
    try {
      const res = await studioV2Api.analyzeLiterature({
        text: litText.trim(),
        mode: litMode,
        session_id: sessionId,
        doc_id: litDocId,
        title: litTitle.trim() || undefined,
      });
      setLitDocId(res.doc_id);
      setLitTitle(res.title);
      setLitResult(res.analysis || "已完成分析。");
      await refreshLiteratureDocs();
      dispatchBuddyEvent({ event: "FOCUS_TICK", speech_text: "文献精读报告已生成并归档。" });
    } catch (e) {
      setLitError(e instanceof Error ? e.message : "资料精读请求失败");
    } finally {
      setLitLoading(false);
    }
  };

  const sendLiteratureChat = async (question?: string) => {
    const q = (question ?? litChatInput).trim();
    if (!q || litChatLoading || !litText.trim()) return;
    setLitChatLoading(true);
    setLitError("");
    if (!question) setLitChatInput("");
    try {
      const res = await studioV2Api.chatLiterature({
        doc_id: litDocId,
        title: litTitle.trim() || undefined,
        text: litText.trim(),
        message: q,
        tutor_mode: litTutorMode,
        session_id: sessionId,
      });
      setLitDocId(res.doc_id);
      setLitTitle(res.title);
      setLitMessages(res.messages || []);
      await refreshLiteratureDocs();
    } catch (e) {
      setLitError(e instanceof Error ? e.message : "AI 引导对话失败");
    } finally {
      setLitChatLoading(false);
    }
  };

  const generatePoster = async (promptOverride?: string, titleOverride?: string) => {
    const effectivePrompt = (promptOverride ?? imgPrompt).trim();
    const effectiveTitle = (titleOverride ?? imgTitle).trim() || "AI 视觉配图";
    if (imgGenerating || !effectivePrompt) return;
    setImgGenerating(true);
    setImgError("");
    try {
      const res = await studioV2Api.generatePoster({
        title: effectiveTitle,
        prompt: effectivePrompt,
        style: imgStyle,
        ratio: imgRatio,
        session_id: sessionId,
        show_text_overlay: showTextOverlay,
        engine_mode: imgEngineMode,
        custom_image_api_key: customImgKey,
        custom_image_base_url: customImgBase,
        custom_image_model: customImgModel,
      });
      if (!res.data_url) throw new Error("未收到生图结果");
      const label =
        res.engine === "diffusion"
          ? `AI 真实文生图 · ${res.model}`
          : `AI 矢量插画 · ${res.model}`;
      setImgUrl(res.data_url);
      setImgSvg(res.svg || null);
      setImgEngineLabel(label);
      setImgEnhancedPrompt(res.enhanced_prompt || "");

      const rec: PosterRecord = {
        id: `${Date.now()}`,
        title: effectiveTitle,
        style: imgStyle,
        ratio: imgRatio,
        prompt: effectivePrompt,
        dataUrl: res.data_url,
        svg: res.svg || null,
        engineLabel: label,
        enhancedPrompt: res.enhanced_prompt || "",
        createdAt: Date.now(),
      };
      setImgHistory((prev) => {
        const next = [rec, ...prev].slice(0, 6);
        try {
          localStorage.setItem("zhixi_studio_images", JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    } catch (e) {
      setImgError(e instanceof Error ? e.message : "AI 绘图失败，请稍后重试");
    } finally {
      setImgGenerating(false);
    }
  };

  useAgentCommand("/studio", (cmd) => {
    if (cmd.action === "generate_ppt") {
      setTab("ppt");
      const topic = (cmd.payload?.topic || "").trim();
      if (topic) {
        setPptTopic(topic);
        setUserEditedDeck(true);
        void generatePpt(topic);
      }
      return;
    }
    if (cmd.action === "chart_func2d") {
      setTab("charts");
      setChartExtCmd({
        id: cmd.id,
        mode: "func2d",
        expr: (cmd.payload?.expr || "").trim() || undefined,
      });
      return;
    }
    if (cmd.action === "chart_surface3d") {
      setTab("charts");
      setChartExtCmd({
        id: cmd.id,
        mode: "chart3d",
        expr: (cmd.payload?.expr || "").trim() || undefined,
      });
      return;
    }
    if (cmd.action === "load_sample_literature") {
      setTab("literature");
      const sampleTitle = "基于间隔重复与知识图谱的多模态记忆框架";
      const existing = litDocs.find((d) => d.title.trim() === sampleTitle);
      if (existing) {
        void selectSavedDoc(existing.id);
      } else {
        setLitDocId(null);
        setLitTitle(sampleTitle);
        setLitText(SAMPLE_LITERATURE);
        setLitMessages([]);
      }
      return;
    }
    if (cmd.action === "generate_poster") {
      setTab("images");
      const promptText = (cmd.payload?.prompt || "").trim();
      const titleText = (cmd.payload?.title || "").trim();
      if (titleText) setImgTitle(titleText);
      if (promptText) {
        setImgPrompt(promptText);
        void generatePoster(promptText, titleText || undefined);
      }
      return;
    }
    const nextTab = cmd.payload?.tab;
    if (nextTab === "ppt" || nextTab === "charts" || nextTab === "literature" || nextTab === "images") {
      setTab(nextTab);
    }
  });

  const polishImagePrompt = async () => {
    if (!imgPrompt.trim() || imgPolishing) return;
    setImgPolishing(true);
    try {
      const res = await studioV2Api.polishPrompt({
        prompt: imgPrompt.trim(),
        style: imgStyle,
      });
      if (res.polished) setImgPrompt(res.polished.slice(0, 160));
    } catch {
      // ignore
    } finally {
      setImgPolishing(false);
    }
  };

  const selectTab = (nextTab: "ppt" | "charts" | "literature" | "images") => {
    setTab(nextTab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", nextTab);
      window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    }
  };

  return (
    <FeatureShell title="智创工坊 V2" subtitle="结构化 PPT (.pptx) · 2D函数与3D图表 · PDF/Word 精读与 AI 导师 · AI 绘图">
      <div className="lx-page">
        <div className="lx-studio-subbar">
          <div className="lx-tabs" role="tablist" aria-label="智创工坊模块切换">
            <button type="button" role="tab" aria-selected={tab === "ppt"} className={`lx-tab ${tab === "ppt" ? "is-active" : ""}`} onClick={() => selectTab("ppt")}>
              PPT 工坊
            </button>
            <button type="button" role="tab" aria-selected={tab === "charts"} className={`lx-tab ${tab === "charts" ? "is-active" : ""}`} onClick={() => selectTab("charts")}>
              图表画室 (2D/3D)
            </button>
            <button type="button" role="tab" aria-selected={tab === "literature"} className={`lx-tab ${tab === "literature" ? "is-active" : ""}`} onClick={() => selectTab("literature")}>
              文献精读 &amp; AI 导师
            </button>
            <button type="button" role="tab" aria-selected={tab === "images"} className={`lx-tab ${tab === "images" ? "is-active" : ""}`} onClick={() => selectTab("images")}>
              配图工坊
            </button>
          </div>
          <span className="lx-muted-note">支持真实 .pptx 导出、PDF/Word 上传多轮答疑、2D/3D 函数绘图与自由风格 AI 配图</span>
        </div>

        {tab === "ppt" && (
          <div className="lx-studio-grid">
            <section className="lx-card lx-studio-panel">
              <h3>1. 设定演示主题、版式与导出</h3>
              {topics.length > 0 && (
                <div className="lx-prompt-chips">
                  {topics.slice(0, 5).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`lx-chip ${pptTopic === t.name ? "is-active" : ""}`}
                      onClick={() => {
                        setPptTopic(t.name);
                        setPptUseKb(true);
                        if (!userEditedDeck) {
                          setPptSlides(buildInstantSampleSlides(t.name, pptStyle, pptCount));
                          setPptSlideIdx(0);
                        }
                      }}
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
              )}

              <label className="lx-field">
                <span>演示主题</span>
                <input
                  type="text"
                  value={pptTopic}
                  onChange={(e) => {
                    setUserEditedDeck(true);
                    setPptTopic(e.target.value);
                  }}
                  placeholder="输入任意主题（例如：HER-Bench 多模态评测、Transformer 注意力机制）"
                />
              </label>

              <div className="lx-btn-row">
                <button
                  type="button"
                  data-testid="ppt-toggle-kb"
                  className={`lx-chip ${!pptUseKb ? "is-active" : ""}`}
                  onClick={() => setPptUseKb(false)}
                >
                  🎯 纯按主题严谨生成（不混无关视频）
                </button>
                <button
                  type="button"
                  className={`lx-chip ${pptUseKb ? "is-active" : ""}`}
                  onClick={() => setPptUseKb(true)}
                >
                  🔗 融合匹配知识库
                </button>
                <button
                  type="button"
                  className={`lx-chip ${pptWithVisuals ? "is-active" : ""}`}
                  onClick={() => setPptWithVisuals((v) => !v)}
                >
                  {pptWithVisuals ? "✓ 自动配逻辑结构图" : "纯文本要点"}
                </button>
              </div>

              <div className="lx-row-split">
                <label className="lx-field">
                  <span>页数</span>
                  <div className="lx-pill-group">
                    {([6, 8, 10] as const).map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`lx-chip ${pptCount === n ? "is-active" : ""}`}
                        onClick={() => {
                          setPptCount(n);
                          if (!userEditedDeck) {
                            setPptSlides(buildInstantSampleSlides(pptTopic || "知析演示文稿", pptStyle, n));
                            setPptSlideIdx(0);
                          }
                        }}
                      >
                        {n} 页
                      </button>
                    ))}
                  </div>
                </label>

                <label className="lx-field">
                  <span>讲演风格</span>
                  <div className="lx-pill-group">
                    {(["学术答辩", "课程复盘", "技术分享"] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        className={`lx-chip ${pptStyle === st ? "is-active" : ""}`}
                        onClick={() => setPptStyle(st)}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </label>
              </div>

              <label className="lx-field">
                <span>幻灯片板式主题</span>
                <div className="lx-pill-group">
                  {SLIDE_THEMES.map((th) => (
                    <button
                      key={th.id}
                      type="button"
                      className={`lx-chip ${slideTheme === th.id ? "is-active" : ""}`}
                      onClick={() => setSlideTheme(th.id)}
                    >
                      {th.label}
                    </button>
                  ))}
                </div>
              </label>

              <div className="lx-btn-row">
                <button
                  type="button"
                  data-testid="ppt-generate-btn"
                  className="btn btn-primary"
                  disabled={pptLoading || !pptTopic.trim()}
                  onClick={() => void generatePpt()}
                >
                  {pptLoading ? "盘古生成逻辑分镜中…" : "生成结构化 PPT"}
                </button>
                <button
                  type="button"
                  data-testid="ppt-export-pptx-btn"
                  className="btn btn-outline"
                  disabled={pptExporting || pptSlides.length === 0}
                  onClick={() => void handleExportPptx()}
                >
                  {pptExporting ? "打包中…" : "⬇ 导出 .pptx（可编辑）"}
                </button>
                {pptSlides.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="lx-chip"
                      onClick={() => {
                        navigator.clipboard?.writeText(activeMarkdown);
                        setPptCopied(true);
                      }}
                    >
                      {pptCopied ? "已复制" : "复制大纲"}
                    </button>
                    <button
                      type="button"
                      className="lx-chip"
                      onClick={() =>
                        downloadTextFile(
                          `${pptTopic || "zhixi"}-presentation.html`,
                          buildStandalonePresentationHtml(pptTopic || "知析演示文稿", pptSlides),
                          "text/html;charset=utf-8"
                        )
                      }
                    >
                      导出 HTML
                    </button>
                  </>
                )}
              </div>
              {pptError && <div className="lx-error" style={{ marginTop: 8 }}>{pptError}</div>}
            </section>

            <section className="lx-card lx-studio-preview">
              <div className="lx-chain-head">
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h3>2. 结构化分镜与逻辑图预览（16:9）</h3>
                  {pptEngineLabel && <span className="lx-poster-badge">{pptEngineLabel}</span>}
                </div>
                <span className="lx-muted-note">支持 ← → 方向键翻页</span>
              </div>

              {currentSlide && (
                <>
                  <div className={`lx-slide-canvas lx-slide-canvas--${slideTheme}`}>
                    <div>
                      <div className="lx-slide-top">
                        <span className="lx-slide-index" style={{ marginBottom: 0 }}>
                          Slide {safeSlideIdx + 1} / {pptSlides.length} · {pptStyle}
                        </span>
                        <span style={{ fontSize: 11, opacity: 0.78 }}>
                          {LAYOUT_LABELS[currentSlide.layout] || currentSlide.layout}
                        </span>
                      </div>
                      <h4 style={{ marginTop: 10, marginBottom: 4, fontSize: safeSlideIdx === 0 ? 22 : 18 }}>
                        {currentSlide.title}
                      </h4>
                      {currentSlide.subtitle && (
                        <p style={{ margin: "0 0 10px", fontSize: 12.5, opacity: 0.8 }}>{currentSlide.subtitle}</p>
                      )}

                      <div className={currentSlide.visual_svg ? "lx-slide-structured" : ""}>
                        <div>
                          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, lineHeight: 1.65 }}>
                            {currentSlide.bullets.map((b, bi) => (
                              <li key={bi}>{b}</li>
                            ))}
                          </ul>
                          {currentSlide.diagram_nodes?.length > 0 && (
                            <div className="lx-slide-nodes-row">
                              {currentSlide.diagram_nodes.slice(0, 3).map((dn, ni) => (
                                <div key={ni} className="lx-slide-node-card">
                                  <strong>{dn.label}</strong>
                                  {dn.desc && <span>{dn.desc}</span>}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        {currentSlide.visual_svg && (
                          <div className="lx-slide-diagram-box">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(currentSlide.visual_svg)}`}
                              alt={`${currentSlide.title} 逻辑结构图`}
                            />
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="lx-slide-foot">
                      <span>{currentSlide.speaker_notes ? `讲稿提示：${currentSlide.speaker_notes.slice(0, 48)}` : "知析 ZhiXi · 智创工坊"}</span>
                      <span>{pptTopic || "演示预览"}</span>
                    </div>
                  </div>

                  <div className="lx-slide-thumbs">
                    {pptSlides.map((s, idx) => (
                      <button
                        key={`${s.title}-${idx}`}
                        type="button"
                        className={`lx-slide-thumb ${idx === safeSlideIdx ? "is-active" : ""}`}
                        onClick={() => setPptSlideIdx(idx)}
                        title={s.title}
                      >
                        <small>P{idx + 1} · {LAYOUT_LABELS[s.layout] || s.layout}</small>
                        <span>{s.title.replace(/^第\d+页[:：]?/, "") || s.title}</span>
                      </button>
                    ))}
                  </div>

                  <div className="lx-slide-nav">
                    <button type="button" className="lx-chip" disabled={safeSlideIdx <= 0} onClick={() => setPptSlideIdx((i) => Math.max(0, i - 1))}>
                      ← 上一页
                    </button>
                    <button type="button" className="lx-chip" disabled={safeSlideIdx >= pptSlides.length - 1} onClick={() => setPptSlideIdx((i) => Math.min(pptSlides.length - 1, i + 1))}>
                      下一页 →
                    </button>
                  </div>
                </>
              )}
            </section>
          </div>
        )}

        {tab === "charts" && (
          <StudioChartWorkbench
            chartTitle={chartTitle}
            setChartTitle={setChartTitle}
            rows={chartRows}
            setRows={setChartRows}
            chartNote={chartNote}
            onLoadProfile={() => void loadProfileToChart()}
            onLoadTopics={loadTopicsToChart}
            externalCommand={chartExtCmd}
          />
        )}

        {tab === "literature" && (
          <div className="lx-studio-grid">
            <section className="lx-card lx-studio-panel">
              <h3>1. 上传 PDF / Word / TXT 或切换历史文献</h3>
              <div className="lx-btn-row">
                <label className="lx-upload-btn" data-testid="literature-upload-label">
                  {litUploading ? "解析文档中…" : "📄 上传 PDF / Word(.docx) / TXT / MD"}
                  <input
                    type="file"
                    accept=".pdf,.docx,.txt,.md,.markdown,.csv"
                    hidden
                    disabled={litUploading}
                    onChange={(e) => void handleUploadLiterature(e)}
                  />
                </label>
                <button
                  type="button"
                  className="lx-chip"
                  onClick={() => {
                    const sampleTitle = "基于间隔重复与知识图谱的多模态记忆框架";
                    const existing = litDocs.find((d) => d.title.trim() === sampleTitle);
                    if (existing) {
                      void selectSavedDoc(existing.id);
                      return;
                    }
                    setLitDocId(null);
                    setLitTitle(sampleTitle);
                    setLitText(SAMPLE_LITERATURE);
                    setLitMessages([]);
                  }}
                >
                  载入示例文献
                </button>
              </div>

              {litDocs.length > 0 && (
                <div className="lx-field">
                  <span>已归档文献（点击可恢复精读与 AI 对话记录）</span>
                  <div className="lx-lit-doc-list">
                    {litDocs.map((d) => (
                      <div key={d.id} className="lx-lit-doc-row">
                        <button
                          type="button"
                          className={`lx-lit-doc-item ${litDocId === d.id ? "is-active" : ""}`}
                          onClick={() => void selectSavedDoc(d.id)}
                        >
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 12.5 }}>
                            [{d.file_type.toUpperCase()}] {d.title}
                          </span>
                          <small style={{ fontSize: 11, opacity: 0.75, flexShrink: 0 }}>
                            {d.char_count}字 · {d.message_count}轮对话
                          </small>
                        </button>
                        <button
                          type="button"
                          className="lx-chip lx-lit-doc-del"
                          title="删除归档文献"
                          aria-label={`删除文献 ${d.title}`}
                          onClick={() => {
                            void studioV2Api
                              .deleteLiteratureDoc(d.id, sessionId)
                              .then(() => {
                                setLitDocs((prev) => prev.filter((item) => item.id !== d.id));
                                if (litDocId === d.id) {
                                  setLitDocId(null);
                                  setLitMessages([]);
                                }
                              })
                              .catch((err) => {
                                setLitError(err instanceof Error ? err.message : "删除文献失败");
                              });
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <label className="lx-field">
                <span>文献标题</span>
                <input
                  type="text"
                  value={litTitle}
                  onChange={(e) => setLitTitle(e.target.value)}
                  placeholder="上传后自动识别文件名，也可手动修改标题..."
                />
              </label>

              <textarea
                className="lx-textarea"
                rows={7}
                value={litText}
                onChange={(e) => setLitText(e.target.value)}
                placeholder="上传 PDF/Word 后会自动提取全文到此处，也可直接粘贴论文摘要、公式或讲义..."
              />
              <div className="lx-chain-head">
                <span className="lx-muted-note">已加载 {litText.trim().length} 字（支持最长 40,000 字分段窗口精读）</span>
                {litText && (
                  <button
                    type="button"
                    className="lx-del-btn"
                    onClick={() => {
                      setLitDocId(null);
                      setLitText("");
                      setLitResult("");
                      setLitMessages([]);
                    }}
                  >
                    清空
                  </button>
                )}
              </div>

              <div className="lx-pill-group">
                {(["核心摘要与论点", "对比我的知识库", "生成 3 道精读思考题"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`lx-chip ${litMode === m ? "is-active" : ""}`}
                    onClick={() => setLitMode(m)}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="btn btn-primary"
                disabled={litLoading || !litText.trim()}
                onClick={() => void analyzeLiterature()}
              >
                {litLoading ? "深度精读中…" : `生成结构化精读报告（${litMode}）`}
              </button>
              {litError && <div className="lx-alert">{litError}</div>}
            </section>

            <section className="lx-card lx-studio-preview">
              <div className="lx-chain-head">
                <h3>2. 精读报告与文献专属 AI 引导答疑</h3>
                {litResult && (
                  <div className="lx-btn-row">
                    <button
                      type="button"
                      className="lx-chip"
                      onClick={() => {
                        navigator.clipboard?.writeText(litResult);
                        setLitCopied(true);
                      }}
                    >
                      {litCopied ? "已复制" : "复制报告"}
                    </button>
                    <button
                      type="button"
                      className="lx-chip"
                      onClick={() => downloadTextFile(`zhixi-literature-${Date.now()}.md`, litResult, "text/markdown;charset=utf-8")}
                    >
                      导出 .md
                    </button>
                  </div>
                )}
              </div>

              {litResult ? (
                <div className="lx-reply" style={{ maxHeight: 220, overflowY: "auto", whiteSpace: "normal" }}>
                  <RichMarkdown content={litResult} />
                </div>
              ) : (
                <div className="lx-empty" style={{ padding: "14px 12px" }}>
                  上传 PDF/Word 或粘贴文本后，可先点击左侧「生成结构化精读报告」，也可直接在下方对话框就任意段落或公式向 AI 导师提问。
                </div>
              )}

              <div className="lx-lit-chat-box" data-testid="literature-chat-panel">
                <div className="lx-chain-head">
                  <strong style={{ fontSize: 13.5 }}>💬 文献专属 AI 引导学习对话框（对话自动持久化保留）</strong>
                  <div className="lx-pill-group">
                    {TUTOR_MODES.map((tm) => (
                      <button
                        key={tm.id}
                        type="button"
                        className={`lx-chip ${litTutorMode === tm.id ? "is-active" : ""}`}
                        title={tm.hint}
                        onClick={() => setLitTutorMode(tm.id)}
                      >
                        {tm.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="lx-lit-chat-log">
                  {litMessages.length === 0 ? (
                    <div className="lx-muted-note" style={{ textAlign: "center", padding: "18px 8px" }}>
                      暂无对话记录 · 试试下方引导问题，所有问答会绑定当前文献长期保存
                    </div>
                  ) : (
                    litMessages.map((m) => (
                      <div key={m.id} className={`lx-lit-turn lx-lit-turn--${m.role}`}>
                        <div style={{ fontSize: 11, opacity: 0.72, marginBottom: 4 }}>
                          {m.role === "user" ? "我的提问" : `AI 文献导师 (${m.mode})`}
                        </div>
                        <RichMarkdown content={m.content} />
                      </div>
                    ))
                  )}
                </div>

                <div className="lx-prompt-chips">
                  {[
                    "这篇文献最核心的创新点与局限分别是什么？",
                    "请用通俗类比帮我拆解其中的关键方法",
                    "针对这篇内容用苏格拉底方式向我提问检验理解",
                  ].map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="lx-chip"
                      disabled={litChatLoading || !litText.trim()}
                      onClick={() => void sendLiteratureChat(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>

                <div className="lx-input-row">
                  <input
                    type="text"
                    data-testid="literature-chat-input"
                    value={litChatInput}
                    disabled={litChatLoading || !litText.trim()}
                    onChange={(e) => setLitChatInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && void sendLiteratureChat()}
                    placeholder={litText.trim() ? "针对当前文献提问或请求苏格拉底引导讲解…" : "请先在左侧上传 PDF/Word 或载入文本…"}
                  />
                  <button
                    type="button"
                    data-testid="literature-chat-send"
                    className="btn btn-primary"
                    disabled={litChatLoading || !litChatInput.trim() || !litText.trim()}
                    onClick={() => void sendLiteratureChat()}
                  >
                    {litChatLoading ? "思考中…" : "发送"}
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {tab === "images" && (
          <div className="lx-studio-grid">
            <section className="lx-card lx-studio-panel">
              <h3>1. AI 视觉配图创意设定</h3>
              <label className="lx-field">
                <span>画面标题 / 主题名称</span>
                <input
                  type="text"
                  value={imgTitle}
                  onChange={(e) => setImgTitle(e.target.value)}
                  placeholder="输入作品标题（如：可爱奶龙、深度学习封面）..."
                />
              </label>

              <label className="lx-field">
                <span>详细画面描述（AI 将严格按此主体与场景绘图）</span>
                <textarea
                  className="lx-textarea"
                  rows={4}
                  value={imgPrompt}
                  onChange={(e) => setImgPrompt(e.target.value)}
                  placeholder="例如：一只可爱的黄色奶龙戴着耳机在星空下做学习笔记，二次元温暖光影"
                />
              </label>

              <div className="lx-field">
                <span>艺术风格（6 大风格）</span>
                <div className="lx-art-style-grid">
                  {ART_STYLES.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      className={`lx-art-style-btn${imgStyle === s.label ? " is-active" : ""}`}
                      onClick={() => setImgStyle(s.label)}
                    >
                      <span>{s.emoji}</span>
                      <strong>{s.label}</strong>
                    </button>
                  ))}
                </div>
              </div>

              <div className="lx-field">
                <span>画幅比例与标题栏选项</span>
                <div className="lx-pill-group">
                  {([
                    ["16:9", "16:9 横版"],
                    ["1:1", "1:1 方形"],
                    ["3:4", "3:4 竖版"],
                  ] as const).map(([ratio, label]) => (
                    <button
                      key={ratio}
                      type="button"
                      className={`lx-chip${imgRatio === ratio ? " is-active" : ""}`}
                      onClick={() => setImgRatio(ratio)}
                    >
                      {label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`lx-chip ${showTextOverlay ? "is-active" : ""}`}
                    onClick={() => setShowTextOverlay((v) => !v)}
                  >
                    {showTextOverlay ? "✓ 叠加底部标题栏" : "纯净无字插画"}
                  </button>
                  <button
                    type="button"
                    data-testid="poster-engine-toggle"
                    className={`lx-chip ${imgEngineMode === "auto" ? "is-active" : ""}`}
                    onClick={() => setImgEngineMode((m) => (m === "auto" ? "svg" : "auto"))}
                    title="切换 AI 真实文生图与可编辑矢量 SVG 模式"
                  >
                    {imgEngineMode === "auto" ? "🎨 真实 AI 绘图" : "📐 矢量 SVG 模式"}
                  </button>
                </div>
              </div>

              <div>
                <button
                  type="button"
                  className="lx-chip"
                  onClick={() => setShowApiConfig((v) => !v)}
                >
                  {showApiConfig ? "收起私有绘图 Key 配置" : "⚙ 已内置免费真文生图 · 可选填通义万相 / SiliconFlow Key"}
                </button>
                {showApiConfig && (
                  <div style={{ display: "grid", gap: 8, marginTop: 8, padding: 10, borderRadius: 10, border: "1px solid var(--border)" }}>
                    <input
                      type="password"
                      value={customImgKey}
                      onChange={(e) => {
                        setCustomImgKey(e.target.value);
                        try {
                          localStorage.setItem("zhixi_custom_img_key", e.target.value);
                        } catch {}
                      }}
                      placeholder="API Key（仅存本地浏览器；留空则由大模型直接按提示词绘制矢量插画）"
                    />
                    <div className="lx-studio-v2-inline">
                      <input
                        type="text"
                        value={customImgBase}
                        onChange={(e) => {
                          setCustomImgBase(e.target.value);
                          try {
                            localStorage.setItem("zhixi_custom_img_base", e.target.value);
                          } catch {}
                        }}
                        placeholder="Base URL（如 https://dashscope.aliyuncs.com/api/v1）"
                      />
                      <input
                        type="text"
                        value={customImgModel}
                        onChange={(e) => {
                          setCustomImgModel(e.target.value);
                          try {
                            localStorage.setItem("zhixi_custom_img_model", e.target.value);
                          } catch {}
                        }}
                        placeholder="模型名（如 wanx2.1-t2i-turbo）"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="lx-btn-row">
                <button type="button" className="btn btn-outline" disabled={imgPolishing || imgGenerating || !imgPrompt.trim()} onClick={() => void polishImagePrompt()}>
                  {imgPolishing ? "润色中…" : "✨ AI 润色描述"}
                </button>
                <button type="button" data-testid="poster-generate-btn" className="btn btn-primary" disabled={imgGenerating || !imgPrompt.trim()} onClick={() => void generatePoster()}>
                  {imgGenerating ? "🎨 AI 绘图中…" : "🎨 按描述立即生图"}
                </button>
              </div>
              {imgError && <div className="lx-error">{imgError}</div>}
            </section>

            <section className="lx-card lx-studio-preview">
              <div className="lx-chain-head">
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h3>2. 绘图预览与作品集</h3>
                  {imgEngineLabel && <span className="lx-poster-badge">{imgEngineLabel}</span>}
                </div>
                {imgUrl && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {imgSvg && (
                      <button
                        type="button"
                        className="lx-chip"
                        onClick={() => downloadTextFile(`${imgTitle || "zhixi-poster"}.svg`, imgSvg, "image/svg+xml;charset=utf-8")}
                      >
                        ⬇ 下载矢量 SVG
                      </button>
                    )}
                    <button
                      type="button"
                      className="lx-chip"
                      onClick={() =>
                        void exportPosterAsPng(
                          imgUrl,
                          imgTitle,
                          imgRatio,
                          showTextOverlay ? { subtitle: `${imgStyle} · 知析 AI 创作` } : null
                        )
                      }
                    >
                      ⬇ 下载高清 PNG
                    </button>
                  </div>
                )}
              </div>

              {imgGenerating ? (
                <div className="lx-empty">
                  AI 真实文生图引擎正在绘制「{imgPrompt.trim().slice(0, 32)}…」，请稍候…
                </div>
              ) : imgUrl ? (
                <>
                  <div className="lx-poster-stage" style={{ position: "relative" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={imgUrl} alt={imgTitle} className="lx-poster-img" />
                    {showTextOverlay && !imgSvg && imgTitle.trim() && (
                      <div
                        style={{
                          position: "absolute",
                          left: 14,
                          right: 14,
                          bottom: 14,
                          padding: "10px 14px",
                          borderRadius: 12,
                          background: "rgba(5, 10, 20, 0.74)",
                          border: "1px solid rgba(255, 255, 255, 0.2)",
                          backdropFilter: "blur(8px)",
                        }}
                      >
                        <div style={{ fontSize: 15, fontWeight: 700, color: "#f8fafc" }}>{imgTitle.trim()}</div>
                        <div style={{ fontSize: 11.5, color: "#a7f3d0", marginTop: 2 }}>
                          {imgStyle} · 知析 AI 创作
                        </div>
                      </div>
                    )}
                  </div>
                  {imgEnhancedPrompt && (
                    <p className="lx-muted-note" style={{ marginTop: 8, fontSize: 12, lineHeight: 1.45 }}>
                      生成提示词：{imgEnhancedPrompt}
                    </p>
                  )}
                </>
              ) : (
                <div className="lx-empty">
                  已内置真实 AI 文生图引擎，无需配置外部 Key；填写任意主体描述、选好画风与比例即可直接生成高分辨率插画，也可切换矢量 SVG 模式。
                </div>
              )}

              {imgHistory.length > 0 && (
                <div className="lx-poster-history">
                  <div className="lx-chain-head">
                    <span className="lx-muted-note">最近生成记录 ({imgHistory.length})</span>
                  </div>
                  <div className="lx-poster-thumbs">
                    {imgHistory.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="lx-poster-thumb"
                        onClick={() => {
                          setImgUrl(item.dataUrl);
                          setImgSvg(item.svg || null);
                          setImgEngineLabel(item.engineLabel || "");
                          setImgEnhancedPrompt(item.enhancedPrompt || "");
                          setImgTitle(item.title);
                          setImgStyle(item.style);
                          setImgRatio(item.ratio);
                          setImgPrompt(item.prompt);
                        }}
                        title={`${item.title} (${item.style})`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={item.dataUrl} alt={item.title} />
                        <span>{item.style}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </FeatureShell>
  );
}

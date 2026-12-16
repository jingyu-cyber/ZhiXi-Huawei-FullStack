export type FeatureIconKey =
  | "buddy"
  | "graph"
  | "compile"
  | "qa"
  | "plan"
  | "quiz"
  | "library"
  | "proactive"
  | "harmony"
  | "ppt"
  | "charts"
  | "literature"
  | "sanctuary"
  | "weather"
  | "garden"
  | "dashboard"
  | "sources"
  | "pipeline"
  | "decision"
  | "images"
  | "beauty";

export type PlanetZoneId = "knowledge" | "companion" | "studio" | "sanctuary";
export type PlanetThemePreset = "terra" | "aurora" | "solar" | "nebula";

export interface FeatureItem {
  id: string;
  href: string;
  label: string;
  shortLabel: string;
  desc: string;
  icon: FeatureIconKey;
  isBuddy?: boolean;
}

export interface PlanetZone {
  id: PlanetZoneId;
  name: string;
  subtitle: string;
  theme: PlanetThemePreset;
  accent: string;
  glow: string;
  features: FeatureItem[];
}

export const BUDDY_FEATURE: FeatureItem = {
  id: "buddy",
  href: "/buddy",
  label: "黑底小析 · 全屏语音对话",
  shortLabel: "小析对话",
  desc: "灵动 OLED 表情陪伴 + 「你好小析」语音唤醒对话",
  icon: "buddy",
  isBuddy: true,
};

export const KNOWLEDGE_FEATURES: FeatureItem[] = [
  {
    id: "dashboard",
    href: "/dashboard",
    label: "个人工作台总览",
    shortLabel: "总览空间",
    desc: "一站式查看学习数据、快捷入口与最近编译记录",
    icon: "dashboard",
  },
  {
    id: "sources",
    href: "/sources",
    label: "多平台学习应用中心",
    shortLabel: "学习应用",
    desc: "按需扫码连接 B 站，并拓展小红书、抖音、中国大学 MOOC、知乎学习源",
    icon: "sources",
  },
  {
    id: "compile",
    href: "/compile",
    label: "视频编译",
    shortLabel: "视频编译",
    desc: "导入视频并编译写入共享知识库",
    icon: "compile",
  },
  {
    id: "graph",
    href: "/graph",
    label: "知识图谱",
    shortLabel: "知识图谱",
    desc: "浏览 2D 知识树与 3D 关系网络",
    icon: "graph",
  },
  {
    id: "qa",
    href: "/qa",
    label: "知识检索与问答",
    shortLabel: "检索问答",
    desc: "跨视频语义检索与带时间戳证据答疑",
    icon: "qa",
  },
  {
    id: "library",
    href: "/library",
    label: "收藏整理与学习记忆",
    shortLabel: "整理记忆",
    desc: "收藏分类、记忆轨迹与 6 维学习画像",
    icon: "library",
  },
];

export const COMPANION_FEATURES: FeatureItem[] = [
  BUDDY_FEATURE,
  {
    id: "plan",
    href: "/plan",
    label: "学习规划与复习",
    shortLabel: "规划复习",
    desc: "今日遗忘曲线复习与依赖学习路径",
    icon: "plan",
  },
  {
    id: "quiz",
    href: "/quiz",
    label: "知识自测",
    shortLabel: "知识自测",
    desc: "概念辨析挑战与错题视频靶向补学",
    icon: "quiz",
  },
  {
    id: "proactive",
    href: "/proactive",
    label: "主动伴学中心",
    shortLabel: "主动伴学",
    desc: "结合时段、记忆强度与画像的主动行动推荐",
    icon: "proactive",
  },
  {
    id: "harmony",
    href: "/harmony",
    label: "鸿蒙全场景协同",
    shortLabel: "鸿蒙多端",
    desc: "手机、平板、手表、耳机、智慧屏五端元服务卡片",
    icon: "harmony",
  },
  {
    id: "pipeline",
    href: "/agent-pipeline",
    label: "Agent 编排管线",
    shortLabel: "Agent 管线",
    desc: "Sense → Decide → Act 全域上下文实时推理可视化",
    icon: "pipeline",
  },
  {
    id: "decision",
    href: "/decision",
    label: "AI 智慧决策引擎",
    shortLabel: "智慧决策",
    desc: "结合时间、天气、学习进度与情绪的多维主动建议",
    icon: "decision",
  },
];

export const CREATION_FEATURES: FeatureItem[] = [
  {
    id: "studio-ppt",
    href: "/studio?tab=ppt",
    label: "知识 PPT 工坊",
    shortLabel: "PPT 工坊",
    desc: "基于共享知识库生成结构化演示文稿大纲与讲义",
    icon: "ppt",
  },
  {
    id: "studio-charts",
    href: "/studio?tab=charts",
    label: "数据图表画室",
    shortLabel: "图表画室",
    desc: "一键导入 6 维画像或主题分布并生成矢量图表",
    icon: "charts",
  },
  {
    id: "studio-lit",
    href: "/studio?tab=literature",
    label: "论文与资料精读",
    shortLabel: "文献精读",
    desc: "提炼文章论点、对比知识库并生成思考题",
    icon: "literature",
  },
  {
    id: "studio-images",
    href: "/studio?tab=images",
    label: "视觉海报与配图工坊",
    shortLabel: "配图工坊",
    desc: "6 大艺术风格即时生成知识海报与封面视觉图",
    icon: "images",
  },
];

export const SANCTUARY_FEATURES: FeatureItem[] = [
  {
    id: "sanctuary",
    href: "/sanctuary",
    label: "情绪树洞",
    shortLabel: "情绪树洞",
    desc: "心情打卡、暖心陪伴对话与 4-7-8 专注呼吸",
    icon: "sanctuary",
  },
  {
    id: "weather",
    href: "/weather",
    label: "学习气象站",
    shortLabel: "学习气象",
    desc: "实时天气感知、校园穿搭与今日学习节奏建议",
    icon: "weather",
  },
  {
    id: "garden",
    href: "/garden",
    label: "3D 知识花园",
    shortLabel: "知识花园",
    desc: "知识节点化作 3D 浮空绿洲树影、水晶花与萤火虫",
    icon: "garden",
  },
  {
    id: "beauty",
    href: "/beauty",
    label: "美美形象空间",
    shortLabel: "美美空间",
    desc: "个人形象档案、天气感知穿搭、AI 妆容与实时相机分析",
    icon: "beauty",
  },
];

export const PLANET_ZONES: PlanetZone[] = [
  {
    id: "knowledge",
    name: "知识探索星",
    subtitle: "总览空间 · 视频编译 · 3D 图谱 · 证据问答 · 整理画像",
    theme: "terra",
    accent: "#38bdf8",
    glow: "rgba(56, 189, 248, 0.45)",
    features: KNOWLEDGE_FEATURES,
  },
  {
    id: "companion",
    name: "智学伴行星",
    subtitle: "语音小析 · 复习规划 · 自测补学 · 伴学与决策管线 · 鸿蒙多端",
    theme: "aurora",
    accent: "#34d399",
    glow: "rgba(52, 211, 153, 0.45)",
    features: COMPANION_FEATURES,
  },
  {
    id: "studio",
    name: "高效创作星",
    subtitle: "知识 PPT 工坊 · 数据图表画室 · 资料文献精读 · 配图工坊",
    theme: "solar",
    accent: "#fbbf24",
    glow: "rgba(251, 191, 36, 0.45)",
    features: CREATION_FEATURES,
  },
  {
    id: "sanctuary",
    name: "身心栖息星",
    subtitle: "情绪树洞 · 学习气象 · 3D 知识花园 · 美美空间",
    theme: "nebula",
    accent: "#c084fc",
    glow: "rgba(192, 132, 252, 0.45)",
    features: SANCTUARY_FEATURES,
  },
];

// 兼容既有导入
export const STUDIO_FEATURES: FeatureItem[] = [
  ...KNOWLEDGE_FEATURES,
  ...COMPANION_FEATURES.filter((f) => !f.isBuddy),
];

export const ALL_DOCK_FEATURES: FeatureItem[] = PLANET_ZONES.flatMap((z) => z.features);

export function findZoneByPath(pathname: string): PlanetZoneId {
  const clean = (pathname || "").split("?")[0];
  if (clean.startsWith("/studio")) return "studio";
  if (
    clean.startsWith("/buddy") ||
    clean.startsWith("/plan") ||
    clean.startsWith("/quiz") ||
    clean.startsWith("/proactive") ||
    clean.startsWith("/harmony") ||
    clean.startsWith("/agent-pipeline") ||
    clean.startsWith("/decision")
  ) {
    return "companion";
  }
  if (
    clean.startsWith("/sanctuary") ||
    clean.startsWith("/weather") ||
    clean.startsWith("/garden") ||
    clean.startsWith("/beauty")
  ) {
    return "sanctuary";
  }
  return "knowledge";
}

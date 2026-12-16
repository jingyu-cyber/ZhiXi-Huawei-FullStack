/**
 * 语音唤醒词匹配（纯函数，无依赖，可用 Node 自带测试运行）
 * 唤醒说法：「你好小析」「你好知析」「小析小析」
 * 「析」是生僻字，浏览器识别常写成同音字，因此名字部分做同音容错。
 */

import type { PlanetZoneId } from "@/lib/features";

/** 去掉空白与常见标点并转小写 */
export function normalize(text: string): string {
  return text.toLowerCase().replace(/[\s，。！？、；：“”‘’（）…～~,.!?;:"'()\-—]/g, "");
}

// 「小析」「知析」里「析」的常见同音/近音误识别
const XI = "析溪希西夕息惜吸锡犀熙昔晰稀悉";
const GREETING = "(?:你好|您好|哈喽|哈啰|嗨|嘿|hello|hi)";
const XIAO_NAME = `小[${XI}]`;
const ZHI_NAME = `[知之只至芝织][${XI}]`;

const WAKE_AFTER_GREETING = new RegExp(`${GREETING}(?:${XIAO_NAME}|${ZHI_NAME})`);
const WAKE_REPEATED_NAME = new RegExp(`(?:${XIAO_NAME}){2}`);

export interface WakeMatch {
  matched: boolean;
  /** 唤醒词之后紧跟着说的内容（已归一化），没有则为空串 */
  rest: string;
}

/** 判断一段识别文本是否包含唤醒词 */
export function matchWake(raw: string): WakeMatch {
  const text = normalize(raw);
  let best: { index: number; length: number } | null = null;
  for (const re of [WAKE_AFTER_GREETING, WAKE_REPEATED_NAME]) {
    const m = re.exec(text);
    if (m && (best === null || m.index < best.index)) best = { index: m.index, length: m[0].length };
  }
  if (!best) return { matched: false, rest: "" };
  return { matched: true, rest: text.slice(best.index + best.length) };
}

export const WAKE_REPLIES = ["你好", "我在", "咋了呀", "来啦", "在呢，你说"];

/** 随机挑一句唤醒回复，random 可注入以便测试 */
export function pickWakeReply(random: () => number = Math.random): string {
  const i = Math.min(WAKE_REPLIES.length - 1, Math.floor(random() * WAKE_REPLIES.length));
  return WAKE_REPLIES[i];
}

// ==================== 语音指令解析 ====================

export interface NavTarget {
  href: string;
  label: string;
  aliases: string[];
}

/** 可语音打开的页面（与悬浮功能球路由保持一致） */
export const NAV_TARGETS: NavTarget[] = [
  { href: "/buddy", label: "黑底小析", aliases: ["黑底小析", "小析", "首页", "待机", "陪伴"] },
  { href: "/graph", label: "知识图谱", aliases: ["知识图谱", "知识树", "图谱"] },
  { href: "/compile", label: "视频编译", aliases: ["视频编译", "工作台", "编译"] },
  { href: "/qa", label: "知识检索与问答", aliases: ["知识检索与问答", "知识检索", "知识问答", "知识智能体", "智能体", "搜索", "问答"] },
  { href: "/plan", label: "学习规划与复习", aliases: ["学习规划与复习", "学习规划", "学习路径", "学习路线", "复习"] },
  { href: "/quiz", label: "知识自测", aliases: ["知识自测", "知识对战", "自测", "对战"] },
  { href: "/library", label: "收藏整理与学习记忆", aliases: ["收藏整理与学习记忆", "收藏整理中心", "收藏整理", "整理中心", "学习记忆", "记忆", "学习画像"] },
  { href: "/proactive", label: "主动伴学", aliases: ["主动伴学", "主动服务", "伴学中心"] },
  { href: "/sources", label: "学习应用", aliases: ["学习应用", "学习平台", "多平台", "b站", "小红书", "抖音", "慕课", "mooc"] },
  { href: "/harmony", label: "鸿蒙全场景", aliases: ["鸿蒙全场景", "鸿蒙多端", "鸿蒙", "全场景"] },
  { href: "/studio", label: "智创工坊", aliases: ["智创工坊", "工作区", "创作工坊"] },
  { href: "/studio?tab=ppt", label: "PPT工坊", aliases: ["ppt工坊", "ppt", "演示文稿", "幻灯片", "做ppt"] },
  { href: "/studio?tab=charts", label: "图表画室", aliases: ["图表画室", "数据图表"] },
  { href: "/studio?tab=literature", label: "文献精读", aliases: ["文献精读", "论文精读"] },
  { href: "/sanctuary", label: "情绪树洞", aliases: ["情绪树洞", "心理树洞", "树洞"] },
  { href: "/weather", label: "学习气象", aliases: ["学习气象站", "学习气象", "天气"] },
  { href: "/garden", label: "3D知识花园", aliases: ["知识花园", "3d花园", "小家", "花园"] },
  { href: "/dashboard", label: "总览空间", aliases: ["总览空间", "工作台总览", "仪表盘", "工作台首页"] },
  { href: "/agent-pipeline", label: "Agent编排管线", aliases: ["agent管线", "编排管线", "智能体流程", "agent流程"] },
  { href: "/decision", label: "智慧决策引擎", aliases: ["智慧决策", "决策引擎", "决策"] },
  { href: "/studio?tab=images", label: "配图工坊", aliases: ["配图工坊", "图片生成", "知识海报", "视觉海报"] },
  { href: "/beauty", label: "美美空间", aliases: ["美美空间", "美美", "穿搭", "妆容分析", "形象管理"] },
];

export interface PlanetNavTarget {
  zoneId: PlanetZoneId;
  label: string;
  aliases: string[];
}

/** 可直接唤醒展开的 4 大 3D 功能星球 */
export const PLANET_TARGETS: PlanetNavTarget[] = [
  { zoneId: "knowledge", label: "知识探索星", aliases: ["知识探索星", "知识探索星球", "知识星球"] },
  { zoneId: "companion", label: "智学伴行星", aliases: ["智学伴行星", "智学伴行", "伴行星球", "伴学星球"] },
  { zoneId: "studio", label: "高效创作星", aliases: ["高效创作星", "创作星球", "智创星球"] },
  { zoneId: "sanctuary", label: "身心栖息星", aliases: ["身心栖息星", "栖息星球", "休息星球"] },
];

/** 精细子区块直达指令（不改变既有 NAV_TARGETS 默认路径，确保向后兼容） */
export const SECTION_TARGETS: NavTarget[] = [
  { href: "/plan?tab=review", label: "间隔重复复习", aliases: ["复习区块", "复习空间", "间隔重复复习"] },
  { href: "/plan?tab=path", label: "学习路径规划", aliases: ["学习路径规划", "规划路径"] },
  { href: "/library?tab=memory", label: "学习记忆库", aliases: ["学习记忆库", "记忆库", "艾宾浩斯记忆"] },
  { href: "/library?tab=profile", label: "学习画像", aliases: ["学习画像详情", "个人学习画像"] },
];

export type VoiceCommand =
  | { kind: "open_planet"; zoneId: PlanetZoneId; label: string }
  | { kind: "navigate"; href: string; label: string }
  | {
      kind: "action";
      targetPath: string;
      href: string;
      action: string;
      payload?: Record<string, string>;
      label: string;
    }
  | { kind: "back" }
  | { kind: "mute"; muted: boolean }
  | { kind: "search"; query: string }
  | { kind: "due" }
  | { kind: "ask"; question: string }
  | { kind: "none" };

const POLITE = "(?:请|麻烦|帮我|帮忙|给我|立刻|马上|直接)*";
const OPEN_VERB = "(?:打开|进入|前往|跳转到|切换到|转到|回到|去|开启|展开|调出)";
const NAV_RE = new RegExp(`^${POLITE}${OPEN_VERB}(?:一下)?(.+?)(?:页面|页|界面)?$`);
const REVIEW_START_RE = new RegExp(`^${POLITE}(?:开始|去|开启|打开|进入)(?:我的|今日)?复习(?:吧|呀|了)?$`);
const SEARCH_RE = new RegExp(`^${POLITE}(?:搜索|搜一下|搜|查找|查一下|查询|检索)(?:一下)?(.*)$`);
const DUE_RE = /复习.*(几个|多少|数量|哪些|什么)|(几个|多少|哪些|什么).*复习|待复习|要复习|需要复习/;
const FILLER_RE = /^[嗯啊哦呃哈唉额呀吧]+$/;

const BACK_RE = new RegExp(`^${POLITE}(?:返回上一页|回到上一页|回上一页|返回上页|回到刚才|后退一页|退回上一页)(?:吧|呀)?$`);
const MUTE_ON_RE = new RegExp(`^${POLITE}(?:开启静音|设为静音|静音|关闭语音|闭嘴|不要说话)(?:吧|呀)?$`);
const MUTE_OFF_RE = new RegExp(`^${POLITE}(?:取消静音|关闭静音|打开语音|开启语音|恢复语音)(?:吧|呀)?$`);

const PPT_GEN_RE = new RegExp(
  `^${POLITE}(?:制作|生成|做|写|来)(?:一份|一个|一下)?(?:关于)?(.+?)(?:的)?(?:ppt|幻灯片|演示文稿)$`,
  "i"
);
const CHART_3D_RE = /(?:画|绘制|生成|打开|切换)(?:一个|一下)?(?:3d|三维)(?:函数|曲面|坐标|数据)?(?:图|图表)?/i;
const CHART_2D_RE = new RegExp(
  `^${POLITE}(?:画|绘制|生成)(?:一个|一下)?(.+?)(?:的)?(?:二维|2d)?函数(?:坐标)?图$`,
  "i"
);
const LIT_SAMPLE_RE = new RegExp(`^${POLITE}(?:载入|加载|精读|分析)(?:一下)?示例(?:文献|论文)$`);
const POSTER_GEN_RE = new RegExp(
  `^${POLITE}(?:画|绘制|生成|制作|来)(?:一张|一幅|个|一下)?(?:关于)?(.+?)(?:的)?(?:海报|配图|视觉海报)$`
);
const QA_ASK_RE = new RegExp(`^${POLITE}(?:在|去)?(?:知识库|证据)(?:里)?(?:问|提问|查问)(?:一下)?[:：]?(.+)$`);
const GRAPH_3D_RE = new RegExp(`^${POLITE}${OPEN_VERB}?(?:3d|三维)(?:知识)?图谱$`, "i");
const OPEN_IMPORT_RE = new RegExp(`^${POLITE}(?:打开导入链接|导入学习链接|导入视频链接|粘贴链接导入)$`);
const OPEN_CLIP_RE = new RegExp(`^${POLITE}(?:打开剪藏|打开文本剪藏|文字剪藏入库|打开截图ocr|截图ocr入库)$`, "i");
const PLAN_PATH_RE = new RegExp(`^${POLITE}(?:规划|生成|制定)(?:一下)?(?:关于)?(.+?)(?:的)?学习(?:路径|路线)$`);
const DECISION_RE = new RegExp(`^${POLITE}(?:智慧决策|决策分析|帮我决策|帮我决定)[:：]?(.+)$`);
const PIPELINE_RUN_RE = new RegExp(`^${POLITE}(?:运行|启动|执行|跑一下)(?:agent)?(?:编排)?管线$|^${POLITE}运行编排$`, "i");
const HARMONY_PAIR_RE = new RegExp(`^${POLITE}(?:生成|创建)(?:一下)?(?:鸿蒙)?(?:真机)?(?:配对码|同步二维码)$`);
const WEATHER_CITY_RE = new RegExp(`^${POLITE}(?:查|看|查询|查一下|看看)(?:一下)?([\\u4e00-\\u9fa5]{2,8})(?:市)?(?:的)?(?:今日|今天)?天气$`);
const GARDEN_WATER_RE = new RegExp(`^${POLITE}(?:去|到|给)?(?:知识)?花园(?:里)?浇(?:一下)?水$`);
const GARDEN_FERTILIZE_RE = new RegExp(`^${POLITE}(?:去|到|给)?(?:知识)?花园(?:里)?施(?:一下)?肥$`);
const SANCTUARY_MOOD_RE = new RegExp(`^${POLITE}(?:向|在|跟)(?:情绪)?树洞(?:倾诉|说|吐槽)[:：]?(.*)$`);
const BEAUTY_AI_RE = new RegExp(`^${POLITE}(?:ai|智能)?(?:推荐|搜一下|搜索)?(?:今日)?(?:穿搭|妆容|造型)(?:教程)?$`, "i");

function makeAction(
  targetPath: string,
  href: string,
  action: string,
  label: string,
  payload?: Record<string, string>
): VoiceCommand {
  return { kind: "action", targetPath, href, action, label, payload };
}

/** 按「本地控制/跨页精确动作 > 开启复习/打开星球 > 打开页面 > 查待复习 > 搜索 > 提问」的优先级解析一句话 */
export function parseCommand(raw: string): VoiceCommand {
  const trimmed = (raw || "").trim();
  const text = normalize(trimmed);
  if (text.length < 2 || FILLER_RE.test(text)) return { kind: "none" };

  if (BACK_RE.test(text)) return { kind: "back" };
  if (MUTE_ON_RE.test(text)) return { kind: "mute", muted: true };
  if (MUTE_OFF_RE.test(text)) return { kind: "mute", muted: false };

  // 1) 具体页面内自动执行动作（切页 + 填参并直接触发）
  if (GARDEN_WATER_RE.test(text)) {
    return makeAction("/garden", "/garden?action=water", "water", "给知识花园浇水");
  }
  if (GARDEN_FERTILIZE_RE.test(text)) {
    return makeAction("/garden", "/garden?action=fertilize", "fertilize", "给知识花园施肥");
  }

  const weatherMatch = WEATHER_CITY_RE.exec(text);
  if (weatherMatch) {
    const city = weatherMatch[1].replace(/的$/, "").trim();
    if (city && !["今天", "今日", "现在", "我的"].includes(city)) {
      return makeAction(
        "/weather",
        `/weather?city=${encodeURIComponent(city)}`,
        "set_city",
        `查看${city}学习气象`,
        { city }
      );
    }
  }

  if (GRAPH_3D_RE.test(text)) {
    return makeAction("/graph", "/graph?view=3d", "view_3d", "打开 3D 知识图谱");
  }
  if (OPEN_IMPORT_RE.test(text)) {
    return makeAction("/compile", "/compile?import=1", "open_import", "打开链接导入弹窗");
  }
  if (OPEN_CLIP_RE.test(text)) {
    return makeAction("/sources", "/sources?clip=1", "open_clip", "打开正文剪藏与 OCR 弹窗");
  }
  if (PIPELINE_RUN_RE.test(text)) {
    return makeAction("/agent-pipeline", "/agent-pipeline?auto=1", "run_pipeline", "运行 Agent 编排管线");
  }
  if (HARMONY_PAIR_RE.test(text)) {
    return makeAction("/harmony", "/harmony?pair=1", "create_pair", "生成鸿蒙真机配对码");
  }
  if (LIT_SAMPLE_RE.test(text)) {
    return makeAction("/studio", "/studio?tab=literature&auto=1", "load_sample_literature", "载入示例文献并精读");
  }
  if (CHART_3D_RE.test(text)) {
    return makeAction("/studio", "/studio?tab=charts&mode=3d&auto=1", "chart_surface3d", "绘制 3D 交互曲面图");
  }

  const chart2dMatch = CHART_2D_RE.exec(trimmed) || CHART_2D_RE.exec(text);
  if (chart2dMatch) {
    const expr = chart2dMatch[1].replace(/^(?:一下|一个)/, "").trim();
    return makeAction(
      "/studio",
      `/studio?tab=charts&expr=${encodeURIComponent(expr)}&auto=1`,
      "chart_func2d",
      `绘制 ${expr} 二维函数图`,
      { expr }
    );
  }

  const pptMatch = PPT_GEN_RE.exec(text);
  if (pptMatch) {
    const topic = pptMatch[1].replace(/^(?:关于|一下)/, "").trim();
    if (topic) {
      return makeAction(
        "/studio",
        `/studio?tab=ppt&topic=${encodeURIComponent(topic)}&auto=1`,
        "generate_ppt",
        `生成「${topic}」PPT`,
        { topic }
      );
    }
  }

  const posterMatch = POSTER_GEN_RE.exec(text);
  if (posterMatch) {
    const prompt = posterMatch[1].replace(/^(?:关于|一下)/, "").trim();
    if (prompt) {
      return makeAction(
        "/studio",
        `/studio?tab=images&prompt=${encodeURIComponent(prompt)}&auto=1`,
        "generate_poster",
        `生成「${prompt}」海报`,
        { prompt }
      );
    }
  }

  const qaMatch = QA_ASK_RE.exec(trimmed);
  if (qaMatch && qaMatch[1].trim()) {
    const q = qaMatch[1].trim();
    return makeAction("/qa", `/qa?tab=ask&question=${encodeURIComponent(q)}&auto=1`, "qa_ask", `知识库问答：${q}`, {
      question: q,
    });
  }

  const pathMatch = PLAN_PATH_RE.exec(text);
  if (pathMatch && pathMatch[1].trim()) {
    const target = pathMatch[1].replace(/^(?:关于|一下)/, "").trim();
    return makeAction(
      "/plan",
      `/plan?tab=path&target=${encodeURIComponent(target)}&auto=1`,
      "generate_path",
      `规划「${target}」学习路径`,
      { target }
    );
  }

  const decMatch = DECISION_RE.exec(trimmed);
  if (decMatch && decMatch[1].trim()) {
    const q = decMatch[1].trim();
    return makeAction(
      "/decision",
      `/decision?question=${encodeURIComponent(q)}&auto=1`,
      "run_decision",
      `智慧决策分析`,
      { question: q }
    );
  }

  const moodMatch = SANCTUARY_MOOD_RE.exec(trimmed);
  if (moodMatch && moodMatch[1].trim()) {
    const moodText = moodMatch[1].trim();
    return makeAction(
      "/sanctuary",
      `/sanctuary?text=${encodeURIComponent(moodText)}&auto=1`,
      "send_mood",
      "向情绪树洞倾诉",
      { text: moodText }
    );
  }

  if (BEAUTY_AI_RE.test(text) && !NAV_RE.test(text)) {
    return makeAction("/beauty", "/beauty?tab=ai&auto=1", "smart_recommend", "AI 智能推荐穿搭与教程");
  }

  if (REVIEW_START_RE.test(text)) {
    return { kind: "navigate", href: "/plan?tab=review", label: "间隔重复复习" };
  }

  const nav = NAV_RE.exec(text);
  if (nav) {
    const spoken = nav[1];
    const planetHit = PLANET_TARGETS.flatMap((p) => p.aliases.map((alias) => ({ p, alias })))
      .filter(({ alias }) => spoken.includes(normalize(alias)))
      .sort((a, b) => b.alias.length - a.alias.length)[0];
    if (planetHit) {
      return { kind: "open_planet", zoneId: planetHit.p.zoneId, label: planetHit.p.label };
    }

    const sectionHit = SECTION_TARGETS.flatMap((t) => t.aliases.map((alias) => ({ t, alias })))
      .filter(({ alias }) => spoken.includes(normalize(alias)))
      .sort((a, b) => b.alias.length - a.alias.length)[0];
    if (sectionHit) {
      return { kind: "navigate", href: sectionHit.t.href, label: sectionHit.t.label };
    }

    const hit = NAV_TARGETS.flatMap((t) => t.aliases.map((alias) => ({ t, alias })))
      .filter(({ alias }) => spoken.includes(alias))
      .sort((a, b) => b.alias.length - a.alias.length)[0];
    if (hit) return { kind: "navigate", href: hit.t.href, label: hit.t.label };
  }

  if (DUE_RE.test(text)) return { kind: "due" };

  const search = SEARCH_RE.exec(text);
  if (search) {
    const query = search[1].trim();
    if (query) return { kind: "search", query };
    return { kind: "navigate", href: "/qa", label: "知识检索与问答" };
  }

  return { kind: "ask", question: trimmed };
}

/** 把 Markdown 回答整理成适合朗读的短文本（去符号、去引用角标，并在句末截断） */
export function cleanForSpeech(markdown: string, maxChars = 160): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\d+\]/g, "")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s*[-+*]\s+/gm, "")
    .replace(/(\*\*|__|~~|\*|_)/g, "")
    .replace(/[#>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const end = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？"), cut.lastIndexOf("；"));
  return end >= 20 ? cut.slice(0, end + 1) : cut;
}

export const COMPILE_STEPS = [
  "获取字幕",
  "语音/文本处理",
  "语义分段",
  "概念抽取",
  "写入知识库",
] as const;

export const ERROR_CODE_HINTS: Record<string, string> = {
  LLM_NOT_CONFIGURED: "尚未配置可用的大模型 API Key",
  NO_TRANSCRIPT_AVAILABLE: "该视频未提供可用字幕或语音转写内容",
  NO_EXTRACTABLE_CONTENT: "将自动结合标题、简介与多引擎重试抽取知识点",
  DURATION_EXCEEDED: "多集课程请点击左侧展开箭头，选择单个分集进行编译",
  LLM_INVOKE_FAILED: "大模型调用失败，请检查网络或配额后重试",
  EMPTY_CONCEPTS_EXTRACTED: "未提取到有效知识点，可尝试重新编译",
};

/**
 * 根据后端阶段枚举、进度文案与数值，映射当前所处的 5 阶段索引（0..4）。
 */
export function resolveCompileStepIndex(
  stage?: string,
  progress?: number,
  message?: string
): number {
  const s = (stage || "").trim().toLowerCase();
  if (s === "completed") return 4;
  if (s === "extracting_graph" || s === "extracting_concepts") return 3;
  if (s === "segmenting" || s === "chunking") return 2;
  if (s === "transcribing_asr" || s === "extracting_frames") return 1;
  if (s === "queued" || s === "fetching_subtitle") return 0;

  const msg = (message || "").trim();
  if (msg) {
    if (/写入|入库|完成|知识树/.test(msg)) return 4;
    if (/概念|抽取|关系|llm|图谱/i.test(msg)) return 3;
    if (/分段|切片|时间轴/.test(msg)) return 2;
    if (/语音|转写|识别|asr|关键帧|ocr|文本/i.test(msg)) return 1;
    if (/字幕|下载|获取|排队|准备/.test(msg)) return 0;
  }

  const raw = Number(progress) || 0;
  const ratio = raw > 1 ? raw / 100 : raw;
  if (ratio >= 0.85) return 4;
  if (ratio >= 0.6) return 3;
  if (ratio >= 0.4) return 2;
  if (ratio >= 0.2) return 1;
  return 0;
}

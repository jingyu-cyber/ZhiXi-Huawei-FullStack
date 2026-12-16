import type { EvidenceAnswer, GroundingStatus } from "./api";

export type CitationSegment =
  | { type: "text"; text: string }
  | { type: "ref"; index: number };

const CITE_RE = /\[(\d+)\](?!\()/g;

/**
 * 将回答正文中的 [1][2] 拆分解析为文本与引用角标片段，
 * 同时避免误伤 Markdown 链接 [标题](url)。
 */
export function parseCitationSegments(text: string): CitationSegment[] {
  if (!text) return [];
  const out: CitationSegment[] = [];
  let lastIndex = 0;
  CITE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CITE_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push({ type: "text", text: text.slice(lastIndex, match.index) });
    }
    const num = Number(match[1]);
    if (Number.isInteger(num) && num > 0) {
      out.push({ type: "ref", index: num });
    } else {
      out.push({ type: "text", text: match[0] });
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    out.push({ type: "text", text: text.slice(lastIndex) });
  }
  return out;
}

/** 将文本中的 [1] 转为 Markdown 内部锚点链接，配合 ReactMarkdown 渲染可点击角标 */
export function linkifyCitations(text: string): string {
  return parseCitationSegments(text)
    .map((seg) => (seg.type === "ref" ? `[${seg.index}](#zhixi-cite-${seg.index})` : seg.text))
    .join("");
}

/** 根据后端字段或真实证据条数如实判定依据可信度等级 */
export function resolveGroundingStatus(
  data: Pick<EvidenceAnswer, "grounding_status" | "evidence">
): GroundingStatus {
  if (data.grounding_status) return data.grounding_status;
  const count = Array.isArray(data.evidence) ? data.evidence.length : 0;
  if (count >= 2) return "grounded";
  if (count === 1) return "partial_supplement";
  return "insufficient";
}

export const GROUNDING_META: Record<
  GroundingStatus,
  { label: string; hint: string; tone: "green" | "amber" | "gray" }
> = {
  grounded: {
    label: "资料确证",
    hint: "以下回答由多条视频原片证据直接支撑，点击角标可跳播核验",
    tone: "green",
  },
  partial_supplement: {
    label: "部分支撑",
    hint: "已关联知识库已有条目，并由盘古大模型补充完整原理解析",
    tone: "amber",
  },
  insufficient: {
    label: "盘古通识直答",
    hint: "当前知识库暂未收录该主题原片，以下由华为云盘古大模型结合你的学习背景提供完整解析",
    tone: "gray",
  },
};

export function formatSeconds(sec?: number | null): string {
  const s = Math.max(0, Math.floor(sec ?? 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

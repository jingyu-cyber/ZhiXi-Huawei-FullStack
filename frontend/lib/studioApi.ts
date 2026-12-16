/**
 * 智创工坊 V2 专用前端 API 封装（独立文件，与核心 api.ts 零冲突）
 */
import { API_BASE_URL } from "./api";

export type PptLayoutType = "cover" | "flow" | "columns" | "metrics" | "timeline" | "summary";

export interface StructuredPptSlide {
  title: string;
  layout: PptLayoutType | string;
  subtitle: string;
  bullets: string[];
  diagram_nodes: Array<{ label: string; desc?: string }>;
  visual_prompt?: string;
  visual_svg?: string;
  speaker_notes?: string;
}

export interface StudioPptV2Response {
  ok: boolean;
  title: string;
  subtitle: string;
  slides: StructuredPptSlide[];
  markdown: string;
  slides_count: number;
  matched_nodes: number;
  provider: string;
  model: string;
}

export interface StudioLiteratureUploadResponse {
  ok: boolean;
  doc_id: number;
  title: string;
  filename: string;
  file_type: string;
  char_count: number;
  page_count: number;
  text: string;
}

export interface LiteratureDocSummary {
  id: number;
  title: string;
  filename?: string | null;
  file_type: string;
  char_count: number;
  has_summary: boolean;
  message_count: number;
  updated_at: string;
}

export interface LiteratureChatTurn {
  id: number;
  role: "user" | "assistant";
  content: string;
  mode: string;
  created_at: string;
}

export interface StudioLiteratureV2Response {
  ok: boolean;
  doc_id: number;
  title: string;
  analysis: string;
  provider: string;
  model: string;
}

export interface StudioLiteratureChatResponse {
  ok: boolean;
  doc_id: number;
  title: string;
  reply: string;
  mode: string;
  provider: string;
  model: string;
  messages: LiteratureChatTurn[];
}

export interface StudioPosterV2Payload {
  title: string;
  prompt: string;
  style: string;
  ratio: "16:9" | "1:1" | "3:4";
  session_id?: string | null;
  show_text_overlay?: boolean;
  engine_mode?: "auto" | "diffusion" | "svg";
  custom_image_api_key?: string;
  custom_image_base_url?: string;
  custom_image_model?: string;
}

export interface StudioPosterV2Response {
  ok: boolean;
  engine: "diffusion" | "huawei-pangu-svg" | "llm-svg";
  model: string;
  provider: string;
  svg?: string | null;
  data_url: string;
  enhanced_prompt: string;
  width: number;
  height: number;
}

async function studioJson<T>(path: string, init: RequestInit = {}, timeoutMs = 60000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init.headers || {}),
      },
      signal: controller.signal,
    });
    if (!resp.ok) {
      let msg = `HTTP ${resp.status}`;
      try {
        const err = await resp.json();
        msg = err.detail || msg;
      } catch {
        // keep status text
      }
      throw new Error(msg);
    }
    return (await resp.json()) as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error(`请求超时（>${Math.round(timeoutMs / 1000)}s），请重试`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export const studioV2Api = {
  generatePpt: (payload: {
    topic: string;
    slide_count: 6 | 8 | 10;
    style: "课程复盘" | "学术答辩" | "技术分享";
    session_id?: string | null;
    use_kb?: boolean;
    with_visuals?: boolean;
  }) =>
    studioJson<StudioPptV2Response>(
      "/studio/ppt",
      {
        method: "POST",
        body: JSON.stringify({
          ...payload,
          session_id: payload.session_id || undefined,
        }),
      },
      65000
    ),

  exportPptx: async (payload: {
    title: string;
    subtitle: string;
    theme: "forest" | "cosmos" | "amber";
    slides: StructuredPptSlide[];
  }): Promise<void> => {
    const resp = await fetch(`${API_BASE_URL}/studio/ppt/export-pptx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      throw new Error(`导出 .pptx 失败 (HTTP ${resp.status})`);
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(payload.title || "zhixi-slides").trim()}.pptx`;
    a.click();
    URL.revokeObjectURL(url);
  },

  uploadLiteratureFile: async (
    file: File,
    sessionId?: string | null
  ): Promise<StudioLiteratureUploadResponse> => {
    const form = new FormData();
    form.append("file", file);
    if (sessionId) form.append("session_id", sessionId);
    const resp = await fetch(`${API_BASE_URL}/studio/literature/upload`, {
      method: "POST",
      body: form,
    });
    if (!resp.ok) {
      let msg = `文件解析失败 (HTTP ${resp.status})`;
      try {
        const err = await resp.json();
        msg = err.detail || msg;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    return (await resp.json()) as StudioLiteratureUploadResponse;
  },

  listLiteratureDocs: (sessionId?: string | null) =>
    studioJson<{ ok: boolean; docs: LiteratureDocSummary[] }>(
      `/studio/literature/docs${sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : ""}`
    ),

  getLiteratureMessages: (docId: number, sessionId?: string | null) =>
    studioJson<{
      ok: boolean;
      doc: { id: number; title: string; filename?: string; file_type: string; content: string; summary: string };
      messages: LiteratureChatTurn[];
    }>(
      `/studio/literature/docs/${docId}/messages${sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : ""}`
    ),

  deleteLiteratureDoc: (docId: number, sessionId?: string | null) =>
    studioJson<{ ok: boolean }>(
      `/studio/literature/docs/${docId}${sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : ""}`,
      { method: "DELETE" }
    ),

  analyzeLiterature: (payload: {
    text: string;
    mode: string;
    session_id?: string | null;
    doc_id?: number | null;
    title?: string;
    use_kb?: boolean;
  }) =>
    studioJson<StudioLiteratureV2Response>(
      "/studio/literature",
      {
        method: "POST",
        body: JSON.stringify({
          ...payload,
          session_id: payload.session_id || undefined,
          doc_id: payload.doc_id || undefined,
        }),
      },
      65000
    ),

  chatLiterature: (payload: {
    doc_id?: number | null;
    title?: string;
    text?: string;
    message: string;
    tutor_mode: "qa" | "socratic" | "simplify" | "quiz";
    session_id?: string | null;
  }) =>
    studioJson<StudioLiteratureChatResponse>(
      "/studio/literature/chat",
      {
        method: "POST",
        body: JSON.stringify({
          ...payload,
          session_id: payload.session_id || undefined,
          doc_id: payload.doc_id || undefined,
        }),
      },
      65000
    ),

  polishPrompt: (payload: { prompt: string; style: string }) =>
    studioJson<{ ok: boolean; polished: string; provider: string; model: string }>(
      "/studio/polish-prompt",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      30000
    ),

  generatePoster: (payload: StudioPosterV2Payload) =>
    studioJson<StudioPosterV2Response>(
      "/studio/poster",
      {
        method: "POST",
        body: JSON.stringify({
          ...payload,
          session_id: payload.session_id || undefined,
          show_text_overlay: payload.show_text_overlay ?? true,
          engine_mode: payload.engine_mode || "auto",
          custom_image_api_key: payload.custom_image_api_key?.trim() || undefined,
          custom_image_base_url: payload.custom_image_base_url?.trim() || undefined,
          custom_image_model: payload.custom_image_model?.trim() || undefined,
        }),
      },
      90000
    ),
};

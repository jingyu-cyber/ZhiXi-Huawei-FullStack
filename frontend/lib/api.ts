/**
 * API 客户端
 */

import { clearAuthSession, readAuthSession } from "./session";

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || (
  typeof window !== "undefined" && window.location.hostname !== "localhost"
    ? "/api/proxy"  // 外网访问时走 Next.js 代理
    : "http://localhost:8000"
);

// 获取 localStorage 中的 session_id
export function getSessionId(): string | null {
    return readAuthSession().sessionId;
}

// 把后端/代理返回的错误体转成能直接展示给用户的一句话，
// 避免把 {"error":"Backend unavailable","detail":"TypeError: fetch failed"} 原样渲染到页面上。
function toReadableError(raw: string, status: number): string {
    const text = (raw || "").trim();
    const fallback = status >= 500 ? "服务暂时不可用，请稍后重试" : `请求失败（${status}）`;
    if (!text) return fallback;
    // 5xx 常见于代理层/框架层返回的 HTML 或纯文本（如 "Internal Server Error"），
    // 这类内容对用户没有意义，统一给一句可读提示。
    if (status >= 500 && !text.startsWith("{")) return fallback;
    try {
        const data = JSON.parse(text) as { detail?: unknown; error?: unknown; message?: unknown };
        const detail = typeof data.detail === "string" ? data.detail.trim() : "";
        const message = typeof data.message === "string" ? data.message.trim() : "";
        const error = typeof data.error === "string" ? data.error.trim() : "";
        // 代理层的技术性 detail（fetch failed / ECONNREFUSED 等）不直接给用户看
        const technical = /TypeError|ECONNREFUSED|ECONNRESET|fetch failed|socket hang up|ETIMEDOUT/i.test(detail);
        if (detail && !technical) return detail;
        if (message) return message;
        if (error) return /backend unavailable/i.test(error) ? "服务暂时不可用，请稍后重试" : error;
        return fallback;
    } catch {
        if (status >= 500) return fallback;
        if (text.length <= 120 && !text.startsWith("{") && !text.startsWith("<")) return text;
        return fallback;
    }
}

// 通用请求函数
async function request<T>(
    endpoint: string,
    options: RequestInit = {},
    timeoutMs = 30000
): Promise<T> {
    const url = `${API_BASE_URL}${endpoint}`;

    // 超时保护，防止请求卡死
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
            "Content-Type": "application/json",
            ...options.headers,
        },
      });
      clearTimeout(timeoutId);

      // 会话失效或不存在时自动清除登录状态并通知导航
      if (
        (response.status === 401 && !endpoint.startsWith("/auth/login")) ||
        (response.status === 404 && endpoint.startsWith("/auth/session/"))
      ) {
          if (typeof window !== "undefined") {
              clearAuthSession();
              window.dispatchEvent(new CustomEvent("bilimind:session-expired"));
          }
          throw new Error("会话已过期，请重新登录");
      }

      if (!response.ok) {
          const error = await response.text();
          throw new Error(toReadableError(error, response.status));
      }

      return response.json();
    } catch (e: unknown) {
      clearTimeout(timeoutId);
      if (e instanceof Error && e.name === "AbortError") {
        throw new Error(`请求超时（${Math.round(timeoutMs / 1000)}秒），请检查网络连接`);
      }
      // 浏览器层面的网络失败（代理不可达、断网、DNS 失败）会抛 TypeError: Failed to fetch
      if (
        e instanceof TypeError &&
        /fetch|network|load failed|failed to fetch/i.test(e.message)
      ) {
        throw new Error("网络连接异常，请检查网络后重试");
      }
      throw e;
    }
}

// ==================== 类型定义 ====================

export interface QRCodeResponse {
    qrcode_key: string;
    qrcode_url: string;
    qrcode_image_base64: string;
}

export interface LoginStatusResponse {
    status: "waiting" | "scanned" | "confirmed" | "expired" | "failed";
    message: string;
    user_info?: UserInfo;
    session_id?: string;
}

export interface UserInfo {
    mid: number;
    uname: string;
    face: string;
    level?: number;
}

export interface RestoreStateResponse {
    compiled_videos: CompiledVideoItem[];
    total_compiled: number;
    collections: { bvid: string; title: string; created_at: string }[];
    total_collections: number;
    knowledge_node_count: number;
    concept_count: number;
    memory_node_count: number;
    folders: { media_id: number; title: string; media_count: number }[];
    owner_mid: number | null;
}

export interface CompiledVideoItem {
    bvid: string;
    title: string;
    duration?: number;
    owner_name?: string;
    pic_url?: string;
    extraction_status?: string;
    knowledge_node_count?: number;
    content_category?: string;
    is_processed?: boolean;
    updated_at?: string;
}

export interface FavoriteFolder {
    media_id: number;
    title: string;
    media_count: number;
    is_selected: boolean;
    is_default?: boolean;
}

export interface Video {
    bvid: string;
    title: string;
    cover?: string;
    duration?: number;
    owner?: string;
    play_count?: number;
    intro?: string;
    is_selected: boolean;
    content_category?: string;  // course / single_video / short_video / series
    series_name?: string;
    series_key?: string;
    series_position?: number;
    pages_count?: number;
}

export interface FavoriteVideosResponse {
    folder_info: Record<string, unknown>;
    videos: Video[];
    has_more: boolean;
    page: number;
    page_size: number;
}

export interface OrganizePreviewItem {
    bvid: string;
    title: string;
    resource_id: number;
    resource_type: number;
    target_folder_id: number | null;
    target_folder_title: string;
    reason?: string;
}

export interface OrganizePreviewResponse {
    default_folder_id: number;
    default_folder_title: string;
    folders: FavoriteFolder[];
    items: OrganizePreviewItem[];
    stats: {
        total: number;
        matched: number;
        unmatched: number;
    };
}

export interface BuildRequest {
    folder_ids: number[];
    exclude_bvids?: string[];
}

export interface BuildStatus {
    task_id: string;
    status: "pending" | "running" | "completed" | "failed";
    progress: number;
    current_step: string;
    total_videos: number;
    processed_videos: number;
    message: string;
}

export interface FolderStatus {
    media_id: number;
    indexed_count: number;
    media_count?: number;
    last_sync_at?: string;
}

export interface SyncRequest {
    folder_ids?: number[];
}

export interface SyncResult {
    folder_id: number;
    total: number;
    added: number;
    removed: number;
    indexed: number;
    message: string;
    last_sync_at: string;
}

export interface KnowledgeStats {
    total_chunks: number;
    total_videos: number;
    collection_name: string;
}

export interface ChatResponse {
    answer: string;
    sources: Array<{
        bvid: string;
        title: string;
        url: string;
    }>;
}

export interface ImportUrlRequest {
    url: string;
    session_id?: string;
}

export interface ImportUrlResponse {
    source_id: string;
    source_type: string;
    title: string;
    content_length: number;
    segment_count: number;
    node_count: number;
}

// ==================== API 函数 ====================

// 认证相关
export const authApi = {
    // 获取登录二维码
    getQRCode: () => request<QRCodeResponse>("/auth/qrcode"),

    // 轮询登录状态
    pollQRCode: (qrcodeKey: string) =>
        request<LoginStatusResponse>(`/auth/qrcode/poll/${qrcodeKey}`),

    // 获取会话信息
    getSession: (sessionId: string) =>
        request<{ valid: boolean; user_info: UserInfo }>(`/auth/session/${sessionId}`),

    // 退出登录
    logout: (sessionId: string) =>
        request(`/auth/session/${sessionId}`, { method: "DELETE" }),

    // 演示账号登录（无需B站扫码）
    loginAsDemo: () =>
        request<{ session_id: string; user_info: UserInfo; is_demo: boolean }>("/auth/demo", { method: "POST" }),

    // 恢复用户历史状态（编译视频、收藏、记忆等）
    restoreState: (sessionId: string) =>
        request<RestoreStateResponse>(`/auth/restore-state?session_id=${sessionId}`),

    // C12: 账号注册 / 登录（后端由成员 A 提供）
    register: (username: string, password: string) =>
        request<AuthSessionResponse>("/auth/register", {
            method: "POST",
            body: JSON.stringify({ username, password }),
        }),
    login: (username: string, password: string) =>
        request<AuthSessionResponse>("/auth/login", {
            method: "POST",
            body: JSON.stringify({ username, password }),
        }),

    // C12: 华为账号扫码登录（流程与 B 站扫码一致：取二维码 -> 轮询）
    getHuaweiQRCode: () => request<HuaweiQRCodeResponse>("/auth/huawei/qrcode"),
    pollHuaweiQRCode: (state: string) =>
        request<LoginStatusResponse>(`/auth/huawei/poll/${state}`),
};

// 收藏夹相关
export const favoritesApi = {
    // 获取收藏夹列表
    getList: (sessionId: string) =>
        request<FavoriteFolder[]>(`/favorites/list?session_id=${sessionId}`),

    // 获取收藏夹视频（分页）
    getVideos: (mediaId: number, sessionId: string, page = 1) =>
        request<FavoriteVideosResponse>(
            `/favorites/${mediaId}/videos?session_id=${sessionId}&page=${page}`
        ),

    // 获取收藏夹全部视频
    getAllVideos: (mediaId: number, sessionId: string) =>
        request<{ total: number; videos: Video[] }>(
            `/favorites/${mediaId}/all-videos?session_id=${sessionId}`
        ),

    // 预览整理
    organizePreview: (folderId: number, sessionId: string) =>
        request<OrganizePreviewResponse>(
            `/favorites/organize/preview?session_id=${sessionId}`,
            {
                method: "POST",
                body: JSON.stringify({ folder_id: folderId }),
            }
        ),

    // 执行整理
    organizeExecute: (
        data: {
            default_folder_id: number;
            moves: Array<{ resource_id: number; resource_type: number; target_folder_id: number }>;
        },
        sessionId: string
    ) =>
        request<{ message: string; moved: number; groups: number }>(
            `/favorites/organize/execute?session_id=${sessionId}`,
            {
                method: "POST",
                body: JSON.stringify(data),
            }
        ),

    // 清理失效内容
    cleanInvalid: (folderId: number, sessionId: string) =>
        request<{ message: string; data: Record<string, unknown> }>(
            `/favorites/organize/clean-invalid?session_id=${sessionId}`,
            {
                method: "POST",
                body: JSON.stringify({ folder_id: folderId }),
            }
        ),
};

// 知识库相关
export const knowledgeApi = {
    // 获取统计信息
    getStats: () => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("session_id", sid);
        return request<KnowledgeStats>(`/knowledge/stats?${params.toString()}`);
    },

    // 构建知识库
    build: (data: BuildRequest, sessionId: string) =>
        request<{ task_id: string; message: string }>(
            `/knowledge/build?session_id=${sessionId}`,
            {
                method: "POST",
                body: JSON.stringify(data),
            }
        ),

    // 获取构建状态
    getBuildStatus: (taskId: string, sessionId?: string) => {
        const params = new URLSearchParams();
        const sid = sessionId || getSessionId();
        if (sid) params.set("session_id", sid);
        return request<BuildStatus>(`/knowledge/build/status/${taskId}?${params.toString()}`);
    },

    // 获取收藏夹入库状态
    getFolderStatus: (sessionId: string) =>
        request<FolderStatus[]>(`/knowledge/folders/status?session_id=${sessionId}`),

    // 同步收藏夹到向量库
    syncFolders: (data: SyncRequest, sessionId: string) =>
        request<SyncResult[]>(
            `/knowledge/folders/sync?session_id=${sessionId}`,
            {
                method: "POST",
                body: JSON.stringify(data),
            }
        ),

    // 清空知识库
    clear: () => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("session_id", sid);
        return request<{ message: string }>(`/knowledge/clear?${params.toString()}`, { method: "DELETE" });
    },

    // 删除视频
    deleteVideo: (bvid: string) => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("session_id", sid);
        return request<{ message: string }>(`/knowledge/video/${bvid}?${params.toString()}`, { method: "DELETE" });
    },

    // URL 导入（跨平台）
    importUrl: (url: string, sessionId?: string) =>
        // 抓取外部内容 + 知识抽取通常需要 10–60 秒，30 秒超时会让后端还在跑、前端先报超时
        request<ImportUrlResponse>(
            "/knowledge/import-url",
            {
                method: "POST",
                body: JSON.stringify({ url, session_id: sessionId }),
            },
            120000
        ),
};

// 对话相关
export const chatApi = {
    // 提问
    ask: (question: string, sessionId?: string, folderIds?: number[]) =>
        request<ChatResponse>("/chat/ask", {
            method: "POST",
            body: JSON.stringify({ question, session_id: sessionId, folder_ids: folderIds }),
        }),

    // 搜索
    search: (query: string, k = 5) => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("session_id", sid);
        params.set("query", query);
        params.set("k", String(k));
        return request<{ results: Array<{ bvid: string; title: string; url: string; content_preview: string }> }>(
            `/chat/search?${params.toString()}`,
            { method: "POST" }
        );
    },
};

// ==================== 知识树类型 ====================

export interface TreeNode {
    id: number;
    name: string;
    normalized_name?: string;
    node_type: string;
    difficulty: number;
    definition?: string;
    source_count?: number;
    video_count: number;
    node_count: number;
    confidence: number;
    is_reference: boolean;
    // 记忆系统字段
    memory_layer?: "working" | "short_term" | "long_term";
    memory_strength?: number;
    recall_count?: number;
    stability?: number;
    children: TreeNode[];
}

export interface TreeResponse {
    tree: TreeNode[];
    stats: {
        total_topics: number;
        total_nodes: number;
        total_edges: number;
        low_confidence_count: number;
    };
}

// ==================== 3D 图谱类型 ====================

export interface GraphNode {
    id: number;
    name: string;
    node_type: string;
    difficulty: number;
    confidence: number;
    source_count: number;
    definition: string;
    grade: string;
    val: number;
    community_id?: number;
}

export interface GraphLink {
    source: number;
    target: number;
    relation_type: string;
    weight: number;
    confidence: number;
}

export interface GraphData {
    nodes: GraphNode[];
    links: GraphLink[];
    stats: {
        node_count: number;
        link_count: number;
    };
}

export interface SegmentRef {
    id: number;
    start_time?: number;
    end_time?: number;
    text: string;
    time_label: string;
}

export interface NodeDetail {
    id: number;
    name: string;
    node_type: string;
    definition?: string;
    difficulty: number;
    confidence: number;
    source_count: number;
    review_status: string;
    aliases: string[];
    main_topic?: { id: number; name: string };
    related_topics: Array<{ id: number; name: string }>;
    prerequisites: Array<{ id: number; name: string; difficulty: number }>;
    successors: Array<{ id: number; name: string; difficulty: number }>;
    related_nodes: Array<{ id: number; name: string; node_type: string }>;
    videos: Array<{
        bvid: string;
        title: string;
        owner_name?: string;
        pic_url?: string;
        duration?: number;
        evidence_score?: number;
        url: string;
        segments: Array<{
            start_time?: number;
            end_time?: number;
            text: string;
            time_label: string;
            match_confidence?: number;
            confidence_level?: "high" | "medium" | "low";
            match_reason?: string;
        }>;
    }>;
    tree_position: Array<{ id: number; name: string; type: string }>;
}

export interface VideoDetail {
    bvid: string;
    title: string;
    description?: string;
    owner_name?: string;
    duration?: number;
    pic_url?: string;
    summary?: string;
    tags: string[];
    url: string;
    knowledge_nodes: Array<{
        id: number;
        name: string;
        node_type: string;
        difficulty: number;
        definition?: string;
        confidence: number;
        segments: Array<{ start_time?: number; end_time?: number; time_label: string }>;
        tree_position: Array<{ id: number; name: string; type: string }>;
    }>;
    segments: Array<{
        id: number;
        segment_index: number;
        start_time?: number;
        end_time?: number;
        text: string;
        summary?: string;
        source_type?: string;
        time_label: string;
    }>;
}

export interface TreeStats {
    total_nodes: number;
    total_edges: number;
    total_segments: number;
    total_topics: number;
    total_videos: number;
    pending_review: number;
}

// ==================== 知识树 API ====================

export const treeApi = {
    getTree: (opts?: { minConfidence?: number; topicId?: number; stage?: string; sessionId?: string | null }) => {
        const params = new URLSearchParams();
        const sid = opts?.sessionId ?? getSessionId();
        if (sid) params.set("session_id", sid);
        if (opts?.minConfidence) params.set("min_confidence", String(opts.minConfidence));
        if (opts?.topicId) params.set("topic_id", String(opts.topicId));
        if (opts?.stage) params.set("stage", opts.stage);
        return request<TreeResponse>(`/tree?${params.toString()}`);
    },

    getGraph: (opts?: { topicId?: number; minConfidence?: number; sessionId?: string | null; limit?: number; offset?: number }) => {
        const params = new URLSearchParams();
        const sid = opts?.sessionId ?? getSessionId();
        if (sid) params.set("session_id", sid);
        if (opts?.topicId) params.set("topic_id", String(opts.topicId));
        if (opts?.minConfidence) params.set("min_confidence", String(opts.minConfidence));
        if (opts?.limit) params.set("limit", String(opts.limit));
        if (opts?.offset) params.set("offset", String(opts.offset));
        return request<GraphData>(`/tree/graph?${params.toString()}`);
    },

    getTopics: (sessionId?: string | null) => {
        const params = new URLSearchParams();
        const sid = sessionId ?? getSessionId();
        if (sid) params.set("session_id", sid);
        return request<Array<{ id: number; name: string; definition?: string; difficulty: number; source_count: number; confidence: number }>>(`/tree/topics?${params.toString()}`);
    },

    getNodeDetail: (nodeId: number, sessionId?: string | null) => {
        const params = new URLSearchParams();
        const sid = sessionId ?? getSessionId();
        if (sid) params.set("session_id", sid);
        return request<NodeDetail>(`/tree/node/${nodeId}?${params.toString()}`);
    },

    getVideoDetail: (bvid: string, sessionId?: string | null) => {
        const params = new URLSearchParams();
        const sid = sessionId ?? getSessionId();
        if (sid) params.set("session_id", sid);
        return request<VideoDetail>(`/tree/video/${bvid}?${params.toString()}`);
    },

    getNodeSegments: (nodeId: number, sessionId?: string | null) => {
        const params = new URLSearchParams();
        const sid = sessionId ?? getSessionId();
        if (sid) params.set("session_id", sid);
        return request<Array<SegmentRef & { video_bvid: string; url?: string }>>(`/tree/node/${nodeId}/segments?${params.toString()}`);
    },

    getStats: (sessionId?: string | null) => {
        const params = new URLSearchParams();
        const sid = sessionId ?? getSessionId();
        if (sid) params.set("session_id", sid);
        return request<TreeStats>(`/tree/stats?${params.toString()}`);
    },

    getPending: (limit = 50) => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("session_id", sid);
        params.set("limit", String(limit));
        return request<Array<{ id: number; name: string; node_type: string; definition?: string; confidence: number; source_count: number }>>(`/tree/pending?${params.toString()}`);
    },

    reviewNode: (nodeId: number, action: "approve" | "reject") => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("session_id", sid);
        params.set("action", action);
        return request<{ message: string; review_status: string }>(`/tree/node/${nodeId}/review?${params.toString()}`, { method: "POST" });
    },

    getLearningPath: (nodeId: number, mode: "beginner" | "standard" | "quick" = "standard", knownIds?: number[]) => {
        const params = new URLSearchParams({ mode });
        const sid = getSessionId();
        if (sid) params.set("session_id", sid);
        if (knownIds && knownIds.length > 0) params.set("known", knownIds.join(","));
        return request<LearningPathResponse>(`/tree/node/${nodeId}/path?${params.toString()}`);
    },
};

// ==================== 学习路径类型 ====================

export interface LearningPathStep {
    // Graph-based fields
    order?: number;
    node_id?: number;
    name?: string;
    node_type?: string;
    difficulty?: number;
    definition?: string;
    confidence?: number;
    reason?: string;
    is_optional?: boolean;
    has_videos?: boolean;
    priority_score?: number;
    support_score?: number;
    dependency_depth?: number;
    dependency_role?: string;
    reason_tags?: string[];
    video_count?: number;
    segment_count?: number;
    evidence_score?: number;
    composite_score?: number;
    support_label?: "strong" | "medium" | "weak";
    videos?: Array<{
        bvid: string;
        title: string;
        url: string;
        segments: Array<{ time_label: string; url?: string }>;
    }>;
    // AI-generated fields
    step?: number;
    title?: string;
    description?: string;
    video?: {
        bvid: string;
        title: string;
        start_time?: number;
        url?: string;
    } | null;
}

export interface LearningPathResponse {
    target: string | { id: number; name: string; node_type: string; difficulty: number };
    mode: string;
    source?: string;
    steps: LearningPathStep[];
    total_steps: number;
    estimated_videos: number;
    summary?: string | {
        mode_label: string;
        avg_priority_score: number;
        avg_support_score: number;
        avg_evidence_score?: number;
        avg_composite_score?: number;
        foundation_steps: number;
        direct_prerequisites: number;
        optional_steps: number;
        strong_support_steps?: number;
    };
}

// ==================== 搜索 API ====================

export interface SearchResults {
    query: string;
    type: string;
    nodes: Array<{
        id: number;
        name: string;
        node_type: string;
        difficulty: number;
        definition?: string;
        confidence: number;
        source_count: number;
        video_count: number;
    }>;
    videos: Array<{
        bvid: string;
        title: string;
        description?: string;
        owner_name?: string;
        duration?: number;
        pic_url?: string;
        knowledge_node_count: number;
        url: string;
    }>;
    segments: Array<{
        bvid: string;
        title: string;
        content_preview: string;
        chunk_index?: number;
        url: string;
    }>;
}

export const searchApi = {
    search: (q: string, type: string = "all", limit: number = 20, sessionId?: string | null) => {
        const params = new URLSearchParams();
        const sid = sessionId ?? getSessionId();
        if (sid) params.set("session_id", sid);
        params.set("q", q);
        params.set("type", type);
        params.set("limit", String(limit));
        return request<SearchResults>(`/search?${params.toString()}`);
    },
};

// ==================== 知映编译类型 ====================

export interface CompileConcept {
  id: number;
  name: string;
  definition: string;
  difficulty: number;
  claims: CompileClaim[];
}

export interface CompileClaim {
  id: number;
  statement: string;
  type: string;
  confidence: number;
  time: string;
  start_time: number;
  end_time: number;
  raw_text: string;
}

export interface TimelineSegment {
  start: number;
  end: number;
  density: number;
  is_peak: boolean;
  concepts?: string[];
}

export interface CompileResult {
  video: { bvid: string; title: string; duration: number };
  concepts: CompileConcept[];
  timeline: TimelineSegment[];
  prerequisites: Array<{ source: string; target: string; type: string }>;
  stats: { concept_count: number; claim_count: number; peak_count: number; segment_count?: number };
}

export interface EvidenceItem {
  ref: number;
  video_title: string;
  bvid: string;
  time: string;
  start_time: number;
  end_time?: number;
  text: string;
  concept?: string;
  claim?: string;
}

export interface EvidenceAnswer {
  answer: string;
  evidence: EvidenceItem[];
  concept_count: number;
  grounding_status?: GroundingStatus;
  supplement_note?: string;
  conversation_id?: number;
}

export interface OrganizerVideoItem {
  bvid: string;
  title: string;
  owner_name?: string;
  duration?: number;
  pic_url?: string;
  folder_ids: number[];
  folder_titles: string[];
  subject_tags: string[];
  content_type: string;
  difficulty_level: string;
  learning_status: string;
  value_tier: string;
  organize_score: number;
  segment_count: number;
  claim_count: number;
  concept_count: number;
  knowledge_node_count: number;
  confidence: number;
  is_core: boolean;
  reasons: string[];
  series_key?: string | null;
  series_name?: string | null;
  duplicate_candidates: Array<{
    group_id: string;
    similarity: number;
    recommended_keep: boolean;
  }>;
}

export interface OrganizerSeriesGroup {
  series_key: string;
  series_name: string;
  video_count: number;
  coverage_score: number;
  reasons: string[];
  videos: Array<{
    bvid: string;
    title: string;
    organize_score: number;
    difficulty_level: string;
  }>;
}

export interface OrganizerDuplicateGroup {
  group_id: string;
  reason: string;
  recommended_keep_bvid: string;
  archive_candidates: string[];
  items: Array<{
    bvid: string;
    title: string;
    similarity: number;
    organize_score: number;
  }>;
}

export interface OrganizerSuggestion {
  type: string;
  title: string;
  description: string;
  targets: string[];
  confidence: number;
  evidence: string[];
}

export interface OrganizerReport {
  summary: {
    total_videos: number;
    series_count: number;
    duplicate_group_count: number;
    core_count: number;
    low_value_count: number;
    compiled_count: number;
  };
  videos: OrganizerVideoItem[];
  series_groups: OrganizerSeriesGroup[];
  duplicate_groups: OrganizerDuplicateGroup[];
  suggestions: OrganizerSuggestion[];
  facet_counts: {
    subject_tags: Record<string, number>;
    content_type: Record<string, number>;
    difficulty_level: Record<string, number>;
    learning_status: Record<string, number>;
    value_tier: Record<string, number>;
  };
  export_generated_at: string;
}

// ==================== Agent 类型 ====================

export interface AgentStep {
  tool: string;
  input?: string;
  output?: string;
  args?: Record<string, unknown>;
  result_preview?: string;
}

export interface AgentCitation {
  ref?: number;
  bvid: string;
  title?: string;
  video_title?: string;
  time: string;
  start_time?: number | null;
  text: string;
  concept?: string;
}

export interface AgentUIAction {
  type: "navigate" | "open_planet" | "search";
  target: string;
  label: string;
  auto_execute?: boolean;
}

export interface AgentAnswer {
  answer: string;
  conversation_id?: number;
  steps: AgentStep[];
  citations: AgentCitation[];
  actions?: AgentUIAction[];
  provider?: string;
  model?: string;
}

export const agentApi = {
  ask: (
    question: string,
    sessionId?: string | null,
    options?: {
      saveHistory?: boolean;
      conversationId?: number;
      clientContext?: Record<string, unknown>;
    }
  ) =>
    request<AgentAnswer>(
      "/agent/ask",
      {
        method: "POST",
        body: JSON.stringify({
          question,
          session_id: sessionId,
          conversation_id: options?.conversationId,
          save_history: options?.saveHistory ?? true,
          client_context: options?.clientContext,
        }),
      },
      60000
    ),
};


// ==================== 知映编译 API ====================

export interface VideoPageInfo {
  cid: number;
  page: number;
  part: string;
  duration: number;
}

export interface VideoPagesResponse {
  bvid: string;
  title: string;
  total_duration: number;
  pages_count: number;
  pages: VideoPageInfo[];
}

export const compileApi = {
  compileVideo: (bvid: string, sessionId: string, cid?: number, pageTitle?: string) =>
    request<{ task_id: string; message: string }>("/compile/video", {
      method: "POST",
      body: JSON.stringify({ bvid, session_id: sessionId, cid, page_title: pageTitle }),
    }),
  getVideoPages: (bvid: string) => {
    const params = new URLSearchParams();
    const sid = getSessionId();
    if (sid) params.set("session_id", sid);
    return request<VideoPagesResponse>(`/compile/pages/${bvid}?${params.toString()}`);
  },
  getStatus: (taskId: string, sessionId?: string) => {
    const params = new URLSearchParams();
    const sid = sessionId || getSessionId();
    if (sid) params.set("session_id", sid);
    return request<{ status: string; progress: number; message: string; stage?: CompileStage; error_code?: CompileErrorCode }>(
      `/compile/status/${taskId}?${params.toString()}`
    );
  },
  getResult: (bvid: string, pageCid?: number, sessionId?: string | null) => {
    const params = new URLSearchParams();
    const sid = sessionId ?? getSessionId();
    if (sid) params.set("session_id", sid);
    if (pageCid != null) params.set("page_cid", String(pageCid));
    params.set("_t", String(Date.now()));
    return request<CompileResult>(`/compile/result/${bvid}?${params.toString()}`);
  },
};

export const evidenceApi = {
  ask: (question: string, sessionId?: string | null, conversationId?: number | null) =>
    request<EvidenceAnswer>("/evidence/ask", {
      method: "POST",
      body: JSON.stringify({
        question,
        session_id: sessionId,
        conversation_id: conversationId ?? undefined,
      }),
    }),
};

export const organizerApi = {
  getReport: (sessionId: string, folderIds?: number[]) => {
    const params = new URLSearchParams({ session_id: sessionId });
    if (folderIds && folderIds.length > 0) {
      params.set("folder_ids", folderIds.join(","));
    }
    return request<OrganizerReport>(`/organizer/report?${params.toString()}`);
  },
  getExportUrl: (sessionId: string, format: "json" | "markdown" = "json") => {
    const params = new URLSearchParams({ session_id: sessionId, format });
    return `${API_BASE_URL}/organizer/export?${params.toString()}`;
  },
};

// ==================== 学生画像类型 ====================

export interface ProfileDimension {
  label: string;
  score: number;
  level: string;
  label_cn: string;
  detail: Record<string, unknown>;
}

export interface EvaluationReport {
  profile: ProfileData;
  weak_concepts: { node_id: number; name: string; easiness_factor: number; interval_days: number; repetitions: number; url: string }[];
  weak_count: number;
  recommendations: { area: string; advice: string; action: string; link: string }[];
  trend: string;
  trend_label: string;
  evaluation_summary: Record<string, unknown>;
}

export interface ProfileData {
  owner_mid: number | null;
  composite_score: number;
  composite_level: string;
  composite_label: string;
  dimensions: Record<string, ProfileDimension>;
  radar: { labels: string[]; values: number[] };
}

export const profileApi = {
  get: (sessionId: string) =>
    request<ProfileData>(`/api/profile?session_id=${sessionId}`),
  dialog: (message: string, sessionId: string) =>
    request<{ response: string; profile: ProfileData; suggestions: string[] }>(
      "/api/profile/dialog",
      {
        method: "POST",
        body: JSON.stringify({ session_id: sessionId, message }),
      }
    ),
  evaluation: (sessionId: string) =>
    request<EvaluationReport>(`/api/profile/evaluation/report?session_id=${sessionId}`),
};

export const collectionApi = {
  toggle: (bvid: string, title: string, sessionId: string) =>
    request<{ hearted: boolean; bvid: string }>("/collection/toggle", {
      method: "POST",
      body: JSON.stringify({ bvid, title, session_id: sessionId }),
    }),
  list: (sessionId: string) =>
    request<{ bvid: string; title: string; created_at: string }[]>(`/collection/list?session_id=${sessionId}`),
  clearTree: (sessionId: string) =>
    request<{ message: string; deleted_nodes: number; deleted_edges: number; deleted_links: number }>(
      `/collection/clear-tree?session_id=${sessionId}`,
      { method: "POST" }
    ),
};

// ==================== 记忆系统类型 ====================

export interface MemoryStats {
    total_nodes: number;
    working_count: number;
    short_term_count: number;
    long_term_count: number;
    episodic_count: number;
    semantic_count: number;
    procedural_count: number;
    total_evidences: number;
    avg_strength_working: number;
    avg_strength_short_term: number;
    avg_strength_long_term: number;
}

export interface MemoryRetrievalResult {
    node_id: number;
    name: string;
    content: string;
    memory_type: string;
    memory_layer: string;
    strength: number;
    relevance_score: number;
    context_boost: number;
    freshness_boost: number;
    evidence_count: number;
    evidences: Array<{
        source_type: string;
        source_id: string;
        source_title: string;
        segment_id?: number;
        start_time?: number;
        end_time?: number;
        text_snippet: string;
        confidence: number;
    }>;
}

export interface MemorySearchResponse {
    query: string;
    results: MemoryRetrievalResult[];
    total_found: number;
    retrieval_time_ms: number;
}

export interface MemoryDecayCheck {
    total: number;
    forgotten_count: number;
    needs_review_count: number;
    stable_count: number;
    forgotten: Array<{ id: number; name: string; strength: number }>;
    needs_review: Array<{ id: number; name: string; strength: number }>;
}

export interface TreeMemorySummary {
    tree_stats: {
        total_topics: number;
        total_nodes: number;
        total_edges: number;
        low_confidence_count: number;
    };
    memory_summary: {
        total_nodes: number;
        working: number;
        short_term: number;
        long_term: number;
        avg_strength: number;
        needs_review: number;
        strong: number;
    };
}

// ==================== 记忆系统 API ====================

export const memoryApi = {
    getStats: (ownerMid?: number) => {
        const params = new URLSearchParams();
        if (ownerMid) params.set("owner_mid", String(ownerMid));
        return request<MemoryStats>(`/api/memory/stats?${params.toString()}`);
    },

    search: (opts: {
        query: string;
        top_k?: number;
        context_node_ids?: number[];
        min_strength?: number;
        include_evidences?: boolean;
    }) => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("owner_mid", sid);
        return request<MemorySearchResponse>("/api/memory/search", {
            method: "POST",
            body: JSON.stringify({
                query: opts.query,
                top_k: opts.top_k ?? 10,
                context_node_ids: opts.context_node_ids ?? [],
                min_strength: opts.min_strength ?? 0.2,
                include_evidences: opts.include_evidences ?? true,
            }),
        });
    },

    recordRecall: (nodeId: number) =>
        request<{ node_id: number; new_strength: number; message: string }>(
            `/api/memory/recall/${nodeId}`, { method: "POST" }
        ),

    checkDecay: () => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("owner_mid", sid);
        return request<MemoryDecayCheck>(`/api/memory/decay-check?${params.toString()}`, {
            method: "POST",
        });
    },

    syncFromKnowledge: () => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("owner_mid", sid);
        return request<{ message: string; created: number; skipped: number }>(
            `/api/memory/sync-from-knowledge?${params.toString()}`, { method: "POST" }
        );
    },
};

// 知识树记忆相关 API (扩展 treeApi)
export const treeMemoryApi = {
    getTreeByMemoryLayer: (layer: "working" | "short_term" | "long_term", opts?: {
        minConfidence?: number;
        sessionId?: string | null;
    }) => {
        const params = new URLSearchParams({ layer });
        const sid = opts?.sessionId ?? getSessionId();
        if (sid) params.set("session_id", sid);
        if (opts?.minConfidence) params.set("min_confidence", String(opts.minConfidence));
        return request<TreeResponse>(`/tree/memory-layer?${params.toString()}`);
    },

    getMemorySummary: (opts?: { minConfidence?: number; sessionId?: string | null }) => {
        const params = new URLSearchParams();
        const sid = opts?.sessionId ?? getSessionId();
        if (sid) params.set("session_id", sid);
        if (opts?.minConfidence) params.set("min_confidence", String(opts.minConfidence));
        return request<TreeMemorySummary>(`/tree/memory-summary?${params.toString()}`);
    },
};

export interface PopularTopic {
    id: number;
    name: string;
    node_type: string;
    difficulty: number;
    definition?: string;
    source_count: number;
    video_count: number;
}

export const learningPathApi = {
    // 搜索学习目标
    searchTargets: (q: string, limit = 10) => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("session_id", sid);
        params.set("q", q);
        params.set("limit", String(limit));
        return request<Array<{ id: number; name: string; node_type: string; difficulty: number; definition?: string; confidence: number; source_count: number }>>(
            `/learning-path/search?${params.toString()}`
        );
    },

    // 生成学习路径
    generate: (opts: { target?: string; nodeId?: number; mode?: string; known?: number[] }) => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("session_id", sid);
        if (opts.target) params.set("target", opts.target);
        if (opts.nodeId) params.set("node_id", String(opts.nodeId));
        if (opts.mode) params.set("mode", opts.mode);
        if (opts.known && opts.known.length > 0) params.set("known", opts.known.join(","));
        return request<LearningPathResponse>(`/learning-path/generate?${params.toString()}`);
    },

    // 获取热门学习目标
    getPopularTopics: (limit = 20) => {
        const params = new URLSearchParams();
        const sid = getSessionId();
        if (sid) params.set("session_id", sid);
        params.set("limit", String(limit));
        return request<PopularTopic[]>(`/learning-path/topics?${params.toString()}`);
    },

    // AI 驱动生成学习路径（从视频内容分析编排）
    aiGenerate: (opts: { topic: string; mode?: string }) => {
        const sid = getSessionId();
        return request<LearningPathResponse>(`/learning-path/ai-generate`, {
            method: "POST",
            body: JSON.stringify({
                topic: opts.topic,
                session_id: sid,
                mode: opts.mode || "standard",
            }),
        });
    },
};

// ==================== v3.0 跨端契约类型（C01–C11） ====================

// C01: 系统与华为云能力预检
export interface SystemCapabilities {
    llm_ready: boolean;
    llm_provider: string;
    rds_ready: boolean;
    redis_ready: boolean;
    obs_ready: boolean;
    ocr_ready: boolean;
    sis_ready: boolean;
    celia_a2a_ready: boolean;
    ffmpeg_ready: boolean;
    demo_ready: boolean;
    missing_hints: string[];
    huawei_cloud_region?: string;
    huawei_maas_model?: string;
    huawei_account_ready?: boolean;
    database_dialect?: string;
    harmony_native_app_ready?: boolean;
}

// C02: 五阶段编译枚举与标准错误码
export type CompileStage =
    | "queued"
    | "fetching_subtitle"
    | "transcribing_asr"
    | "extracting_frames"
    | "extracting_graph"
    | "completed"
    | "failed";

export type CompileErrorCode =
    | "LLM_NOT_CONFIGURED"
    | "NO_TRANSCRIPT_AVAILABLE"
    | "LLM_INVOKE_FAILED"
    | "EMPTY_CONCEPTS_EXTRACTED";

// C03: 多模态证据与三级相关性边界
export type GroundingStatus = "grounded" | "partial_supplement" | "insufficient";
export type EvidenceModality = "subtitle" | "asr" | "ocr_frame" | "slide_doc";

// C04 / C05 / C06: 防泄题对战、苏格拉底三层启发与服务端判题
export interface GameChallenge {
    challenge_id: string;
    node_id: number;
    node_name: string;
    question: string;
    options: Array<{ key: string; text: string }>;
    difficulty: number;
    hint_max_level?: number;
}

export interface HintResponse {
    challenge_id: string;
    level: 1 | 2 | 3;
    hint_text: string;
    linked_node_name: string | null;
    linked_segment: {
        segment_id: number;
        source_id: string;
        page_cid?: number | null;
        start_time: number;
        end_time?: number;
        text: string;
    } | null;
    max_level_used: number;
}

export interface AnswerResult {
    is_correct: boolean;
    correct_option: string;
    explanation: string;
    score_delta: number;
    streak: number;
    hint_level_used: number;
    srs_quality: 5 | 4 | 3 | 1;
    srs_updated: boolean;
    error_type: string;
    remediation_segment: {
        segment_id?: number;
        bvid?: string;
        source_id?: string;
        page_cid?: number | null;
        start_time: number;
        end_time?: number;
        text: string;
        frame_url?: string | null;
    } | null;
}

// C07: 多题聚合薄弱点归因与手滑校准
export interface DiagnosisItem {
    diag_id: string;
    target_node_id: number;
    target_node_name: string;
    prerequisite_node_id?: number | null;
    prerequisite_node_name?: string | null;
    dominant_error_type: string;
    error_count: number;
    summary: string;
    user_calibrated: boolean;
    supporting_attempts: Array<{
        attempt_id?: number;
        question_stem: string;
        selected_option: string;
        correct_option: string;
        error_type: string;
        created_at: string;
    }>;
}

// C08: 关键帧安全预览
export interface MediaFrameResponse {
    segment_id: number;
    frame_url: string;
    expires_in: number;
    storage: "obs" | "local";
}

// C10: 多端历史、断点与偏好增量同步
export interface UserPreference {
    theme_mode: "light" | "dark";
    buddy_skin: BuddySkin;
    buddy_muted: boolean;
    buddy_minimized: boolean;
    dnd_enabled: boolean;
    updated_at?: string;
}

export interface LearningProgressItem {
    source_type: string;
    source_id: string;
    page_cid: number;
    last_position_sec: number;
    progress_pct?: number;
    updated_at: string;
}

export interface SyncSnapshot {
    cursor: string;
    preferences: UserPreference;
    progress_items: LearningProgressItem[];
    due_review_count: number;
}

// C11: 软硬同源 Buddy 状态事件协议（连帽熊 2.0 为默认主形象）
export type BuddySkin = "bear" | "hamster" | "owl" | "dog";

export type BuddyEmotion =
    | "idle"
    | "dazed"
    | "sleepy"
    | "surprised"
    | "sad"
    | "listening"
    | "thinking"
    | "speaking"
    | "reading"
    | "focused"
    | "comfort"
    | "happy"
    | "encourage"
    | "compiling"
    | "located"
    | "insufficient"
    | "review_due"
    | "celebrate";

export interface BuddyEvent {
    event:
        | "COMPILE_PROGRESS"
        | "EVIDENCE_LOCATED"
        | "EVIDENCE_INSUFFICIENT"
        | "SRS_DUE_LOADED"
        | "REMEDIATION_PASSED"
        | "FOCUS_TICK";
    emotion: BuddyEmotion;
    led_mode: "breathing_mint" | "pulse_amber" | "steady_green" | "off";
    speech_text: string;
    action_payload?: Record<string, unknown>;
    ts?: string;
}

// C12: 账号注册 / 登录 / 华为账号扫码登录
// - POST /auth/register、POST /auth/login 请求体 {username, password}，成功返回 AuthSessionResponse
// - GET /auth/huawei/qrcode 返回 HuaweiQRCodeResponse（qrcode_image_base64 与 B 站二维码一致，可直接作为 <img src>）
// - GET /auth/huawei/poll/{state} 复用 LoginStatusResponse（waiting / scanned / confirmed / expired）
// - 后端未开通时返回 404 / 501，前端据此提示「账号服务暂未开通」
export interface AuthSessionResponse {
    session_id: string;
    user_info: UserInfo;
}

export interface HuaweiQRCodeResponse {
    state: string;
    authorize_url: string;
    qrcode_image_base64: string;
    redirect_uri?: string;
    is_localhost_redirect?: boolean;
}

export interface CeliaA2ARequest {
    query: string;
    intent?: "knowledge_qa" | "srs_due_review" | "daily_decision" | "harmony_handoff";
    session_id?: string;
    device_type?: "phone" | "tablet" | "watch" | "headphone" | "screen";
}

export interface CeliaA2AInvokeResponse {
    status: string;
    skill: string;
    device_type: string;
    provider?: string;
    model?: string;
    answer: string;
    tts_text: string;
    grounded_stats?: {
        total_nodes: number;
        due_count: number;
        matched_nodes: string[];
        due_items: string[];
    };
    card: {
        title: string;
        subtitle: string;
        deep_link: string;
        web_route: string;
    };
}

export interface HarmonyPairResponse {
    ok: boolean;
    pair_code: string;
    companion_path: string;
    companion_url: string;
    qrcode_image_base64: string;
    expires_in: number;
}

export interface HarmonyOnlineDevice {
    device_type: string;
    label: string;
    last_seen_ts: number;
    last_seen_at: string;
}

export interface HarmonyPairStatusResponse {
    valid: boolean;
    pair_code: string;
    session_id: string;
    user_name: string;
    state: HarmonyContinuationState | null;
    online_devices: HarmonyOnlineDevice[];
    due_items_preview: Array<{
        node_id: number;
        name: string;
        definition: string;
        node_type: string;
    }>;
}

export interface HarmonyContinuationState {
    session_id: string;
    source_device: string;
    target_device: string;
    route: string;
    active_topic?: string | null;
    due_count: number;
    summary: string;
    updated_at: string;
    storage_backend?: string;
}

export interface HuaweiOCRResult {
    text: string;
    blocks: string[];
    count: number;
}

export interface HuaweiOBSUploadResult {
    bucket: string;
    key: string;
    url: string;
    size: number;
}

export interface HuaweiSISASRResult {
    ok: boolean;
    degraded?: boolean;
    text: string;
    provider: string;
    property_name?: string;
    message?: string;
}

export const huaweiApi = {
    getCapabilities: () => request<SystemCapabilities>("/system/capabilities"),
    getAgentCard: () => request<Record<string, unknown>>("/celia/agent-card"),
    invokeCeliaA2A: (payload: CeliaA2ARequest) =>
        request<CeliaA2AInvokeResponse>(
            "/huawei/celia/invoke",
            {
                method: "POST",
                body: JSON.stringify(payload),
            },
            35000
        ),
    saveContinuationState: (payload: Omit<HarmonyContinuationState, "updated_at" | "storage_backend">) =>
        request<{ ok: boolean; state: HarmonyContinuationState }>("/harmony/continuation/state", {
            method: "POST",
            body: JSON.stringify(payload),
        }),
    getContinuationState: (sessionId: string) =>
        request<{ found: boolean; state: HarmonyContinuationState | null }>(
            `/harmony/continuation/state/${encodeURIComponent(sessionId)}`
        ),
    createPair: (payload: { session_id: string; device_type?: string; origin?: string }) =>
        request<HarmonyPairResponse>("/harmony/pair/create", {
            method: "POST",
            body: JSON.stringify(payload),
        }),
    getPairStatus: (pairCode: string, device?: string, label?: string) => {
        const qs = new URLSearchParams();
        if (device) qs.set("device", device);
        if (label) qs.set("label", label);
        const suffix = qs.toString() ? `?${qs.toString()}` : "";
        return request<HarmonyPairStatusResponse>(
            `/harmony/pair/${encodeURIComponent(pairCode)}${suffix}`
        );
    },
    getContinuationStreamUrl: (sessionId: string) =>
        `${API_BASE_URL}/harmony/continuation/stream/${encodeURIComponent(sessionId)}`,
    ocrExtract: (payload: { image_base64?: string; image_url?: string }) =>
        request<HuaweiOCRResult>("/huawei/ocr/extract", {
            method: "POST",
            body: JSON.stringify(payload),
        }),
    obsUpload: (payload: { object_key: string; content_base64: string; content_type?: string }) =>
        request<HuaweiOBSUploadResult>("/huawei/obs/upload", {
            method: "POST",
            body: JSON.stringify(payload),
        }),
    sisAsr: (payload: { audio_base64: string; audio_format?: string; property_name?: string }) =>
        request<HuaweiSISASRResult>(
            "/huawei/sis/asr",
            {
                method: "POST",
                body: JSON.stringify(payload),
            },
            30000
        ),
};

// ==================== 多平台学习应用连接 & 智创工坊真 AI 配图 ====================

export interface LearningPlatformInfo {
    id: "bilibili" | "xiaohongshu" | "douyin" | "mooc" | "zhihu";
    name: string;
    mode: "qrcode_bind" | "url_import" | "url_ocr";
    connected: boolean;
    account_name: string;
    account_uid: string;
    imported_count: number;
    desc: string;
}

export interface BiliBindPollResult {
    status: "waiting" | "scanned" | "confirmed" | "expired" | "failed";
    message: string;
    bound: boolean;
    account_name?: string;
    account_uid?: string;
    face?: string;
}

export interface UrlImportResult {
    source_id: string;
    source_type: string;
    title: string;
    segment_count: number;
    node_count: number;
}

export const platformApi = {
    getStatus: (sessionId: string) =>
        request<{ session_id: string; platforms: LearningPlatformInfo[] }>(
            `/auth/platforms/status?session_id=${encodeURIComponent(sessionId)}`
        ),
    getBiliBindQRCode: () => request<QRCodeResponse>("/auth/bind/bilibili/qrcode"),
    pollBiliBindQRCode: (qrcodeKey: string, sessionId: string) =>
        request<BiliBindPollResult>(
            `/auth/bind/bilibili/poll/${encodeURIComponent(qrcodeKey)}?session_id=${encodeURIComponent(sessionId)}`
        ),
    unbindBili: (sessionId: string) =>
        request<{ ok: boolean; message: string }>(
            `/auth/bind/bilibili?session_id=${encodeURIComponent(sessionId)}`,
            { method: "DELETE" }
        ),
    importUrl: (url: string, sessionId?: string | null, cookie?: string) =>
        request<UrlImportResult>(
            "/knowledge/import-url",
            {
                method: "POST",
                body: JSON.stringify({
                    url,
                    session_id: sessionId || undefined,
                    cookie: cookie?.trim() ? cookie.trim() : undefined,
                }),
            },
            120000
        ),
    importClip: (payload: {
        platform: string;
        title: string;
        content: string;
        source_url?: string;
        session_id?: string | null;
    }) =>
        request<UrlImportResult>(
            "/knowledge/import-clip",
            {
                method: "POST",
                body: JSON.stringify({
                    ...payload,
                    session_id: payload.session_id || undefined,
                }),
            },
            120000
        ),
};

export interface StudioPptPayload {
    topic: string;
    slide_count: 6 | 8 | 10;
    style: "课程复盘" | "学术答辩" | "技术分享";
    session_id?: string | null;
}

export interface StudioPptResponse {
    ok: boolean;
    markdown: string;
    slides_count: number;
    matched_nodes: number;
    provider: string;
    model: string;
}

export interface StudioLiteratureResponse {
    ok: boolean;
    analysis: string;
    provider: string;
    model: string;
}

export interface StudioPosterPayload {
    title: string;
    prompt: string;
    style: string;
    ratio: "16:9" | "1:1" | "3:4";
    session_id?: string | null;
}

export interface StudioPosterResponse {
    ok: boolean;
    engine: "diffusion" | "huawei-pangu-svg" | "llm-svg";
    model: string;
    provider?: string;
    svg: string | null;
    data_url: string;
    enhanced_prompt: string;
    width: number;
    height: number;
}

export const studioApi = {
    generatePpt: (payload: StudioPptPayload) =>
        request<StudioPptResponse>(
            "/studio/ppt",
            {
                method: "POST",
                body: JSON.stringify(payload),
            },
            60000
        ),
    analyzeLiterature: (payload: { text: string; mode: string; session_id?: string | null }) =>
        request<StudioLiteratureResponse>(
            "/studio/literature",
            {
                method: "POST",
                body: JSON.stringify(payload),
            },
            60000
        ),
    polishPrompt: (payload: { prompt: string; style: string }) =>
        request<{ ok: boolean; polished: string; provider: string; model: string }>(
            "/studio/polish-prompt",
            {
                method: "POST",
                body: JSON.stringify(payload),
            },
            30000
        ),
    generatePoster: (payload: StudioPosterPayload) =>
        request<StudioPosterResponse>(
            "/studio/poster",
            {
                method: "POST",
                body: JSON.stringify(payload),
            },
            70000
        ),
};

// ==================== 美美空间 AI 识别与跨社媒教程推荐 API ====================

export interface BeautyExtractedKeyword {
    keyword: string;
    category: "outfit" | "makeup" | "hair" | string;
    reason: string;
}

export interface BeautySocialTutorial {
    platform: "bilibili" | "douyin" | "xiaohongshu" | "web" | string;
    platform_label: string;
    bvid?: string | null;
    title: string;
    author: string;
    url: string;
    cover?: string;
    play_count?: number;
    duration?: string;
    keyword: string;
    category?: string;
    description: string;
    live_fetched?: boolean;
}

export interface BeautySmartRecommendRequest {
    gender: string;
    height?: number;
    weight?: number;
    bust?: number;
    waist?: number;
    hip?: number;
    skin_tone?: string;
    face_shape?: string;
    preferences: string[];
    custom_preference?: string;
    scene?: string;
    weather_summary?: string;
    photo_analysis?: Record<string, unknown> | null;
    platforms?: string[];
    session_id?: string | null;
}

export interface BeautyTabAdviceRequest {
    mode: "profile" | "outfit" | "makeup" | "camera";
    gender: string;
    scene: string;
    height?: number;
    weight?: number;
    bust?: number;
    waist?: number;
    hip?: number;
    skin_tone?: string;
    face_shape?: string;
    preferences: string[];
    custom_preference?: string;
    weather_summary?: string;
    selected_trend?: string;
    photo_analysis?: Record<string, unknown> | null;
}

export interface BeautyTabAdviceResponse {
    ok: boolean;
    mode: "profile" | "outfit" | "makeup" | "camera";
    role_title: string;
    advice: string;
    suggested_keywords: string[];
    provider: string;
    model: string;
}

export interface BeautySmartRecommendResponse {
    ok: boolean;
    diagnosis: {
        body_shape: string;
        height_tier: string;
        face_shape: string;
        skin_tone: string;
        style_persona: string;
        strengths: string[];
        avoid_tips: string[];
        summary: string;
    };
    extracted_keywords: BeautyExtractedKeyword[];
    styling_plan: {
        outfit_tips: string[];
        makeup_tips: string[];
        hair_tips: string[];
    };
    tutorials: BeautySocialTutorial[];
    platform_counts: Record<string, number>;
    provider: string;
    model: string;
}

export const beautyApi = {
    smartRecommend: (payload: BeautySmartRecommendRequest) =>
        request<BeautySmartRecommendResponse>(
            "/beauty/smart-recommend",
            {
                method: "POST",
                body: JSON.stringify(payload),
            },
            45000
        ),
    socialSearch: (payload: { keyword: string; category?: string; platforms?: string[] }) =>
        request<{
            ok: boolean;
            keyword: string;
            tutorials: BeautySocialTutorial[];
            platform_counts: Record<string, number>;
        }>(
            "/beauty/social-search",
            {
                method: "POST",
                body: JSON.stringify(payload),
            },
            25000
        ),
    tabAdvice: (payload: BeautyTabAdviceRequest) =>
        request<BeautyTabAdviceResponse>(
            "/beauty/tab-advice",
            {
                method: "POST",
                body: JSON.stringify(payload),
            },
            30000
        ),
};

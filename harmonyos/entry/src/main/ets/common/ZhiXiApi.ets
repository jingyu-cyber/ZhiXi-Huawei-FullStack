import { http } from '@kit.NetworkKit';
import { AppConfig } from './AppConfig';

export interface SystemCapabilities {
  llm_ready: boolean;
  llm_provider: string;
  rds_ready: boolean;
  redis_ready: boolean;
  obs_ready: boolean;
  ocr_ready: boolean;
  sis_ready: boolean;
  celia_a2a_ready: boolean;
  huawei_account_ready?: boolean;
  huawei_maas_model?: string;
  huawei_cloud_region?: string;
  database_dialect?: string;
  missing_hints: string[];
}

export interface TreeStats {
  total_nodes: number;
  total_edges: number;
  total_videos: number;
  total_topics?: number;
}

export interface DueItem {
  node_id: number;
  name: string;
  node_type?: string;
  definition?: string;
  retrievability?: number;
}

export interface CeliaCardPayload {
  title: string;
  subtitle: string;
  deep_link: string;
  web_route: string;
}

export interface CeliaA2AResponse {
  status: string;
  skill: string;
  device_type: string;
  answer: string;
  tts_text: string;
  card: CeliaCardPayload;
}

export interface ContinuationRecord {
  session_id: string;
  source_device: string;
  target_device: string;
  route: string;
  active_topic?: string;
  due_count: number;
  summary: string;
  updated_at?: string;
  storage_backend?: string;
}

export interface DemoUserInfo {
  uname?: string;
}

export interface DemoAuthResponse {
  session_id: string;
  user_info?: DemoUserInfo;
}

export interface DemoLoginResult {
  session_id: string;
  uname: string;
}

export interface DueListResponse {
  items?: DueItem[];
}

export interface ContinuationResponse {
  found?: boolean;
  state?: ContinuationRecord;
}

export interface ReviewSubmitBody {
  session_id: string;
  node_id: number;
  quality: number;
}

export interface CeliaInvokeBody {
  query: string;
  session_id: string;
  device_type: string;
}

export interface GenericOkResponse {
  ok?: boolean;
}

async function requestJson<T>(
  path: string,
  method: http.RequestMethod = http.RequestMethod.GET,
  body?: Object
): Promise<T> {
  const client = http.createHttp();
  const url = `${AppConfig.getApiBase().replace(/\/+$/, '')}${path}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = AppConfig.getCeliaToken();
  if (token.length > 0) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  try {
    const resp = await client.request(url, {
      method,
      header: headers,
      extraData: body ? JSON.stringify(body) : undefined,
      connectTimeout: 8000,
      readTimeout: 18000
    });
    if (resp.responseCode >= 400) {
      throw new Error(`HTTP ${resp.responseCode}`);
    }
    const raw = typeof resp.result === 'string' ? resp.result : JSON.stringify(resp.result);
    return JSON.parse(raw) as T;
  } finally {
    client.destroy();
  }
}

export class ZhiXiApi {
  public static async loginDemo(): Promise<DemoLoginResult> {
    const data = await requestJson<DemoAuthResponse>('/auth/demo', http.RequestMethod.POST);
    const uname = data.user_info?.uname ?? '演示用户';
    AppConfig.setSession(data.session_id, uname);
    const result: DemoLoginResult = { session_id: data.session_id, uname };
    return result;
  }

  public static async getCapabilities(): Promise<SystemCapabilities> {
    return requestJson<SystemCapabilities>('/system/capabilities');
  }

  public static async getTreeStats(sessionId: string): Promise<TreeStats> {
    return requestJson<TreeStats>(`/tree/stats?session_id=${encodeURIComponent(sessionId)}`);
  }

  public static async getDueItems(sessionId: string): Promise<DueItem[]> {
    const res = await requestJson<DueListResponse>(`/srs/due?session_id=${encodeURIComponent(sessionId)}&limit=40`);
    return res.items ?? [];
  }

  public static async submitReview(sessionId: string, nodeId: number, quality: number): Promise<void> {
    const payload: ReviewSubmitBody = {
      session_id: sessionId,
      node_id: nodeId,
      quality
    };
    await requestJson<GenericOkResponse>('/srs/review', http.RequestMethod.POST, payload);
  }

  public static async invokeCeliaA2A(query: string, sessionId: string, deviceType: string): Promise<CeliaA2AResponse> {
    const payload: CeliaInvokeBody = {
      query,
      session_id: sessionId,
      device_type: deviceType
    };
    const path = AppConfig.getCeliaToken().length > 0 ? '/celia/a2a/invoke' : '/huawei/celia/invoke';
    return requestJson<CeliaA2AResponse>(path, http.RequestMethod.POST, payload);
  }

  public static async saveContinuation(payload: ContinuationRecord): Promise<void> {
    await requestJson<GenericOkResponse>('/harmony/continuation/state', http.RequestMethod.POST, payload);
  }

  public static async getContinuation(sessionId: string): Promise<ContinuationRecord | null> {
    const res = await requestJson<ContinuationResponse>(`/harmony/continuation/state/${encodeURIComponent(sessionId)}`);
    return res.found && res.state ? res.state : null;
  }
}

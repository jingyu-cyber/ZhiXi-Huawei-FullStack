/**
 * BiliMind 知析 ZhiXi — 前端会话管理
 *
 * 管理 B站登录后的 session_id 持久化、用户信息存储、
 * 知识构建任务快照、以及 React Hook 封装。
 */

// ==================== 常量 ====================

const SESSION_KEY = "bilimind_session";
const USER_NAME_KEY = "bilimind_user_name";
const BUILD_TASK_PREFIX = "bilimind_build_task_";
const AUTH_EVENT = "zhixi:auth-session-changed";

function notifyAuthChange(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AUTH_EVENT));
  }
}

// ==================== 类型 ====================

export interface KnowledgeBuildTaskSnapshot {
  taskId: string;
  status: string;
  message: string;
  progress: number;
  currentStep: string;
  updatedAt: number;
}

// ==================== 底层 Storage 操作 ====================

function safeGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // 存储不可用（隐私模式等），静默失败
  }
}

function safeRemove(key: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

// ==================== 认证会话 ====================

/**
 * 读取已持久化的认证会话信息
 */
export function readAuthSession(): {
  sessionId: string | null;
  userName: string | null;
} {
  return {
    sessionId: safeGet(SESSION_KEY),
    userName: safeGet(USER_NAME_KEY),
  };
}

/**
 * 写入认证会话到 localStorage
 */
export function setAuthSession(sessionId: string, userName: string): void {
  safeSet(SESSION_KEY, sessionId);
  safeSet(USER_NAME_KEY, userName);
  notifyAuthChange();
}

/**
 * 清除认证会话（退出登录）
 */
export function clearAuthSession(): void {
  safeRemove(SESSION_KEY);
  safeRemove(USER_NAME_KEY);
  safeRemove("bilimind_remember");
  notifyAuthChange();
}

/**
 * 判断 sessionId 是否有效（非空非 null）
 */
export function isActiveSession(sessionId: string | null): boolean {
  return !!sessionId;
}

// ==================== React Hook ====================

import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

const subscribeHydration = () => () => {};

function subscribeAuth(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === SESSION_KEY || e.key === USER_NAME_KEY) {
      callback();
    }
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(AUTH_EVENT, callback);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(AUTH_EVENT, callback);
  };
}

/**
 * 认证会话 Hook — 在客户端组件中使用
 *
 * 返回 sessionId、userName 和 scopeKey（与 sessionId 相同，用于数据隔离）
 * 监听 storage 与同标签页会话事件以支持跨/同标签页同步
 */
export function useAuthSession(): {
  sessionId: string | null;
  userName: string | null;
  scopeKey: string | null;
} {
  const sessionId = useSyncExternalStore(
    subscribeAuth,
    () => safeGet(SESSION_KEY),
    () => null
  );
  const userName = useSyncExternalStore(
    subscribeAuth,
    () => safeGet(USER_NAME_KEY),
    () => null
  );

  return {
    sessionId,
    userName,
    scopeKey: sessionId, // scopeKey 与 sessionId 一致，用于后端 session_id 参数
  };
}

/**
 * 页面登录守卫：未登录则跳回首页登录页；返回 true 表示已登录可渲染
 */
export function useRequireSession(): boolean {
  const router = useRouter();
  const { sessionId } = useAuthSession();
  const hydrated = useSyncExternalStore(
    subscribeHydration,
    () => true,
    () => false
  );

  useEffect(() => {
    if (hydrated && !sessionId) {
      router.replace("/");
    }
  }, [hydrated, sessionId, router]);

  return hydrated && Boolean(sessionId);
}

// ==================== 知识构建任务持久化 ====================

/**
 * 读取知识构建任务快照
 */
export function readKnowledgeBuildTask(
  sessionId: string
): KnowledgeBuildTaskSnapshot | null {
  if (!sessionId) return null;
  const raw = safeGet(`${BUILD_TASK_PREFIX}${sessionId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as KnowledgeBuildTaskSnapshot;
  } catch {
    return null;
  }
}

/**
 * 写入知识构建任务快照
 */
export function writeKnowledgeBuildTask(
  sessionId: string,
  snapshot: KnowledgeBuildTaskSnapshot
): void {
  if (!sessionId) return;
  try {
    safeSet(`${BUILD_TASK_PREFIX}${sessionId}`, JSON.stringify(snapshot));
  } catch {
    // ignore
  }
}

/**
 * 知析 ZhiXi — 应用内页面导航历史栈
 *
 * 解决各功能页直接调用 window.history / router.back() 时容易退回登录页 `/` 或外部页、
 * 以及缺乏「返回上一页」明确目标的体验问题。
 * 仅在 sessionStorage 中记录应用内功能页路径，跳过登录页 `/` 与 `/embed`。
 */

const NAV_HISTORY_KEY = "zhixi_nav_history";
const MAX_HISTORY_LEN = 30;

const ROUTE_LABELS: Record<string, string> = {
  "/dashboard": "总览空间",
  "/sources": "学习应用",
  "/buddy": "小析伴学",
  "/graph": "知识图谱",
  "/compile": "视频编译",
  "/qa": "知识问答",
  "/plan": "学习规划",
  "/quiz": "知识自测",
  "/library": "收藏与记忆",
  "/proactive": "主动伴学",
  "/harmony": "鸿蒙全场景",
  "/studio": "智创工坊",
  "/sanctuary": "情绪树洞",
  "/weather": "学习气象站",
  "/garden": "3D 知识花园",
  "/agent-pipeline": "Agent 编排管线",
  "/decision": "智慧决策",
  "/beauty": "美美空间",
  "/galaxy": "功能宇宙地图",
};

export function isTrackableRoute(path: string): boolean {
  const clean = path.trim();
  if (!clean || clean === "/") return false;
  if (clean.startsWith("/embed")) return false;
  // /galaxy（3D 功能宇宙地图）必须记入历史栈：
  // 用户从星球进入功能页后点「返回上一页」，期望回到的是那颗星球，
  // 若排除 /galaxy 会直接退到登录后的默认页（小析伴学）。
  return true;
}

export function getRouteLabel(path: string): string {
  const clean = path.split("?")[0].trim();
  if (ROUTE_LABELS[clean]) return ROUTE_LABELS[clean];
  if (clean.startsWith("/node/")) return "知识点详情";
  if (clean.startsWith("/video/")) return "视频详情";
  return "上一页";
}

export function pushNavHistory(stack: string[], path: string): string[] {
  const clean = path.trim();
  if (!isTrackableRoute(clean)) return stack;
  if (stack.length > 0 && stack[stack.length - 1] === clean) return stack;
  const next = [...stack, clean];
  return next.length > MAX_HISTORY_LEN ? next.slice(next.length - MAX_HISTORY_LEN) : next;
}

function isSameHistoryEntry(entry: string, currentPath: string): boolean {
  if (entry === currentPath) return true;
  if (!currentPath.includes("?") && entry.split("?")[0] === currentPath) return true;
  return false;
}

export function peekPreviousRoute(stack: string[], currentPath: string): string | null {
  const cleanCurrent = currentPath.trim();
  let idx = stack.length - 1;
  while (idx >= 0 && isSameHistoryEntry(stack[idx], cleanCurrent)) {
    idx -= 1;
  }
  return idx >= 0 ? stack[idx] : null;
}

export function popPreviousRoute(
  stack: string[],
  currentPath: string
): { target: string; nextStack: string[] } {
  const cleanCurrent = currentPath.trim();
  const next = [...stack];
  while (next.length > 0 && isSameHistoryEntry(next[next.length - 1], cleanCurrent)) {
    next.pop();
  }
  const prev = next[next.length - 1];
  if (prev && isTrackableRoute(prev)) {
    return { target: prev, nextStack: next };
  }
  const cleanBase = cleanCurrent.split("?")[0];
  const fallback = cleanBase === "/dashboard" ? "/buddy" : "/dashboard";
  return { target: fallback, nextStack: [fallback] };
}

function readStack(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = sessionStorage.getItem(NAV_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function writeStack(stack: string[]): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(NAV_HISTORY_KEY, JSON.stringify(stack));
  } catch {
    // 隐私模式或存储受限时静默降级
  }
}

export function recordRouteVisit(path: string): void {
  if (!isTrackableRoute(path)) return;
  const stack = readStack();
  const next = pushNavHistory(stack, path);
  if (next !== stack) {
    writeStack(next);
  }
}

export function pushDockJumpFrom(stack: string[], fromPath: string): string[] {
  const cleanBase = fromPath.split("?")[0].trim();
  if (cleanBase === "/buddy") {
    return pushNavHistory(stack, "/dashboard");
  }
  return stack;
}

/**
 * 从功能球（PlanetDockOrb）离开小析伴学舞台 `/buddy` 跳转至具体功能页时，
 * 先把「总览空间 /dashboard」压入导航栈，避免在功能页点击「返回上一页」直接退回黑底表情舞台。
 */
export function recordDockJumpFrom(fromPath: string): void {
  const stack = readStack();
  const next = pushDockJumpFrom(stack, fromPath);
  if (next !== stack) {
    writeStack(next);
  }
}

export function peekBackRoute(currentPath: string): string | null {
  return peekPreviousRoute(readStack(), currentPath);
}

export function popBackTarget(currentPath: string): string {
  const { target, nextStack } = popPreviousRoute(readStack(), currentPath);
  writeStack(nextStack);
  return target;
}

export function clearNavHistory(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(NAV_HISTORY_KEY);
  } catch {
    // ignore
  }
}

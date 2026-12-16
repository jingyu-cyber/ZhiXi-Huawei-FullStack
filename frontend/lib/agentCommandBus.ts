"use client";

import { useEffect, useRef } from "react";

/**
 * 全站跨页智能体动作总线（支持「语音唤醒 / 直接语音输入 -> 切页 + 自动填参并执行操作」）。
 * 同时支持：
 * 1) 内存 + sessionStorage 单次消费队列（15 秒内有效），用于跨路由跳转后立即触发目标动作；
 * 2) CustomEvent("zhixi:agent-command")，用于已在目标页时直接原地执行，无需刷新路由；
 * 3) URL query 参数兜底（例如 /studio?tab=ppt&topic=...&auto=1），支持深链直接触发。
 */

export interface AgentPageCommand {
  id: string;
  targetPath: string;
  href: string;
  action: string;
  payload?: Record<string, string>;
  label: string;
  createdAt: number;
}

export interface RouterLike {
  push: (href: string) => void;
}

const STORAGE_KEY = "zhixi_agent_pending_cmd_v1";
const CMD_TTL_MS = 15_000;
const EVENT_NAME = "zhixi:agent-command";

let memoryPendingCmd: AgentPageCommand | null = null;
const consumedIds = new Set<string>();

function readStoredCommand(): AgentPageCommand | null {
  if (memoryPendingCmd) return memoryPendingCmd;
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AgentPageCommand;
    if (!parsed || typeof parsed.targetPath !== "string" || typeof parsed.action !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function clearStoredCommand(id?: string): void {
  if (id) consumedIds.add(id);
  memoryPendingCmd = null;
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage restriction
  }
}

export function createAgentCommand(
  input: Omit<AgentPageCommand, "id" | "createdAt">
): AgentPageCommand {
  return {
    ...input,
    id: `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
  };
}

/**
 * 派发跨页动作指令：
 * - 若当前已在目标路径（且无需更改关键 query），直接就地派发事件执行；
 * - 否则写入单次消费队列并导航过去，目标页挂载后立即自动执行。
 */
export function dispatchAgentCommand(
  input: Omit<AgentPageCommand, "id" | "createdAt">,
  router?: RouterLike
): AgentPageCommand {
  const cmd = createAgentCommand(input);
  memoryPendingCmd = cmd;
  if (typeof window !== "undefined") {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(cmd));
    } catch {
      // ignore
    }
    const curPath = window.location.pathname;
    const curFull = `${curPath}${window.location.search}`;
    if (curPath === cmd.targetPath) {
      if (cmd.href !== curFull && router) {
        router.push(cmd.href);
      }
      window.dispatchEvent(new CustomEvent<AgentPageCommand>(EVENT_NAME, { detail: cmd }));
      return cmd;
    }
    if (router) {
      router.push(cmd.href);
      return cmd;
    }
    window.location.href = cmd.href;
  }
  return cmd;
}

/** 从 URL query 参数解析动作（例如兼容后端 agent.py 返回的深链参数） */
export function extractCommandFromSearch(targetPath: string, search: string): AgentPageCommand | null {
  if (!search || search.length <= 1) return null;
  const sp = new URLSearchParams(search);
  const auto = sp.get("auto");
  const actionParam = sp.get("action");

  if (targetPath === "/studio" && auto === "1") {
    const tab = sp.get("tab") || "ppt";
    if (tab === "ppt") {
      return createAgentCommand({
        targetPath,
        href: `${targetPath}?${sp.toString()}`,
        action: "generate_ppt",
        payload: { topic: sp.get("topic") || "" },
        label: "生成 PPT",
      });
    }
    if (tab === "charts") {
      const expr = sp.get("expr") || "";
      return createAgentCommand({
        targetPath,
        href: `${targetPath}?${sp.toString()}`,
        action: sp.get("mode") === "3d" ? "chart_surface3d" : "chart_func2d",
        payload: expr ? { expr } : undefined,
        label: sp.get("mode") === "3d" ? "3D 曲面图" : "2D 函数图",
      });
    }
    if (tab === "literature") {
      return createAgentCommand({
        targetPath,
        href: `${targetPath}?${sp.toString()}`,
        action: "load_sample_literature",
        label: "文献精读",
      });
    }
    if (tab === "images") {
      return createAgentCommand({
        targetPath,
        href: `${targetPath}?${sp.toString()}`,
        action: "generate_poster",
        payload: { prompt: sp.get("prompt") || "", title: sp.get("title") || "" },
        label: "配图海报生成",
      });
    }
  }

  if (actionParam) {
    const payload: Record<string, string> = {};
    sp.forEach((v, k) => {
      if (k !== "action" && k !== "auto") payload[k] = v;
    });
    return createAgentCommand({
      targetPath,
      href: `${targetPath}?${sp.toString()}`,
      action: actionParam,
      payload,
      label: actionParam,
    });
  }

  if (auto === "1") {
    const payload: Record<string, string> = {};
    sp.forEach((v, k) => {
      if (k !== "auto") payload[k] = v;
    });
    return createAgentCommand({
      targetPath,
      href: `${targetPath}?${sp.toString()}`,
      action: "auto",
      payload,
      label: targetPath,
    });
  }

  return null;
}

/**
 * 业务页面接入 Hook：
 * 自动消费针对 targetPath 的挂起命令、URL 深链参数，并在当前页监听后续语音指令。
 */
export function useAgentCommand(
  targetPath: string,
  onCommand: (cmd: AgentPageCommand) => void
): void {
  const cbRef = useRef(onCommand);
  useEffect(() => {
    cbRef.current = onCommand;
  }, [onCommand]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const now = Date.now();

    const pending = readStoredCommand();
    if (
      pending &&
      pending.targetPath === targetPath &&
      !consumedIds.has(pending.id) &&
      now - pending.createdAt <= CMD_TTL_MS
    ) {
      clearStoredCommand(pending.id);
      const timer = setTimeout(() => cbRef.current(pending), 40);
      return () => clearTimeout(timer);
    }

    const fromQuery = extractCommandFromSearch(targetPath, window.location.search);
    if (fromQuery) {
      const cleanKey = `${targetPath}:${window.location.search}`;
      if (!consumedIds.has(cleanKey)) {
        consumedIds.add(cleanKey);
        const timer = setTimeout(() => cbRef.current(fromQuery), 60);
        return () => clearTimeout(timer);
      }
    }
  }, [targetPath]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const listener = (ev: Event) => {
      const detail = (ev as CustomEvent<AgentPageCommand>).detail;
      if (!detail || detail.targetPath !== targetPath || consumedIds.has(detail.id)) return;
      clearStoredCommand(detail.id);
      cbRef.current(detail);
    };
    window.addEventListener(EVENT_NAME, listener as EventListener);
    return () => window.removeEventListener(EVENT_NAME, listener as EventListener);
  }, [targetPath]);
}

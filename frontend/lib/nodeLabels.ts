export const NODE_TYPE_LABELS: Record<string, string> = {
  topic: "主题",
  concept: "概念",
  method: "方法",
  tool: "工具",
  task: "任务",
};

export function formatNodeType(nodeType?: string | null): string {
  const key = (nodeType ?? "").trim().toLowerCase();
  if (!key) return "概念";
  return NODE_TYPE_LABELS[key] || nodeType!.trim() || "概念";
}

export function dedupeRelatedNodes<T extends { id?: number; name: string }>(nodes: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const n of nodes) {
    const key = (n.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  return out;
}

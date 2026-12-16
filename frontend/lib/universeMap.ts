import {
  PLANET_ZONES,
  type FeatureItem,
  type PlanetZone,
  type PlanetZoneId,
} from "./features.ts";

export interface UniverseMapNode {
  zoneId: PlanetZoneId;
  sectorCode: string;
  cx: number;
  cy: number;
  r: number;
  defaultEntryHref: string;
}

export const UNIVERSE_MAP_VIEWBOX = {
  width: 280,
  height: 128,
} as const;

export const UNIVERSE_MAP_NODES: Record<PlanetZoneId, UniverseMapNode> = {
  knowledge: {
    zoneId: "knowledge",
    sectorCode: "SEC-01",
    cx: 46,
    cy: 86,
    r: 12,
    defaultEntryHref: "/graph",
  },
  companion: {
    zoneId: "companion",
    sectorCode: "SEC-02",
    cx: 116,
    cy: 42,
    r: 13,
    defaultEntryHref: "/plan",
  },
  studio: {
    zoneId: "studio",
    sectorCode: "SEC-03",
    cx: 186,
    cy: 84,
    r: 12,
    defaultEntryHref: "/studio?tab=ppt",
  },
  sanctuary: {
    zoneId: "sanctuary",
    sectorCode: "SEC-04",
    cx: 234,
    cy: 39,
    r: 11,
    defaultEntryHref: "/sanctuary",
  },
};

export const UNIVERSE_MAP_ORDER: PlanetZoneId[] = [
  "knowledge",
  "companion",
  "studio",
  "sanctuary",
];

/** 4 大星区实际功能模块总数，避免地图文案硬编码后与功能区脱节 */
export const UNIVERSE_TOTAL_MODULES = PLANET_ZONES.reduce(
  (total, zone) => total + zone.features.length,
  0
);

export const UNIVERSE_SECTOR_COUNT = PLANET_ZONES.length;

export function getUniverseModuleCount(zoneId: PlanetZoneId): number {
  return getPlanetZone(zoneId).features.length;
}

/** 当前路由命中的功能模块（优先精确匹配含 query 的入口），用于地图「当前所在」标识 */
export function findFeatureByPath(
  zoneId: PlanetZoneId,
  pathname: string
): FeatureItem | undefined {
  const clean = (pathname || "").trim();
  if (!clean) return undefined;
  const features = getPlanetZone(zoneId).features;
  const exact = features.find((item) => item.href === clean);
  if (exact) return exact;
  const base = clean.split("?")[0];
  return features.find((item) => item.href.split("?")[0] === base);
}

export function getUniverseNode(zoneId: PlanetZoneId): UniverseMapNode {
  return UNIVERSE_MAP_NODES[zoneId];
}

export function getPlanetZone(zoneId: PlanetZoneId): PlanetZone {
  return PLANET_ZONES.find((z) => z.id === zoneId) ?? PLANET_ZONES[0];
}

export function getPlanetDefaultFeature(zoneId: PlanetZoneId): FeatureItem {
  const zone = getPlanetZone(zoneId);
  const node = getUniverseNode(zoneId);
  return (
    zone.features.find((item) => item.href === node.defaultEntryHref) ??
    zone.features[0]
  );
}

/**
 * 构建星座航线二次贝塞尔曲线路径，保证相邻与跨星区航线弧度优雅不贴边。
 */
export function buildWarpRoutePath(fromId: PlanetZoneId, toId: PlanetZoneId): string {
  const from = getUniverseNode(fromId);
  const to = getUniverseNode(toId);
  const mx = (from.cx + to.cx) / 2;
  const my = (from.cy + to.cy) / 2;
  const dx = to.cx - from.cx;
  const dy = to.cy - from.cy;
  const dist = Math.hypot(dx, dy) || 1;
  const bend = Math.min(24, Math.max(10, dist * 0.22));
  const ctrlX = Number((mx - (dy / dist) * bend).toFixed(1));
  const ctrlY = Number((my + (dx / dist) * bend * 0.65).toFixed(1));
  return `M ${from.cx} ${from.cy} Q ${ctrlX} ${ctrlY} ${to.cx} ${to.cy}`;
}

export type RocketWarpMode = "switch-planet" | "enter-feature";

export function resolveWarpDurationMs(
  mode: RocketWarpMode,
  reducedMotion: boolean
): number {
  if (reducedMotion) return 180;
  return mode === "switch-planet" ? 950 : 1080;
}

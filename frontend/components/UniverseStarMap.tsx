"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { FEATURE_ICONS } from "@/components/FeatureIcon";
import {
  PLANET_ZONES,
  type FeatureItem,
  type PlanetZone,
  type PlanetZoneId,
} from "@/lib/features";
import {
  UNIVERSE_MAP_NODES,
  UNIVERSE_MAP_ORDER,
  UNIVERSE_MAP_VIEWBOX,
  UNIVERSE_SECTOR_COUNT,
  UNIVERSE_TOTAL_MODULES,
  buildWarpRoutePath,
  findFeatureByPath,
  getPlanetDefaultFeature,
} from "@/lib/universeMap";

interface UniverseStarMapProps {
  activeZoneId: PlanetZoneId;
  activePath: string;
  isWarping: boolean;
  focusMode?: boolean;
  onSelectZone: (zoneId: PlanetZoneId) => void;
  onLaunchFeature: (feature: FeatureItem, zone: PlanetZone) => void;
}

const MAP_STAR_DOTS = [
  { x: 18, y: 20, r: 1.1 },
  { x: 64, y: 26, r: 0.9 },
  { x: 86, y: 102, r: 1.2 },
  { x: 146, y: 18, r: 1.0 },
  { x: 162, y: 112, r: 0.9 },
  { x: 212, y: 22, r: 1.1 },
  { x: 256, y: 98, r: 1.3 },
  { x: 264, y: 62, r: 0.8 },
];

export default function UniverseStarMap({
  activeZoneId,
  activePath,
  isWarping,
  focusMode = false,
  onSelectZone,
  onLaunchFeature,
}: UniverseStarMapProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(Boolean(focusMode));
  const [hoveredZoneId, setHoveredZoneId] = useState<PlanetZoneId | null>(null);
  const cleanActivePath = activePath.split("?")[0];

  useEffect(() => {
    void Promise.resolve().then(() => {
      setDesktopCollapsed(Boolean(focusMode));
      if (focusMode) setDrawerOpen(false);
    });
  }, [focusMode]);

  // 窄屏抽屉打开时支持 Esc 先收起地图
  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [drawerOpen]);

  const zoneById = new Map<PlanetZoneId, PlanetZone>(
    PLANET_ZONES.map((z) => [z.id, z])
  );

  const routePairs: Array<[PlanetZoneId, PlanetZoneId]> = [
    ["knowledge", "companion"],
    ["companion", "studio"],
    ["studio", "sanctuary"],
  ];

  const activeNode = UNIVERSE_MAP_NODES[activeZoneId];
  const activeFeature = findFeatureByPath(activeZoneId, activePath);
  const totalChips = UNIVERSE_TOTAL_MODULES;

  return (
    <>
      <button
        type="button"
        data-testid="universe-map-toggle"
        className={`universe-map-toggle ${drawerOpen ? "is-open" : ""} ${desktopCollapsed ? "is-desktop-visible" : ""}`}
        aria-expanded={drawerOpen || !desktopCollapsed}
        onClick={() => {
          if (typeof window !== "undefined" && window.innerWidth > 1020) {
            setDesktopCollapsed((v) => !v);
          } else {
            setDrawerOpen((v) => !v);
          }
        }}
      >
        <span>🗺️</span>
        <span>{drawerOpen ? "收起地图" : "功能宇宙地图"}</span>
      </button>

      <aside
        className={`universe-map-panel ${drawerOpen ? "is-open" : ""} ${desktopCollapsed ? "is-collapsed" : ""}`}
        data-testid="universe-star-map"
        aria-label="知析功能宇宙地图"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="universe-map-header">
          <div>
            <span className="universe-map-kicker">ZHIXI GALAXY ATLAS</span>
            <h2 className="universe-map-heading">功能宇宙地图</h2>
            <p className="universe-map-now">
              <span aria-hidden="true">◎</span>
              {activeFeature ? `当前所在 · ${activeFeature.shortLabel}` : "当前 · 星际航道总览"}
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="universe-map-pill">
              {UNIVERSE_SECTOR_COUNT} 大星区 · {totalChips} 模块
            </span>
            <button
              type="button"
              className="universe-map-collapse-btn"
              title="收起功能宇宙地图"
              aria-label="收起功能宇宙地图"
              onClick={() => {
                setDesktopCollapsed(true);
                setDrawerOpen(false);
              }}
            >
              ✕
            </button>
          </div>
        </div>

        {/* 交互式星座航线图 */}
        <div className="universe-map-radar">
          <svg
            className="universe-map-svg"
            viewBox={`0 0 ${UNIVERSE_MAP_VIEWBOX.width} ${UNIVERSE_MAP_VIEWBOX.height}`}
            role="group"
            aria-label="四大星球星际航线示意图，可使用 Tab 聚焦星球并按回车切换"
          >
            {/* 深空星点 */}
            {MAP_STAR_DOTS.map((dot, idx) => (
              <circle
                key={idx}
                cx={dot.x}
                cy={dot.y}
                r={dot.r}
                fill="#cbd5f5"
                opacity="0.45"
              />
            ))}

            {/* 星球间跃迁航线 */}
            {routePairs.map(([fromId, toId]) => {
              const d = buildWarpRoutePath(fromId, toId);
              const isConnected =
                fromId === activeZoneId ||
                toId === activeZoneId ||
                fromId === hoveredZoneId ||
                toId === hoveredZoneId;
              return (
                <path
                  key={`${fromId}-${toId}`}
                  d={d}
                  className={`universe-map-route ${isConnected ? "is-live" : ""}`}
                  fill="none"
                  stroke={isConnected ? "rgba(125, 211, 252, 0.72)" : "rgba(148, 163, 184, 0.3)"}
                  strokeWidth={isConnected ? "1.6" : "1.1"}
                  strokeDasharray={isConnected ? "4 3" : "2 4"}
                />
              );
            })}

            {/* 4 颗可点击星球坐标点 */}
            {UNIVERSE_MAP_ORDER.map((zoneId) => {
              const node = UNIVERSE_MAP_NODES[zoneId];
              const zone = zoneById.get(zoneId);
              if (!zone) return null;
              const isCur = zoneId === activeZoneId;
              const shortTitle = zone.name.replace("星", "");
              return (
                <g
                  key={zoneId}
                  className={`universe-map-svg-node ${isCur ? "is-active" : ""}`}
                  style={{ cursor: isWarping ? "wait" : "pointer" }}
                  role="button"
                  tabIndex={isWarping ? -1 : 0}
                  aria-label={
                    isCur
                      ? `${zone.name}（当前星区），按回车乘火箭进入默认模块`
                      : `星图节点：${zone.name}，共 ${zone.features.length} 个模块`
                  }
                  aria-current={isCur ? "true" : undefined}
                  onMouseEnter={() => setHoveredZoneId(zoneId)}
                  onMouseLeave={() => setHoveredZoneId(null)}
                  onFocus={() => setHoveredZoneId(zoneId)}
                  onBlur={() => setHoveredZoneId(null)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    if (isWarping) return;
                    if (isCur) {
                      onLaunchFeature(getPlanetDefaultFeature(zoneId), zone);
                    } else {
                      onSelectZone(zoneId);
                    }
                  }}
                  onClick={() => {
                    if (isWarping) return;
                    if (isCur) {
                      onLaunchFeature(getPlanetDefaultFeature(zoneId), zone);
                    } else {
                      onSelectZone(zoneId);
                    }
                  }}
                >
                  <title>
                    {node.sectorCode} · {zone.name} · {zone.features.length} 个功能模块
                  </title>
                  {isCur && (
                    <circle
                      cx={node.cx}
                      cy={node.cy}
                      r={node.r + 7}
                      fill="none"
                      stroke={zone.accent}
                      strokeWidth="1.2"
                      opacity="0.7"
                      className="universe-map-pulse"
                    />
                  )}
                  <ellipse
                    cx={node.cx}
                    cy={node.cy}
                    rx={node.r + 5}
                    ry={Math.max(3.5, (node.r + 5) * 0.34)}
                    fill="none"
                    stroke={zone.accent}
                    strokeWidth="1"
                    opacity={isCur ? 0.85 : 0.42}
                    transform={`rotate(-18 ${node.cx} ${node.cy})`}
                  />
                  <circle
                    cx={node.cx}
                    cy={node.cy}
                    r={isCur ? node.r : node.r - 1.5}
                    fill={zone.accent}
                    stroke="#ffffff"
                    strokeOpacity={isCur ? 0.95 : 0.35}
                    strokeWidth={isCur ? 1.8 : 1}
                  />
                  <text
                    x={node.cx}
                    y={node.cy + node.r + 17}
                    textAnchor="middle"
                    fill={isCur ? "#ffffff" : "#cbd5f5"}
                    fontSize="9.5"
                    fontWeight={isCur ? "700" : "500"}
                  >
                    {shortTitle}
                  </text>
                </g>
              );
            })}

            {/* 当前停泊火箭指示标 */}
            <g
              transform={`translate(${activeNode.cx + 12}, ${activeNode.cy - 18})`}
              aria-hidden="true"
            >
              <path
                d="M0 7 L8 2 L6 10 Z"
                fill="#fef08a"
                stroke="#ffffff"
                strokeWidth="0.7"
              />
            </g>
          </svg>
        </div>

        {/* 4 大星区卡片与乘火箭进入入口 */}
        <div className="universe-sector-list">
          {PLANET_ZONES.map((zone) => {
            const node = UNIVERSE_MAP_NODES[zone.id];
            const isCur = zone.id === activeZoneId;
            const defaultFeat = getPlanetDefaultFeature(zone.id);
            const cardVars = {
              "--zone-accent": zone.accent,
              "--zone-glow": zone.glow,
            } as CSSProperties;

            return (
              <div
                key={zone.id}
                data-zone-card={zone.id}
                className={`universe-sector-card ${isCur ? "is-active" : ""} ${
                  hoveredZoneId === zone.id ? "is-hovered" : ""
                }`}
                style={cardVars}
                onMouseEnter={() => setHoveredZoneId(zone.id)}
                onMouseLeave={() => setHoveredZoneId(null)}
              >
                <button
                  type="button"
                  data-zone-id={zone.id}
                  disabled={isWarping}
                  className="universe-sector-head"
                  title={
                    isCur
                      ? "当前停泊星区 · 使用下方「乘火箭进入」直达默认模块"
                      : `切换至${zone.name}`
                  }
                  aria-label={
                    isCur
                      ? `${zone.name}，当前停泊星区，共 ${zone.features.length} 个模块`
                      : `切换至${zone.name}，共 ${zone.features.length} 个模块`
                  }
                  onClick={() => {
                    if (!isCur) {
                      onSelectZone(zone.id);
                    }
                  }}
                >
                  <span className="universe-sector-orb" aria-hidden="true" />
                  <span className="universe-sector-meta">
                    <span className="universe-sector-top">
                      <small className="universe-sector-code">{node.sectorCode}</small>
                      <strong>{zone.name}</strong>
                    </span>
                    <span className="universe-sector-sub">{zone.subtitle}</span>
                  </span>
                  <span className="universe-sector-count">
                    {isCur ? "当前停泊" : `${zone.features.length} 模块 ›`}
                  </span>
                </button>

                {isCur && (
                  <div className="universe-sector-body">
                    <div className="universe-sector-chips">
                      {zone.features.map((feat) => {
                        const featBase = feat.href.split("?")[0];
                        const isRouteCur =
                          activePath === feat.href ||
                          (!feat.href.includes("?") && cleanActivePath === featBase);
                        return (
                          <button
                            key={feat.id}
                            type="button"
                            disabled={isWarping}
                            className={`universe-chip ${isRouteCur ? "is-current" : ""}`}
                            title={isRouteCur ? `当前所在页面 · ${feat.desc}` : feat.desc}
                            aria-current={isRouteCur ? "page" : undefined}
                            onClick={() => {
                              setDrawerOpen(false);
                              onLaunchFeature(feat, zone);
                            }}
                          >
                            <span className="universe-chip-icon" aria-hidden="true">
                              {FEATURE_ICONS[feat.icon]}
                            </span>
                            <span>{feat.shortLabel}</span>
                            {isRouteCur && <small className="universe-chip-here">当前</small>}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      data-testid="planet-rocket-enter-btn"
                      disabled={isWarping}
                      className="universe-rocket-cta"
                      onClick={() => {
                        setDrawerOpen(false);
                        onLaunchFeature(defaultFeat, zone);
                      }}
                    >
                      <span>🚀 乘火箭进入「{defaultFeat.shortLabel}」学习</span>
                      <span aria-hidden="true">→</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </aside>
    </>
  );
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import FeatureShell from "@/components/FeatureShell";
import KnowledgeGarden3D, { type GardenAmbience, type GardenCareEvent } from "@/components/KnowledgeGarden3D";
import { authApi, treeApi } from "@/lib/api";
import { useAuthSession, readAuthSession } from "@/lib/session";
import { useAgentCommand } from "@/lib/agentCommandBus";
import { fetchCityWeatherCached, type CachedWeatherSnapshot } from "@/lib/weatherCache";

type StagePreview = "real" | "seed" | "sprout" | "lush" | "forest";

interface GardenCareState {
  water: number;
  fertilizer: number;
  energy: number;
  fruits: number;
}

const DEFAULT_CARE: GardenCareState = { water: 5, fertilizer: 3, energy: 40, fruits: 1 };

const STAGE_PRESETS: Record<StagePreview, { label: string; videos: number; nodes: number; memories: number } | null> = {
  real: null,
  seed: { label: "种子期", videos: 1, nodes: 8, memories: 4 },
  sprout: { label: "抽芽期", videos: 5, nodes: 28, memories: 12 },
  lush: { label: "繁茂期", videos: 12, nodes: 72, memories: 22 },
  forest: { label: "森林期", videos: 24, nodes: 180, memories: 36 },
};

function getGardenStage(nodes: number): string {
  if (nodes >= 120) return "森林期";
  if (nodes >= 50) return "繁茂期";
  if (nodes >= 15) return "抽芽期";
  return "种子期";
}

export default function GardenPage() {
  const { sessionId } = useAuthSession();
  const [compiled, setCompiled] = useState(0);
  const [nodes, setNodes] = useState(0);
  const [memories, setMemories] = useState(0);
  const [topics, setTopics] = useState<Array<{ id: number; name: string; definition?: string }>>([]);
  const [concepts, setConcepts] = useState<Array<{ id: number; name: string; definition?: string }>>([]);

  const [stagePreview, setStagePreview] = useState<StagePreview>("real");
  const [ambience, setAmbience] = useState<GardenAmbience>("day");
  const [weatherSnap, setWeatherSnap] = useState<CachedWeatherSnapshot | null>(null);
  const [careNotice, setCareNotice] = useState("");
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [careEvent, setCareEvent] = useState<GardenCareEvent | null>(null);
  const [care, setCare] = useState<GardenCareState>(() => {
    if (typeof window === "undefined") return DEFAULT_CARE;
    try {
      const sid = readAuthSession().sessionId || "anon";
      const raw = localStorage.getItem(`zhixi_garden_care:${sid}`);
      if (raw) return { ...DEFAULT_CARE, ...JSON.parse(raw) };
    } catch {
      // ignore
    }
    return DEFAULT_CARE;
  });

  const persistCare = (next: GardenCareState, msg: string) => {
    setCare(next);
    setCareNotice(msg);
    try {
      const sid = sessionId || readAuthSession().sessionId || "anon";
      localStorage.setItem(`zhixi_garden_care:${sid}`, JSON.stringify(next));
    } catch {
      // ignore
    }
    setTimeout(() => setCareNotice(""), 2400);
  };

  useEffect(() => {
    let cancelled = false;
    void fetchCityWeatherCached("北京").then((snap) => {
      if (!cancelled) setWeatherSnap(snap);
    });
    if (!sessionId) {
      return () => {
        cancelled = true;
      };
    }
    Promise.allSettled([
      authApi.restoreState(sessionId),
      treeApi.getStats(sessionId),
      treeApi.getTopics(sessionId),
      treeApi.getGraph({ sessionId, limit: 60 }),
    ]).then(([rRes, sRes, tRes, gRes]) => {
      if (cancelled) return;
      if (rRes.status === "fulfilled") {
        setCompiled(rRes.value.total_compiled || 0);
        setNodes(rRes.value.knowledge_node_count || 0);
        setMemories(rRes.value.memory_node_count || 0);
      }
      if (sRes.status === "fulfilled" && sRes.value.total_nodes > 0) {
        setNodes(sRes.value.total_nodes);
      }
      if (tRes.status === "fulfilled") {
        setTopics(tRes.value || []);
      }
      if (gRes.status === "fulfilled" && Array.isArray(gRes.value?.nodes)) {
        setConcepts(
          gRes.value.nodes.slice(0, 32).map((n) => ({
            id: n.id,
            name: n.name,
            definition: n.definition,
          }))
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const override = STAGE_PRESETS[stagePreview];
  const displayCompiled = override ? override.videos : compiled;
  const displayNodes = override ? override.nodes : nodes;
  const displayMemories = override ? override.memories : memories;
  const stageLabel = getGardenStage(displayNodes);

  const handleWater = () => {
    const water = care.water > 0 ? care.water - 1 : 5;
    const energy = Math.min(100, care.energy + 20);
    setCareEvent({ id: Date.now(), kind: "water" });
    persistCare({ ...care, water, energy }, "💧 浇水成功，知识树活力 +20%");
  };

  const handleFertilize = () => {
    const fertilizer = care.fertilizer > 0 ? care.fertilizer - 1 : 3;
    const energy = Math.min(100, care.energy + 35);
    setCareEvent({ id: Date.now(), kind: "fertilize" });
    persistCare({ ...care, fertilizer, energy }, "✨ 施肥成功，知识结晶加速生长 +35%");
  };

  const handleHarvest = () => {
    if (care.energy < 100) return;
    setCareEvent({ id: Date.now(), kind: "harvest" });
    persistCare(
      { ...care, energy: 15, fruits: care.fruits + 1, water: care.water + 2, fertilizer: care.fertilizer + 1 },
      "🍎 采收 1 枚知识果实！水肥已自动补充"
    );
  };

  useAgentCommand("/garden", (cmd) => {
    if (cmd.action === "water") {
      handleWater();
    } else if (cmd.action === "fertilize") {
      handleFertilize();
    } else if (cmd.action === "harvest") {
      handleHarvest();
    }
  });

  const syncAmbienceWithClock = () => {
    const h = new Date().getHours();
    const next: GardenAmbience = h >= 20 || h < 6 ? "night" : h >= 17 ? "sunset" : "day";
    setAmbience(next);
    setCareNotice(`🌤 已同步${weatherSnap?.city || "北京"}当前时段光影 (${weatherSnap?.desc || "实时"} ${weatherSnap?.temp ?? "--"}°C)`);
    setTimeout(() => setCareNotice(""), 2600);
  };

  return (
    <FeatureShell title="3D 知识花园" subtitle="点击岛屿树影或晶花查看关联知识 · 支持光影、阶段演进与互动培育" fullBleed>
      <div className="lx-garden-wrap">
        <KnowledgeGarden3D
          compiledVideos={displayCompiled}
          knowledgeNodes={displayNodes}
          memoryNodes={displayMemories}
          topics={topics}
          concepts={concepts}
          ambience={ambience}
          careEvent={careEvent}
        />

        <div className={`lx-garden-hud ${hudCollapsed ? "is-collapsed" : ""}`}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div className="lx-garden-badge">
              绿洲阶段 · {stageLabel}
              {stagePreview !== "real" ? "（预览演进态）" : ""}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {!hudCollapsed && weatherSnap && (
                <button type="button" className="lx-chip" onClick={syncAmbienceWithClock} title="点击按实时气象同步花园光影">
                  🌤 {weatherSnap.city} {weatherSnap.temp}°C · 同步光影
                </button>
              )}
              <button
                type="button"
                className="lx-chip"
                onClick={() => setHudCollapsed((v) => !v)}
                aria-label={hudCollapsed ? "展开培育面板" : "收起培育面板"}
              >
                {hudCollapsed ? "展开面板 ▴" : "收起 ▾"}
              </button>
            </div>
          </div>
          {!hudCollapsed && (
            <>
              <div className="lx-garden-stats">
                <span>{displayCompiled} 门编译树影</span>
                <span>{displayNodes} 颗知识晶花</span>
                <span>{displayMemories} 枚记忆流萤</span>
              </div>

              <div className="lx-garden-care-box">
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--ink)" }}>
                  <strong>🌱 绿洲培育 · 成熟度 {care.energy}%</strong>
                  <span>🍎 {care.fruits} 果实</span>
                </div>
                <div className="lx-garden-care-bar">
                  <div className="lx-garden-care-fill" style={{ width: `${care.energy}%` }} />
                </div>
                <div className="lx-btn-row">
                  <button type="button" className="lx-chip" onClick={handleWater}>
                    💧 浇水 ({care.water})
                  </button>
                  <button type="button" className="lx-chip" onClick={handleFertilize}>
                    ✨ 施肥 ({care.fertilizer})
                  </button>
                  <button type="button" className="lx-chip" disabled={care.energy < 100} onClick={handleHarvest}>
                    🍎 {care.energy >= 100 ? "采收果实" : "待成熟"}
                  </button>
                </div>
                {careNotice && <div className="lx-muted-note" style={{ color: "var(--primary)", fontWeight: 600 }}>{careNotice}</div>}
              </div>

              <div className="lx-pill-group" aria-label="成长阶段预览">
                {(
                  [
                    ["real", "真实进度"],
                    ["seed", "种子期"],
                    ["sprout", "抽芽期"],
                    ["lush", "繁茂期"],
                    ["forest", "森林期"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`lx-chip ${stagePreview === id ? "is-active" : ""}`}
                    onClick={() => setStagePreview(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="lx-pill-group" aria-label="光影氛围切换">
                {(
                  [
                    ["day", "清风日间"],
                    ["sunset", "金色黄昏"],
                    ["night", "星夜萤光"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`lx-chip ${ambience === id ? "is-active" : ""}`}
                    onClick={() => setAmbience(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="lx-btn-row">
                <Link href="/compile" className="btn btn-primary" style={{ textDecoration: "none" }}>
                  去编译种树
                </Link>
                <Link href="/plan" className="lx-chip" style={{ textDecoration: "none" }}>
                  浇水巩固复习
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </FeatureShell>
  );
}

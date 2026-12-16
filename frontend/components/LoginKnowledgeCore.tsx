"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import type { PlanetThemePreset } from "@/lib/features";

const LoginZhiXiPlanet3D = dynamic(
  () => import("@/components/LoginZhiXiPlanet3D"),
  {
    ssr: false,
    loading: () => (
      <div className="login-core-loading" aria-hidden="true">
        <div className="login-core-loading-orb" />
      </div>
    ),
  }
);

type SatelliteId = "prereq" | "evidence" | "srs" | "harmony";

interface SatelliteNode {
  id: SatelliteId;
  title: string;
  subtitle: string;
  sceneName: string;
  detail: string;
  accent: string;
  mood: PlanetThemePreset;
}

const SATELLITES: SatelliteNode[] = [
  {
    id: "prereq",
    title: "前置依赖",
    subtitle: "拓扑拆解",
    sceneName: "织星岛 · 极光晨曦",
    detail: "原创学院少女学伴与小析在 3D 透明星尘球中共荡秋千 · 自动梳理概念前置依赖，规划零门槛学习路径",
    accent: "#10b981",
    mood: "aurora",
  },
  {
    id: "evidence",
    title: "视频证据",
    subtitle: "原片定位",
    sceneName: "织星岛 · 星夜微光",
    detail: "AI 问答每条结论均锚定原片时间戳（如 04:18），点击即刻溯源校验",
    accent: "#38bdf8",
    mood: "terra",
  },
  {
    id: "srs",
    title: "遗忘曲线",
    subtitle: "SM-2 复习",
    sceneName: "织星岛 · 暖金日落",
    detail: "如星灯守望般动态调度每日遗忘曲线复习队列，巩固长期知识留存",
    accent: "#f59e0b",
    mood: "solar",
  },
  {
    id: "harmony",
    title: "鸿蒙流转",
    subtitle: "多端同步",
    sceneName: "织星岛 · 星云梦境",
    detail: "手机平板手表扫码实时伴随接入，电脑端画面与闪卡毫秒级流转",
    accent: "#a78bfa",
    mood: "nebula",
  },
];

function SatelliteIcon({ id }: { id: SatelliteId }) {
  if (id === "prereq") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="6" cy="18" r="3" />
        <circle cx="18" cy="6" r="3" />
        <circle cx="18" cy="18" r="3" />
        <path d="M8.5 16L15.5 8.5M9 18h6" />
      </svg>
    );
  }
  if (id === "evidence") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="5" width="18" height="14" rx="3" />
        <polygon points="10 9 16 12 10 15 10 9" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (id === "srs") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M3 18c3.5-8 6.5-11 10-7.5S18.5 15 21 6" />
        <circle cx="13" cy="10.5" r="2" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="4" width="11" height="16" rx="2" />
      <rect x="13" y="8" width="8" height="12" rx="1.8" />
      <path d="M7.5 17h2" />
    </svg>
  );
}

export default function LoginKnowledgeCore() {
  const [activeId, setActiveId] = useState<SatelliteId>("evidence");
  const [breezeSeq, setBreezeSeq] = useState(0);
  const activeNode = SATELLITES.find((s) => s.id === activeId) || SATELLITES[1];

  return (
    <div className="login-core-stage" data-testid="login-knowledge-core">
      <div className="login-core-viewport">
        <div className="login-core-hud-overlay">
          <span className="login-core-hud-tag">
            <span className="login-core-hud-dot" style={{ background: activeNode.accent }} />
            知析小星球 · {activeNode.sceneName}
          </span>
          <button
            type="button"
            data-testid="snowglobe-shake-btn"
            className="login-core-shake-btn"
            onClick={() => setBreezeSeq((n) => n + 1)}
          >
            ✨ 吹一阵星风
          </button>
        </div>

        <LoginZhiXiPlanet3D mood={activeNode.mood} breezeSeq={breezeSeq} />
      </div>

      <div className="login-core-dock">
        <div className="login-core-tabs" role="tablist" aria-label="核心能力视角切换">
          {SATELLITES.map((sat) => {
            const isActive = sat.id === activeId;
            return (
              <button
                key={sat.id}
                type="button"
                className={`login-core-tab ${isActive ? "is-active" : ""}`}
                style={{ "--sat-accent": sat.accent } as React.CSSProperties}
                onMouseEnter={() => setActiveId(sat.id)}
                onFocus={() => setActiveId(sat.id)}
                onClick={() => setActiveId(sat.id)}
                aria-pressed={isActive}
              >
                <span className="login-core-tab-icon">
                  <SatelliteIcon id={sat.id} />
                </span>
                <span className="login-core-tab-text">
                  <strong>{sat.title}</strong>
                  <small>{sat.subtitle}</small>
                </span>
              </button>
            );
          })}
        </div>

        <div className="login-core-detail" role="status" aria-live="polite">
          <span className="login-core-detail-dot" style={{ background: activeNode.accent }} />
          <span>
            <strong>{activeNode.title}：</strong>
            {activeNode.detail}
          </span>
        </div>

        <div className="login-constellation-foot">
          <span>180+ 自动抽取知识点</span>
          <span>·</span>
          <span>拖拽互动透明星尘球</span>
          <span>·</span>
          <span>4 大 3D 功能星球</span>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import type { FeatureItem, PlanetZone } from "@/lib/features";
import { resolveWarpDurationMs, type RocketWarpMode } from "@/lib/universeMap";

export interface RocketWarpTask {
  id: number;
  mode: RocketWarpMode;
  fromZone: PlanetZone;
  toZone: PlanetZone;
  targetFeature?: FeatureItem;
}

interface RocketWarpOverlayProps {
  warp: RocketWarpTask | null;
  onMidpoint?: () => void;
  onComplete: () => void;
  onSkip: () => void;
}

const WARP_STREAKS = [
  { top: "10%", delay: "0ms", dur: "420ms", width: "160px", opacity: 0.72 },
  { top: "18%", delay: "90ms", dur: "380ms", width: "220px", opacity: 0.85 },
  { top: "26%", delay: "40ms", dur: "340ms", width: "140px", opacity: 0.62 },
  { top: "35%", delay: "130ms", dur: "310ms", width: "260px", opacity: 0.9 },
  { top: "44%", delay: "10ms", dur: "360ms", width: "190px", opacity: 0.75 },
  { top: "53%", delay: "110ms", dur: "320ms", width: "240px", opacity: 0.88 },
  { top: "64%", delay: "60ms", dur: "390ms", width: "175px", opacity: 0.68 },
  { top: "73%", delay: "150ms", dur: "350ms", width: "215px", opacity: 0.82 },
  { top: "82%", delay: "30ms", dur: "400ms", width: "155px", opacity: 0.65 },
  { top: "90%", delay: "120ms", dur: "370ms", width: "205px", opacity: 0.74 },
];

export default function RocketWarpOverlay({
  warp,
  onMidpoint,
  onComplete,
  onSkip,
}: RocketWarpOverlayProps) {
  const completedRef = useRef(false);
  const midpointFiredRef = useRef(false);
  const skipButtonRef = useRef<HTMLButtonElement | null>(null);
  const onMidpointRef = useRef(onMidpoint);
  const onCompleteRef = useRef(onComplete);
  const onSkipRef = useRef(onSkip);

  useEffect(() => {
    onMidpointRef.current = onMidpoint;
    onCompleteRef.current = onComplete;
    onSkipRef.current = onSkip;
  }, [onMidpoint, onComplete, onSkip]);

  useEffect(() => {
    if (!warp) return;
    completedRef.current = false;
    midpointFiredRef.current = false;

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const totalMs = resolveWarpDurationMs(warp.mode, reduceMotion);
    const midpointMs = Math.round(totalMs * 0.54);

    const midTimer = setTimeout(() => {
      if (!midpointFiredRef.current) {
        midpointFiredRef.current = true;
        onMidpointRef.current?.();
      }
    }, midpointMs);

    const endTimer = setTimeout(() => {
      if (!midpointFiredRef.current) {
        midpointFiredRef.current = true;
        onMidpointRef.current?.();
      }
      if (!completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current();
      }
    }, totalMs);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        if (!midpointFiredRef.current) {
          midpointFiredRef.current = true;
          onMidpointRef.current?.();
        }
        if (!completedRef.current) {
          completedRef.current = true;
          onSkipRef.current();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      clearTimeout(midTimer);
      clearTimeout(endTimer);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [warp]);

  // 跃迁开始后把焦点交给「跳过」按钮，键盘用户按 Esc / 回车都能立即接管
  useEffect(() => {
    if (!warp) return;
    skipButtonRef.current?.focus();
  }, [warp]);

  if (!warp) return null;

  const { mode, fromZone, toZone, targetFeature } = warp;
  const headline =
    mode === "switch-planet"
      ? `正在坐着知析号火箭穿梭至「${toZone.name}」`
      : `正在坐着知析号火箭前往「${targetFeature?.label ?? toZone.name}」`;
  const subline = targetFeature?.desc || toZone.subtitle;
  const reduceMotion =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const durationMs = resolveWarpDurationMs(mode, reduceMotion);

  const cssVars = {
    "--warp-from-accent": fromZone.accent,
    "--warp-accent": toZone.accent,
    "--warp-glow": toZone.glow,
    "--warp-duration": `${durationMs}ms`,
  } as CSSProperties;

  const handleManualSkip = () => {
    if (!midpointFiredRef.current) {
      midpointFiredRef.current = true;
      onMidpointRef.current?.();
    }
    if (!completedRef.current) {
      completedRef.current = true;
      onSkipRef.current();
    }
  };

  return (
    <div
      key={warp.id}
      className="rocket-warp-overlay"
      data-testid="rocket-warp-overlay"
      data-mode={mode}
      role="status"
      aria-live="assertive"
      aria-busy="true"
      style={cssVars}
      onClick={(e) => e.stopPropagation()}
    >
      {/* 超空间高速星流背景 */}
      <div className="warp-stars-layer" aria-hidden="true">
        {WARP_STREAKS.map((streak, i) => (
          <span
            key={i}
            className="warp-star-streak"
            style={
              {
                top: streak.top,
                width: streak.width,
                opacity: streak.opacity,
                animationDelay: streak.delay,
                animationDuration: streak.dur,
              } as CSSProperties
            }
          />
        ))}
      </div>

      {/* 跃迁航道：起点星球渐隐 + 知析号火箭穿梭 + 终点星球放大抵达 */}
      <div className="warp-corridor" aria-hidden="true">
        <div className="warp-origin-planet">
          <span className="warp-planet-sphere warp-planet-sphere--from" />
          <span className="warp-planet-caption">{fromZone.name}</span>
        </div>

        <div className="warp-lane-track">
          <span className="warp-lane-beam" />
          <div className="warp-rocket-ship">
            <svg
              width="136"
              height="68"
              viewBox="0 0 136 68"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <linearGradient id="zhixiHullGrad" x1="28" y1="18" x2="118" y2="50" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#e2e8f0" />
                  <stop offset="52%" stopColor="#f8fafc" />
                  <stop offset="100%" stopColor={toZone.accent} />
                </linearGradient>
                <linearGradient id="zhixiFlameOuter" x1="0" y1="34" x2="36" y2="34" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="rgba(56, 189, 248, 0)" />
                  <stop offset="55%" stopColor="#38bdf8" />
                  <stop offset="100%" stopColor="#f59e0b" />
                </linearGradient>
              </defs>
              {/* 等离子推进尾焰 */}
              <g className="warp-flame">
                <path d="M4 34 C16 24, 28 24, 38 30 L38 38 C28 44, 16 44, 4 34 Z" fill="url(#zhixiFlameOuter)" />
                <path d="M16 34 C24 29, 32 30, 39 34 C32 38, 24 39, 16 34 Z" fill="#fef08a" />
              </g>
              {/* 上下稳定尾翼 */}
              <path d="M42 24 L30 10 L58 21 Z" fill={toZone.accent} opacity="0.92" />
              <path d="M42 44 L30 58 L58 47 Z" fill={toZone.accent} opacity="0.92" />
              {/* 火箭引擎喷口 */}
              <rect x="36" y="27" width="8" height="14" rx="2" fill="#334155" stroke="#94a3b8" strokeWidth="1.2" />
              {/* 主箭体 */}
              <path
                d="M42 21 C68 15, 102 18, 124 34 C102 50, 68 53, 42 47 Z"
                fill="url(#zhixiHullGrad)"
                stroke="rgba(255,255,255,0.8)"
                strokeWidth="1.4"
              />
              {/* 舱体条纹 */}
              <path d="M62 20 C67 29, 67 39, 62 48" stroke={toZone.accent} strokeWidth="2.4" strokeLinecap="round" opacity="0.7" />
              {/* 驾驶舱发光舷窗 */}
              <circle cx="88" cy="34" r="7.5" fill="#0f172a" stroke="#e0f2fe" strokeWidth="2" />
              <circle cx="88" cy="34" r="4.5" fill="#38bdf8" />
              <circle cx="89.5" cy="32.5" r="1.5" fill="#ffffff" opacity="0.9" />
            </svg>
          </div>
        </div>

        <div className="warp-dest-planet">
          <span className="warp-planet-ring" />
          <span className="warp-planet-sphere warp-planet-sphere--to" />
          <span className="warp-planet-caption">{toZone.name}</span>
        </div>
      </div>

      {/* 底部跃迁遥测 HUD */}
      <div className="warp-hud">
        <span className="warp-badge">
          {toZone.name} · {mode === "switch-planet" ? "星区跃迁" : "航线着陆"}
        </span>
        <h2 className="warp-title">{headline}</h2>
        <p className="warp-subtitle">{subline}</p>
        <div className="warp-progress-track" aria-hidden="true">
          <span className="warp-progress-bar" />
        </div>
        <button
          type="button"
          ref={skipButtonRef}
          data-testid="rocket-warp-skip"
          className="warp-skip-btn"
          title="跳过穿梭（Esc）"
          onClick={handleManualSkip}
        >
          跳过穿梭 › <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  );
}

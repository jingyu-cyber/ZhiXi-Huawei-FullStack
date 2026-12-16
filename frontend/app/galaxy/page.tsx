"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import type { BuddyPrefs } from "@/components/BuddyProvider";
import { FEATURE_ICONS } from "@/components/FeatureIcon";
import { ALL_DOCK_FEATURES, type FeatureItem } from "@/lib/features";
import { popBackTarget } from "@/lib/navHistory";
import { useAuthSession } from "@/lib/session";
import { UNIVERSE_TOTAL_MODULES } from "@/lib/universeMap";

const PREFS_KEY = "zhixi_buddy_prefs";
const LOGIN_INTENT_KEY = "zhixi_intended_route";

const DEFAULT_PREFS: BuddyPrefs = { muted: false, minimized: false, dnd: false };

// 3D 星球依赖 three.js，预览页同样按需加载，避免首屏白屏等待
const PlanetDockOrb = dynamic(() => import("@/components/PlanetDockOrb"), {
  ssr: false,
  loading: () => (
    <div className="galaxy-loading" role="status" aria-live="polite">
      <span className="galaxy-loading-rocket" aria-hidden="true">🚀</span>
      <p>正在装配知析号与 4 大功能星球…</p>
    </div>
  ),
});

function readStoredPrefs(): BuddyPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<BuddyPrefs>;
    return {
      muted: parsed.muted === true,
      minimized: parsed.minimized === true,
      dnd: parsed.dnd === true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export default function GalaxyPreviewPage() {
  const router = useRouter();
  const { sessionId, userName } = useAuthSession();
  const isAuthed = Boolean(sessionId);
  const [prefs, setPrefsState] = useState<BuddyPrefs>(() =>
    typeof window === "undefined" ? DEFAULT_PREFS : readStoredPrefs()
  );
  const [pendingFeature, setPendingFeature] = useState<FeatureItem | null>(null);
  const gatePrimaryRef = useRef<HTMLButtonElement | null>(null);

  const exitGalaxy = useCallback(() => {
    if (!isAuthed) {
      router.push("/");
      return;
    }
    const back = popBackTarget("/galaxy");
    router.push(back === "/" ? "/buddy" : back);
  }, [isAuthed, router]);

  // 登录拦截弹层：聚焦主按钮并支持 Esc 返回星球
  useEffect(() => {
    if (!pendingFeature) return;
    gatePrimaryRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPendingFeature(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingFeature]);

  // Esc 退出预览；跃迁过场与地图抽屉会先消费 Esc，不会误关星球
  useEffect(() => {
    if (pendingFeature) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") exitGalaxy();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingFeature, exitGalaxy]);

  const setPrefs = useCallback((patch: Partial<BuddyPrefs>) => {
    setPrefsState((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // 存储受限时仅保留内存态
      }
      return next;
    });
  }, []);

  const handleSelectFeature = useCallback((href: string) => {
    const matched =
      ALL_DOCK_FEATURES.find((item) => item.href === href) ??
      ALL_DOCK_FEATURES.find((item) => item.href.split("?")[0] === href.split("?")[0]) ??
      null;

    if (!matched || isAuthed) {
      router.push(matched ? matched.href : href);
      return;
    }
    setPendingFeature(matched);
  }, [isAuthed, router]);

  const goLogin = useCallback(() => {
    const target = pendingFeature?.href || "/dashboard";
    try {
      sessionStorage.setItem(LOGIN_INTENT_KEY, target);
    } catch {
      // 存储受限时退回默认登录后路径
    }
    router.push(isAuthed ? "/" : "/?switch=1");
  }, [pendingFeature, router, isAuthed]);

  return (
    <div className="galaxy-preview-page">
      <PlanetDockOrb
        open
        activePath="/galaxy"
        prefs={prefs}
        onSetPrefs={setPrefs}
        onSelectFeature={handleSelectFeature}
        onClose={exitGalaxy}
      />

      <div className="galaxy-preview-bar">
        <span className="galaxy-preview-dot" aria-hidden="true" />
        <span>
          {isAuthed
            ? `3D 功能宇宙 · 已登录${userName ? `（${userName}）` : ""}`
            : "3D 功能宇宙 · 免登录预览"}
        </span>
        <button
          type="button"
          onClick={() => (isAuthed ? router.push("/dashboard") : goLogin())}
        >
          {isAuthed ? "进入总览控制台 →" : `登录解锁 ${UNIVERSE_TOTAL_MODULES} 个模块 →`}
        </button>
      </div>

      {pendingFeature && (
        <div
          className="galaxy-gate-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="galaxy-gate-title"
          onClick={() => setPendingFeature(null)}
        >
          <div className="galaxy-gate-card" onClick={(e) => e.stopPropagation()}>
            <span className="galaxy-gate-kicker">LEARNING ROUTE LOCKED</span>
            <div className="galaxy-gate-heading">
              <span className="galaxy-gate-icon" aria-hidden="true">
                {FEATURE_ICONS[pendingFeature.icon]}
              </span>
              <h2 id="galaxy-gate-title">登录后进入「{pendingFeature.shortLabel}」</h2>
            </div>
            <p className="galaxy-gate-desc">{pendingFeature.desc}</p>
            <div className="galaxy-gate-actions">
              <button
                type="button"
                ref={gatePrimaryRef}
                className="galaxy-gate-primary"
                onClick={goLogin}
              >
                登录 / 注册并前往
              </button>
              <button
                type="button"
                className="galaxy-gate-ghost"
                onClick={() => setPendingFeature(null)}
              >
                继续逛功能宇宙
              </button>
            </div>
            <small className="galaxy-gate-note">
              免登录即可体验 4 大星球切换、星座航线图与知析号火箭跃迁；
              登录后解锁全部 {UNIVERSE_TOTAL_MODULES} 个学习模块。
            </small>
          </div>
        </div>
      )}
    </div>
  );
}

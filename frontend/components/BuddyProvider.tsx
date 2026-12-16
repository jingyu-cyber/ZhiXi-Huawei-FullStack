"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import GlobalVoiceAgent from "@/components/GlobalVoiceAgent";
import XiaoyiDesktopPet from "@/components/XiaoyiDesktopPet";
import { authApi, getSessionId, type BuddyEmotion, type BuddyEvent } from "@/lib/api";
import { playBubblePopSound } from "@/lib/bubbleAudio";
import { clearNavHistory, popBackTarget, recordDockJumpFrom, recordRouteVisit } from "@/lib/navHistory";
import { findZoneByPath, type PlanetZoneId } from "@/lib/features";
import { clearAuthSession } from "@/lib/session";

/**
 * 知析 Buddy 全局桌宠与星球导航上下文（C11 BuddyEvent 协议 Web 端消费者）
 * - 登录页 `/` 与 `/embed` 隐藏；其余页面常驻可拖动小析桌宠 + 4 大 3D 宇宙星球导航
 * - 负责全局情绪、学习事件提示气泡与静音/免打扰偏好持久化
 */

const PREFS_KEY = "zhixi_buddy_prefs";
const WAKE_PREF_KEY = "zhixi_global_wake_v1";
const BUBBLE_MS = 6000;

// 3D 星球（three.js 约 600KB）按需加载，不再打入每个页面的首屏包
const loadPlanetDockOrb = () => import("@/components/PlanetDockOrb");
const PlanetDockOrb = dynamic(loadPlanetDockOrb, { ssr: false });

const EVENT_DEFAULT_EMOTION: Record<BuddyEvent["event"], BuddyEmotion> = {
  COMPILE_PROGRESS: "compiling",
  EVIDENCE_LOCATED: "located",
  EVIDENCE_INSUFFICIENT: "insufficient",
  SRS_DUE_LOADED: "review_due",
  REMEDIATION_PASSED: "celebrate",
  FOCUS_TICK: "focused",
};

export interface BuddyPrefs {
  muted: boolean;
  minimized: boolean;
  dnd: boolean;
}

export type BuddyDispatchInput = Pick<BuddyEvent, "event" | "speech_text"> & Partial<BuddyEvent>;

interface BuddyContextValue {
  emotion: BuddyEmotion;
  message: string | null;
  prefs: BuddyPrefs;
  setPrefs: (patch: Partial<BuddyPrefs>) => void;
  dispatchBuddyEvent: (input: BuddyDispatchInput) => void;
  dockOpen: boolean;
  setDockOpen: (open: boolean) => void;
  toggleDock: () => void;
  activeZoneId: PlanetZoneId;
  openPlanetZone: (zoneId: PlanetZoneId) => void;
  voiceHudOpen: boolean;
  setVoiceHudOpen: (open: boolean) => void;
  wakeEnabled: boolean;
  setWakeEnabled: (enabled: boolean) => void;
}

const DEFAULT_PREFS: BuddyPrefs = { muted: false, minimized: false, dnd: false };

const BuddyContext = createContext<BuddyContextValue>({
  emotion: "idle",
  message: null,
  prefs: DEFAULT_PREFS,
  setPrefs: () => {},
  dispatchBuddyEvent: () => {},
  dockOpen: false,
  setDockOpen: () => {},
  toggleDock: () => {},
  activeZoneId: "knowledge",
  openPlanetZone: () => {},
  voiceHudOpen: false,
  setVoiceHudOpen: () => {},
  wakeEnabled: false,
  setWakeEnabled: () => {},
});

export function useBuddy() {
  return useContext(BuddyContext);
}

function readPrefs(): BuddyPrefs {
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

export default function BuddyProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  const [emotion, setEmotion] = useState<BuddyEmotion>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [prefs, setPrefsState] = useState<BuddyPrefs>(DEFAULT_PREFS);
  const [dockOpen, setDockOpen] = useState(false);
  const [activeZoneId, setActiveZoneId] = useState<PlanetZoneId>("knowledge");
  const [voiceHudOpen, setVoiceHudOpen] = useState(false);
  const [wakeEnabled, setWakeEnabledState] = useState(false);

  const prefsRef = useRef<BuddyPrefs>(DEFAULT_PREFS);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const saved = readPrefs();
    let savedWake = false;
    try {
      savedWake = localStorage.getItem(WAKE_PREF_KEY) === "1";
    } catch {
      savedWake = false;
    }
    prefsRef.current = saved;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        setPrefsState(saved);
        setWakeEnabledState(savedWake);
      }
    });
    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (pathname) {
      const search = typeof window !== "undefined" ? window.location.search : "";
      recordRouteVisit(`${pathname}${search}`);
    }
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setDockOpen(false);
    });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  useEffect(() => {
    if (!dockOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDockOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dockOpen]);

  const setPrefs = useCallback((patch: Partial<BuddyPrefs>) => {
    const next = { ...prefsRef.current, ...patch };
    prefsRef.current = next;
    setPrefsState(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // 存储不可用时仅保留内存态
    }
  }, []);

  const dispatchBuddyEvent = useCallback((input: BuddyDispatchInput) => {
    if (prefsRef.current.dnd) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    setEmotion(input.emotion ?? EVENT_DEFAULT_EMOTION[input.event]);
    setMessage(input.speech_text);
    if (!prefsRef.current.muted) {
      playBubblePopSound("chime");
    }
    timerRef.current = setTimeout(() => {
      setEmotion("idle");
      setMessage(null);
    }, BUBBLE_MS);
  }, []);

  const toggleDock = useCallback(() => {
    setDockOpen((prev) => {
      if (!prev) {
        setActiveZoneId(findZoneByPath(pathname ?? ""));
      }
      return !prev;
    });
  }, [pathname]);

  const openPlanetZone = useCallback((zoneId: PlanetZoneId) => {
    setActiveZoneId(zoneId);
    setDockOpen(true);
  }, []);

  const setWakeEnabled = useCallback((enabled: boolean) => {
    setWakeEnabledState(enabled);
    try {
      localStorage.setItem(WAKE_PREF_KEY, enabled ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);

  const handlePlanetBackPage = useCallback(() => {
    setDockOpen(false);
    const currentFull =
      typeof window !== "undefined" && pathname
        ? `${pathname}${window.location.search}`
        : (pathname ?? "");
    const target = popBackTarget(currentFull);
    router.push(target);
  }, [pathname, router]);

  const handlePlanetLogout = useCallback(() => {
    setDockOpen(false);
    const sid = getSessionId();
    if (sid) {
      authApi.logout(sid).catch(() => {});
    }
    clearNavHistory();
    clearAuthSession();
    router.replace("/");
  }, [router]);

  const value = useMemo<BuddyContextValue>(
    () => ({
      emotion,
      message,
      prefs,
      setPrefs,
      dispatchBuddyEvent,
      dockOpen,
      setDockOpen,
      toggleDock,
      activeZoneId,
      openPlanetZone,
      voiceHudOpen,
      setVoiceHudOpen,
      wakeEnabled,
      setWakeEnabled,
    }),
    [emotion, message, prefs, setPrefs, dispatchBuddyEvent, dockOpen, toggleDock, activeZoneId, openPlanetZone, voiceHudOpen, wakeEnabled, setWakeEnabled]
  );

  // /galaxy 是可公开访问的 3D 功能宇宙预览页，页面会自行挂载星球，避免重复渲染桌宠与星球
  const showDock =
    !!pathname &&
    pathname !== "/" &&
    pathname !== "/galaxy" &&
    !pathname.startsWith("/embed");
  const isBuddyStage = pathname === "/buddy";

  // 首屏空闲后预取星球模块，保证首次展开功能球依然秒开
  useEffect(() => {
    if (!showDock) return;
    const timer = setTimeout(() => {
      void loadPlanetDockOrb().catch(() => {});
    }, 3500);
    return () => clearTimeout(timer);
  }, [showDock]);

  // 深链直达：/dashboard?planet=1 自动展开功能宇宙地图，方便演示与评委体验
  useEffect(() => {
    if (!showDock || typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("planet") !== "1") return;
    void Promise.resolve().then(() => setDockOpen(true));
  }, [pathname, showDock]);

  return (
    <BuddyContext.Provider value={value}>
      {children}
      {showDock && dockOpen && (
        <PlanetDockOrb
          open={dockOpen}
          activePath={
            typeof window !== "undefined" && pathname
              ? `${pathname}${window.location.search}`
              : (pathname ?? "")
          }
          activeZoneId={activeZoneId}
          onZoneChange={setActiveZoneId}
          prefs={prefs}
          onSetPrefs={setPrefs}
          onSelectFeature={(href) => {
            const currentFull =
              typeof window !== "undefined" && pathname
                ? `${pathname}${window.location.search}`
                : (pathname ?? "");
            recordDockJumpFrom(currentFull);
            setDockOpen(false);
            if (currentFull !== href) router.push(href);
          }}
          onClose={() => setDockOpen(false)}
          onBackPage={handlePlanetBackPage}
          onLogout={handlePlanetLogout}
        />
      )}
      {showDock && (
        <XiaoyiDesktopPet
          emotion={prefs.dnd ? "sleepy" : emotion}
          message={message}
          dockOpen={dockOpen}
          dnd={prefs.dnd}
          muted={prefs.muted}
          isBuddyStage={isBuddyStage}
          onToggleDock={toggleDock}
        />
      )}
      {showDock && <GlobalVoiceAgent />}
    </BuddyContext.Provider>
  );
}

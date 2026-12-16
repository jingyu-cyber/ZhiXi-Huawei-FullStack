"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 开机片头：首页首次进入时全屏播放，同一浏览器会话只播一次；
 * 支持重播片头（replayTick 递增）、首帧封面、柔焦铺底、播放进度条与倒计时跳过。
 */

const SEEN_KEY = "zhixi_intro_seen";
const FADE_MS = 400;
const DEFAULT_DURATION_SEC = 15;

type Phase = "pending" | "playing" | "done";

interface SplashIntroProps {
  replayTick?: number;
}

export default function SplashIntro({ replayTick = 0 }: SplashIntroProps) {
  const [phase, setPhase] = useState<Phase>("pending");
  const [fading, setFading] = useState(false);
  const [muted, setMuted] = useState(true);
  const [ready, setReady] = useState(false);
  const [progress, setProgress] = useState(0);
  const [remainingSec, setRemainingSec] = useState(DEFAULT_DURATION_SEC);

  const videoRef = useRef<HTMLVideoElement>(null);
  const finishedRef = useRef(false);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastReplayRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let seen = false;
    let reduced = false;
    try {
      seen = sessionStorage.getItem(SEEN_KEY) === "1";
    } catch {
      // 存储不可用时视为未播放过
    }
    try {
      reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      // ignore
    }
    void Promise.resolve().then(() => {
      if (!cancelled) setPhase(seen || reduced ? "done" : "playing");
    });
    return () => {
      cancelled = true;
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (replayTick > 0 && replayTick !== lastReplayRef.current) {
      lastReplayRef.current = replayTick;
      if (fadeTimerRef.current) {
        clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
      finishedRef.current = false;
      setFading(false);
      setReady(false);
      setProgress(0);
      setRemainingSec(DEFAULT_DURATION_SEC);
      setPhase("playing");
    }
  }, [replayTick]);

  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    try {
      sessionStorage.setItem(SEEN_KEY, "1");
    } catch {
      // 忽略存储失败
    }
    setFading(true);
    if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    fadeTimerRef.current = setTimeout(() => setPhase("done"), FADE_MS);
  }, []);

  useEffect(() => {
    if (phase !== "playing") return;
    const v = videoRef.current;
    if (v) {
      v.currentTime = 0;
      v.play().catch(finish);
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.code === "Space") {
        e.preventDefault();
        finish();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, replayTick, finish]);

  const toggleSound = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    if (!v.muted) v.play().catch(() => {});
  };

  if (phase === "done") return null;
  if (phase === "pending") return <div className="splash-intro splash-intro--cover" aria-hidden="true" />;

  return (
    <div className={`splash-intro${fading ? " splash-intro--fade" : ""}`} role="dialog" aria-label="知析 ZhiXi 开机片头">
      <div className="splash-intro-backdrop" aria-hidden="true" />
      <video
        ref={videoRef}
        className={`splash-intro-video${ready ? " is-ready" : ""}`}
        src="/intro.mp4"
        poster="/intro-poster.jpg"
        autoPlay
        muted={muted}
        playsInline
        preload="auto"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setRemainingSec(Math.max(1, Math.round(d)));
        }}
        onLoadedData={() => setReady(true)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          if (Number.isFinite(v.duration) && v.duration > 0) {
            setProgress(Math.min(100, (v.currentTime / v.duration) * 100));
            const maxSec = Math.max(1, Math.round(v.duration));
            setRemainingSec(Math.min(maxSec, Math.max(0, Math.ceil(v.duration - v.currentTime))));
          }
        }}
        onEnded={finish}
        onError={finish}
      />
      <button type="button" className="splash-intro-btn splash-intro-skip" onClick={finish}>
        跳过 {remainingSec}s ›
      </button>
      <button type="button" className="splash-intro-btn splash-intro-sound" onClick={toggleSound}>
        {muted ? "🔇 开启声音" : "🔊 关闭声音"}
      </button>
      <div className="splash-intro-track" aria-hidden="true">
        <div className="splash-intro-progress" style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}

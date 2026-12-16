"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 浏览器语音识别（Web Speech API，Chrome / Edge）的持续监听封装。
 * - 进入页面即申请麦克风并持续监听，识别服务会自动断开，这里负责自动重启
 * - 识别由浏览器厂商的云服务完成，需联网；国内网络下 Chrome 可能报 network 错误
 */

export type RecognitionStatus = "unsupported" | "starting" | "listening" | "denied" | "network" | "offline" | "error";

interface RecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEventLike {
  resultIndex: number;
  results: { length: number; [index: number]: RecognitionResultLike };
}
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onresult: ((e: RecognitionEventLike) => void) | null;
  start(): void;
  abort(): void;
}
type RecognitionCtor = new () => RecognitionLike;

function getCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const RESTART_MS = 300;
const NETWORK_RETRY_MS = 8000;
const MAX_NETWORK_RETRIES = 2;

export function useSpeechRecognition(
  enabled: boolean,
  onTranscript: (text: string, isFinal: boolean) => void
): { status: RecognitionStatus; retry: () => void } {
  const [status, setStatus] = useState<RecognitionStatus>("starting");
  const [attempt, setAttempt] = useState(0);
  const handlerRef = useRef(onTranscript);

  useEffect(() => {
    handlerRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(() => {
    if (!enabled) return;
    const Ctor = getCtor();
    if (!Ctor) {
      let cancelled = false;
      void Promise.resolve().then(() => {
        if (!cancelled) setStatus("unsupported");
      });
      return () => {
        cancelled = true;
      };
    }

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let restartDelay = RESTART_MS;
    let networkRetries = 0;
    const rec = new Ctor();
    rec.lang = "zh-CN";
    rec.continuous = true;
    rec.interimResults = true;

    const begin = () => {
      if (stopped) return;
      setStatus((s) => (s === "listening" || s === "network" ? s : "starting"));
      try {
        rec.start();
      } catch {
        timer = setTimeout(begin, 1000);
      }
    };

    rec.onstart = () => {
      restartDelay = RESTART_MS;
      setStatus("listening");
    };
    rec.onresult = (e) => {
      networkRetries = 0;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        handlerRef.current(r[0].transcript, r.isFinal);
      }
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        stopped = true;
        setStatus("denied");
      } else if (e.error === "audio-capture") {
        stopped = true;
        setStatus("error");
      } else if (e.error === "network") {
        networkRetries += 1;
        if (networkRetries > MAX_NETWORK_RETRIES) {
          stopped = true;
          setStatus("offline");
        } else {
          restartDelay = NETWORK_RETRY_MS;
          setStatus("network");
        }
      }
      // no-speech / aborted 属正常现象，交给 onend 重启
    };
    rec.onend = () => {
      if (!stopped) timer = setTimeout(begin, restartDelay);
    };

    begin();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      rec.onstart = rec.onend = rec.onerror = rec.onresult = null;
      try {
        rec.abort();
      } catch {
        // 已停止
      }
    };
  }, [enabled, attempt]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  return { status, retry };
}

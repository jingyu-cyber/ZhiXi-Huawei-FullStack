import { API_BASE_URL } from "@/lib/api";

/**
 * 朗读：优先使用后端华为云 SIS 语音合成（晓颜/华小彤/晓琪），不可用时平滑回退浏览器自带 TTS。
 * - 返回的 Promise 在朗读结束后 resolve
 * - 浏览器拦截自动播放时 reject AutoplayBlockedError，调用方可提示「点击屏幕启用声音」
 * - 固定文案（如唤醒回复）可 preloadSpeech 预取，唤醒后几乎零延迟
 */

export const HUAWEI_SIS_VOICES = [
  { id: "chinese_xiaoyan_common", label: "晓颜（自然亲切）" },
  { id: "chinese_huaxiaotong_common", label: "华小彤（元气活力）" },
  { id: "chinese_xiaoqi_common", label: "晓琪（清晰播报）" },
] as const;

export type HuaweiSisVoiceId = (typeof HUAWEI_SIS_VOICES)[number]["id"];

const VOICE_STORAGE_KEY = "zhixi_huawei_sis_voice";
let selectedVoice: HuaweiSisVoiceId = "chinese_xiaoyan_common";
const MAX_CHARS = 500; // 后端 /tts/speak 的 text 上限
const FETCH_TIMEOUT_MS = 4500;
const PLAY_TIMEOUT_MS = 30000;

export function getSelectedVoice(): HuaweiSisVoiceId {
  if (typeof window !== "undefined") {
    try {
      const saved = localStorage.getItem(VOICE_STORAGE_KEY);
      if (HUAWEI_SIS_VOICES.some((v) => v.id === saved)) {
        selectedVoice = saved as HuaweiSisVoiceId;
      }
    } catch {
      // ignore storage errors
    }
  }
  return selectedVoice;
}

export function setSelectedVoice(voice: HuaweiSisVoiceId): void {
  selectedVoice = voice;
  blobCache.clear();
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(VOICE_STORAGE_KEY, voice);
    } catch {
      // ignore storage errors
    }
  }
}

export class AutoplayBlockedError extends Error {
  constructor() {
    super("浏览器拦截了自动播放，需要先点击页面");
    this.name = "AutoplayBlockedError";
  }
}

const blobCache = new Map<string, Blob>();
let currentAudio: HTMLAudioElement | null = null;
let serverTtsDisabledUntil = 0;
const SERVER_TTS_COOLDOWN_MS = 10 * 60 * 1000;

async function fetchAudio(text: string): Promise<Blob | null> {
  const voice = getSelectedVoice();
  const cacheKey = `${voice}:${text}`;
  const cached = blobCache.get(cacheKey);
  if (cached) return cached;
  if (Date.now() < serverTtsDisabledUntil) {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(
      `${API_BASE_URL}/tts/speak?text=${encodeURIComponent(text)}&voice=${encodeURIComponent(voice)}`,
      { signal: controller.signal }
    );
    if (resp.status === 204 || !resp.ok) {
      serverTtsDisabledUntil = Date.now() + SERVER_TTS_COOLDOWN_MS;
      return null;
    }
    const blob = await resp.blob();
    if (blob.size === 0) {
      serverTtsDisabledUntil = Date.now() + SERVER_TTS_COOLDOWN_MS;
      return null;
    }
    blobCache.set(cacheKey, blob);
    return blob;
  } catch {
    serverTtsDisabledUntil = Date.now() + SERVER_TTS_COOLDOWN_MS;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 预取固定文案的语音：先探测首条，若后端 TTS 不可用立即进入熔断避免并发报错刷屏 */
export function preloadSpeech(texts: string[]): void {
  if (texts.length === 0 || Date.now() < serverTtsDisabledUntil) return;
  void fetchAudio(texts[0])
    .then((first) => {
      if (!first) return;
      for (const t of texts.slice(1)) {
        void fetchAudio(t).catch(() => {});
      }
    })
    .catch(() => {});
}

export function stopSpeaking(): void {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
}

function playBlob(blob: Blob): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    currentAudio = audio;
    const timer = setTimeout(done, PLAY_TIMEOUT_MS);
    function done() {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      if (currentAudio === audio) currentAudio = null;
      resolve();
    }
    audio.addEventListener("ended", done, { once: true });
    audio.addEventListener("error", () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      reject(new Error("audio playback error"));
    }, { once: true });
    audio.play().catch((e: unknown) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      reject(e instanceof DOMException && e.name === "NotAllowedError" ? new AutoplayBlockedError() : e);
    });
  });
}

function browserSpeak(text: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!synth) {
      resolve();
      return;
    }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-CN";
    const zh = synth.getVoices().find((v) => v.lang.startsWith("zh"));
    if (zh) u.voice = zh;
    const timer = setTimeout(() => resolve(), Math.min(PLAY_TIMEOUT_MS, 3000 + text.length * 400));
    u.onend = () => {
      clearTimeout(timer);
      resolve();
    };
    u.onerror = (e) => {
      clearTimeout(timer);
      if (e.error === "not-allowed") reject(new AutoplayBlockedError());
      else resolve();
    };
    synth.speak(u);
  });
}

export async function speak(text: string): Promise<void> {
  const clean = text.trim().slice(0, MAX_CHARS);
  if (!clean) return;
  stopSpeaking();
  try {
    const blob = await fetchAudio(clean);
    if (blob) {
      await playBlob(blob);
      return;
    }
  } catch (e) {
    if (e instanceof AutoplayBlockedError) throw e;
  }
  await browserSpeak(clean);
}

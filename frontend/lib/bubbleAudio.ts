/**
 * 知析 ZhiXi — Web Audio 提示音泡轻量合成器
 *
 * 无需外部 mp3 依赖，基于浏览器 AudioContext 实时合成清脆柔和的气泡水滴与风铃提示音：
 * - pop: 桌宠互动气泡弹出音
 * - chime: 学习事件提示音
 * - toggleOn: 开启「提示音泡」提示音
 * - toggleOff: 切换「已静音」收敛提示音
 */

export type BubbleSoundVariant = "pop" | "chime" | "toggleOn" | "toggleOff";

export interface RocketWarpSoundOptions {
  /** 跃迁时长（毫秒），用于让尾焰噪声与过场时长对齐 */
  durationMs?: number;
}

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const g = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx || sharedCtx.state === "closed") {
    sharedCtx = new Ctor();
  }
  return sharedCtx;
}

function scheduleTone(
  ctx: AudioContext,
  startOffsetSec: number,
  freqStart: number,
  freqEnd: number,
  durationSec: number,
  peakGain = 0.085
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freqStart, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(peakGain, now + 0.014);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.01);
}

/**
 * 播放一次轻量气泡/风铃提示音；SSR 或无音频上下文环境安全返回 false。
 */
export function playBubblePopSound(variant: BubbleSoundVariant = "pop"): boolean {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      void ctx.resume().catch(() => {});
    }

    switch (variant) {
      case "toggleOn":
        scheduleTone(ctx, 0, 587.33, 783.99, 0.11, 0.09);
        scheduleTone(ctx, 0.08, 783.99, 1046.5, 0.14, 0.085);
        break;
      case "toggleOff":
        scheduleTone(ctx, 0, 523.25, 349.23, 0.14, 0.075);
        break;
      case "chime":
        scheduleTone(ctx, 0, 659.25, 659.25, 0.12, 0.07);
        scheduleTone(ctx, 0.09, 987.77, 987.77, 0.15, 0.065);
        break;
      case "pop":
      default:
        scheduleTone(ctx, 0, 520, 880, 0.11, 0.08);
        break;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 知析号火箭跃迁音效：三连升调 + 带通噪声尾焰扫频。
 * 无需外部音频资源；SSR / 无 AudioContext / 静音策略限制下安全返回 false。
 */
export function playRocketWarpSound(options: RocketWarpSoundOptions = {}): boolean {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      void ctx.resume().catch(() => {});
    }

    const durationSec = Math.min(1.4, Math.max(0.4, (options.durationMs ?? 950) / 1000));
    scheduleTone(ctx, 0, 160, 420, durationSec * 0.55, 0.05);
    scheduleTone(ctx, 0.05, 300, 760, durationSec * 0.5, 0.045);
    scheduleTone(ctx, 0.12, 520, 1180, durationSec * 0.46, 0.04);

    // 尾焰噪声：短促白噪声经带通滤波从低频扫到高频
    const noiseDuration = Math.min(0.6, durationSec * 0.62);
    const frameCount = Math.max(1, Math.floor(ctx.sampleRate * noiseDuration));
    const buffer = ctx.createBuffer(1, frameCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frameCount; i += 1) {
      const fade = 1 - i / frameCount;
      data[i] = (Math.random() * 2 - 1) * fade;
    }

    const startAt = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(280, startAt);
    filter.frequency.exponentialRampToValueAtTime(2600, startAt + noiseDuration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.linearRampToValueAtTime(0.055, startAt + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + noiseDuration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start(startAt);
    source.stop(startAt + noiseDuration + 0.01);
    return true;
  } catch {
    return false;
  }
}

"use client";

import { useEffect, useId, useRef } from "react";
import type { BuddyEmotion } from "@/lib/api";

/**
 * 知析 Buddy 表情绘制（OLED 弧面交互伴学屏风格，青碧薄荷发光大眼 + 星芒高光 + 视线微跟随）
 * 被 BuddyCharacter（连帽熊小图标）与 BuddyFace（黑底全屏伴学页）共用。
 */

type EyeStyle =
  | "smile"
  | "cheer"
  | "sparkle"
  | "wave"
  | "sleepy"
  | "shrug"
  | "alert"
  | "read"
  | "stare"
  | "surprised"
  | "sad"
  | "listen"
  | "think"
  | "speak";

const EMOTION_EYES: Record<BuddyEmotion, EyeStyle> = {
  idle: "smile",
  dazed: "stare",
  sleepy: "sleepy",
  surprised: "surprised",
  sad: "sad",
  listening: "listen",
  thinking: "think",
  speaking: "speak",
  reading: "read",
  focused: "wave",
  comfort: "smile",
  happy: "cheer",
  encourage: "cheer",
  compiling: "wave",
  located: "sparkle",
  insufficient: "shrug",
  review_due: "alert",
  celebrate: "cheer",
};

export const BUDDY_EMOTIONS = Object.keys(EMOTION_EYES) as BuddyEmotion[];

const EYE_LINE = {
  strokeWidth: 5.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  fill: "none",
} as const;

function OledEye({
  cx,
  cy,
  w = 28,
  h = 34,
  rx = 13,
  eyeFill,
  blink = false,
}: {
  cx: number;
  cy: number;
  w?: number;
  h?: number;
  rx?: number;
  eyeFill: string;
  blink?: boolean;
}) {
  return (
    <g className={blink ? "buddy-blink" : undefined}>
      <rect x={cx - w / 2} y={cy - h / 2} width={w} height={h} rx={rx} fill={eyeFill} />
      {/* 上缘柔光弧 */}
      <rect
        x={cx - w / 2 + 4}
        y={cy - h / 2 + 3}
        width={w - 8}
        height={6}
        rx={3}
        fill="#ffffff"
        opacity="0.28"
      />
      {/* 双层星芒反光点 */}
      <circle cx={cx - w * 0.19} cy={cy - h * 0.21} r={w * 0.15} fill="#ffffff" opacity="0.95" />
      <circle cx={cx + w * 0.18} cy={cy + h * 0.16} r={w * 0.08} fill="#e6fff9" opacity="0.82" />
    </g>
  );
}

function FourPointStar({ cx, cy, size, fill }: { cx: number; cy: number; size: number; fill: string }) {
  const inner = size * 0.32;
  const d = `M ${cx} ${cy - size} Q ${cx + inner} ${cy - inner} ${cx + size} ${cy} Q ${cx + inner} ${cy + inner} ${cx} ${cy + size} Q ${cx - inner} ${cy + inner} ${cx - size} ${cy} Q ${cx - inner} ${cy - inner} ${cx} ${cy - size} Z`;
  return <path d={d} fill={fill} />;
}

function Face({ style, uid }: { style: EyeStyle; uid: string }) {
  const eyeFill = `url(#${uid}-eye)`;
  const eyeStroke = `url(#${uid}-eye)`;

  switch (style) {
    case "cheer":
      return (
        <>
          <path d="M59 107 Q74 84 89 107" stroke={eyeStroke} {...EYE_LINE} strokeWidth={6.5} />
          <path d="M111 107 Q126 84 141 107" stroke={eyeStroke} {...EYE_LINE} strokeWidth={6.5} />
          <path d="M89 121 Q100 137 111 121 Q100 124 89 121 Z" fill={eyeFill} />
          <FourPointStar cx={45} cy={78} size={7} fill="#a8ffec" />
          <FourPointStar cx={155} cy={78} size={6} fill="#7dd3fc" />
        </>
      );
    case "sparkle":
      return (
        <>
          <rect x="60" y="83" width="28" height="34" rx="13" fill={eyeFill} />
          <rect x="112" y="83" width="28" height="34" rx="13" fill={eyeFill} />
          <FourPointStar cx={74} cy={100} size={8.5} fill="#ffffff" />
          <FourPointStar cx={126} cy={100} size={8.5} fill="#ffffff" />
          <path d="M90 124 Q100 133 110 124" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4.5} />
        </>
      );
    case "wave":
      return (
        <>
          {[65, 79, 93, 107, 121, 135].map((x, i) => (
            <rect
              key={x}
              className="buddy-bar"
              x={x - 3.5}
              y={88}
              width={7}
              height={32}
              rx={3.5}
              fill={eyeFill}
              style={{ animationDelay: `${i * 0.11}s` }}
            />
          ))}
        </>
      );
    case "sleepy":
      return (
        <>
          <path d="M60 103 Q74 115 88 103" stroke={eyeStroke} {...EYE_LINE} strokeWidth={5.5} />
          <path d="M112 103 Q126 115 140 103" stroke={eyeStroke} {...EYE_LINE} strokeWidth={5.5} />
          <ellipse cx="100" cy="126" rx="5" ry="3.5" fill="#7dd3fc" opacity="0.85" />
          <text x="148" y="66" fontSize="16" fontWeight="700" fill="#7dd3fc" opacity="0.9">Z</text>
          <text x="160" y="50" fontSize="12" fontWeight="700" fill="#a8ffec" opacity="0.75">z</text>
        </>
      );
    case "shrug":
      return (
        <>
          <rect x="62" y="91" width="24" height="19" rx="9.5" fill={eyeFill} />
          <rect x="114" y="87" width="24" height="23" rx="11" fill={eyeFill} />
          <circle cx="71" cy="97" r="3" fill="#ffffff" opacity="0.9" />
          <circle cx="123" cy="95" r="3.4" fill="#ffffff" opacity="0.9" />
          <path d="M87 125 Q94 119 100 125 T113 125" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4.2} />
        </>
      );
    case "alert":
      return (
        <>
          <OledEye cx={74} cy={100} w={26} h={32} rx={12} eyeFill={eyeFill} />
          <OledEye cx={126} cy={100} w={26} h={32} rx={12} eyeFill={eyeFill} />
          <path d="M93 126 Q100 123 107 126" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4} />
          <circle cx="158" cy="54" r="14" fill="#f59e0b" />
          <text x="158" y="60" textAnchor="middle" fontSize="18" fontWeight="800" fill="#ffffff">!</text>
        </>
      );
    case "read":
      return (
        <>
          <path d="M59 98 H89 A15 15 0 0 1 59 98 Z" fill={eyeFill} />
          <path d="M111 98 H141 A15 15 0 0 1 111 98 Z" fill={eyeFill} />
          <circle cx="70" cy="103" r="2.8" fill="#ffffff" opacity="0.9" />
          <circle cx="122" cy="103" r="2.8" fill="#ffffff" opacity="0.9" />
          <path d="M92 124 Q100 130 108 124" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4.2} />
        </>
      );
    case "stare":
      return (
        <>
          <OledEye cx={74} cy={99} w={28} h={34} rx={13} eyeFill={eyeFill} blink />
          <OledEye cx={126} cy={99} w={28} h={34} rx={13} eyeFill={eyeFill} blink />
          <path d="M92 125 Q100 131 108 125" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4.2} />
        </>
      );
    case "surprised":
      return (
        <>
          <OledEye cx={74} cy={98} w={30} h={40} rx={15} eyeFill={eyeFill} />
          <OledEye cx={126} cy={98} w={30} h={40} rx={15} eyeFill={eyeFill} />
          <ellipse cx="100" cy="129" rx="6.5" ry="8.5" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4.2} />
        </>
      );
    case "sad":
      return (
        <>
          <path d="M58 88 L88 81" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4.5} />
          <path d="M112 81 L142 88" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4.5} />
          <OledEye cx={74} cy={104} w={24} h={26} rx={11} eyeFill={eyeFill} />
          <OledEye cx={126} cy={104} w={24} h={26} rx={11} eyeFill={eyeFill} />
          <path d="M90 129 Q100 120 110 129" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4.2} />
          <path d="M84 114 Q89 124 84 130 Q79 124 84 114 Z" fill="#7dd3fc" />
        </>
      );
    case "listen":
      return (
        <>
          <OledEye cx={74} cy={100} w={22} h={38} rx={11} eyeFill={eyeFill} />
          <OledEye cx={126} cy={100} w={22} h={38} rx={11} eyeFill={eyeFill} />
          <path d="M51 91 Q44 100 51 109" stroke="#7dd3fc" strokeWidth="3.2" strokeLinecap="round" fill="none" opacity="0.7" />
          <path d="M149 91 Q156 100 149 109" stroke="#7dd3fc" strokeWidth="3.2" strokeLinecap="round" fill="none" opacity="0.7" />
          <path d="M93 126 Q100 130 107 126" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4} />
        </>
      );
    case "think":
      return (
        <>
          <OledEye cx={74} cy={101} w={26} h={22} rx={10} eyeFill={eyeFill} />
          <OledEye cx={126} cy={95} w={28} h={34} rx={13} eyeFill={eyeFill} />
          <path d="M92 125 H108" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4.2} />
          {[0, 1, 2].map((i) => (
            <circle
              key={i}
              className="buddy-dot"
              cx={146 + i * 9}
              cy={72 - i * 6}
              r={3 + i * 0.4}
              fill="#a8ffec"
              style={{ animationDelay: `${i * 0.25}s` }}
            />
          ))}
        </>
      );
    case "speak":
      return (
        <>
          <path d="M60 105 Q74 87 88 105" stroke={eyeStroke} {...EYE_LINE} strokeWidth={6} />
          <path d="M112 105 Q126 87 140 105" stroke={eyeStroke} {...EYE_LINE} strokeWidth={6} />
          <ellipse className="buddy-talk" cx="100" cy="124" rx="10" ry="7" fill={eyeFill} />
        </>
      );
    case "smile":
    default:
      return (
        <>
          <OledEye cx={74} cy={98} w={28} h={31} rx={13} eyeFill={eyeFill} blink />
          <OledEye cx={126} cy={98} w={28} h={31} rx={13} eyeFill={eyeFill} blink />
          <path d="M89 122 Q100 133 111 122" stroke={eyeStroke} {...EYE_LINE} strokeWidth={4.5} />
        </>
      );
  }
}

/** 发光滤镜与渐变定义（带组件实例级 uid，防止多 SVG 并存时 ID 冲突） */
export function GlowDefs({ uid = "zx" }: { uid?: string }) {
  return (
    <defs>
      <linearGradient id={`${uid}-eye`} x1="0%" y1="0%" x2="20%" y2="100%">
        <stop offset="0%" stopColor="#b8fff0" />
        <stop offset="52%" stopColor="#58ecb8" />
        <stop offset="100%" stopColor="#2cc8e8" />
      </linearGradient>
      <radialGradient id={`${uid}-blush`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#ff9bb5" stopOpacity="0.58" />
        <stop offset="65%" stopColor="#ff8ca8" stopOpacity="0.22" />
        <stop offset="100%" stopColor="#ff8ca8" stopOpacity="0" />
      </radialGradient>
      <filter id={`${uid}-glow`} x="-35%" y="-35%" width="170%" height="170%">
        <feGaussianBlur stdDeviation="3.2" result="blur" />
        <feMerge>
          <feMergeNode in="blur" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </defs>
  );
}

/** 表情本体（坐标系与 BuddyCharacter 的 200×230 画布一致） */
export function FaceShapes({ emotion, uid = "zx" }: { emotion: BuddyEmotion; uid?: string }) {
  return (
    <g filter={`url(#${uid}-glow)`}>
      <Face style={EMOTION_EYES[emotion]} uid={uid} />
    </g>
  );
}

/** 黑底全屏表情：灵动 OLED 伴学屏，支持轻微鼠标视线跟随 */
export default function BuddyFace({ emotion = "dazed" }: { emotion?: BuddyEmotion }) {
  const uid = useId().replace(/:/g, "");
  const gazeRef = useRef<SVGGElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let targetX = 0;
    let targetY = 0;
    let curX = 0;
    let curY = 0;
    let rafId = 0;

    const onPointerMove = (e: PointerEvent) => {
      const nx = (e.clientX / Math.max(window.innerWidth, 1) - 0.5) * 2;
      const ny = (e.clientY / Math.max(window.innerHeight, 1) - 0.5) * 2;
      targetX = Math.max(-6.5, Math.min(6.5, nx * 6.5));
      targetY = Math.max(-4.5, Math.min(4.5, ny * 4.5));
    };

    const tickGaze = () => {
      curX += (targetX - curX) * 0.12;
      curY += (targetY - curY) * 0.12;
      if (gazeRef.current) {
        gazeRef.current.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0)`;
      }
      rafId = requestAnimationFrame(tickGaze);
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    rafId = requestAnimationFrame(tickGaze);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <svg
      className="buddy-face buddy-char--breathe"
      data-emotion={emotion}
      viewBox="20 24 160 168"
      width="100%"
      height="100%"
      role="img"
      aria-label="知析 Buddy 表情"
    >
      <GlowDefs uid={uid} />
      <g ref={gazeRef}>
        <ellipse cx="52" cy="123" rx="14" ry="8" fill={`url(#${uid}-blush)`} />
        <ellipse cx="148" cy="123" rx="14" ry="8" fill={`url(#${uid}-blush)`} />
        <FaceShapes emotion={emotion} uid={uid} />
      </g>
    </svg>
  );
}

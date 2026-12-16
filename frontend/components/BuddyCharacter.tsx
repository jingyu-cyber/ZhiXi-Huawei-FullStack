"use client";

import { useId } from "react";
import type { BuddyEmotion } from "@/lib/api";
import { FaceShapes, GlowDefs } from "@/components/BuddyFace";

/**
 * 知析 Buddy · 连帽熊 2.0 — 纯矢量渲染（无外链、无第三方脚本，断网可用）
 * 燕麦奶白针织连帽 + 鼠尾草绿校队卫衣 + 深黑弧面屏薄荷发光表情
 */

interface BuddyCharacterProps {
  emotion?: BuddyEmotion;
  size?: number;
  breathing?: boolean;
}

export default function BuddyCharacter({ emotion = "idle", size = 160, breathing = true }: BuddyCharacterProps) {
  const uid = useId().replace(/:/g, "");
  return (
    <svg
      className={`buddy-char${breathing ? " buddy-char--breathe" : ""}`}
      viewBox="0 0 200 230"
      width={size}
      height={Math.round(size * 1.15)}
      role="img"
      aria-label="知析 Buddy 连帽熊"
    >
      <GlowDefs uid={uid} />

      {/* 卫衣身体与袖子 */}
      <ellipse cx="38" cy="196" rx="16" ry="32" fill="#86a582" />
      <ellipse cx="162" cy="196" rx="16" ry="32" fill="#86a582" />
      <rect x="24" y="206" width="28" height="6" rx="3" fill="#f3e9d2" />
      <rect x="148" y="206" width="28" height="6" rx="3" fill="#f3e9d2" />
      <path d="M42 232 C42 178 66 156 100 156 C134 156 158 178 158 232 Z" fill="#8fae8a" />
      <rect x="74" y="194" width="52" height="28" rx="10" fill="#efe3cb" />
      <circle cx="68" cy="180" r="10" fill="#f3e9d2" />
      <text x="68" y="185" textAnchor="middle" fontSize="13" fontWeight="800" fill="#4f7a5b">B</text>

      {/* 连帽与熊耳 */}
      <circle cx="46" cy="50" r="23" fill="#efe3cb" />
      <circle cx="46" cy="50" r="12" fill="#d9bf98" />
      <circle cx="154" cy="50" r="23" fill="#efe3cb" />
      <circle cx="154" cy="50" r="12" fill="#d9bf98" />
      <ellipse cx="100" cy="98" rx="80" ry="68" fill="#f3e9d2" stroke="#e0d0ae" strokeWidth="3" />

      {/* 抽绳 */}
      <path d="M84 158 L82 178" stroke="#fffdf9" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M116 158 L118 178" stroke="#fffdf9" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="82" cy="180" r="3.5" fill="#fffdf9" />
      <circle cx="118" cy="180" r="3.5" fill="#fffdf9" />

      {/* 弧面黑屏 */}
      <rect x="36" y="62" width="128" height="86" rx="40" fill="#121a17" />
      <rect x="38" y="64" width="124" height="82" rx="38" fill="none" stroke="rgba(110,240,176,0.25)" strokeWidth="1.5" />
      <ellipse cx="55" cy="123" rx="12" ry="6.5" fill={`url(#${uid}-blush)`} />
      <ellipse cx="145" cy="123" rx="12" ry="6.5" fill={`url(#${uid}-blush)`} />
      <FaceShapes emotion={emotion} uid={uid} />
    </svg>
  );
}

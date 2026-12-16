import type { ReactNode } from "react";
import type { FeatureIconKey } from "@/lib/features";

export const FEATURE_ICONS: Record<FeatureIconKey, ReactNode> = {
  buddy: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="8" cy="7" r="2.2" />
      <circle cx="16" cy="7" r="2.2" />
      <rect x="4" y="7" width="16" height="13" rx="6" />
      <path d="M9 13.5c.8-.8 1.6-.8 2.2 0M12.8 13.5c.8-.8 1.6-.8 2.2 0M10.5 16.2c1 .8 2 .8 3 0" strokeLinecap="round" />
    </svg>
  ),
  graph: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="12" cy="5" r="2" />
      <circle cx="7" cy="14" r="1.6" />
      <circle cx="17" cy="14" r="1.6" />
      <path d="M12 7v3M9.5 12.5l-1.5 1M14.5 12.5l1.5 1" />
      <circle cx="5" cy="20" r="1.3" />
      <circle cx="9.5" cy="20" r="1.3" />
      <circle cx="17" cy="20" r="1.3" />
      <path d="M6.2 15.5l-.5 3.3M8.2 15.5l.5 3.3M17 15.5v3.3" />
    </svg>
  ),
  compile: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="4" width="18" height="14" rx="2.5" />
      <polygon points="10,8.5 16,11 10,13.5" fill="currentColor" stroke="none" />
      <path d="M7 21h10" strokeLinecap="round" />
    </svg>
  ),
  qa: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5" strokeLinecap="round" />
      <path d="M8.5 10.5h4M10.5 8.5v4" strokeLinecap="round" />
    </svg>
  ),
  plan: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
      <path d="M8 9h8M8 13h6M8 17h4" strokeLinecap="round" />
    </svg>
  ),
  quiz: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M6 11V9a6 6 0 0112 0v2" />
      <rect x="6" y="11" width="12" height="9" rx="2" />
      <circle cx="9.5" cy="15.5" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="14.5" cy="15.5" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  ),
  library: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M4 6h16M4 12h10M4 18h7" strokeLinecap="round" />
      <circle cx="17.5" cy="14.5" r="3.5" />
    </svg>
  ),
  proactive: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M13 2L4.5 13h6.5l-1 9L19.5 11H13l0-9z" strokeLinejoin="round" />
    </svg>
  ),
  harmony: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="5" width="8" height="14" rx="2" />
      <rect x="13" y="4" width="8" height="9" rx="2" />
      <path d="M17 16v4M14.5 20h5" strokeLinecap="round" />
      <circle cx="7" cy="16" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  ),
  ppt: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M12 16v4M8 20h8M7.5 11.5l3-3 2.5 2.5 3.5-3.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  charts: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M4 20h16" strokeLinecap="round" />
      <rect x="5.5" y="12" width="3" height="6" rx="1" />
      <rect x="10.5" y="7" width="3" height="11" rx="1" />
      <rect x="15.5" y="4" width="3" height="14" rx="1" />
    </svg>
  ),
  literature: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M4 5.5A2.5 2.5 0 016.5 3H12v17H6.5A2.5 2.5 0 014 17.5v-12z" />
      <path d="M20 5.5A2.5 2.5 0 0017.5 3H12v17h5.5a2.5 2.5 0 002.5-2.5v-12z" />
    </svg>
  ),
  sanctuary: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M12 20.5s-7-4.5-8.5-9A5 5 0 0112 6.8a5 5 0 018.5 4.7c-1.5 4.5-8.5 9-8.5 9z" strokeLinejoin="round" />
    </svg>
  ),
  weather: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="9.5" cy="9.5" r="3.5" />
      <path d="M9.5 3v1.5M9.5 14.5V16M3 9.5h1.5M14.5 9.5H16" strokeLinecap="round" />
      <path d="M9 18.5h8.5a3 3 0 00.4-6 4 4 0 00-7.7-1A3.2 3.2 0 009 18.5z" />
    </svg>
  ),
  garden: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M12 20v-9M12 11c0-4 3.5-7 7.5-7 0 4-3 7-7.5 7zM12 14c0-3.5-3-6-6.5-6 0 3.5 2.5 6 6.5 6z" strokeLinejoin="round" />
      <path d="M7 20h10" strokeLinecap="round" />
    </svg>
  ),
  dashboard: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3.5" y="3.5" width="7.5" height="8" rx="2" />
      <rect x="13" y="3.5" width="7.5" height="5" rx="2" />
      <rect x="13" y="10.5" width="7.5" height="10" rx="2" />
      <rect x="3.5" y="13.5" width="7.5" height="7" rx="2" />
    </svg>
  ),
  pipeline: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="5" cy="12" r="2.2" />
      <circle cx="12" cy="6.5" r="2.2" />
      <circle cx="19" cy="12" r="2.2" />
      <circle cx="12" cy="17.5" r="2.2" />
      <path d="M7 10.6l3-2.5M14 8.1l3 2.5M7 13.4l3 2.5M14 15.9l3-2.5" strokeLinecap="round" />
    </svg>
  ),
  decision: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v3M12 18.5v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2.5 12h3M18.5 12h3M4.9 19.1L7 17M17 7l2.1-2.1" strokeLinecap="round" />
    </svg>
  ),
  images: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="M4.5 17l4.5-4.2 3.2 3 3-3.5 4.3 4.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  beauty: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M12 3l2.2 5.8 6.3.4-4.8 3.9 1.6 6.1L12 15.8l-5.3 3.4 1.6-6.1-4.8-3.9 6.3-.4L12 3z" strokeLinejoin="round" />
    </svg>
  ),
  sources: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
      <path d="M17 13.5v7M13.5 17h7" strokeLinecap="round" />
    </svg>
  ),
};

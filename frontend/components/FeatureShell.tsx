"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import UserTopbar from "@/components/UserTopbar";
import { getRouteLabel, peekBackRoute, popBackTarget } from "@/lib/navHistory";
import { useRequireSession } from "@/lib/session";

interface FeatureShellProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  fullBleed?: boolean;
  children: React.ReactNode;
}

/**
 * 独立功能页统一样式壳：
 * - 顶部左侧提供明确的「← 返回上一页」按钮，基于应用内导航历史准确回退上一功能页
 * - 顶栏保留品牌标识、当前功能标题、功能自有操作区与 UserTopbar（主题/已登录状态/退出登录）
 * - 复用 useRequireSession() 确保未登录自动返回登录页
 */
export default function FeatureShell({
  title,
  subtitle,
  actions,
  fullBleed = false,
  children,
}: FeatureShellProps) {
  const authed = useRequireSession();
  const pathname = usePathname() || "";
  const router = useRouter();
  const [prevRoute, setPrevRoute] = useState<string | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        const search = typeof window !== "undefined" ? window.location.search : "";
        setPrevRoute(peekBackRoute(`${pathname}${search}`));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  if (!authed) {
    return (
      <div className="app-shell feature-shell feature-shell--skeleton" aria-busy="true" aria-label="页面加载中">
        <header className="app-topbar feature-topbar">
          <div className="feature-brand-group">
            <span className="brand feature-brand-link">
              <span className="landing-logo" role="img" aria-label="知析 ZhiXi" />
              <span className="brand-title">知析 ZhiXi</span>
            </span>
            <span className="feature-divider" aria-hidden="true">/</span>
            <div className="feature-heading">
              <h1 className="feature-title">{title}</h1>
              {subtitle && <span className="feature-subtitle">{subtitle}</span>}
            </div>
          </div>
          <div className="topbar-actions feature-actions">
            <span className="feature-skel-pill" />
          </div>
        </header>
        <main ref={mainRef} className={fullBleed ? "feature-main feature-main--bleed" : "feature-main"}>
          <div className="feature-container feature-skel-stack">
            <div className="feature-skel-hero" />
            <div className="feature-skel-grid">
              <div className="feature-skel-card" />
              <div className="feature-skel-card" />
              <div className="feature-skel-card" />
            </div>
          </div>
        </main>
      </div>
    );
  }

  const fallbackTarget = pathname === "/dashboard" ? "/buddy" : "/dashboard";
  const backTooltip = prevRoute
    ? `返回上一页：${getRouteLabel(prevRoute)}`
    : `返回${getRouteLabel(fallbackTarget)}`;

  const handleBack = () => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    router.push(popBackTarget(`${pathname}${search}`));
  };

  const handleShellWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (fullBleed || e.defaultPrevented || !e.deltaY || !mainRef.current) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (mainRef.current.contains(target) || target.closest('[role="dialog"]')) return;
    mainRef.current.scrollTop += e.deltaY;
  };

  return (
    <div className="app-shell feature-shell" onWheel={handleShellWheel}>
      <header className="app-topbar feature-topbar">
        <div className="feature-brand-group">
          <button
            type="button"
            data-testid="topbar-back-btn"
            className="feature-back-btn"
            onClick={handleBack}
            title={backTooltip}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            <span>返回上一页</span>
          </button>
          <Link href="/dashboard" className="brand feature-brand-link" title="前往总览空间">
            <span className="landing-logo" role="img" aria-label="知析 ZhiXi" />
            <span className="brand-title">知析 ZhiXi</span>
          </Link>
          <span className="feature-divider" aria-hidden="true">/</span>
          <div className="feature-heading">
            <h1 className="feature-title">{title}</h1>
            {subtitle && <span className="feature-subtitle">{subtitle}</span>}
          </div>
        </div>
        <div className="topbar-actions feature-actions">
          {actions}
          <UserTopbar />
        </div>
      </header>

      <main ref={mainRef} className={fullBleed ? "feature-main feature-main--bleed" : "feature-main"}>
        {children}
      </main>
    </div>
  );
}

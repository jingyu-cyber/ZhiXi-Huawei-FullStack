"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import SplashIntro from "@/components/SplashIntro";
import BrandLogoFull from "@/components/BrandLogoFull";
import LoginKnowledgeCore from "@/components/LoginKnowledgeCore";
import { useTheme } from "@/components/ThemeProvider";
import { HuaweiQRCodeResponse, UserInfo, authApi } from "@/lib/api";
import { clearAuthSession, readAuthSession, setAuthSession } from "@/lib/session";

// 登录成功后的落地页
const POST_LOGIN_ROUTE = "/buddy";

type Tab = "login" | "register";
type HuaweiStatus = "idle" | "loading" | "ready" | "scanned" | "expired" | "unavailable" | "error";

/** 后端错误体通常是 {"detail": "..."}，取出可读文本 */
function errorText(e: unknown, fallback: string): string {
  const raw = e instanceof Error ? e.message : "";
  try {
    const detail = JSON.parse(raw)?.detail;
    if (typeof detail === "string") return detail;
  } catch {
    // 非 JSON 文本，直接展示
  }
  return raw || fallback;
}

/** 接口未实现（C12 后端尚未提供）时的判断 */
function isUnavailable(e: unknown): boolean {
  const raw = e instanceof Error ? e.message : "";
  return /Not Found|Not Implemented|404|501/.test(raw);
}

export default function Home() {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [checking, setChecking] = useState(true);
  const [notice, setNotice] = useState("");
  const [resumeUser, setResumeUser] = useState<string | null>(null);

  const [tab, setTab] = useState<Tab>("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState("");

  const [huaweiStatus, setHuaweiStatus] = useState<HuaweiStatus>("idle");
  const [huaweiQr, setHuaweiQr] = useState<HuaweiQRCodeResponse | null>(null);
  const [huaweiMsg, setHuaweiMsg] = useState("");
  const [replayTick, setReplayTick] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (sessionStorage.getItem("bilimind_session_expired") === "1") {
        sessionStorage.removeItem("bilimind_session_expired");
        setNotice("会话已过期，请重新登录");
      }
      const forceSwitch = new URLSearchParams(window.location.search).get("switch") === "1";
      const { sessionId, userName } = readAuthSession();
      if (forceSwitch) {
        clearAuthSession();
      } else if (sessionId && userName) {
        try {
          const res = await authApi.getSession(sessionId);
          if (res.valid && alive) {
            setResumeUser(userName);
          } else {
            clearAuthSession();
          }
        } catch {
          clearAuthSession();
        }
      }
      if (alive) setChecking(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const finishLogin = (sessionId: string, userName: string) => {
    setAuthSession(sessionId, userName);
    localStorage.setItem("bilimind_remember", "1");
    // 清理可能残留的预览跳转标记，确保每次登录都先进入黑底小析表情主页
    try {
      sessionStorage.removeItem("zhixi_intended_route");
    } catch {
      // ignore
    }
    router.push(POST_LOGIN_ROUTE);
  };

  const switchAccount = async () => {
    const { sessionId } = readAuthSession();
    clearAuthSession();
    setResumeUser(null);
    if (sessionId) {
      await authApi.logout(sessionId).catch(() => {});
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    const name = username.trim();
    if (tab === "register") {
      if (name.length < 3 || name.length > 32) return setFormError("用户名需为 3–32 个字符");
      if (password.length < 8) return setFormError("密码至少 8 位");
      if (password !== confirm) return setFormError("两次输入的密码不一致");
    } else if (!name || !password) {
      return setFormError("请输入用户名和密码");
    }
    setSubmitting(true);
    try {
      const res = tab === "login" ? await authApi.login(name, password) : await authApi.register(name, password);
      finishLogin(res.session_id, res.user_info.uname);
    } catch (err) {
      setFormError(isUnavailable(err) ? "账号服务暂未开通，请先使用「演示账号」体验" : errorText(err, "操作失败，请稍后重试"));
      setSubmitting(false);
    }
  };

  const onDemoLogin = async () => {
    setDemoLoading(true);
    setDemoError("");
    try {
      const res = await authApi.loginAsDemo();
      finishLogin(res.session_id, res.user_info.uname);
    } catch (err) {
      setDemoLoading(false);
      setDemoError(errorText(err, "演示账号登录失败，请稍后重试"));
    }
  };

  const startHuawei = async () => {
    setHuaweiStatus("loading");
    setHuaweiMsg("");
    try {
      setHuaweiQr(await authApi.getHuaweiQRCode());
      setHuaweiStatus("ready");
    } catch (err) {
      if (isUnavailable(err)) {
        setHuaweiStatus("unavailable");
      } else {
        setHuaweiMsg(errorText(err, "二维码获取失败"));
        setHuaweiStatus("error");
      }
    }
  };

  const closeHuawei = () => {
    setHuaweiStatus("idle");
    setHuaweiQr(null);
  };

  // 轮询华为扫码结果
  useEffect(() => {
    if (!huaweiQr || (huaweiStatus !== "ready" && huaweiStatus !== "scanned")) return;
    const state = huaweiQr.state;
    const timer = setInterval(async () => {
      try {
        const res = await authApi.pollHuaweiQRCode(state);
        if (res.status === "scanned") setHuaweiStatus("scanned");
        else if (res.status === "expired") setHuaweiStatus("expired");
        else if (res.status === "failed") {
          clearInterval(timer);
          setHuaweiMsg(res.message || "华为授权失败，请重试");
          setHuaweiStatus("error");
        } else if (res.status === "confirmed" && res.session_id && res.user_info) {
          clearInterval(timer);
          finishLogin(res.session_id, (res.user_info as UserInfo).uname);
        }
      } catch {
        // 单次轮询失败忽略，下一轮重试
      }
    }, 2000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [huaweiQr, huaweiStatus]);

  if (checking) return null;

  return (
    <div className="login-page">
      <SplashIntro replayTick={replayTick} />

      <div className="login-ambient" aria-hidden="true">
        <span className="login-orb login-orb--emerald" />
        <span className="login-orb login-orb--amber" />
        <span className="login-orb login-orb--sky" />
        <span className="login-dot-grid" />
      </div>

      {notice && (
        <div className="login-toast" onClick={() => setNotice("")}>
          ⚠ {notice}
        </div>
      )}

      <div className="login-top-tools">
        <button
          type="button"
          className="login-replay"
          onClick={() => setReplayTick((t) => t + 1)}
          title="重新播放 15 秒开机片头"
        >
          ▶ 重播片头
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          className="btn-icon"
          title={theme === "dark" ? "切换到亮色模式" : "切换到暗色模式"}
        >
          {theme === "dark" ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <circle cx="12" cy="12" r="5" />
              <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
            </svg>
          )}
        </button>
      </div>

      <div className="login-shell">
        <section className="login-showcase" aria-label="系统亮点介绍">
          <div className="login-eco-badge">
            <span className="login-eco-dot" aria-hidden="true" />
            <span>HarmonyOS NEXT · 华为云全栈驱动</span>
          </div>

          <h1 className="login-hero-title">
            把每一次看课，沉淀为
            <span className="login-hero-accent">可溯源的立体知识宇宙</span>
          </h1>
          <p className="login-hero-desc">
            支持 B 站收藏与视频导入，自动萃取核心概念、编织 3D 星云知识图谱并锚定原片时间窗证据；搭载小析语音伴学与遗忘曲线多端流转。
          </p>

          <LoginKnowledgeCore />

          <div className="login-feature-list">
            <div className="login-feature-item">
              <span className="login-feature-icon">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <circle cx="12" cy="12" r="9" />
                  <ellipse cx="12" cy="12" rx="9" ry="3.5" transform="rotate(-22 12 12)" />
                </svg>
              </span>
              <div>
                <strong>3D 星云与 2D 脑图</strong>
                <p>Leiden 社区聚类 + 依赖脉络全景浏览</p>
              </div>
            </div>
            <div className="login-feature-item">
              <span className="login-feature-icon">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <polygon points="6 4 20 12 6 20 6 4" />
                </svg>
              </span>
              <div>
                <strong>视频证据可信溯源</strong>
                <p>每条回答自带引用角标直达原片片段</p>
              </div>
            </div>
            <div className="login-feature-item">
              <span className="login-feature-icon">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <rect x="5" y="2" width="14" height="20" rx="2.5" />
                  <path d="M10 18h4" />
                </svg>
              </span>
              <div>
                <strong>小析伴学 &amp; 鸿蒙协同</strong>
                <p>语音唤醒操控、手机平板手表智慧屏接续</p>
              </div>
            </div>
          </div>

          <div className="login-stack-row" aria-label="集成能力底座">
            <span>ModelArts MaaS</span>
            <span>华为云 SIS 语音</span>
            <span>华为云 OCR</span>
            <span>Account Kit OAuth</span>
          </div>
        </section>

        <main className="login-card">
          <div className="login-card-brand">
            <BrandLogoFull width={128} />
            <p className="login-tagline">个人视频知识导航与全场景伴学引擎</p>
          </div>

          {resumeUser && (
            <div className="login-resume">
              <span>
                欢迎回来，<strong>{resumeUser}</strong>
              </span>
              <div className="login-resume-actions">
                <button type="button" className="login-submit" onClick={() => router.push(POST_LOGIN_ROUTE)}>
                  继续使用
                </button>
                <button type="button" className="login-alt-btn" onClick={switchAccount}>
                  切换账号
                </button>
              </div>
            </div>
          )}

          <div className="login-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "login"}
              className={tab === "login" ? "is-active" : ""}
              onClick={() => {
                setTab("login");
                setFormError("");
              }}
            >
              登录
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "register"}
              className={tab === "register" ? "is-active" : ""}
              onClick={() => {
                setTab("register");
                setFormError("");
              }}
            >
              注册
            </button>
          </div>

          <form className="login-form" onSubmit={submit}>
            <div className="login-field">
              <span className="login-field-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 20c0-4 3.6-6 8-6s8 2 8 6" />
                </svg>
              </span>
              <input
                className="login-input login-input--with-icon"
                type="text"
                placeholder="用户名"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>

            <div className="login-field">
              <span className="login-field-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 018 0v4" />
                </svg>
              </span>
              <input
                className="login-input login-input--with-icon login-input--with-toggle"
                type={showPassword ? "text" : "password"}
                placeholder={tab === "register" ? "密码（至少 8 位）" : "密码"}
                autoComplete={tab === "register" ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                className="login-eye-btn"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
                title={showPassword ? "隐藏密码" : "显示密码"}
              >
                {showPassword ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path d="M17.94 17.94A10.94 10.94 0 0112 20c-7 0-11-8-11-8a21.77 21.77 0 015.06-6.94M9.9 4.24A10.94 10.94 0 0112 4c7 0 11 8 11 8a21.82 21.82 0 01-3.17 4.49" />
                    <path d="M1 1l22 22" />
                  </svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>

            {tab === "register" && (
              <div className="login-field">
                <span className="login-field-icon" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path d="M9 12l2 2 4-4" />
                    <rect x="4" y="11" width="16" height="10" rx="2" />
                    <path d="M8 11V7a4 4 0 018 0v4" />
                  </svg>
                </span>
                <input
                  className="login-input login-input--with-icon"
                  type={showPassword ? "text" : "password"}
                  placeholder="再次输入密码"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>
            )}

            {formError && <p className="login-error">{formError}</p>}
            <button type="submit" className="login-submit" disabled={submitting}>
              {submitting ? "请稍候…" : tab === "login" ? "登录进入工作台" : "注册并登录"}
            </button>
          </form>

          <div className="login-divider">
            <span>快捷登录通道</span>
          </div>

          <button
            type="button"
            className="login-huawei"
            onClick={huaweiStatus === "idle" ? startHuawei : closeHuawei}
          >
            <span className="login-huawei-badge" aria-hidden="true">HW</span>
            <span>{huaweiStatus === "idle" ? "华为账号扫码登录" : "收起华为扫码"}</span>
          </button>

          {huaweiStatus !== "idle" && (
            <div className="login-huawei-panel">
              {huaweiStatus === "loading" && <p>正在获取二维码…</p>}
              {(huaweiStatus === "ready" || huaweiStatus === "scanned") && huaweiQr && (() => {
                const isLocalhostRedirect = Boolean(
                  huaweiQr.is_localhost_redirect ||
                    (huaweiQr.authorize_url &&
                      /(?:localhost|127\.0\.0\.1)/i.test(decodeURIComponent(huaweiQr.authorize_url)))
                );
                return (
                  <>
                    {!isLocalhostRedirect && (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={huaweiQr.qrcode_image_base64}
                          alt="华为账号登录二维码"
                          width={204}
                          height={204}
                          style={{
                            imageRendering: "pixelated",
                            background: "#ffffff",
                            padding: 8,
                            borderRadius: 12,
                          }}
                        />
                        <p>
                          {huaweiStatus === "scanned"
                            ? "已扫码，请在手机浏览器确认授权登录"
                            : "请使用手机浏览器 / 微信扫一扫打开授权页（非华为设置内扫一扫）"}
                        </p>
                      </>
                    )}
                    <a
                      href={huaweiQr.authorize_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="huawei-browser-auth-btn"
                      className={
                        isLocalhostRedirect
                          ? "login-huawei-direct-btn login-huawei-direct-btn--primary"
                          : "login-huawei-direct-btn"
                      }
                      style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", textDecoration: "none" }}
                    >
                      {isLocalhostRedirect ? "在当前电脑浏览器直接授权登录 ↗" : "或在当前浏览器直接授权 ↗"}
                    </a>
                    {isLocalhostRedirect && (
                      <p className="login-huawei-localhost-tip">
                        当前为本地 localhost 模式，手机扫码无法回调至电脑 8000 端口；请直接点击上方按钮在浏览器新标签页完成华为账号授权，本页会自动同步登录状态。
                      </p>
                    )}
                  </>
                );
              })()}
              {huaweiStatus === "expired" && (
                <>
                  <p>二维码已过期</p>
                  <button type="button" className="login-link" onClick={startHuawei}>
                    重新获取
                  </button>
                </>
              )}
              {huaweiStatus === "unavailable" && <p>华为账号登录暂未开通（需配置华为开发者应用凭据）</p>}
              {huaweiStatus === "error" && (
                <>
                  <p>{huaweiMsg}</p>
                  <button type="button" className="login-link" onClick={startHuawei}>
                    重试
                  </button>
                </>
              )}
            </div>
          )}

          <div className="login-alt" style={{ gridTemplateColumns: "1fr" }}>
            <button
              type="button"
              className="login-alt-btn login-alt-btn--demo"
              onClick={onDemoLogin}
              disabled={demoLoading}
            >
              {demoLoading ? "加载中…" : "演示账号一键体验"}
            </button>
          </div>
          {demoError && <p className="login-error">{demoError}</p>}

          <button
            type="button"
            data-testid="landing-galaxy-preview"
            className="login-alt-btn login-alt-btn--galaxy"
            onClick={() => router.push("/galaxy")}
          >
            <span aria-hidden="true">🚀</span>
            <span>先逛 3D 功能宇宙</span>
            <small>免登录</small>
          </button>
          <p className="login-galaxy-hint">4 大星球 · 星座航线图 · 知析号火箭跃迁，先体验再登录</p>
        </main>
      </div>
    </div>
  );
}
